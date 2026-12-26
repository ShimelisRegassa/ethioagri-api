import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { DbService } from '../database/db.service';

const AddMemberSchema = z.object({
  memberName: z.string().trim().min(2).max(120),
  phoneNumber: z.string().trim().max(24).default(''),
  woreda: z.string().trim().max(80).default(''),
  farmSizeHectares: z.coerce.number().positive().max(10000).default(1.5),
  primaryCrop: z.string().trim().min(2).max(40).default('TEFF'),
});

const AddAggregationSchema = z.object({
  cropCode: z.string().trim().min(2).max(40),
  totalQuintals: z.coerce.number().positive().max(100000),
  targetPriceEtb: z.coerce.number().positive().max(1000000),
  collectionLocation: z.string().trim().min(2).max(160),
  status: z.enum(['COLLECTING', 'READY_FOR_BULK_SALE']).default('READY_FOR_BULK_SALE'),
});

@Injectable()
export class CooperativesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async listPublicCooperatives() {
    const [coops, lots] = await Promise.all([
      this.db.query(
        `SELECT cp.id, cp.cooperative_name, cp.location, cp.representative_name, cp.verification_status,
           (SELECT COUNT(*)::int FROM cooperative_members cm WHERE cm.cooperative_id = cp.id AND cm.membership_status = 'ACTIVE') AS member_count
         FROM cooperative_profiles cp
         ORDER BY cp.created_at DESC`,
      ),
      this.db.query(
        `SELECT ca.*, cp.cooperative_name, cp.location AS cooperative_location
         FROM cooperative_aggregations ca
         JOIN cooperative_profiles cp ON cp.id = ca.cooperative_id
         WHERE ca.status IN ('COLLECTING', 'READY_FOR_BULK_SALE')
         ORDER BY ca.created_at DESC`,
      ),
    ]);
    return { cooperatives: coops.rows, bulkLots: lots.rows };
  }

  private async ensureCoopForUser(user: AuthUser) {
    const existing = await this.db.query<{ id: string }>(
      `SELECT id FROM cooperative_profiles WHERE user_id = $1`,
      [user.id],
    );
    if (existing.rowCount > 0) return existing.rows[0].id;
    if (isSuperAdminUser(user) && !user.roles.includes('COOPERATIVE_MANAGER')) {
      throw new ApiDomainError('FORBIDDEN', 'Only cooperative manager accounts maintain a cooperative workspace profile', HttpStatus.FORBIDDEN);
    }
    const created = await this.db.query<{ id: string }>(
      `INSERT INTO cooperative_profiles (user_id, cooperative_name, location, representative_name, verification_status)
       VALUES ($1, $2, 'Oromia', $2, 'PENDING') RETURNING id`,
      [user.id, `${user.fullName} Cooperative`],
    );
    return created.rows[0].id;
  }

  async getMyCooperative(user: AuthUser) {
    const coopId = await this.ensureCoopForUser(user);
    const [profile, members, lots] = await Promise.all([
      this.db.query(`SELECT * FROM cooperative_profiles WHERE id = $1`, [coopId]),
      this.db.query(`SELECT * FROM cooperative_members WHERE cooperative_id = $1 ORDER BY joined_at DESC`, [coopId]),
      this.db.query(`SELECT * FROM cooperative_aggregations WHERE cooperative_id = $1 ORDER BY created_at DESC`, [coopId]),
    ]);
    return {
      profile: profile.rows[0] ?? null,
      members: members.rows,
      aggregations: lots.rows,
    };
  }

  async updateMyCooperative(user: AuthUser, input: unknown) {
    const coopId = await this.ensureCoopForUser(user);
    const body = (input || {}) as { cooperativeName?: string; location?: string; representativeName?: string; registrationNumber?: string };
    const updated = await this.db.query(
      `UPDATE cooperative_profiles
       SET cooperative_name = COALESCE(NULLIF($1, ''), cooperative_name),
           location = COALESCE(NULLIF($2, ''), location),
           representative_name = COALESCE(NULLIF($3, ''), representative_name),
           registration_number = COALESCE($4, registration_number)
       WHERE id = $5 RETURNING *`,
      [body.cooperativeName?.trim() || '', body.location?.trim() || '', body.representativeName?.trim() || '', body.registrationNumber?.trim() ?? null, coopId],
    );
    return updated.rows[0];
  }

  async updateMember(user: AuthUser, memberId: string, input: unknown) {
    const coopId = await this.ensureCoopForUser(user);
    const cur = await this.db.query<{
      member_name: string;
      phone_number: string;
      woreda: string;
      farm_size_hectares: string;
      primary_crop: string;
      membership_status: string;
    }>(`SELECT * FROM cooperative_members WHERE id = $1 AND cooperative_id = $2`, [memberId, coopId]);
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Cooperative member not found', HttpStatus.NOT_FOUND);
    const c = cur.rows[0];
    const body = (input || {}) as {
      memberName?: string;
      phoneNumber?: string;
      woreda?: string;
      farmSizeHectares?: number;
      primaryCrop?: string;
      membershipStatus?: 'ACTIVE' | 'INACTIVE' | 'PENDING' | 'SUSPENDED';
    };
    const nextStatus =
      body.membershipStatus && ['ACTIVE', 'INACTIVE', 'PENDING', 'SUSPENDED'].includes(body.membershipStatus)
        ? body.membershipStatus
        : c.membership_status;
    const updated = await this.db.query(
      `UPDATE cooperative_members
       SET member_name = $1, phone_number = $2, woreda = $3,
           farm_size_hectares = $4, primary_crop = $5, membership_status = $6
       WHERE id = $7 AND cooperative_id = $8 RETURNING *`,
      [
        body.memberName?.trim() || c.member_name,
        body.phoneNumber !== undefined ? body.phoneNumber.trim() : c.phone_number,
        body.woreda !== undefined ? body.woreda.trim() : c.woreda,
        body.farmSizeHectares && Number(body.farmSizeHectares) > 0 ? Number(body.farmSizeHectares).toFixed(2) : c.farm_size_hectares,
        body.primaryCrop !== undefined ? body.primaryCrop.trim().toUpperCase() : c.primary_crop,
        nextStatus,
        memberId,
        coopId,
      ],
    );
    return updated.rows[0];
  }

  async deleteMember(user: AuthUser, memberId: string) {
    const coopId = await this.ensureCoopForUser(user);
    const del = await this.db.query(
      `DELETE FROM cooperative_members WHERE id = $1 AND cooperative_id = $2 RETURNING id`,
      [memberId, coopId],
    );
    if (del.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Cooperative member not found', HttpStatus.NOT_FOUND);
    return { deleted: true, id: memberId };
  }

  async updateAggregation(user: AuthUser, lotId: string, input: unknown) {
    const coopId = await this.ensureCoopForUser(user);
    const cur = await this.db.query<{
      crop_code: string;
      total_quintals: string;
      target_price_etb: string;
      collection_location: string;
      status: string;
    }>(`SELECT * FROM cooperative_aggregations WHERE id = $1 AND cooperative_id = $2`, [lotId, coopId]);
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Bulk aggregation lot not found', HttpStatus.NOT_FOUND);
    const c = cur.rows[0];
    const body = (input || {}) as {
      cropCode?: string;
      totalQuintals?: number;
      targetPriceEtb?: number;
      collectionLocation?: string;
      status?: 'COLLECTING' | 'READY_FOR_BULK_SALE' | 'SOLD' | 'CLOSED' | 'CANCELLED';
    };
    const nextStatus =
      body.status && ['COLLECTING', 'READY_FOR_BULK_SALE', 'SOLD', 'CLOSED', 'CANCELLED'].includes(body.status)
        ? body.status
        : c.status;
    const updated = await this.db.query(
      `UPDATE cooperative_aggregations
       SET crop_code = $1, total_quintals = $2, target_price_etb = $3, collection_location = $4, status = $5
       WHERE id = $6 AND cooperative_id = $7 RETURNING *`,
      [
        body.cropCode?.trim().toUpperCase() || c.crop_code,
        body.totalQuintals && Number(body.totalQuintals) > 0 ? Number(body.totalQuintals).toFixed(2) : c.total_quintals,
        body.targetPriceEtb && Number(body.targetPriceEtb) > 0 ? Number(body.targetPriceEtb).toFixed(2) : c.target_price_etb,
        body.collectionLocation?.trim() || c.collection_location,
        nextStatus,
        lotId,
        coopId,
      ],
    );
    return updated.rows[0];
  }

  async deleteAggregation(user: AuthUser, lotId: string) {
    const coopId = await this.ensureCoopForUser(user);
    const del = await this.db.query(
      `DELETE FROM cooperative_aggregations WHERE id = $1 AND cooperative_id = $2 RETURNING id`,
      [lotId, coopId],
    );
    if (del.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Bulk aggregation lot not found', HttpStatus.NOT_FOUND);
    return { deleted: true, id: lotId };
  }

  async addMember(user: AuthUser, input: unknown) {
    const parsed = AddMemberSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid cooperative member details', HttpStatus.BAD_REQUEST);
    }
    const coopId = await this.ensureCoopForUser(user);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO cooperative_members (cooperative_id, member_name, phone_number, woreda, farm_size_hectares, primary_crop)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [coopId, d.memberName, d.phoneNumber, d.woreda, d.farmSizeHectares.toFixed(2), d.primaryCrop.toUpperCase()],
    );
    await this.audit.log({
      actorId: user.id,
      action: 'COOP_MEMBER_ADDED',
      targetType: 'COOPERATIVE',
      targetId: coopId,
      reason: d.memberName,
    });
    return res.rows[0];
  }

  async createAggregation(user: AuthUser, input: unknown) {
    const parsed = AddAggregationSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid bulk aggregation payload', HttpStatus.BAD_REQUEST);
    }
    const coopId = await this.ensureCoopForUser(user);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO cooperative_aggregations (cooperative_id, crop_code, total_quintals, target_price_etb, collection_location, status)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        coopId,
        d.cropCode.toUpperCase(),
        d.totalQuintals.toFixed(2),
        d.targetPriceEtb.toFixed(2),
        d.collectionLocation,
        d.status,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      action: 'COOP_AGGREGATION_CREATED',
      targetType: 'COOPERATIVE',
      targetId: coopId,
      reason: `${d.cropCode.toUpperCase()} (${d.totalQuintals} q)`,
    });
    return res.rows[0];
  }
}
