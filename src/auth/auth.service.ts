import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { ApiDomainError } from '../common/api-response';
import { emitAdminNotification, emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';
import { ADMIN_ROLES, AuthUser, expandRoleAliases, PUBLIC_REGISTER_ROLES, RoleName, SupportedLang } from './auth.types';

const RegisterSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  username: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username may contain letters, numbers, and underscores only')
    .optional()
    .or(z.literal('')),
  email: z.string().trim().email().optional().or(z.literal('')),
  phoneNumber: z.string().trim().min(9).max(20).optional().or(z.literal('')),
  password: z
    .string()
    .min(8)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  role: z.string().trim().min(2).max(60),
  preferredLanguage: z.enum(['en', 'om', 'am']).optional().default('en'),
  region: z.string().trim().max(80).optional().default('Oromia'),
  zone: z.string().trim().max(80).optional().default(''),
  woreda: z.string().trim().max(80).optional().default(''),
  kebele: z.string().trim().max(80).optional().default(''),
  buyerCategory: z
    .enum(['INDIVIDUAL', 'RETAILER', 'WHOLESALER', 'PROCESSOR', 'GRAIN_TRADER', 'EXPORTER', 'INSTITUTIONAL', 'COOPERATIVE'])
    .optional()
    .default('INDIVIDUAL'),
  businessName: z.string().trim().max(120).optional(),
  registrationNumber: z.string().trim().max(80).optional(),
  avatarUrl: z.string().trim().max(400).optional().nullable(),
  acceptedTerms: z.boolean().optional().default(true),
});

const LoginSchema = z.object({
  identifier: z.string().trim().min(3),
  password: z.string().min(1),
  mfaCode: z.string().trim().optional(),
});

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function normalizePhone(phone?: string): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[\s-]/g, '');
  if (!cleaned) return null;
  if (/^0[79]\d{8}$/.test(cleaned)) {
    return `+251${cleaned.slice(1)}`;
  }
  return cleaned;
}

export function isValidEthiopianPhone(normalizedPhone?: string | null): boolean {
  return Boolean(normalizedPhone && /^\+251[79]\d{8}$/.test(normalizedPhone));
}

