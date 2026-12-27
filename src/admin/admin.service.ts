import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';

const UserStatusSchema = z.object({
  accountStatus: z.enum(['PENDING', 'PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'LOCKED', 'CLOSED']).optional(),
  isVerified: z.boolean().optional(),
  reason: z.string().trim().min(2).max(300),
});

const ModerateListingSchema = z.object({
  moderationStatus: z.enum(['APPROVED', 'REJECTED', 'PENDING_REVIEW']),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED', 'SOLD_OUT']).optional(),
  reason: z.string().trim().min(2).max(300),
});

const ComplaintResolveSchema = z.object({
  status: z.enum(['REVIEWING', 'RESOLVED', 'DISMISSED']),
  resolutionNote: z.string().trim().min(2).max(400),
  internalNotes: z.string().trim().max(1000).optional(),
  assignedTo: z.string().uuid().optional().nullable(),
});

const AnnouncementSchema = z.object({
  title: z.string().trim().min(3).max(140),
  body: z.string().trim().min(5).max(800),
});

@Injectable()
export class AdminService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async getOverview(admin?: AuthUser) {
    const isSuper = !admin || isSuperAdminUser(admin);
    const perms = new Set(admin?.permissions ?? []);
    const canUsers = isSuper || perms.has('user.manage') || perms.has('verification.review') || perms.has('regional.coordinate');
    const canListings = isSuper || perms.has('listing.moderate') || perms.has('content.manage');
    const canFinance = isSuper || perms.has('finance.view') || perms.has('finance.reconcile');
    const canComplaints = isSuper || perms.has('complaint.manage') || perms.has('support.manage') || perms.has('listing.moderate');
    const canHr = isSuper || perms.has('vacancy.manage') || perms.has('staff.manage');
    const canLogistics = isSuper || perms.has('logistics.manage') || perms.has('dispute.resolve');

    const [users, listings, orders, pendingVerifications, openComplaints, regions, openVacancies, activeStaff, openDisputes] =
      await Promise.all([
        canUsers ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`) : Promise.resolve({ rows: [{ count: '0' }] }),
        canListings ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM listings WHERE status = 'ACTIVE'`) : Promise.resolve({ rows: [{ count: '0' }] }),
        canFinance
          ? this.db.query<{ count: string; volume: string }>(
              `SELECT COUNT(*)::text AS count, COALESCE(SUM(total_amount), 0)::text AS volume FROM orders`,
            )
          : Promise.resolve({ rows: [{ count: '0', volume: '0' }] }),
        canUsers ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users WHERE is_verified = FALSE`) : Promise.resolve({ rows: [{ count: '0' }] }),
        canComplaints
          ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM complaints WHERE status IN ('OPEN', 'REVIEWING')`)
          : Promise.resolve({ rows: [{ count: '0' }] }),
        canUsers
          ? this.db.query<{ region: string; count: string }>(
              `SELECT region, COUNT(*)::text AS count FROM farmer_profiles GROUP BY region ORDER BY COUNT(*) DESC`,
            )
          : Promise.resolve({ rows: [] as { region: string; count: string }[] }),
        canHr ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM job_vacancies WHERE status = 'PUBLISHED'`) : Promise.resolve({ rows: [{ count: '0' }] }),
        canHr ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM staff_profiles WHERE employment_status = 'ACTIVE'`) : Promise.resolve({ rows: [{ count: '0' }] }),
        canLogistics ? this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM delivery_disputes WHERE status = 'OPEN'`) : Promise.resolve({ rows: [{ count: '0' }] }),
      ]);

    return {
      scope: admin?.activeRole ?? 'SUPER_ADMIN',
      departmentCode: admin?.departmentCode ?? null,
      totalUsers: canUsers ? Number(users.rows[0]?.count ?? 0) : null,
      activeListings: canListings ? Number(listings.rows[0]?.count ?? 0) : null,
      totalOrders: canFinance ? Number(orders.rows[0]?.count ?? 0) : null,
      orderVolumeEtb: canFinance ? Number(orders.rows[0]?.volume ?? 0).toFixed(2) : null,
      pendingVerifications: canUsers ? Number(pendingVerifications.rows[0]?.count ?? 0) : null,
      openComplaints: canComplaints ? Number(openComplaints.rows[0]?.count ?? 0) : null,
      openVacancies: canHr ? Number(openVacancies.rows[0]?.count ?? 0) : null,
      activeStaff: canHr ? Number(activeStaff.rows[0]?.count ?? 0) : null,
      openDeliveryDisputes: canLogistics ? Number(openDisputes.rows[0]?.count ?? 0) : null,
      regionalFarmers: canUsers ? regions.rows.map((r) => ({ region: r.region, count: Number(r.count) })) : [],
    };
  }

  private getScopedRegion(admin: AuthUser): string | null {
    if (isSuperAdminUser(admin)) {
      return null;
    }
    return admin.assignedRegion ? admin.assignedRegion.trim() : null;
  }

  private async assertRegionalAccess(admin: AuthUser, targetUserId: string) {
    const scope = this.getScopedRegion(admin);
    if (!scope) return;
    const res = await this.db.query<{ region: string }>(
      `SELECT COALESCE(fp.region, sup.location, bp.location, cp.location, '') AS region
       FROM users u
       LEFT JOIN farmer_profiles fp ON fp.user_id = u.id
       LEFT JOIN suppliers sup ON sup.user_id = u.id
       LEFT JOIN buyer_profiles bp ON bp.user_id = u.id
       LEFT JOIN cooperative_profiles cp ON cp.user_id = u.id
       WHERE u.id = $1 LIMIT 1`,
      [targetUserId],
    );
    const targetRegion = (res.rows[0]?.region || '').toLowerCase();
    if (!targetRegion || !targetRegion.includes(scope.toLowerCase())) {
      throw new ApiDomainError('REGIONAL_SCOPE_FORBIDDEN', 'Target user is outside your assigned regional scope', HttpStatus.FORBIDDEN);
    }
  }

  async listUsers(admin?: AuthUser) {
    const scope = admin ? this.getScopedRegion(admin) : null;
    const whereClause = scope
      ? `WHERE LOWER(COALESCE(fp.region, sup.location, bp.location, cp.location, '')) LIKE LOWER($1)`
      : '';
    const params = scope ? [`%${scope}%`] : [];
    const res = await this.db.query(
      `SELECT u.id, u.full_name, u.email, u.phone_number, u.preferred_language,
         u.account_status, u.is_verified, u.created_at,
         COALESCE(fp.region, sup.location, bp.location, cp.location, '') AS region,
         COALESCE(ARRAY_AGG(r.name) FILTER (WHERE ur.status = 'ACTIVE' AND r.name IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN farmer_profiles fp ON fp.user_id = u.id
       LEFT JOIN suppliers sup ON sup.user_id = u.id
       LEFT JOIN buyer_profiles bp ON bp.user_id = u.id
       LEFT JOIN cooperative_profiles cp ON cp.user_id = u.id
       LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.status = 'ACTIVE'
       LEFT JOIN roles r ON r.id = ur.role_id
       ${whereClause}
       GROUP BY u.id, fp.region, sup.location, bp.location, cp.location
       ORDER BY u.created_at DESC`,
      params,
    );
    return res.rows;
  }

  async listRoles() {
    const res = await this.db.query(`SELECT * FROM roles ORDER BY name ASC`);
    return res.rows;
  }

  async listPermissions() {
    const res = await this.db.query(`SELECT * FROM permissions ORDER BY module ASC, permission_key ASC`);
    return res.rows;
  }

  async assignRoleToUser(admin: AuthUser, targetUserId: string, input: { roleId?: string; roleName?: string; reason?: string }) {
    let roleRow: { id: string; name: string } | undefined;
    if (input.roleId) {
      const r = await this.db.query<{ id: string; name: string }>(`SELECT id, name FROM roles WHERE id = $1`, [input.roleId]);
      roleRow = r.rows[0];
    } else if (input.roleName) {
      const r = await this.db.query<{ id: string; name: string }>(`SELECT id, name FROM roles WHERE name = $1`, [
        input.roleName.toUpperCase(),
      ]);
      roleRow = r.rows[0];
    }
    if (!roleRow) {
      throw new ApiDomainError('ROLE_NOT_FOUND', 'Role not found', HttpStatus.NOT_FOUND);
    }
    if (['SUPER_ADMIN', 'ADMIN'].includes(roleRow.name) && !isSuperAdminUser(admin)) {
      throw new ApiDomainError('FORBIDDEN', 'Only Super Admin can assign SUPER_ADMIN or ADMIN', HttpStatus.FORBIDDEN);
    }

    await this.db.transaction(async (tx) => {
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM user_roles WHERE user_id = $1 AND role_id = $2`,
        [targetUserId, roleRow!.id],
      );
      if (existing.rowCount > 0) {
        await tx.query(
          `UPDATE user_roles SET status = 'ACTIVE', assigned_by = $1, assigned_at = NOW(), revoked_at = NULL WHERE id = $2`,
          [admin.id, existing.rows[0].id],
        );
      } else {
        await tx.query(
          `INSERT INTO user_roles (user_id, role_id, assigned_by, status) VALUES ($1, $2, $3, 'ACTIVE')`,
          [targetUserId, roleRow!.id, admin.id],
        );
      }
      await tx.query(
        `INSERT INTO permission_change_logs (actor_id, target_user_id, change_type, role_or_permission, reason)
         VALUES ($1, $2, 'ROLE_ASSIGNED', $3, $4)`,
        [admin.id, targetUserId, roleRow!.name, input.reason || 'Administrative role assignment'],
      );
      await this.audit.log(
        {
          actorId: admin.id,
          action: 'ROLE_ASSIGNED',
          targetType: 'USER',
          targetId: targetUserId,
          reason: input.reason || roleRow!.name,
        },
        tx,
      );
    });

    return { assigned: true, role: roleRow.name, userId: targetUserId };
  }

  async revokeRoleFromUser(admin: AuthUser, targetUserId: string, roleId: string, reason = 'Role revoked by administrator') {
    const res = await this.db.query<{ id: string; name: string }>(
      `SELECT ur.id, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1 AND ur.role_id = $2 AND ur.status = 'ACTIVE'`,
      [targetUserId, roleId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('ROLE_NOT_FOUND', 'Active role assignment not found', HttpStatus.NOT_FOUND);
    }
    if (['SUPER_ADMIN', 'ADMIN'].includes(res.rows[0].name) && !isSuperAdminUser(admin)) {
      throw new ApiDomainError('FORBIDDEN', 'Only Super Admin can revoke Super Admin or Admin roles', HttpStatus.FORBIDDEN);
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE user_roles SET status = 'REVOKED', revoked_at = NOW(), revocation_reason = $1 WHERE id = $2`,
        [reason, res.rows[0].id],
      );
      await tx.query(
        `UPDATE users
         SET active_role = (
           SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = $1 AND ur.status = 'ACTIVE' ORDER BY ur.assigned_at ASC LIMIT 1
         )
         WHERE id = $1 AND active_role = $2`,
        [targetUserId, res.rows[0].name],
      );
      await tx.query(
        `INSERT INTO permission_change_logs (actor_id, target_user_id, change_type, role_or_permission, reason)
         VALUES ($1, $2, 'ROLE_REVOKED', $3, $4)`,
        [admin.id, targetUserId, res.rows[0].name, reason],
      );
      await this.audit.log(
        {
          actorId: admin.id,
          action: 'ROLE_REVOKED',
          targetType: 'USER',
          targetId: targetUserId,
          reason: `${res.rows[0].name}: ${reason}`,
        },
        tx,
      );
    });

    return { revoked: true, role: res.rows[0].name };
  }

  async getUserPermissions(userId: string) {
    const res = await this.db.query(
      `SELECT up.id, p.id AS permission_id, p.permission_key, p.module, up.reason, up.created_at
       FROM user_permissions up
       JOIN permissions p ON p.id = up.permission_id
       WHERE up.user_id = $1`,
      [userId],
    );
    return res.rows;
  }

  async grantUserPermission(admin: AuthUser, targetUserId: string, permissionId: string, reason = 'Granted by administrator') {
    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO user_permissions (user_id, permission_id, granted_by, reason)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, permission_id) DO UPDATE SET reason = $4, granted_by = $3`,
        [targetUserId, permissionId, admin.id, reason],
      );
      await tx.query(
        `INSERT INTO permission_change_logs (actor_id, target_user_id, change_type, role_or_permission, reason)
         VALUES ($1, $2, 'PERMISSION_GRANTED', $3, $4)`,
        [admin.id, targetUserId, permissionId, reason],
      );
      await this.audit.log(
        { actorId: admin.id, action: 'PERMISSION_GRANTED', targetType: 'USER', targetId: targetUserId, reason },
        tx,
      );
    });
    return { granted: true };
  }

  async revokeUserPermission(admin: AuthUser, targetUserId: string, permissionId: string) {
    await this.db.query(`DELETE FROM user_permissions WHERE user_id = $1 AND permission_id = $2`, [targetUserId, permissionId]);
    await this.audit.log({
      actorId: admin.id,
      action: 'PERMISSION_REVOKED',
      targetType: 'USER',
      targetId: targetUserId,
      reason: permissionId,
    });
    return { revoked: true };
  }

  async updateUserStatus(admin: AuthUser, targetUserId: string, input: unknown) {
    const parsed = UserStatusSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Provide status/verification and audit reason', HttpStatus.BAD_REQUEST);
    }

    const existing = await this.db.query<{ id: string; account_status: string; is_verified: boolean }>(
      `SELECT id, account_status, is_verified FROM users WHERE id = $1`,
      [targetUserId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('USER_NOT_FOUND', 'User not found', HttpStatus.NOT_FOUND);
    }
    await this.assertRegionalAccess(admin, targetUserId);

    const d = parsed.data;
    const nextStatus = d.accountStatus ?? existing.rows[0].account_status;
    const nextVerified = d.isVerified ?? existing.rows[0].is_verified;

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE users SET account_status = $1, is_verified = $2, updated_at = NOW() WHERE id = $3`,
        [nextStatus, nextVerified, targetUserId],
      );
      // Immediately revoke active sessions when account is suspended, locked, or closed
      if (['SUSPENDED', 'LOCKED', 'CLOSED'].includes(nextStatus)) {
        await tx.query(`DELETE FROM refresh_sessions WHERE user_id = $1`, [targetUserId]);
      }
      await this.audit.log(
        {
          actorId: admin.id,
          action: 'ADMIN_USER_UPDATED',
          targetType: 'USER',
          targetId: targetUserId,
          reason: d.reason,
          metadata: { accountStatus: nextStatus, isVerified: nextVerified },
        },
        tx,
      );
    });

    return { id: targetUserId, account_status: nextStatus, is_verified: nextVerified };
  }

  async listAllListings() {
    const res = await this.db.query(
      `SELECT l.*, pc.code AS category_code, u.full_name AS farmer_name
       FROM listings l
       JOIN product_categories pc ON pc.id = l.category_id
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       JOIN users u ON u.id = fp.user_id
       ORDER BY l.created_at DESC`,
    );
    return res.rows;
  }

  async moderateListing(admin: AuthUser, listingId: string, input: unknown) {
    const parsed = ModerateListingSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Moderation status and reason are required', HttpStatus.BAD_REQUEST);
    }

    const existing = await this.db.query<{ id: string; status: string; farmer_user_id: string; product_name: string }>(
      `SELECT l.id, l.status, fp.user_id AS farmer_user_id, l.product_name
       FROM listings l
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       WHERE l.id = $1`,
      [listingId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
    }

    const d = parsed.data;
    const nextStatus = d.status ?? (d.moderationStatus === 'REJECTED' ? 'ARCHIVED' : existing.rows[0].status);

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE listings SET moderation_status = $1, moderation_reason = $2, status = $3, updated_at = NOW() WHERE id = $4`,
        [d.moderationStatus, d.reason, nextStatus, listingId],
      );
      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, 'LISTING_MODERATED', 'notif.listing_moderated.title', 'notif.listing_moderated.body', $2::jsonb, '/listings')`,
        [
          existing.rows[0].farmer_user_id,
          JSON.stringify({ product: existing.rows[0].product_name, status: d.moderationStatus }),
        ],
      );
      await this.audit.log(
        {
          actorId: admin.id,
          action: `LISTING_${d.moderationStatus}`,
          targetType: 'LISTING',
          targetId: listingId,
          reason: d.reason,
        },
        tx,
      );
    });

    return { id: listingId, moderation_status: d.moderationStatus, status: nextStatus, moderation_reason: d.reason };
  }

  async listComplaints(admin?: AuthUser) {
    const isMarketOnly =
      admin &&
      !isSuperAdminUser(admin) &&
      hasEffectiveRole(admin, 'MARKETPLACE_ADMIN') &&
      !hasEffectiveRole(admin, 'SUPPORT_ADMIN');
    const where = isMarketOnly ? `WHERE c.target_type IN ('LISTING', 'ORDER', 'PRICE')` : '';
    const res = await this.db.query(
      `SELECT c.*, u.full_name AS reporter_name,
         o.id AS order_id,
         oi.product_name AS order_product_name,
         bu.full_name AS order_buyer_name,
         fu.full_name AS order_farmer_name,
         dinfo.selected_transport_provider_name AS driver_name,
         dinfo.driver_phone AS driver_phone,
         dinfo.vehicle_info AS vehicle_info
       FROM complaints c
       JOIN users u ON u.id = c.reporter_id
       LEFT JOIN orders o ON c.target_type = 'ORDER' AND o.id::text = c.target_id
       LEFT JOIN LATERAL (
         SELECT l.product_name
         FROM order_items it JOIN listings l ON l.id = it.listing_id
         WHERE it.order_id = o.id LIMIT 1
       ) oi ON TRUE
       LEFT JOIN users bu ON bu.id = o.buyer_id
       LEFT JOIN farmer_profiles fp ON fp.id = o.farmer_id
       LEFT JOIN users fu ON fu.id = fp.user_id
       LEFT JOIN LATERAL (
         SELECT da.selected_transport_provider_name, da.vehicle_info, du.phone_number AS driver_phone
         FROM delivery_arrangements da
         LEFT JOIN users du ON du.id = da.selected_transport_provider_user_id
         WHERE da.order_id = o.id
         ORDER BY da.created_at DESC LIMIT 1
       ) dinfo ON TRUE
       ${where}
       ORDER BY c.created_at DESC`,
    );
    return res.rows;
  }

  async resolveComplaint(admin: AuthUser, complaintId: string, input: unknown) {
    const parsed = ComplaintResolveSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Resolution status and note required', HttpStatus.BAD_REQUEST);
    }

    const isMarketOnly =
      !isSuperAdminUser(admin) &&
      hasEffectiveRole(admin, 'MARKETPLACE_ADMIN') &&
      !hasEffectiveRole(admin, 'SUPPORT_ADMIN');
    if (isMarketOnly) {
      const chk = await this.db.query<{ target_type: string }>(`SELECT target_type FROM complaints WHERE id = $1`, [complaintId]);
      if (chk.rowCount > 0 && !['LISTING', 'ORDER', 'PRICE'].includes(chk.rows[0].target_type)) {
        throw new ApiDomainError('FORBIDDEN', 'Marketplace Admins can only resolve marketplace complaints', HttpStatus.FORBIDDEN);
      }
    }

    const res = await this.db.query(
      `UPDATE complaints
       SET status = $1, resolution_note = $2,
           internal_notes = COALESCE(NULLIF($3, ''), internal_notes),
           resolved_by = $4, assigned_to = COALESCE($5, assigned_to), updated_at = NOW()
       WHERE id = $6 RETURNING *`,
      [parsed.data.status, parsed.data.resolutionNote, parsed.data.internalNotes || '', admin.id, parsed.data.assignedTo ?? null, complaintId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('COMPLAINT_NOT_FOUND', 'Complaint not found', HttpStatus.NOT_FOUND);
    }

    await this.audit.log({
      actorId: admin.id,
      action: `COMPLAINT_${parsed.data.status}`,
      targetType: 'COMPLAINT',
      targetId: complaintId,
      reason: parsed.data.resolutionNote,
    });
    const cRow = res.rows[0] as { reporter_id?: string; reference_code?: string };
    if (cRow.reporter_id) {
      await emitNotification(this.db, {
        userId: cRow.reporter_id,
        type: 'COMPLAINT_UPDATED',
        titleKey: 'notif.complaint_updated.title',
        bodyKey: 'notif.complaint_updated.body',
        params: { status: parsed.data.status, refCode: cRow.reference_code || '' },
        linkPath: '/complaints',
        dedupeKey: `cmp-st-${complaintId}-${parsed.data.status}`,
      });
    }
    return res.rows[0];
  }

  async resolveComplaintAppeal(
    admin: AuthUser,
    complaintId: string,
    input: { appealStatus: 'UPHELD' | 'DENIED'; appealResolutionNote: string },
  ) {
    if (!['UPHELD', 'DENIED'].includes(input.appealStatus) || !input.appealResolutionNote?.trim()) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Appeal decision and note are required', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; appeal_status: string; resolved_by: string | null }>(
      `SELECT id, appeal_status, resolved_by FROM complaints WHERE id = $1`,
      [complaintId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('COMPLAINT_NOT_FOUND', 'Complaint not found', HttpStatus.NOT_FOUND);
    }
    if (existing.rows[0].appeal_status !== 'SUBMITTED') {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Complaint has no pending appeal', HttpStatus.BAD_REQUEST);
    }

    const res = await this.db.query(
      `UPDATE complaints
       SET appeal_status = $1, appeal_resolved_by = $2, appeal_resolution_note = $3,
           status = CASE WHEN $1 = 'UPHELD' THEN 'REVIEWING' ELSE status END,
           updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [input.appealStatus, admin.id, input.appealResolutionNote.trim(), complaintId],
    );

    await this.audit.log({
      actorId: admin.id,
      action: `COMPLAINT_APPEAL_${input.appealStatus}`,
      targetType: 'COMPLAINT',
      targetId: complaintId,
      reason: input.appealResolutionNote.trim(),
    });
    const caRow = res.rows[0] as { reporter_id?: string; reference_code?: string };
    if (caRow.reporter_id) {
      await emitNotification(this.db, {
        userId: caRow.reporter_id,
        type: 'COMPLAINT_APPEAL_DECIDED',
        titleKey: 'notif.complaint_updated.title',
        bodyKey: 'notif.complaint_updated.body',
        params: { status: input.appealStatus, refCode: caRow.reference_code || '' },
        linkPath: '/complaints',
        dedupeKey: `cmp-appeal-${complaintId}-${input.appealStatus}`,
      });
    }
    return res.rows[0];
  }

  async listAnnouncements() {
    const res = await this.db.query(
      `SELECT id, custom_title, custom_body, is_active, created_at
       FROM system_announcements
       ORDER BY created_at DESC`,
    );
    return res.rows;
  }

  async deleteAnnouncement(admin: AuthUser, announcementId: string) {
    const res = await this.db.query<{ id: string; custom_title: string }>(
      `DELETE FROM system_announcements WHERE id = $1 RETURNING id, custom_title`,
      [announcementId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Announcement not found', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      actorId: admin.id,
      action: 'ANNOUNCEMENT_DELETED',
      targetType: 'ANNOUNCEMENT',
      targetId: announcementId,
      reason: res.rows[0].custom_title,
    });
    return { deleted: true, id: announcementId };
  }

  async createAnnouncement(admin: AuthUser, input: unknown) {
    const parsed = AnnouncementSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Title and body required', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query(
      `INSERT INTO system_announcements (author_id, custom_title, custom_body, is_active)
       VALUES ($1, $2, $3, TRUE) RETURNING *`,
      [admin.id, parsed.data.title, parsed.data.body],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'ANNOUNCEMENT_PUBLISHED',
      targetType: 'ANNOUNCEMENT',
      targetId: (res.rows[0] as { id: string }).id,
      reason: parsed.data.title,
    });
    return res.rows[0];
  }

  async listAuditLogs(filters: {
    q?: string;
    actorRole?: string;
    action?: string;
    module?: string;
    result?: string;
    dateFrom?: string;
    dateTo?: string;
  } = {}) {
    const conds: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    if (filters.q && filters.q.trim()) {
      conds.push(`(LOWER(COALESCE(u.full_name, '')) LIKE $${idx} OR LOWER(al.action) LIKE $${idx} OR LOWER(al.target_id) LIKE $${idx} OR LOWER(al.reason) LIKE $${idx})`);
      params.push(`%${filters.q.trim().toLowerCase()}%`);
      idx++;
    }
    if (filters.actorRole && filters.actorRole.trim()) {
      conds.push(`COALESCE(al.actor_role, r_lat.role_name) = $${idx++}`);
      params.push(filters.actorRole.trim());
    }
    if (filters.action && filters.action.trim()) {
      conds.push(`LOWER(al.action) LIKE $${idx++}`);
      params.push(`%${filters.action.trim().toLowerCase()}%`);
    }
    if (filters.module && filters.module.trim()) {
      conds.push(`UPPER(COALESCE(al.module, al.target_type)) = $${idx++}`);
      params.push(filters.module.trim().toUpperCase());
    }
    if (filters.result && filters.result.trim()) {
      conds.push(`UPPER(COALESCE(al.result, 'SUCCESS')) = $${idx++}`);
      params.push(filters.result.trim().toUpperCase());
    }
    if (filters.dateFrom && filters.dateFrom.trim()) {
      conds.push(`al.created_at >= $${idx++}::timestamptz`);
      params.push(filters.dateFrom.trim());
    }
    if (filters.dateTo && filters.dateTo.trim()) {
      conds.push(`al.created_at <= ($${idx++}::date + INTERVAL '1 day')`);
      params.push(filters.dateTo.trim());
    }

    const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.db.query(
      `SELECT al.*,
              u.full_name AS actor_name,
              COALESCE(al.actor_role, r_lat.role_name) AS effective_actor_role
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_id
       LEFT JOIN LATERAL (
         SELECT r.name AS role_name
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = al.actor_id
         ORDER BY ur.assigned_at DESC
         LIMIT 1
       ) r_lat ON TRUE
       ${whereSql}
       ORDER BY al.created_at DESC
       LIMIT 250`,
      params,
    );
    return res.rows;
  }

  async listVerificationRequests(admin?: AuthUser) {
    const scope = admin ? this.getScopedRegion(admin) : null;
    const consultantOnly =
      admin &&
      !isSuperAdminUser(admin) &&
      hasEffectiveRole(admin, 'CONSULTANT_ADMIN') &&
      !hasEffectiveRole(admin, 'USER_ADMIN', 'AGRICULTURAL_COORDINATOR');

    const conds: string[] = [];
    const params: unknown[] = [];
    if (scope) {
      params.push(`%${scope}%`);
      conds.push(`LOWER(COALESCE(fp.region, sup.location, bp.location, cp.location, '')) LIKE LOWER($${params.length})`);
    }
    if (consultantOnly) {
      conds.push(
        `(vr.request_type IN ('CONSULTANT', 'CONSULTANT_CREDENTIAL') OR EXISTS (SELECT 1 FROM experts ex WHERE ex.user_id = u.id))`,
      );
    }
    const whereClause = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.db.query(
      `SELECT vr.*, u.full_name, u.email, u.phone_number, u.verification_level,
         COALESCE(fp.region, sup.location, bp.location, cp.location, '') AS region
       FROM verification_requests vr
       JOIN users u ON u.id = vr.user_id
       LEFT JOIN farmer_profiles fp ON fp.user_id = u.id
       LEFT JOIN suppliers sup ON sup.user_id = u.id
       LEFT JOIN buyer_profiles bp ON bp.user_id = u.id
       LEFT JOIN cooperative_profiles cp ON cp.user_id = u.id
       ${whereClause}
       ORDER BY vr.created_at DESC`,
      params,
    );
    return res.rows;
  }

  async reviewVerificationRequest(
    admin: AuthUser,
    requestId: string,
    input: { status: 'UNDER_REVIEW' | 'ADDITIONAL_INFORMATION_REQUIRED' | 'APPROVED' | 'REJECTED' | 'RESUBMISSION_REQUIRED'; reviewNotes?: string },
  ) {
    if (!['UNDER_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED', 'APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(input.status)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid verification review decision', HttpStatus.BAD_REQUEST);
    }

    const reqRes = await this.db.query<{ id: string; user_id: string; target_level: number; request_type: string }>(
      `SELECT id, user_id, target_level, request_type FROM verification_requests WHERE id = $1`,
      [requestId],
    );
    if (reqRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Verification request not found', HttpStatus.NOT_FOUND);
    }
    const vr = reqRes.rows[0];
    await this.assertRegionalAccess(admin, vr.user_id);

    const consultantOnly =
      !isSuperAdminUser(admin) &&
      hasEffectiveRole(admin, 'CONSULTANT_ADMIN') &&
      !hasEffectiveRole(admin, 'USER_ADMIN', 'AGRICULTURAL_COORDINATOR');
    if (consultantOnly) {
      const exp = await this.db.query(`SELECT id FROM experts WHERE user_id = $1`, [vr.user_id]);
      if (exp.rowCount === 0 && !['CONSULTANT', 'CONSULTANT_CREDENTIAL'].includes(vr.request_type)) {
        throw new ApiDomainError(
          'FORBIDDEN',
          'Consultant Verification Admin can only review consultant credential requests',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE verification_requests SET status = $1, reviewer_id = $2, review_notes = $3, reviewed_at = NOW() WHERE id = $4`,
        [input.status, admin.id, input.reviewNotes || '', requestId],
      );
      if (input.status === 'APPROVED') {
        await tx.query(
          `UPDATE users SET verification_level = GREATEST(verification_level, $1), verification_status = 'APPROVED', is_verified = TRUE, updated_at = NOW() WHERE id = $2`,
          [vr.target_level, vr.user_id],
        );
        await tx.query(`UPDATE suppliers SET verification_status = 'VERIFIED' WHERE user_id = $1`, [vr.user_id]);
        await tx.query(`UPDATE experts SET verification_status = 'VERIFIED' WHERE user_id = $1`, [vr.user_id]);
        await tx.query(`UPDATE cooperative_profiles SET verification_status = 'VERIFIED' WHERE user_id = $1`, [vr.user_id]);
        await tx.query(`UPDATE buyer_profiles SET verification_status = 'APPROVED' WHERE user_id = $1`, [vr.user_id]);
        await tx.query(`UPDATE transport_provider_profiles SET verification_status = 'APPROVED' WHERE user_id = $1`, [vr.user_id]);
        await tx.query(`UPDATE warehouse_provider_profiles SET verification_status = 'APPROVED' WHERE user_id = $1`, [vr.user_id]);
        await tx.query(`UPDATE machinery_provider_profiles SET verification_status = 'APPROVED' WHERE user_id = $1`, [vr.user_id]);
      } else {
        await tx.query(
          `UPDATE users SET verification_status = $1, updated_at = NOW() WHERE id = $2`,
          [input.status, vr.user_id],
        );
      }
      await emitNotification(tx, {
        userId: vr.user_id,
        type: 'VERIFICATION_UPDATED',
        titleKey: 'notif.verification_updated.title',
        bodyKey: 'notif.verification_updated.body',
        params: { status: input.status, notes: input.reviewNotes || '' },
        linkPath: '/profile',
        dedupeKey: `ver-${requestId}-${input.status}`,
      });
      await this.audit.log(
        {
          actorId: admin.id,
          action: `VERIFICATION_${input.status}`,
          targetType: 'VERIFICATION',
          targetId: requestId,
          reason: input.reviewNotes || input.status,
          metadata: { userId: vr.user_id, targetLevel: vr.target_level },
        },
        tx,
      );
    });

    return { id: requestId, status: input.status };
  }

  async createApprovalRequest(
    admin: AuthUser,
    input: { actionType: string; targetType: string; targetId: string; reason: string },
  ) {
    if (!input.actionType?.trim() || !input.targetType?.trim() || !input.targetId?.trim() || !input.reason?.trim()) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Action type, target, and reason are required', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query(
      `INSERT INTO admin_approval_requests (requested_by, action_type, target_type, target_id, reason)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [admin.id, input.actionType.trim(), input.targetType.trim(), input.targetId.trim(), input.reason.trim()],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'APPROVAL_REQUEST_CREATED',
      targetType: input.targetType.trim(),
      targetId: input.targetId.trim(),
      reason: input.reason.trim(),
    });
    return res.rows[0];
  }

  async listApprovalRequests() {
    const res = await this.db.query(
      `SELECT a.*, u1.full_name AS requested_by_name, u2.full_name AS approved_by_name
       FROM admin_approval_requests a
       JOIN users u1 ON u1.id = a.requested_by
       LEFT JOIN users u2 ON u2.id = a.approved_by
       ORDER BY a.created_at DESC`,
    );
    return res.rows;
  }

  async decideApprovalRequest(
    admin: AuthUser,
    approvalId: string,
    input: { status: 'APPROVED' | 'REJECTED'; decisionNote?: string },
  ) {
    if (!['APPROVED', 'REJECTED'].includes(input.status)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Status must be APPROVED or REJECTED', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; requested_by: string; status: string }>(
      `SELECT id, requested_by, status FROM admin_approval_requests WHERE id = $1`,
      [approvalId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Approval request not found', HttpStatus.NOT_FOUND);
    }
    if (existing.rows[0].status !== 'PENDING') {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Approval request is already finalized', HttpStatus.BAD_REQUEST);
    }
    // Enforce separation of duties: requester cannot self-approve
    if (existing.rows[0].requested_by === admin.id) {
      throw new ApiDomainError('SEPARATION_OF_DUTIES_VIOLATION', 'Requester cannot approve or reject their own request', HttpStatus.FORBIDDEN);
    }

    const res = await this.db.query(
      `UPDATE admin_approval_requests
       SET status = $1, approved_by = $2, decision_note = $3, decided_at = NOW()
       WHERE id = $4 RETURNING *`,
      [input.status, admin.id, input.decisionNote || '', approvalId],
    );
    await this.audit.log({
      actorId: admin.id,
      action: `APPROVAL_REQUEST_${input.status}`,
      targetType: 'APPROVAL_REQUEST',
      targetId: approvalId,
      reason: input.decisionNote || input.status,
    });
    return res.rows[0];
  }

  async listAllPayments(filters: { status?: string; q?: string; dateFrom?: string; dateTo?: string } = {}) {
    const conds: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    if (filters.status && filters.status.trim()) {
      conds.push(`UPPER(p.status) = $${idx++}`);
      params.push(filters.status.trim().toUpperCase());
    }
    if (filters.q && filters.q.trim()) {
      conds.push(`(LOWER(ub.full_name) LIKE $${idx} OR LOWER(uf.full_name) LIKE $${idx} OR LOWER(COALESCE(p.provider_reference, '')) LIKE $${idx})`);
      params.push(`%${filters.q.trim().toLowerCase()}%`);
      idx++;
    }
    if (filters.dateFrom && filters.dateFrom.trim()) {
      conds.push(`p.created_at >= $${idx++}::timestamptz`);
      params.push(filters.dateFrom.trim());
    }
    if (filters.dateTo && filters.dateTo.trim()) {
      conds.push(`p.created_at <= ($${idx++}::date + INTERVAL '1 day')`);
      params.push(filters.dateTo.trim());
    }

    const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.db.query(
      `SELECT p.*, o.order_status, o.payment_status AS order_payment_status, o.total_amount AS order_total,
         ub.full_name AS buyer_name, uf.full_name AS farmer_name, u1.full_name AS submitted_by_name, u2.full_name AS verified_by_name,
         (
           o.order_status = 'DISPUTED'
           OR EXISTS (
             SELECT 1 FROM complaints c
             WHERE c.target_type = 'ORDER' AND c.target_id = o.id::text AND c.status IN ('OPEN', 'REVIEWING')
           )
           OR EXISTS (
             SELECT 1 FROM refund_requests r
             WHERE r.order_id = o.id AND r.status = 'REQUESTED'
           )
         ) AS has_dispute
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN users ub ON ub.id = o.buyer_id
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       JOIN users uf ON uf.id = fp.user_id
       LEFT JOIN users u1 ON u1.id = p.submitted_by
       LEFT JOIN users u2 ON u2.id = p.verified_by
       ${whereSql}
       ORDER BY p.created_at DESC LIMIT 200`,
      params,
    );
    return res.rows;
  }

  async listLogisticsOverview() {
    const [requests, bookings, disputes] = await Promise.all([
      this.db.query(
        `SELECT tr.*, da.order_id, da.arrangement_type, da.delivery_status AS arrangement_status
         FROM transport_requests tr
         JOIN delivery_arrangements da ON da.id = tr.delivery_arrangement_id
         ORDER BY tr.created_at DESC LIMIT 60`,
      ),
      this.db.query(
        `SELECT b.*, b.agreed_transport_fee AS agreed_fee_etb, u.full_name AS provider_name
         FROM order_transport_bookings b
         JOIN users u ON u.id = b.transport_provider_id
         ORDER BY b.created_at DESC LIMIT 60`,
      ),
      this.db.query(
        `SELECT dd.*, u.full_name AS raised_by_name
         FROM delivery_disputes dd
         JOIN users u ON u.id = dd.reported_by_user_id
         ORDER BY dd.created_at DESC LIMIT 60`,
      ),
    ]);
    return {
      transportRequests: requests.rows,
      transportBookings: bookings.rows,
      deliveryDisputes: disputes.rows,
    };
  }

  async getTechnicalHealth() {
    const [sessions, failedLogins24h, activeUsers, recentAudits] = await Promise.all([
      this.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM refresh_sessions WHERE revoked_at IS NULL AND expires_at > NOW()`,
      ),
      this.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM login_history WHERE success = FALSE AND created_at > NOW() - INTERVAL '24 hours'`,
      ),
      this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users WHERE account_status = 'ACTIVE'`),
      this.db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM audit_logs`),
    ]);
    return {
      dbMode: this.db.mode,
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      activeSessions: Number(sessions.rows[0]?.count ?? 0),
      failedLogins24h: Number(failedLogins24h.rows[0]?.count ?? 0),
      activeUsers: Number(activeUsers.rows[0]?.count ?? 0),
      totalAuditEntries: Number(recentAudits.rows[0]?.count ?? 0),
      enforcedMfa: process.env.ENFORCE_MFA === 'true',
      timestamp: new Date().toISOString(),
    };
  }

  async verifyBankAccount(admin: AuthUser, accountId: string, input: { status: 'VERIFIED' | 'REJECTED' }) {
    if (!['VERIFIED', 'REJECTED'].includes(input?.status)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Status must be VERIFIED or REJECTED', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query(
      `UPDATE bank_accounts SET verification_status = $1, verified_by = $2, verified_at = NOW(), updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [input.status, admin.id, accountId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Bank account not found', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      actorId: admin.id,
      action: `BANK_ACCOUNT_${input.status}`,
      targetType: 'BANK_ACCOUNT',
      targetId: accountId,
    });
    return res.rows[0];
  }

  async listAllLocations() {
    const res = await this.db.query(`SELECT * FROM administrative_locations ORDER BY level ASC, name_en ASC`);
    return res.rows;
  }

  async createLocation(admin: AuthUser, input: unknown) {
    const schema = z.object({
      level: z.enum(['REGION', 'ZONE', 'WOREDA', 'KEBELE']),
      parentId: z.string().uuid().optional().nullable(),
      code: z.string().trim().min(2).max(40),
      nameEn: z.string().trim().min(2).max(120),
      nameOm: z.string().trim().max(120).optional().default(''),
      nameAm: z.string().trim().max(120).optional().default(''),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid Ethiopian location fields required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const inserted = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (level, code) DO UPDATE SET name_en = EXCLUDED.name_en, name_om = EXCLUDED.name_om, name_am = EXCLUDED.name_am, is_active = TRUE
       RETURNING *`,
      [d.level, d.parentId || null, d.code.toUpperCase(), d.nameEn, d.nameOm || d.nameEn, d.nameAm || d.nameEn],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'LOCATION_UPSERTED',
      targetType: 'LOCATION',
      targetId: inserted.rows[0].id,
      reason: `${d.level}: ${d.nameEn}`,
    });
    return inserted.rows[0];
  }

  async toggleLocation(admin: AuthUser, locationId: string, isActive: boolean) {
    const res = await this.db.query(
      `UPDATE administrative_locations SET is_active = $1 WHERE id = $2 RETURNING *`,
      [Boolean(isActive), locationId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Location not found', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      actorId: admin.id,
      action: isActive ? 'LOCATION_ACTIVATED' : 'LOCATION_DEACTIVATED',
      targetType: 'LOCATION',
      targetId: locationId,
    });
    return res.rows[0];
  }

  async listAllRefunds() {
    const res = await this.db.query(
      `SELECT rr.*, o.total_amount AS order_total, o.order_status, o.payment_status AS order_payment_status,
              u.full_name AS requester_name
       FROM refund_requests rr
       JOIN orders o ON o.id = rr.order_id
       JOIN users u ON u.id = rr.requested_by
       ORDER BY rr.created_at DESC`,
    );
    return res.rows;
  }

  async reviewRefund(admin: AuthUser, refundId: string, input: { status: string; decisionNote?: string }) {
    if (!['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PROCESSED'].includes(input?.status || '')) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid refund status required', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; order_id: string; payment_id: string | null }>(
      `SELECT id, order_id, payment_id FROM refund_requests WHERE id = $1`,
      [refundId],
    );
    if (existing.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Refund request not found', HttpStatus.NOT_FOUND);
    const updated = await this.db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE refund_requests SET status = $1, decision_note = $2, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW()
         WHERE id = $4 RETURNING *`,
        [input.status, input.decisionNote || '', admin.id, refundId],
      );
      if (input.status === 'PROCESSED') {
        await tx.query(`UPDATE orders SET payment_status = 'REFUNDED', updated_at = NOW() WHERE id = $1`, [existing.rows[0].order_id]);
        if (existing.rows[0].payment_id) {
          await tx.query(`UPDATE payments SET status = 'REFUNDED' WHERE id = $1`, [existing.rows[0].payment_id]);
        }
      }
      await this.audit.log({
        actorId: admin.id,
        action: `REFUND_${input.status}`,
        targetType: 'REFUND_REQUEST',
        targetId: refundId,
        reason: input.decisionNote || input.status,
      }, tx);
      const refRow = r.rows[0] as { requested_by?: string; amount?: string };
      if (refRow.requested_by) {
        await emitNotification(tx, {
          userId: refRow.requested_by,
          type: 'REFUND_UPDATED',
          titleKey: 'notif.refund_updated.title',
          bodyKey: 'notif.refund_updated.body',
          params: { status: input.status, amount: refRow.amount || '' },
          linkPath: '/orders',
          dedupeKey: `ref-st-${refundId}-${input.status}`,
        });
      }
      return r.rows[0];
    });
    return updated;
  }

  async listAllFeedback() {
    const res = await this.db.query(
      `SELECT f.*, COALESCE(u.full_name, 'Guest') AS user_name
       FROM feedback_entries f
       LEFT JOIN users u ON u.id = f.user_id
       ORDER BY f.created_at DESC LIMIT 80`,
    );
    return res.rows;
  }

  async respondFeedback(admin: AuthUser, feedbackId: string, input: { status?: string; staffResponse?: string }) {
    const status = input?.status && ['NEW', 'REVIEWED', 'ARCHIVED'].includes(input.status) ? input.status : 'REVIEWED';
    const res = await this.db.query(
      `UPDATE feedback_entries SET status = $1, staff_response = $2, responded_by = $3, updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [status, input?.staffResponse || '', admin.id, feedbackId],
    );
    if (res.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Feedback item not found', HttpStatus.NOT_FOUND);
    const fb = res.rows[0] as { user_id?: string | null; subject?: string };
    if (fb.user_id) {
      await emitNotification(this.db, {
        userId: fb.user_id,
        type: 'FEEDBACK_REVIEWED',
        titleKey: 'notif.feedback_reviewed.title',
        bodyKey: 'notif.feedback_reviewed.body',
        params: { subject: fb.subject || '', status },
        linkPath: '/complaints',
        dedupeKey: `fb-rev-${feedbackId}-${status}`,
      });
    }
    return res.rows[0];
  }

  async getOfficerWorkQueue(admin: AuthUser) {
    const isSuper = isSuperAdminUser(admin);
    const perms = new Set(admin.permissions ?? []);
    const allow = (p: string) => isSuper || perms.has(p);

    const tasks: { queueType: string; id: string; title: string; subtitle: string; status: string; targetTab: string; createdAt: string }[] = [];

    if (allow('verification.review') || allow('user.manage') || allow('consultant.verify')) {
      const vr = await this.db.query<{ id: string; request_type: string; full_name: string; status: string; created_at: string }>(
        `SELECT vr.id, vr.request_type, u.full_name, vr.status, vr.created_at
         FROM verification_requests vr JOIN users u ON u.id = vr.user_id
         WHERE vr.status IN ('PENDING', 'SUBMITTED', 'UNDER_REVIEW')
         ORDER BY vr.created_at DESC LIMIT 10`,
      );
      vr.rows.forEach((r) => tasks.push({ queueType: 'VERIFICATION', id: r.id, title: r.full_name, subtitle: r.request_type, status: r.status, targetTab: 'verification', createdAt: r.created_at }));
    }

    if (allow('finance.reconcile') || allow('finance.view')) {
      const pr = await this.db.query<{ id: string; amount: string; provider: string; status: string; created_at: string }>(
        `SELECT id, amount, provider, status, created_at FROM payments WHERE status IN ('PENDING', 'UNDER_REVIEW', 'MORE_INFO_REQUIRED') ORDER BY created_at DESC LIMIT 10`,
      );
      pr.rows.forEach((r) => tasks.push({ queueType: 'PAYMENT', id: r.id, title: `ETB ${r.amount}`, subtitle: r.provider, status: r.status, targetTab: 'payments', createdAt: r.created_at }));

      const rr = await this.db.query<{ id: string; amount: string; reason: string; status: string; created_at: string }>(
        `SELECT id, amount, reason, status, created_at FROM refund_requests WHERE status IN ('REQUESTED', 'UNDER_REVIEW') ORDER BY created_at DESC LIMIT 10`,
      );
      rr.rows.forEach((r) => tasks.push({ queueType: 'REFUND', id: r.id, title: `Refund ETB ${r.amount}`, subtitle: r.reason, status: r.status, targetTab: 'payments', createdAt: r.created_at }));
    }

    if (allow('application.review')) {
      const ar = await this.db.query<{ id: string; full_name: string; application_ref: string | null; status: string; created_at: string }>(
        `SELECT id, full_name, application_ref, status, created_at FROM job_applications WHERE status IN ('SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED') ORDER BY created_at DESC LIMIT 10`,
      );
      ar.rows.forEach((r) => tasks.push({ queueType: 'APPLICATION', id: r.id, title: r.full_name, subtitle: r.application_ref || 'Application', status: r.status, targetTab: 'applications', createdAt: r.created_at }));
    }

    if (allow('complaint.manage') || allow('support.manage') || allow('listing.moderate')) {
      const cr = await this.db.query<{ id: string; reference_code: string | null; reason: string; status: string; created_at: string }>(
        `SELECT id, reference_code, reason, status, created_at FROM complaints WHERE status IN ('OPEN', 'REVIEWING') OR appeal_status = 'SUBMITTED' ORDER BY created_at DESC LIMIT 10`,
      );
      cr.rows.forEach((r) => tasks.push({ queueType: 'COMPLAINT', id: r.id, title: r.reference_code || 'Complaint', subtitle: r.reason, status: r.status, targetTab: 'complaints', createdAt: r.created_at }));
    }

    if (allow('ads.manage') || allow('cms.manage') || allow('content.manage')) {
      const adr = await this.db.query<{ id: string; title: string; advertiser_name: string; status: string; created_at: string }>(
        `SELECT id, title, advertiser_name, status, created_at FROM advertisements WHERE status = 'PENDING_APPROVAL' ORDER BY created_at DESC LIMIT 10`,
      );
      adr.rows.forEach((r) => tasks.push({ queueType: 'ADVERTISEMENT', id: r.id, title: r.title, subtitle: r.advertiser_name, status: r.status, targetTab: 'ads', createdAt: r.created_at }));
    }

    if (allow('feedback.manage') || allow('support.manage')) {
      const fbr = await this.db.query<{ id: string; subject: string; category: string; status: string; created_at: string }>(
        `SELECT id, subject, category, status, created_at FROM feedback_entries WHERE status = 'NEW' ORDER BY created_at DESC LIMIT 10`,
      );
      fbr.rows.forEach((r) => tasks.push({ queueType: 'FEEDBACK', id: r.id, title: r.subject, subtitle: r.category, status: r.status, targetTab: 'feedback', createdAt: r.created_at }));
    }

    tasks.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return {
      totalPending: tasks.length,
      items: tasks.slice(0, 35),
    };
  }

  async getReportsSummary(admin: AuthUser) {
    const isSuper = isSuperAdminUser(admin);
    const perms = new Set(admin.permissions ?? []);
    const allow = (p: string) => isSuper || perms.has(p);

    const [
      usersByStatus,
      ordersByStatus,
      paymentsSummary,
      complaintsByStatus,
      vacanciesSummary,
      adsSummary,
      farmsCount,
      qaCount,
    ] = await Promise.all([
      allow('user.manage') || allow('verification.review')
        ? this.db.query(`SELECT account_status AS label, COUNT(*)::int AS count FROM users GROUP BY account_status ORDER BY count DESC`)
        : Promise.resolve({ rows: [] }),
      allow('finance.view') || allow('listing.moderate')
        ? this.db.query(`SELECT order_status AS label, COUNT(*)::int AS count, COALESCE(SUM(total_amount),0)::text AS amount_etb FROM orders GROUP BY order_status ORDER BY count DESC`)
        : Promise.resolve({ rows: [] }),
      allow('finance.view') || allow('finance.reconcile')
        ? this.db.query(`SELECT status AS label, COUNT(*)::int AS count, COALESCE(SUM(amount),0)::text AS amount_etb FROM payments GROUP BY status ORDER BY count DESC`)
        : Promise.resolve({ rows: [] }),
      allow('complaint.manage') || allow('support.manage')
        ? this.db.query(`SELECT status AS label, COUNT(*)::int AS count FROM complaints GROUP BY status ORDER BY count DESC`)
        : Promise.resolve({ rows: [] }),
      allow('vacancy.manage') || allow('application.review')
        ? this.db.query(`SELECT status AS label, COUNT(*)::int AS count FROM job_applications GROUP BY status ORDER BY count DESC`)
        : Promise.resolve({ rows: [] }),
      allow('ads.manage') || allow('cms.manage')
        ? this.db.query(`SELECT status AS label, COUNT(*)::int AS count, COALESCE(SUM(view_count),0)::int AS views, COALESCE(SUM(click_count),0)::int AS clicks FROM advertisements GROUP BY status`)
        : Promise.resolve({ rows: [] }),
      allow('regional.coordinate') || allow('reports.view') || isSuper
        ? this.db.query(`SELECT COUNT(*)::int AS farms_total, (SELECT COUNT(*)::int FROM consultations) AS consultations_total FROM farms WHERE is_archived = FALSE`)
        : Promise.resolve({ rows: [{ farms_total: 0, consultations_total: 0 }] }),
      allow('content.manage') || allow('reports.view') || isSuper
        ? this.db.query(`SELECT COUNT(*)::int AS questions_total, (SELECT COUNT(*)::int FROM public_answers) AS answers_total FROM public_questions`)
        : Promise.resolve({ rows: [{ questions_total: 0, answers_total: 0 }] }),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      usersByStatus: usersByStatus.rows,
      ordersByStatus: ordersByStatus.rows,
      paymentsSummary: paymentsSummary.rows,
      complaintsByStatus: complaintsByStatus.rows,
      applicationsByStatus: vacanciesSummary.rows,
      adsSummary: adsSummary.rows,
      activityTotals: { ...farmsCount.rows[0], ...qaCount.rows[0] },
    };
  }

  private toCsv(headers: string[], rows: Record<string, unknown>[]): string {
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
  }

  async exportReportCsv(admin: AuthUser, section: string): Promise<{ filename: string; csv: string }> {
    const key = (section || 'orders').toLowerCase();
    const isSuper = isSuperAdminUser(admin);
    const perms = new Set(admin.permissions ?? []);
    const requirePerm = (p: string) => {
      if (!isSuper && !perms.has(p) && !perms.has('reports.view')) {
        throw new ApiDomainError('FORBIDDEN', `Missing permission to export ${key}`, HttpStatus.FORBIDDEN);
      }
    };

    if (key === 'users') {
      requirePerm('user.manage');
      const r = await this.db.query(`SELECT id, full_name, email, phone_number, account_status, verification_status, verification_level, created_at FROM users ORDER BY created_at DESC LIMIT 500`);
      return { filename: 'ethioagri-users-report.csv', csv: this.toCsv(['id', 'full_name', 'email', 'phone_number', 'account_status', 'verification_status', 'verification_level', 'created_at'], r.rows) };
    }
    if (key === 'payments') {
      requirePerm('finance.view');
      const r = await this.db.query(`SELECT id, order_id, amount, currency, provider, provider_reference, status, created_at FROM payments ORDER BY created_at DESC LIMIT 500`);
      return { filename: 'ethioagri-payments-report.csv', csv: this.toCsv(['id', 'order_id', 'amount', 'currency', 'provider', 'provider_reference', 'status', 'created_at'], r.rows) };
    }
    if (key === 'complaints') {
      requirePerm('complaint.manage');
      const r = await this.db.query(`SELECT id, reference_code, target_type, reason, status, appeal_status, created_at FROM complaints ORDER BY created_at DESC LIMIT 500`);
      return { filename: 'ethioagri-complaints-report.csv', csv: this.toCsv(['id', 'reference_code', 'target_type', 'reason', 'status', 'appeal_status', 'created_at'], r.rows) };
    }
    if (key === 'applications') {
      requirePerm('application.review');
      const r = await this.db.query(`SELECT id, application_ref, full_name, email, phone_number, education, experience_years, status, created_at FROM job_applications ORDER BY created_at DESC LIMIT 500`);
      return { filename: 'ethioagri-recruitment-report.csv', csv: this.toCsv(['id', 'application_ref', 'full_name', 'email', 'phone_number', 'education', 'experience_years', 'status', 'created_at'], r.rows) };
    }
    if (key === 'ads') {
      requirePerm('ads.manage');
      const r = await this.db.query(`SELECT id, title, advertiser_name, category, status, view_count, click_count, start_at, expires_at FROM advertisements ORDER BY created_at DESC LIMIT 500`);
      return { filename: 'ethioagri-ads-report.csv', csv: this.toCsv(['id', 'title', 'advertiser_name', 'category', 'status', 'view_count', 'click_count', 'start_at', 'expires_at'], r.rows) };
    }
    // Default orders report
    requirePerm('finance.view');
    const r = await this.db.query(`SELECT id, buyer_id, total_amount, currency, order_status, payment_status, delivery_location, created_at FROM orders ORDER BY created_at DESC LIMIT 500`);
    return { filename: 'ethioagri-orders-report.csv', csv: this.toCsv(['id', 'buyer_id', 'total_amount', 'currency', 'order_status', 'payment_status', 'delivery_location', 'created_at'], r.rows) };
  }
}