@Injectable()
export class AuthService {
  private readonly jwtSecret = process.env.JWT_SECRET || 'dev-only-jwt-secret-replace-in-prod';
  private readonly refreshSecret =
    process.env.JWT_REFRESH_SECRET || 'dev-only-refresh-secret-replace-in-prod';
  private readonly accessTtlMin = Number(process.env.ACCESS_TOKEN_TTL_MINUTES || 60);
  private readonly refreshTtlDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS || 7);

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    if (process.env.NODE_ENV === 'production') {
      const isWeakSecret = (val?: string) =>
        !val || val.startsWith('dev-only-') || val.startsWith('change-me-in-production-') || val.length < 24;
      if (isWeakSecret(process.env.JWT_SECRET) || isWeakSecret(process.env.JWT_REFRESH_SECRET)) {
        throw new Error('FATAL: Production deployment requires strong JWT_SECRET and JWT_REFRESH_SECRET');
      }
    }
  }

  async register(input: unknown) {
    const parsed = RegisterSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid registration fields',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    const data = parsed.data;
    if (!data.acceptedTerms) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Agreement to terms and privacy notice is required', HttpStatus.BAD_REQUEST);
    }

    const requestedRole = data.role.toUpperCase() as RoleName;
    // Section 4.1 & 9.1: Only public account types may self-register.
    // Consultants, experts, staff, and administrators cannot self-register.
    if (!PUBLIC_REGISTER_ROLES.includes(requestedRole)) {
      throw new ApiDomainError(
        'FORBIDDEN_ROLE',
        'Self-registration is restricted to public agricultural accounts; staff and consultants must apply via Careers.',
        HttpStatus.FORBIDDEN,
      );
    }

    const email = data.email ? data.email.toLowerCase() : null;
    const username = data.username ? data.username.toLowerCase() : null;
    const phone = normalizePhone(data.phoneNumber);

    if (data.phoneNumber && data.phoneNumber.trim() && !isValidEthiopianPhone(phone)) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Only valid Ethiopian phone numbers (+2519..., +2517..., 09..., or 07...) are allowed.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'phoneNumber', issue: 'Invalid Ethiopian phone number format' }],
      );
    }

    if (!email && !phone) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Email or phone number is required', HttpStatus.BAD_REQUEST, [
        { field: 'email', issue: 'Provide an email or phone number' },
      ]);
    }

    if (username) {
      const existingUsername = await this.db.query(`SELECT id FROM users WHERE LOWER(username) = $1`, [username]);
      if (existingUsername.rowCount > 0) {
        throw new ApiDomainError('DUPLICATE_ACCOUNT', 'Username is already taken', HttpStatus.CONFLICT);
      }
    }
    if (email) {
      const existingEmail = await this.db.query(`SELECT id FROM users WHERE LOWER(email) = $1`, [email]);
      if (existingEmail.rowCount > 0) {
        throw new ApiDomainError('DUPLICATE_ACCOUNT', 'Account already exists with this email', HttpStatus.CONFLICT);
      }
    }
    if (phone) {
      const existingPhone = await this.db.query(`SELECT id FROM users WHERE phone_number = $1`, [phone]);
      if (existingPhone.rowCount > 0) {
        throw new ApiDomainError('DUPLICATE_ACCOUNT', 'Account already exists with this phone', HttpStatus.CONFLICT);
      }
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    const devPhoneOtp = phone ? String(crypto.randomInt(100000, 999999)) : null;

    const userId = await this.db.transaction(async (tx) => {
      const userRes = await tx.query<{ id: string }>(
        `INSERT INTO users (full_name, username, email, phone_number, password_hash, preferred_language, account_status, is_verified, active_role, verification_level, verification_status, avatar_url)
         VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', FALSE, $7, 1, 'NOT_SUBMITTED', $8)
         RETURNING id`,
        [data.fullName, username, email, phone, passwordHash, data.preferredLanguage, requestedRole, data.avatarUrl ?? null],
      );
      const id = userRes.rows[0].id;

      const roleRes = await tx.query<{ id: string }>(`SELECT id FROM roles WHERE name = $1`, [requestedRole]);
      if (roleRes.rowCount === 0) {
        throw new ApiDomainError('ROLE_NOT_FOUND', 'Selected role does not exist', HttpStatus.BAD_REQUEST);
      }
      await tx.query(`INSERT INTO user_roles (user_id, role_id, status) VALUES ($1, $2, 'ACTIVE')`, [
        id,
        roleRes.rows[0].id,
      ]);
      await tx.query(`INSERT INTO notification_preferences (user_id) VALUES ($1)`, [id]);

      const fullLocation = [data.region || 'Oromia', data.zone, data.woreda, data.kebele]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' / ');

      if (requestedRole === 'FARMER') {
        await tx.query(
          `INSERT INTO farmer_profiles (user_id, region, zone, woreda, kebele) VALUES ($1, $2, $3, $4, $5)`,
          [id, data.region || 'Oromia', data.zone || '', data.woreda || '', data.kebele || ''],
        );
      } else if (requestedRole === 'BUYER') {
        await tx.query(
          `INSERT INTO buyer_profiles (user_id, buyer_category, business_name, location) VALUES ($1, $2, $3, $4)`,
          [id, data.buyerCategory, data.businessName || data.fullName, fullLocation],
        );
      } else if (requestedRole === 'INPUT_SUPPLIER') {
        await tx.query(
          `INSERT INTO suppliers (user_id, business_name, location, verification_status) VALUES ($1, $2, $3, 'PENDING')`,
          [id, data.businessName || data.fullName, fullLocation],
        );
      } else if (requestedRole === 'COOPERATIVE_MANAGER') {
        await tx.query(
          `INSERT INTO cooperative_profiles (user_id, cooperative_name, registration_number, location, representative_name)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, data.businessName || data.fullName, data.registrationNumber || '', fullLocation, data.fullName],
        );
      } else if (requestedRole === 'TRANSPORT_PROVIDER') {
        await tx.query(
          `INSERT INTO transport_provider_profiles (user_id, business_name, service_regions) VALUES ($1, $2, $3)`,
          [id, data.businessName || data.fullName, fullLocation],
        );
      } else if (requestedRole === 'WAREHOUSE_PROVIDER') {
        await tx.query(
          `INSERT INTO warehouse_provider_profiles (user_id, facility_name, location) VALUES ($1, $2, $3)`,
          [id, data.businessName || data.fullName, fullLocation],
        );
      } else if (requestedRole === 'MACHINERY_PROVIDER') {
        await tx.query(
          `INSERT INTO machinery_provider_profiles (user_id, business_name, service_regions) VALUES ($1, $2, $3)`,
          [id, data.businessName || data.fullName, fullLocation],
        );
      }

      if (phone && devPhoneOtp) {
        await tx.query(
          `INSERT INTO phone_verifications (user_id, phone_number, code_hash, expires_at)
           VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes')`,
          [id, phone, hashToken(devPhoneOtp)],
        );
      }

      await emitNotification(tx, {
        userId: id,
        type: 'ACCOUNT_REGISTERED',
        titleKey: 'notif.account_registered.title',
        bodyKey: 'notif.account_registered.body',
        params: { role: requestedRole },
        linkPath: '/profile',
        dedupeKey: `reg-welcome-${id}`,
      });

      await this.audit.log(
        {
          actorId: id,
          action: 'USER_REGISTERED',
          targetType: 'USER',
          targetId: id,
          metadata: { role: requestedRole },
        },
        tx,
      );

      return id;
    });

    const user = await this.loadSafeUser(userId);
    const tokens = await this.issueSessionTokens(user);
    return {
      user,
      ...tokens,
      ...((process.env.NODE_ENV !== 'production' || process.env.ALLOW_INAPP_OTP_FALLBACK === 'true') && devPhoneOtp ? { devPhoneOtp } : {}),
    };
  }

  async verifyPhone(userId: string, code: string) {
    if (!code) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Verification code required', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query<{ id: string }>(
      `SELECT id FROM phone_verifications
       WHERE user_id = $1 AND code_hash = $2 AND verified_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [userId, hashToken(code.trim())],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('INVALID_TOKEN', 'Invalid or expired verification code', HttpStatus.BAD_REQUEST);
    }

    await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE phone_verifications SET verified_at = NOW() WHERE id = $1`, [res.rows[0].id]);
      await tx.query(
        `UPDATE users
         SET phone_verified_at = NOW(), is_verified = TRUE,
             verification_level = GREATEST(verification_level, 2),
             updated_at = NOW()
         WHERE id = $1`,
        [userId],
      );
      await this.audit.log(
        { actorId: userId, action: 'PHONE_VERIFIED', targetType: 'USER', targetId: userId },
        tx,
      );
    });

    return this.loadSafeUser(userId);
  }

  async login(input: unknown) {
    const parsed = LoginSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid login payload', HttpStatus.BAD_REQUEST);
    }

    const rawId = parsed.data.identifier.trim();
    const emailCandidate = rawId.toLowerCase();
    const phoneCandidate = normalizePhone(rawId);

    const res = await this.db.query<{
      id: string;
      password_hash: string;
      account_status: string;
      mfa_enabled: boolean;
      mfa_code_hash: string | null;
    }>(
      `SELECT id, password_hash, account_status, mfa_enabled, mfa_code_hash
       FROM users
       WHERE LOWER(email) = $1 OR phone_number = $2 OR LOWER(username) = $1
       LIMIT 1`,
      [emailCandidate, phoneCandidate ?? rawId],
    );

    if (res.rowCount === 0) {
      await this.db.query(
        `INSERT INTO login_history (user_id, identifier, success, failure_reason) VALUES (NULL, $1, FALSE, 'USER_NOT_FOUND')`,
        [rawId],
      );
      throw new ApiDomainError('INVALID_CREDENTIALS', 'Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    const row = res.rows[0];
    const valid = await bcrypt.compare(parsed.data.password, row.password_hash);
    if (!valid) {
      await this.db.query(
        `INSERT INTO login_history (user_id, identifier, success, failure_reason) VALUES ($1, $2, FALSE, 'BAD_PASSWORD')`,
        [row.id, rawId],
      );
      throw new ApiDomainError('INVALID_CREDENTIALS', 'Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    if (['SUSPENDED', 'LOCKED', 'CLOSED'].includes(row.account_status)) {
      await this.db.query(
        `INSERT INTO login_history (user_id, identifier, success, failure_reason) VALUES ($1, $2, FALSE, $3)`,
        [row.id, rawId, `STATUS_${row.account_status}`],
      );
      throw new ApiDomainError('ACCOUNT_SUSPENDED', 'Account has been suspended or closed', HttpStatus.FORBIDDEN);
    }

    const userRolesRes = await this.db.query<{ name: RoleName }>(
      `SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.status = 'ACTIVE'`,
      [row.id],
    );
    const hasPrivilegedAdminRole = userRolesRes.rows.some((r) => ADMIN_ROLES.includes(r.name));

    if ((row.mfa_enabled || hasPrivilegedAdminRole) && process.env.ENFORCE_MFA === 'true') {
      if (!parsed.data.mfaCode || !row.mfa_code_hash || hashToken(parsed.data.mfaCode) !== row.mfa_code_hash) {
        const challenge = String(crypto.randomInt(100000, 999999));
        await this.db.query(`UPDATE users SET mfa_code_hash = $1 WHERE id = $2`, [hashToken(challenge), row.id]);
        throw new ApiDomainError('MFA_REQUIRED', 'MFA verification code required', HttpStatus.UNAUTHORIZED, [
          { field: 'mfaCode', issue: (process.env.NODE_ENV !== 'production' || process.env.ALLOW_INAPP_OTP_FALLBACK === 'true') ? `devMfa:${challenge}` : 'Enter MFA code' },
        ]);
      }
    }

    await this.db.query(
      `INSERT INTO login_history (user_id, identifier, success) VALUES ($1, $2, TRUE)`,
      [row.id, rawId],
    );

    const user = await this.loadSafeUser(row.id);
    const tokens = await this.issueSessionTokens(user);
    return { user, ...tokens };
  }

  async enableMfa(userId: string) {
    const devCode = String(crypto.randomInt(100000, 999999));
    await this.db.query(`UPDATE users SET mfa_enabled = TRUE, mfa_code_hash = $1, updated_at = NOW() WHERE id = $2`, [
      hashToken(devCode),
      userId,
    ]);
    await this.audit.log({ actorId: userId, action: 'MFA_ENABLED', targetType: 'USER', targetId: userId });
    return { mfaEnabled: true, ...((process.env.NODE_ENV !== 'production' || process.env.ALLOW_INAPP_OTP_FALLBACK === 'true') ? { devMfaCode: devCode } : {}) };
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) {
      throw new ApiDomainError('UNAUTHORIZED', 'Refresh token missing', HttpStatus.UNAUTHORIZED);
    }

    let payload: { sub: string; sid: string };
    try {
      payload = jwt.verify(refreshToken, this.refreshSecret) as { sub: string; sid: string };
    } catch {
      throw new ApiDomainError('UNAUTHORIZED', 'Invalid or expired refresh token', HttpStatus.UNAUTHORIZED);
    }

    const tokenHash = hashToken(refreshToken);
    const sessionRes = await this.db.query<{ id: string; user_id: string }>(
      `SELECT id, user_id
       FROM refresh_sessions
       WHERE id = $1 AND token_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
      [payload.sid, tokenHash],
    );

    if (sessionRes.rowCount === 0) {
      throw new ApiDomainError('UNAUTHORIZED', 'Session revoked or expired', HttpStatus.UNAUTHORIZED);
    }

    await this.db.query(`UPDATE refresh_sessions SET revoked_at = NOW() WHERE id = $1`, [payload.sid]);
    const user = await this.loadSafeUser(payload.sub);
    if (['SUSPENDED', 'LOCKED', 'CLOSED'].includes(user.accountStatus)) {
      throw new ApiDomainError('ACCOUNT_SUSPENDED', 'Account suspended', HttpStatus.FORBIDDEN);
    }
    const tokens = await this.issueSessionTokens(user);
    return { user, ...tokens };
  }

  async logout(refreshToken?: string) {
    if (refreshToken) {
      const tokenHash = hashToken(refreshToken);
      await this.db.query(`UPDATE refresh_sessions SET revoked_at = NOW() WHERE token_hash = $1`, [tokenHash]);
    }
    return { loggedOut: true };
  }

  async logoutAllDevices(userId: string) {
    await this.db.query(`UPDATE refresh_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
    await this.audit.log({
      actorId: userId,
      action: 'ALL_SESSIONS_REVOKED',
      targetType: 'USER',
      targetId: userId,
    });
    return { loggedOutAll: true };
  }

  async getLoginActivity(userId: string) {
    const res = await this.db.query(
      `SELECT id, identifier, success, failure_reason, created_at
       FROM login_history
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 15`,
      [userId],
    );
    return res.rows;
  }

  async submitVerificationRequest(
    userId: string,
    input: { requestType?: string; targetLevel?: number; evidenceSummary?: string; documentRef?: string },
  ) {
    const summary = (input.evidenceSummary || '').trim();
    if (summary.length < 5) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Provide verification evidence summary', HttpStatus.BAD_REQUEST);
    }
    const targetLevel = Math.min(4, Math.max(2, Number(input.targetLevel || 3)));
    const reqType = (input.requestType || 'IDENTITY_OR_ORG').toUpperCase();

    const currentUser = await this.loadSafeUser(userId);
    if (targetLevel >= 3 && !currentUser.phoneVerified && currentUser.verificationLevel < 2) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Verify your Ethiopian phone number (Level 2) before applying for Level 3 verification.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (targetLevel === 4 && currentUser.verificationLevel < 3) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Complete Level 3 verification before applying for Level 4 verification.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const row = await this.db.transaction(async (tx) => {
      const inserted = await tx.query<{ id: string } & Record<string, unknown>>(
        `INSERT INTO verification_requests (user_id, request_type, target_level, evidence_summary, document_ref, status)
         VALUES ($1, $2, $3, $4, $5, 'SUBMITTED')
         RETURNING *`,
        [userId, reqType, targetLevel, summary, (input.documentRef || '').trim()],
      );
      await tx.query(`UPDATE users SET verification_status = 'SUBMITTED', updated_at = NOW() WHERE id = $1`, [userId]);
      await emitNotification(tx, {
        userId,
        type: 'VERIFICATION_SUBMITTED',
        titleKey: 'notif.verification_submitted.title',
        bodyKey: 'notif.verification_submitted.body',
        params: { level: targetLevel },
        linkPath: '/profile',
        dedupeKey: `ver-sub-${inserted.rows[0].id}`,
      });
      await emitAdminNotification(tx, {
        type: 'VERIFICATION_SUBMITTED',
        titleKey: 'notif.verification_submitted.title',
        bodyKey: 'notif.verification_submitted.body',
        params: { level: targetLevel },
        linkPath: '/admin?section=users',
        dedupeKey: `admin-ver-sub-${inserted.rows[0].id}`,
      });
      return inserted.rows[0];
    });
    return row;
  }

  async appealVerificationRequest(userId: string, requestId: string, reasonRaw: string) {
    const reason = (reasonRaw || '').trim();
    if (reason.length < 5) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Appeal reason must be at least 5 characters', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; user_id: string; status: string }>(
      `SELECT id, user_id, status FROM verification_requests WHERE id = $1`,
      [requestId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Verification request not found', HttpStatus.NOT_FOUND);
    }
    if (existing.rows[0].user_id !== userId) {
      throw new ApiDomainError('FORBIDDEN', 'Only request owner may appeal', HttpStatus.FORBIDDEN);
    }
    if (!['REJECTED', 'RESUBMISSION_REQUIRED', 'ADDITIONAL_INFORMATION_REQUIRED'].includes(existing.rows[0].status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Only rejected or flagged verification requests can be appealed', HttpStatus.BAD_REQUEST);
    }
    const updated = await this.db.transaction(async (tx) => {
      const res = await tx.query(
        `UPDATE verification_requests
         SET status = 'APPEALED', appeal_reason = $1, appealed_at = NOW()
         WHERE id = $2 RETURNING *`,
        [reason, requestId],
      );
      await tx.query(`UPDATE users SET verification_status = 'APPEALED', updated_at = NOW() WHERE id = $1`, [userId]);
      await emitNotification(tx, {
        userId,
        type: 'VERIFICATION_APPEALED',
        titleKey: 'notif.verification_updated.title',
        bodyKey: 'notif.verification_updated.body',
        params: { status: 'APPEALED' },
        linkPath: '/profile',
        dedupeKey: `ver-app-${requestId}`,
      });
      return res.rows[0];
    });
    return updated;
  }

  async getMyVerification(userId: string) {
    const user = await this.loadSafeUser(userId);
    const reqs = await this.db.query(
      `SELECT * FROM verification_requests WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId],
    );
    return {
      verificationLevel: user.verificationLevel,
      verificationStatus: user.verificationStatus,
      requests: reqs.rows,
    };
  }

  async forgotPassword(identifier: string) {
    const emailCandidate = identifier.trim().toLowerCase();
    const phoneCandidate = normalizePhone(identifier.trim());
    const userRes = await this.db.query<{ id: string }>(
      `SELECT id FROM users WHERE LOWER(email) = $1 OR phone_number = $2 LIMIT 1`,
      [emailCandidate, phoneCandidate ?? identifier.trim()],
    );

    if (userRes.rowCount === 0) {
      return { requested: true };
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await this.db.query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [userRes.rows[0].id, hashToken(rawToken), expiresAt.toISOString()],
    );

    return {
      requested: true,
      ...((process.env.NODE_ENV !== 'production' || process.env.ALLOW_INAPP_OTP_FALLBACK === 'true') ? { devResetToken: rawToken } : {}),
    };
  }

  async resetPassword(token: string, newPassword: string) {
    if (!token || newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid reset token or password rules not met', HttpStatus.BAD_REQUEST);
    }

    const resetRes = await this.db.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()`,
      [hashToken(token)],
    );
    if (resetRes.rowCount === 0) {
      throw new ApiDomainError('INVALID_TOKEN', 'Reset token is invalid or expired', HttpStatus.BAD_REQUEST);
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, [
        passwordHash,
        resetRes.rows[0].user_id,
      ]);
      await tx.query(`UPDATE password_resets SET used_at = NOW() WHERE id = $1`, [resetRes.rows[0].id]);
      await tx.query(`UPDATE refresh_sessions SET revoked_at = NOW() WHERE user_id = $1`, [resetRes.rows[0].user_id]);
    });

    return { reset: true };
  }

  async changePassword(userId: string, input: { currentPassword?: string; newPassword?: string }) {
    const currentPassword = input?.currentPassword || '';
    const newPassword = input?.newPassword || '';
    if (
      !currentPassword ||
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Current password and strong new password (8+ chars, uppercase, number) required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const res = await this.db.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [userId]);
    if (res.rowCount === 0) {
      throw new ApiDomainError('UNAUTHORIZED', 'User not found', HttpStatus.UNAUTHORIZED);
    }
    const valid = await bcrypt.compare(currentPassword, res.rows[0].password_hash);
    if (!valid) {
      throw new ApiDomainError('INVALID_CREDENTIALS', 'Current password is incorrect', HttpStatus.UNAUTHORIZED);
    }

    const nextHash = await bcrypt.hash(newPassword, 10);
    await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, [nextHash, userId]);
      await tx.query(`UPDATE refresh_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
      await this.audit.log(
        { actorId: userId, action: 'PASSWORD_CHANGED', targetType: 'USER', targetId: userId },
        tx,
      );
    });
    return { changed: true };
  }

  async getUnifiedActivityHistory(userId: string) {
    type HistRow = { id: string; detail: string; status: string; kind: string; created_at: string };
    const [logins, audits, orders, verifications] = await Promise.all([
      this.db.query<HistRow>(
        `SELECT id, identifier AS detail, success::text AS status, 'LOGIN' AS kind, created_at
         FROM login_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
        [userId],
      ),
      this.db.query<HistRow>(
        `SELECT id, action || ': ' || COALESCE(NULLIF(reason, ''), target_type) AS detail, target_type AS status, 'AUDIT' AS kind, created_at
         FROM audit_logs WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 15`,
        [userId],
      ),
      this.db.query<HistRow>(
        `SELECT o.id, o.delivery_location || ' · ETB ' || o.total_amount AS detail, o.order_status AS status, 'ORDER' AS kind, o.updated_at AS created_at
         FROM orders o
         LEFT JOIN farmer_profiles fp ON fp.id = o.farmer_id
         WHERE o.buyer_id = $1 OR fp.user_id = $1
         ORDER BY o.updated_at DESC LIMIT 10`,
        [userId],
      ),
      this.db.query<HistRow>(
        `SELECT id, request_type || ' (L' || target_level || ')' AS detail, status, 'VERIFICATION' AS kind, created_at
         FROM verification_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5`,
        [userId],
      ),
    ]);

    return [...logins.rows, ...audits.rows, ...orders.rows, ...verifications.rows]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 30);
  }

  async updatePreferredLanguage(userId: string, lang: SupportedLang) {
    if (!['en', 'om', 'am'].includes(lang)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Unsupported language code', HttpStatus.BAD_REQUEST);
    }
    await this.db.query(`UPDATE users SET preferred_language = $1, updated_at = NOW() WHERE id = $2`, [lang, userId]);
    return this.loadSafeUser(userId);
  }

  async switchActiveRole(userId: string, roleName: string) {
    const user = await this.loadSafeUser(userId);
    const target = roleName.toUpperCase() as RoleName;
    if (!user.roles.includes(target)) {
      throw new ApiDomainError('FORBIDDEN', 'You can only switch to a role already assigned to your account', HttpStatus.FORBIDDEN);
    }
    await this.db.query(`UPDATE users SET active_role = $1, updated_at = NOW() WHERE id = $2`, [target, userId]);
    return this.loadSafeUser(userId);
  }

  async getFullProfile(userId: string) {
    const user = await this.loadSafeUser(userId);
    const [farmer, buyer, supplier, expert, cooperative, transport, warehouse, machinery, staff] = await Promise.all([
      this.db.query(`SELECT * FROM farmer_profiles WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM buyer_profiles WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM suppliers WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM experts WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM cooperative_profiles WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM transport_provider_profiles WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM warehouse_provider_profiles WHERE user_id = $1`, [userId]),
      this.db.query(`SELECT * FROM machinery_provider_profiles WHERE user_id = $1`, [userId]),
      this.db.query(
        `SELECT sp.*, d.name AS department_name
         FROM staff_profiles sp
         LEFT JOIN departments d ON d.id = sp.department_id
         WHERE sp.user_id = $1`,
        [userId],
      ),
    ]);

    return {
      user,
      farmerProfile: farmer.rows[0] ?? null,
      buyerProfile: buyer.rows[0] ?? null,
      supplierProfile: supplier.rows[0] ?? null,
      expertProfile: expert.rows[0] ?? null,
      cooperativeProfile: cooperative.rows[0] ?? null,
      transportProfile: transport.rows[0] ?? null,
      warehouseProfile: warehouse.rows[0] ?? null,
      machineryProfile: machinery.rows[0] ?? null,
      staffProfile: staff.rows[0] ?? null,
    };
  }

  async updateBasicProfile(
    userId: string,
    input: { fullName?: string; email?: string | null; bio?: string; preferredLanguage?: SupportedLang; avatarUrl?: string | null },
  ) {
    if (input.fullName && input.fullName.trim().length >= 2) {
      await this.db.query(`UPDATE users SET full_name = $1, updated_at = NOW() WHERE id = $2`, [
        input.fullName.trim(),
        userId,
      ]);
    }
    if (input.email !== undefined) {
      const cleanedEmail = typeof input.email === 'string' && input.email.trim() ? input.email.trim().toLowerCase() : null;
      if (cleanedEmail) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
          throw new ApiDomainError('VALIDATION_ERROR', 'Valid email format required', HttpStatus.BAD_REQUEST);
        }
        const conflict = await this.db.query(`SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2`, [cleanedEmail, userId]);
        if (conflict.rowCount > 0) {
          throw new ApiDomainError('DUPLICATE_ACCOUNT', 'Email already in use by another account', HttpStatus.CONFLICT);
        }
      }
      await this.db.query(`UPDATE users SET email = $1, updated_at = NOW() WHERE id = $2`, [cleanedEmail, userId]);
    }
    if (input.bio !== undefined) {
      const cleanedBio = typeof input.bio === 'string' ? input.bio.trim().slice(0, 500) : '';
      await this.db.query(`UPDATE users SET bio = $1, updated_at = NOW() WHERE id = $2`, [cleanedBio, userId]);
    }
    if (input.preferredLanguage && ['en', 'om', 'am'].includes(input.preferredLanguage)) {
      await this.db.query(`UPDATE users SET preferred_language = $1, updated_at = NOW() WHERE id = $2`, [
        input.preferredLanguage,
        userId,
      ]);
    }
    if (input.avatarUrl !== undefined) {
      const cleaned = typeof input.avatarUrl === 'string' && input.avatarUrl.trim() ? input.avatarUrl.trim().slice(0, 300) : null;
      await this.db.query(`UPDATE users SET avatar_url = $1, updated_at = NOW() WHERE id = $2`, [cleaned, userId]);
    }
    return this.getFullProfile(userId);
  }

  async updateRoleSpecificProfile(user: AuthUser, input: Record<string, unknown>) {
    const scope = user.activeRole || user.roles[0];
    const str = (k: string, max = 300) => (typeof input[k] === 'string' ? (input[k] as string).trim().slice(0, max) : undefined);

    if (scope === 'FARMER') {
      const farmName = str('farmName', 120) ?? '';
      const region = str('region', 80) ?? 'Oromia';
      const zone = str('zone', 80) ?? '';
      const woreda = str('woreda', 80) ?? '';
      const kebele = str('kebele', 80) ?? '';
      const exp = Math.max(0, Math.min(80, Number(input.experienceYears ?? 0) || 0));
      await this.db.query(
        `INSERT INTO farmer_profiles (user_id, farm_name, region, zone, woreda, kebele, experience_years)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE
           SET farm_name = EXCLUDED.farm_name,
               region = EXCLUDED.region,
               zone = EXCLUDED.zone,
               woreda = EXCLUDED.woreda,
               kebele = EXCLUDED.kebele,
               experience_years = EXCLUDED.experience_years,
               updated_at = NOW()`,
        [user.id, farmName, region, zone, woreda, kebele, exp],
      );
    } else if (scope === 'BUYER') {
      const businessName = str('businessName', 140) ?? '';
      const location = str('location', 140) ?? '';
      const phoneNumber = str('phoneNumber', 30) ?? '';
      await this.db.query(
        `INSERT INTO buyer_profiles (user_id, business_name, location, phone_number)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE
           SET business_name = EXCLUDED.business_name,
               location = EXCLUDED.location,
               phone_number = EXCLUDED.phone_number,
               updated_at = NOW()`,
        [user.id, businessName, location, phoneNumber],
      );
    } else if (scope === 'INPUT_SUPPLIER' || scope === 'SUPPLIER') {
      const businessName = str('businessName', 140) || user.fullName;
      const location = str('location', 140) || 'Ethiopia';
      const description = str('description', 500) ?? '';
      const licenseRef = str('licenseRef', 140) ?? '';
      const serviceRegions = str('serviceRegions', 200) ?? '';
      await this.db.query(
        `INSERT INTO suppliers (user_id, business_name, location, description, license_ref, service_regions)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO UPDATE
           SET business_name = EXCLUDED.business_name,
               location = EXCLUDED.location,
               description = EXCLUDED.description,
               license_ref = EXCLUDED.license_ref,
               service_regions = EXCLUDED.service_regions`,
        [user.id, businessName, location, description, licenseRef, serviceRegions],
      );
    } else if (scope === 'TRANSPORT_PROVIDER') {
      const businessName = str('businessName', 140) || user.fullName;
      const businessLocation = str('businessLocation', 140) ?? '';
      const vehicleTypes = str('vehicleTypes', 200) ?? '';
      const serviceRegions = str('serviceRegions', 200) ?? '';
      const description = str('description', 500) ?? '';
      await this.db.query(
        `INSERT INTO transport_provider_profiles (user_id, business_name, business_location, vehicle_types, service_regions, description)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO UPDATE
           SET business_name = EXCLUDED.business_name,
               business_location = EXCLUDED.business_location,
               vehicle_types = EXCLUDED.vehicle_types,
               service_regions = EXCLUDED.service_regions,
               description = EXCLUDED.description`,
        [user.id, businessName, businessLocation, vehicleTypes, serviceRegions, description],
      );
    } else if (scope === 'WAREHOUSE_PROVIDER') {
      const facilityName = str('facilityName', 140) || user.fullName;
      const location = str('location', 140) ?? '';
      const capacityTons = Math.max(0, Number(input.capacityTons ?? 0) || 0);
      const description = str('description', 500) ?? '';
      const licenseRef = str('licenseRef', 140) ?? '';
      await this.db.query(
        `INSERT INTO warehouse_provider_profiles (user_id, facility_name, location, capacity_tons, description, license_ref)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO UPDATE
           SET facility_name = EXCLUDED.facility_name,
               location = EXCLUDED.location,
               capacity_tons = EXCLUDED.capacity_tons,
               description = EXCLUDED.description,
               license_ref = EXCLUDED.license_ref`,
        [user.id, facilityName, location, capacityTons, description, licenseRef],
      );
    } else if (scope === 'MACHINERY_PROVIDER') {
      const businessName = str('businessName', 140) || user.fullName;
      const businessLocation = str('businessLocation', 140) ?? '';
      const equipmentTypes = str('equipmentTypes', 200) ?? '';
      const serviceRegions = str('serviceRegions', 200) ?? '';
      const description = str('description', 500) ?? '';
      await this.db.query(
        `INSERT INTO machinery_provider_profiles (user_id, business_name, business_location, equipment_types, service_regions, description)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO UPDATE
           SET business_name = EXCLUDED.business_name,
               business_location = EXCLUDED.business_location,
               equipment_types = EXCLUDED.equipment_types,
               service_regions = EXCLUDED.service_regions,
               description = EXCLUDED.description`,
        [user.id, businessName, businessLocation, equipmentTypes, serviceRegions, description],
      );
    } else if (scope === 'CONSULTANT' || scope === 'EXPERT') {
      const specialization = str('specialization', 140) || 'Agronomy';
      const qualifications = str('qualifications', 240) || 'BSc Agriculture';
      const experienceYears = Math.max(0, Math.min(70, Number(input.experienceYears ?? 0) || 0));
      const bio = str('bio', 600) ?? '';
      const availabilityStatus = str('availabilityStatus', 40) || 'AVAILABLE';
      const serviceRegions = str('serviceRegions', 200) ?? '';
      const languages = str('languages', 80) || 'en,am,om';
      await this.db.query(
        `INSERT INTO experts (user_id, specialization, qualifications, experience_years, bio, availability_status, service_regions, languages)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (user_id) DO UPDATE
           SET specialization = EXCLUDED.specialization,
               qualifications = EXCLUDED.qualifications,
               experience_years = EXCLUDED.experience_years,
               bio = EXCLUDED.bio,
               availability_status = EXCLUDED.availability_status,
               service_regions = EXCLUDED.service_regions,
               languages = EXCLUDED.languages`,
        [user.id, specialization, qualifications, experienceYears, bio, availabilityStatus, serviceRegions, languages],
      );
    } else if (scope === 'COOPERATIVE_MANAGER') {
      const cooperativeName = str('cooperativeName', 140) || user.fullName;
      const location = str('location', 140) ?? '';
      const representativeName = str('representativeName', 120) ?? '';
      const description = str('description', 500) ?? '';
      await this.db.query(
        `INSERT INTO cooperative_profiles (user_id, cooperative_name, location, representative_name, description)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE
           SET cooperative_name = EXCLUDED.cooperative_name,
               location = EXCLUDED.location,
               representative_name = EXCLUDED.representative_name,
               description = EXCLUDED.description`,
        [user.id, cooperativeName, location, representativeName, description],
      );
    }

    return this.getFullProfile(user.id);
  }

  async verifyAccessToken(token: string): Promise<AuthUser> {
    let payload: { sub: string; sid?: string };
    try {
      payload = jwt.verify(token, this.jwtSecret) as { sub: string; sid?: string };
    } catch {
      throw new ApiDomainError('UNAUTHORIZED', 'Invalid or expired access token', HttpStatus.UNAUTHORIZED);
    }

    if (payload.sid) {
      const sessionRes = await this.db.query<{ id: string }>(
        `SELECT id FROM refresh_sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
        [payload.sid, payload.sub],
      );
      if (sessionRes.rowCount === 0) {
        throw new ApiDomainError('UNAUTHORIZED', 'Session revoked or expired', HttpStatus.UNAUTHORIZED);
      }
    }

    const user = await this.loadSafeUser(payload.sub);
    if (['SUSPENDED', 'LOCKED', 'CLOSED'].includes(user.accountStatus)) {
      throw new ApiDomainError('ACCOUNT_SUSPENDED', 'Account suspended', HttpStatus.FORBIDDEN);
    }
    return user;
  }

  async loadSafeUser(userId: string): Promise<AuthUser> {
    const userRes = await this.db.query<{
      id: string;
      full_name: string;
      username: string | null;
      email: string | null;
      phone_number: string | null;
      avatar_url: string | null;
      bio: string;
      preferred_language: SupportedLang;
      account_status: string;
      is_verified: boolean;
      phone_verified_at: string | null;
      verification_level: number;
      verification_status: string;
      mfa_enabled: boolean;
      active_role: RoleName | null;
    }>(
      `SELECT id, full_name, username, email, phone_number, avatar_url, bio, preferred_language, account_status, is_verified,
              phone_verified_at, verification_level, verification_status, mfa_enabled, active_role
       FROM users WHERE id = $1`,
      [userId],
    );

    if (userRes.rowCount === 0) {
      throw new ApiDomainError('UNAUTHORIZED', 'User not found', HttpStatus.UNAUTHORIZED);
    }

    const roleRes = await this.db.query<{ name: RoleName }>(
      `SELECT r.name
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1
         AND ur.status = 'ACTIVE'
         AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
      [userId],
    );

    const u = userRes.rows[0];
    const roles = roleRes.rows.map((r) => r.name);
    const activeRole = u.active_role && roles.includes(u.active_role) ? u.active_role : (roles[0] ?? null);
    const activeScopeRoles = activeRole ? Array.from(expandRoleAliases([activeRole])) : [];

    const permRes =
      activeScopeRoles.length > 0
        ? await this.db.query<{ permission_key: string }>(
            `SELECT DISTINCT p.permission_key
             FROM permissions p
             WHERE p.id IN (
               SELECT rp.permission_id
               FROM user_roles ur
               JOIN roles r ON r.id = ur.role_id
               JOIN role_permissions rp ON rp.role_id = ur.role_id
               WHERE ur.user_id = $1
                 AND ur.status = 'ACTIVE'
                 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
                 AND r.name = ANY($2::text[])
               UNION
               SELECT up.permission_id
               FROM user_permissions up
               WHERE up.user_id = $1
                 AND (up.expires_at IS NULL OR up.expires_at > NOW())
             )`,
            [userId, activeScopeRoles],
          )
        : { rows: [] as { permission_key: string }[] };

    const staffRes = await this.db.query<{
      assigned_region: string | null;
      department_code: string | null;
      department_name: string | null;
    }>(
      `SELECT sp.assigned_region, d.code AS department_code, d.name AS department_name
       FROM staff_profiles sp
       LEFT JOIN departments d ON d.id = sp.department_id
       WHERE sp.user_id = $1 AND sp.employment_status = 'ACTIVE'
       LIMIT 1`,
      [userId],
    );

    return {
      id: u.id,
      fullName: u.full_name,
      username: u.username,
      email: u.email,
      phoneNumber: u.phone_number,
      avatarUrl: u.avatar_url ?? null,
      bio: u.bio ?? '',
      preferredLanguage: u.preferred_language,
      accountStatus: u.account_status,
      isVerified: u.is_verified,
      phoneVerified: Boolean(u.phone_verified_at),
      verificationLevel: u.verification_level ?? 1,
      verificationStatus: u.verification_status ?? 'NOT_SUBMITTED',
      mfaEnabled: u.mfa_enabled,
      activeRole,
      assignedRegion: staffRes.rows[0]?.assigned_region ?? null,
      departmentCode: staffRes.rows[0]?.department_code ?? null,
      departmentName: staffRes.rows[0]?.department_name ?? null,
      roles,
      permissions: permRes.rows.map((p) => p.permission_key),
    };
  }

  private async issueSessionTokens(user: AuthUser) {
    const sid = crypto.randomUUID();
    const accessToken = jwt.sign({ sub: user.id, roles: user.roles, sid }, this.jwtSecret, {
      expiresIn: `${this.accessTtlMin}m`,
    });

    const refreshToken = jwt.sign({ sub: user.id, sid }, this.refreshSecret, {
      expiresIn: `${this.refreshTtlDays}d`,
    });

    const expiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);
    await this.db.query(
      `INSERT INTO refresh_sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [sid, user.id, hashToken(refreshToken), expiresAt.toISOString()],
    );

    return { accessToken, refreshToken };
  }
}
