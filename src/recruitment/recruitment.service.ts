import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { normalizePhone } from '../auth/auth.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser, STAFF_ROLES } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitAdminNotification, emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';

const VacancyCreateSchema = z.object({
  title: z.string().trim().min(3).max(160),
  departmentId: z.string().uuid().optional().nullable(),
  targetRole: z.string().trim().min(2).max(60),
  description: z.string().trim().min(10).max(2000),
  responsibilities: z.string().trim().max(2000).default(''),
  requiredQualifications: z.string().trim().max(500).default(''),
  requiredExperienceYears: z.coerce.number().int().min(0).max(50).default(0),
  requiredSkills: z.string().trim().max(500).default(''),
  requiredDocuments: z.string().trim().max(300).optional().default('CV, Educational Certificates'),
  workLocation: z.string().trim().max(160).default('Addis Ababa / Regional'),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'EXTERNAL_PARTNER']).default('FULL_TIME'),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  positionsCount: z.coerce.number().int().min(1).max(100).default(1),
  status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED', 'CANCELLED', 'ARCHIVED']).default('DRAFT'),
});

const ApplicationDocSchema = z.object({
  kind: z.enum(['CV', 'CERTIFICATE', 'EXPERIENCE', 'OTHER']).default('CV'),
  url: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(140),
});

const ApplicationCreateSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phoneNumber: z.string().trim().min(9).max(20),
  email: z.string().trim().email().optional().or(z.literal('')),
  location: z.string().trim().max(140).optional().default(''),
  education: z.string().trim().min(2).max(300),
  experienceYears: z.coerce.number().int().min(0).max(60).default(0),
  qualifications: z.string().trim().max(500).default(''),
  skills: z.string().trim().max(500).default(''),
  cvSummary: z.string().trim().min(10).max(3000),
  coverLetter: z.string().trim().max(2000).default(''),
  referencesInfo: z.string().trim().max(500).default(''),
  documents: z.array(ApplicationDocSchema).max(6).optional().default([]),
  website: z.string().optional().default(''),
  captchaToken: z.string().optional(),
  captchaAnswer: z.union([z.string(), z.number()]).optional(),
});

const AppStatusSchema = z.object({
  status: z.enum([
    'UNDER_REVIEW',
    'SHORTLISTED',
    'INTERVIEW_SCHEDULED',
    'ASSESSMENT_PENDING',
    'REFERENCE_CHECK',
    'SELECTED',
    'OFFER_ISSUED',
    'OFFER_ACCEPTED',
    'OFFER_DECLINED',
    'REJECTED',
    'WITHDRAWN',
  ]),
  reason: z.string().trim().max(400).default(''),
  notes: z.string().trim().max(1000).optional(),
});

const AppointmentSchema = z.object({
  applicationId: z.string().uuid().optional(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().optional().or(z.literal('')),
  phoneNumber: z.string().trim().min(9).max(20),
  roleName: z.string().trim().min(2).max(60),
  departmentId: z.string().uuid().optional().nullable(),
  positionTitle: z.string().trim().min(2).max(140),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'EXTERNAL_PARTNER']).default('FULL_TIME'),
  assignedRegion: z.string().trim().max(80).optional().nullable(),
  specialization: z.string().trim().max(120).optional().default('General Agronomy'),
  qualifications: z.string().trim().max(300).optional().default('Verified via recruitment'),
  experienceYears: z.coerce.number().int().min(0).max(60).optional().default(2),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  notes: z.string().trim().max(500).default(''),
});

const TransferSchema = z.object({
  departmentId: z.string().uuid().optional().nullable(),
  assignedRegion: z.string().trim().max(80).optional().nullable(),
  positionTitle: z.string().trim().min(2).max(140).optional(),
  reason: z.string().trim().min(2).max(300),
});

const TerminateSchema = z.object({
  reason: z.string().trim().min(2).max(300),
});

@Injectable()
export class RecruitmentService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private challengeSecret() {
    return process.env.JWT_SECRET || 'dev-careers-challenge-secret';
  }

  getApplicationChallenge() {
    const a = crypto.randomInt(2, 10);
    const b = crypto.randomInt(1, 10);
    const exp = Date.now() + 15 * 60 * 1000;
    const payload = `${a + b}:${exp}`;
    const sig = crypto.createHmac('sha256', this.challengeSecret()).update(payload).digest('hex');
    return {
      question: `${a} + ${b} = ?`,
      token: Buffer.from(`${payload}:${sig}`).toString('base64url'),
    };
  }

  private verifyChallenge(token: string, answer: string) {
    try {
      const decoded = Buffer.from(token, 'base64url').toString('utf8');
      const [sumStr, expStr, sig] = decoded.split(':');
      const expectedSig = crypto.createHmac('sha256', this.challengeSecret()).update(`${sumStr}:${expStr}`).digest('hex');
      if (sig !== expectedSig || Date.now() > Number(expStr)) return false;
      return Number(answer.trim()) === Number(sumStr);
    } catch {
      return false;
    }
  }

  async closeExpiredVacancies() {
    await this.db.query(
      `UPDATE job_vacancies
       SET status = 'CLOSED', updated_at = NOW()
       WHERE status = 'PUBLISHED' AND deadline < CURRENT_DATE`,
    );
  }

  async listDepartments() {
    const res = await this.db.query(`SELECT * FROM departments ORDER BY name ASC`);
    return res.rows;
  }

  async listPublishedVacancies(filters?: { q?: string; employmentType?: string; location?: string }) {
    await this.closeExpiredVacancies();
    const conds = [`v.status = 'PUBLISHED'`, `v.deadline >= CURRENT_DATE`];
    const params: unknown[] = [];
    if (filters?.q) {
      params.push(`%${filters.q.trim().toLowerCase()}%`);
      conds.push(`(LOWER(v.title) LIKE $${params.length} OR LOWER(v.description) LIKE $${params.length})`);
    }
    if (filters?.employmentType) {
      params.push(filters.employmentType.toUpperCase());
      conds.push(`v.employment_type = $${params.length}`);
    }
    if (filters?.location) {
      params.push(`%${filters.location.trim().toLowerCase()}%`);
      conds.push(`LOWER(v.work_location) LIKE $${params.length}`);
    }
    const res = await this.db.query(
      `SELECT v.*, d.name AS department_name
       FROM job_vacancies v
       LEFT JOIN departments d ON d.id = v.department_id
       WHERE ${conds.join(' AND ')}
       ORDER BY v.created_at DESC`,
      params,
    );
    return res.rows;
  }

  async getPublishedVacancy(id: string) {
    await this.closeExpiredVacancies();
    const res = await this.db.query(
      `SELECT v.*, d.name AS department_name
       FROM job_vacancies v
       LEFT JOIN departments d ON d.id = v.department_id
       WHERE v.id = $1 AND v.status = 'PUBLISHED'`,
      [id],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Vacancy not found', HttpStatus.NOT_FOUND);
    }
    return res.rows[0];
  }

  async applyToVacancy(vacancyId: string, input: unknown, user?: AuthUser) {
    await this.closeExpiredVacancies();
    const vac = await this.db.query<{ id: string; title: string; status: string; deadline: string }>(
      `SELECT id, title, status, deadline FROM job_vacancies WHERE id = $1`,
      [vacancyId],
    );
    if (vac.rowCount === 0 || vac.rows[0].status !== 'PUBLISHED') {
      throw new ApiDomainError('NOT_FOUND', 'Published vacancy not found or already closed', HttpStatus.NOT_FOUND);
    }

    const parsed = ApplicationCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid application payload',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    const d = parsed.data;
    if (d.website && d.website.trim().length > 0) {
      throw new ApiDomainError('SPAM_REJECTED', 'Invalid submission', HttpStatus.BAD_REQUEST);
    }
    if (d.captchaToken !== undefined && !this.verifyChallenge(d.captchaToken, String(d.captchaAnswer ?? ''))) {
      throw new ApiDomainError('CAPTCHA_FAILED', 'Verification challenge failed or expired', HttpStatus.BAD_REQUEST);
    }

    const phone = normalizePhone(d.phoneNumber) ?? d.phoneNumber;
    const email = d.email ? d.email.toLowerCase() : null;

    const dup = await this.db.query<{ id: string }>(
      `SELECT id FROM job_applications
       WHERE vacancy_id = $1 AND status != 'WITHDRAWN'
         AND (phone_number = $2 OR ($3::text IS NOT NULL AND LOWER(email) = $3))
       LIMIT 1`,
      [vacancyId, phone, email],
    );
    if (dup.rowCount > 0) {
      throw new ApiDomainError('DUPLICATE_APPLICATION', 'An application for this vacancy already exists with this phone or email', HttpStatus.CONFLICT);
    }

    const appRef = `APP-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;

    const appRow = await this.db.transaction(async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO job_applications (
           vacancy_id, applicant_user_id, application_ref, full_name, phone_number, email, location,
           education, experience_years, qualifications, skills, cv_summary, cover_letter, references_info, documents_json, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, 'SUBMITTED')
         RETURNING *`,
        [
          vacancyId,
          user?.id ?? null,
          appRef,
          d.fullName,
          phone,
          email,
          d.location,
          d.education,
          d.experienceYears,
          d.qualifications,
          d.skills,
          d.cvSummary,
          d.coverLetter,
          d.referencesInfo,
          JSON.stringify(d.documents),
        ],
      );
      const appId = inserted.rows[0].id;

      await tx.query(
        `INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, reason)
         VALUES ($1, NULL, 'SUBMITTED', $2, 'Candidate submitted application')`,
        [appId, user?.id ?? null],
      );

      await emitAdminNotification(tx, {
        type: 'APPLICATION_SUBMITTED',
        titleKey: 'notif.application_status.title',
        bodyKey: 'notif.application_status.body',
        params: { ref: appRef, status: 'SUBMITTED' },
        linkPath: '/admin?section=jobs',
        dedupeKey: `admin-job-app-${appId}`,
      });

      return inserted.rows[0];
    });

    return appRow;
  }

  async trackApplicationByRef(refRaw: string, contactRaw: string) {
    const ref = (refRaw || '').trim().toUpperCase();
    const contact = (contactRaw || '').trim();
    if (!ref || !contact) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Reference code and matching phone/email are required', HttpStatus.BAD_REQUEST);
    }
    const normalized = normalizePhone(contact) ?? contact;
    const res = await this.db.query<{ id: string; vacancy_title: string; target_role: string; work_location: string; application_ref: string; status: string; created_at: string; updated_at: string }>(
      `SELECT a.id, a.application_ref, a.full_name, a.status, a.created_at, a.updated_at,
              v.title AS vacancy_title, v.target_role, v.work_location
       FROM job_applications a
       JOIN job_vacancies v ON v.id = a.vacancy_id
       WHERE UPPER(a.application_ref) = $1
         AND (a.phone_number = $2 OR LOWER(COALESCE(a.email, '')) = LOWER($3))
       LIMIT 1`,
      [ref, normalized, contact],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'No matching application found for that reference and contact', HttpStatus.NOT_FOUND);
    }
    const history = await this.db.query(
      `SELECT to_status, reason, created_at FROM application_status_history WHERE application_id = $1 ORDER BY created_at ASC`,
      [res.rows[0].id],
    );
    const offerRes = await this.db.query<{
      id: string;
      position_title: string;
      employment_type: string;
      salary_etb: string | null;
      status: string;
      created_at: string;
    }>(
      `SELECT id, position_title, employment_type, salary_etb, status, created_at
       FROM employment_offers
       WHERE application_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [res.rows[0].id],
    );
    return { application: res.rows[0], history: history.rows, offer: offerRes.rows[0] || null };
  }

  async listMyApplications(user: AuthUser) {
    const res = await this.db.query(
      `SELECT a.*, v.title AS vacancy_title, v.target_role, v.work_location
       FROM job_applications a
       JOIN job_vacancies v ON v.id = a.vacancy_id
       WHERE a.applicant_user_id = $1
          OR ($2::text IS NOT NULL AND LOWER(a.email) = LOWER($2))
          OR ($3::text IS NOT NULL AND a.phone_number = $3)
       ORDER BY a.created_at DESC`,
      [user.id, user.email, user.phoneNumber],
    );
    return res.rows;
  }

  async listAllVacancies() {
    await this.closeExpiredVacancies();
    const res = await this.db.query(
      `SELECT v.*, d.name AS department_name,
        (SELECT COUNT(*)::int FROM job_applications a WHERE a.vacancy_id = v.id) AS application_count
       FROM job_vacancies v
       LEFT JOIN departments d ON d.id = v.department_id
       ORDER BY v.created_at DESC`,
    );
    return res.rows;
  }

  async createVacancy(admin: AuthUser, input: unknown) {
    const parsed = VacancyCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid vacancy fields', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query<{ id: string }>(
      `INSERT INTO job_vacancies (
         title, department_id, target_role, description, responsibilities,
         required_qualifications, required_experience_years, required_skills, required_documents,
         work_location, employment_type, deadline, positions_count, status, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        d.title,
        d.departmentId ?? null,
        d.targetRole.toUpperCase(),
        d.description,
        d.responsibilities,
        d.requiredQualifications,
        d.requiredExperienceYears,
        d.requiredSkills,
        d.requiredDocuments,
        d.workLocation,
        d.employmentType,
        d.deadline,
        d.positionsCount,
        d.status,
        admin.id,
      ],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'VACANCY_CREATED',
      targetType: 'VACANCY',
      targetId: res.rows[0].id,
      reason: d.title,
    });
    return res.rows[0];
  }

  async updateVacancy(admin: AuthUser, vacancyId: string, input: unknown) {
    const parsed = VacancyCreateSchema.partial().safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid vacancy update payload', HttpStatus.BAD_REQUEST);
    }
    const curRes = await this.db.query<Record<string, unknown>>(`SELECT * FROM job_vacancies WHERE id = $1`, [vacancyId]);
    if (curRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Vacancy not found', HttpStatus.NOT_FOUND);
    }
    const cur = curRes.rows[0];
    const d = parsed.data;
    const updated = await this.db.query(
      `UPDATE job_vacancies
       SET title = $1, description = $2, required_qualifications = $3, required_skills = $4,
           required_documents = $5, work_location = $6, employment_type = $7,
           deadline = $8, positions_count = $9, status = $10, updated_at = NOW()
       WHERE id = $11 RETURNING *`,
      [
        d.title ?? cur.title,
        d.description ?? cur.description,
        d.requiredQualifications ?? cur.required_qualifications,
        d.requiredSkills ?? cur.required_skills,
        d.requiredDocuments ?? cur.required_documents,
        d.workLocation ?? cur.work_location,
        d.employmentType ?? cur.employment_type,
        d.deadline ?? cur.deadline,
        d.positionsCount ?? cur.positions_count,
        d.status ?? cur.status,
        vacancyId,
      ],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'VACANCY_UPDATED',
      targetType: 'VACANCY',
      targetId: vacancyId,
      reason: String(d.status ?? 'UPDATED'),
    });
    return updated.rows[0];
  }

  async publishVacancy(admin: AuthUser, vacancyId: string) {
    const res = await this.db.query(
      `UPDATE job_vacancies SET status = 'PUBLISHED', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [vacancyId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Vacancy not found', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      actorId: admin.id,
      action: 'VACANCY_PUBLISHED',
      targetType: 'VACANCY',
      targetId: vacancyId,
    });
    return res.rows[0];
  }

  async deleteVacancy(admin: AuthUser, vacancyId: string) {
    const res = await this.db.query<{ id: string; title: string }>(
      `DELETE FROM job_vacancies WHERE id = $1 RETURNING id, title`,
      [vacancyId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Vacancy not found', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      actorId: admin.id,
      action: 'VACANCY_DELETED',
      targetType: 'VACANCY',
      targetId: vacancyId,
      reason: res.rows[0].title,
    });
    return { deleted: true, id: vacancyId };
  }

  async listAllApplications() {
    const res = await this.db.query(
      `SELECT a.*, v.title AS vacancy_title, v.target_role, v.department_id
       FROM job_applications a
       JOIN job_vacancies v ON v.id = a.vacancy_id
       ORDER BY a.created_at DESC`,
    );
    return res.rows;
  }

  async updateApplicationStatus(admin: AuthUser, applicationId: string, input: unknown) {
    const parsed = AppStatusSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid application status payload', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; status: string; applicant_user_id: string | null }>(
      `SELECT id, status, applicant_user_id FROM job_applications WHERE id = $1`,
      [applicationId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Application not found', HttpStatus.NOT_FOUND);
    }

    const d = parsed.data;
    const currentStatus = existing.rows[0].status;
    if (['REJECTED', 'WITHDRAWN', 'OFFER_DECLINED'].includes(currentStatus)) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Rejected or closed applications cannot be reopened or changed',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (d.status === 'SHORTLISTED' && !['SUBMITTED', 'UNDER_REVIEW'].includes(currentStatus)) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Application can only be shortlisted once from Submitted or Under Review',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (d.status === 'INTERVIEW_SCHEDULED' && currentStatus !== 'SHORTLISTED') {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Application must be shortlisted before scheduling an interview',
        HttpStatus.BAD_REQUEST,
      );
    }
    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE job_applications
         SET status = $1, reviewer_id = $2, review_notes = COALESCE(NULLIF($3, ''), review_notes), updated_at = NOW()
         WHERE id = $4`,
        [d.status, admin.id, d.notes ?? '', applicationId],
      );
      await tx.query(
        `INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [applicationId, existing.rows[0].status, d.status, admin.id, d.reason],
      );
      await this.audit.log(
        {
          actorId: admin.id,
          action: `APPLICATION_${d.status}`,
          targetType: 'APPLICATION',
          targetId: applicationId,
          reason: d.reason,
        },
        tx,
      );
      if (existing.rows[0].applicant_user_id) {
        await emitNotification(tx, {
          userId: existing.rows[0].applicant_user_id,
          type: 'APPLICATION_STATUS_UPDATED',
          titleKey: 'notif.application_status.title',
          bodyKey: 'notif.application_status.body',
          params: { status: d.status },
          linkPath: '/careers',
          dedupeKey: `app-st-${applicationId}-${d.status}`,
        });
      }
    });

    return { id: applicationId, status: d.status };
  }

  async appointStaff(admin: AuthUser, input: unknown) {
    const parsed = AppointmentSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid appointment details',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    const d = parsed.data;
    const roleName = d.roleName.toUpperCase();
    if (['SUPER_ADMIN', 'ADMIN'].includes(roleName) && !isSuperAdminUser(admin)) {
      throw new ApiDomainError('FORBIDDEN', 'Only Super Admin can appoint Super Admin or Admin', HttpStatus.FORBIDDEN);
    }
    if (
      !isSuperAdminUser(admin) &&
      hasEffectiveRole(admin, 'CONSULTANT_ADMIN') &&
      !hasEffectiveRole(admin, 'HR_ADMIN') &&
      !['CONSULTANT', 'EXPERT'].includes(roleName)
    ) {
      throw new ApiDomainError(
        'FORBIDDEN',
        'Consultant Admin can only appoint CONSULTANT or EXPERT staff roles',
        HttpStatus.FORBIDDEN,
      );
    }

    const email = d.email ? d.email.toLowerCase() : null;
    const phone = normalizePhone(d.phoneNumber) ?? d.phoneNumber;

    if (d.applicationId) {
      const appCheck = await this.db.query<{ id: string; status: string }>(
        `SELECT id, status FROM job_applications WHERE id = $1`,
        [d.applicationId],
      );
      if (appCheck.rowCount === 0) {
        throw new ApiDomainError('NOT_FOUND', 'Application not found', HttpStatus.NOT_FOUND);
      }
      const appStatus = appCheck.rows[0].status;
      if (['REJECTED', 'WITHDRAWN', 'OFFER_DECLINED'].includes(appStatus)) {
        throw new ApiDomainError(
          'INVALID_STATE_TRANSITION',
          'Cannot appoint an applicant whose application was rejected or declined',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (appStatus !== 'OFFER_ACCEPTED') {
        throw new ApiDomainError(
          'INVALID_STATE_TRANSITION',
          'Applicant must accept the formal offer before completing appointment',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const result = await this.db.transaction(async (tx) => {
      // Section 8.2: Check if candidate already has an account (by email or phone) — do NOT duplicate!
      const existingUserRes = await tx.query<{ id: string }>(
        `SELECT id FROM users WHERE ($1::text IS NOT NULL AND LOWER(email) = $1) OR phone_number = $2 LIMIT 1`,
        [email, phone],
      );

      let userId: string;
      let linkedExistingAccount = false;
      let devTempPassword: string | undefined;

      if (existingUserRes.rowCount > 0) {
        userId = existingUserRes.rows[0].id;
        linkedExistingAccount = true;
      } else {
        devTempPassword = this.generateSecureTempPassword();
        const pwHash = await bcrypt.hash(devTempPassword, 10);
        const createdUser = await tx.query<{ id: string }>(
          `INSERT INTO users (full_name, email, phone_number, password_hash, preferred_language, account_status, is_verified, mfa_enabled, active_role)
           VALUES ($1, $2, $3, $4, 'en', 'ACTIVE', TRUE, TRUE, $5)
           RETURNING id`,
          [d.fullName, email, phone, pwHash, roleName],
        );
        userId = createdUser.rows[0].id;
        await tx.query(`INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
      }

      // Assign role in user_roles (preserving existing public roles like FARMER/BUYER!)
      const roleRes = await tx.query<{ id: string }>(`SELECT id FROM roles WHERE name = $1`, [roleName]);
      if (roleRes.rowCount === 0) {
        throw new ApiDomainError('ROLE_NOT_FOUND', `Role ${roleName} does not exist`, HttpStatus.BAD_REQUEST);
      }

      const existingUr = await tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM user_roles WHERE user_id = $1 AND role_id = $2`,
        [userId, roleRes.rows[0].id],
      );
      if (existingUr.rowCount > 0) {
        await tx.query(
          `UPDATE user_roles SET status = 'ACTIVE', assigned_by = $1, assigned_at = NOW(), revoked_at = NULL, revocation_reason = NULL WHERE id = $2`,
          [admin.id, existingUr.rows[0].id],
        );
      } else {
        await tx.query(
          `INSERT INTO user_roles (user_id, role_id, assigned_by, status) VALUES ($1, $2, $3, 'ACTIVE')`,
          [userId, roleRes.rows[0].id, admin.id],
        );
      }

      // Create or update staff_profiles
      const empNumber = `EMP-${Date.now().toString().slice(-6)}`;
      const existingStaff = await tx.query<{ id: string }>(`SELECT id FROM staff_profiles WHERE user_id = $1`, [userId]);
      let staffProfileId: string;
      if (existingStaff.rowCount > 0) {
        staffProfileId = existingStaff.rows[0].id;
        await tx.query(
          `UPDATE staff_profiles
           SET department_id = COALESCE($1, department_id), supervisor_id = $2, assigned_region = $3, employment_status = 'ACTIVE', updated_at = NOW()
           WHERE id = $4`,
          [d.departmentId ?? null, admin.id, d.assignedRegion ?? null, staffProfileId],
        );
      } else {
        const spRes = await tx.query<{ id: string }>(
          `INSERT INTO staff_profiles (user_id, employee_number, department_id, supervisor_id, assigned_region, employment_status)
           VALUES ($1, $2, $3, $4, $5, 'ACTIVE') RETURNING id`,
          [userId, empNumber, d.departmentId ?? null, admin.id, d.assignedRegion ?? null],
        );
        staffProfileId = spRes.rows[0].id;
      }

      const apptRes = await tx.query(
        `INSERT INTO staff_appointments (
           staff_profile_id, position_title, employment_type, start_date, end_date,
           appointment_status, appointed_by, notes
         ) VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5::date, 'ACTIVE', $6, $7)
         RETURNING *`,
        [staffProfileId, d.positionTitle, d.employmentType, d.startDate ?? null, d.endDate ?? null, admin.id, d.notes],
      );

      // If appointed as CONSULTANT, ensure verified expert profile exists
      if (roleName === 'CONSULTANT' || roleName === 'EXPERT') {
        await tx.query(
          `INSERT INTO experts (user_id, specialization, qualifications, experience_years, verification_status)
           VALUES ($1, $2, $3, $4, 'VERIFIED')
           ON CONFLICT (user_id) DO UPDATE SET verification_status = 'VERIFIED'`,
          [userId, d.specialization, d.qualifications, d.experienceYears],
        );
      }

      if (d.applicationId) {
        await tx.query(
          `UPDATE job_applications SET status = 'OFFER_ACCEPTED', applicant_user_id = $1, updated_at = NOW() WHERE id = $2`,
          [userId, d.applicationId],
        );
      }

      await tx.query(
        `INSERT INTO permission_change_logs (actor_id, target_user_id, change_type, role_or_permission, reason)
         VALUES ($1, $2, 'APPOINTMENT_ROLE_ASSIGNED', $3, $4)`,
        [admin.id, userId, roleName, d.positionTitle],
      );

      await this.audit.log(
        {
          actorId: admin.id,
          action: 'STAFF_APPOINTED',
          targetType: 'STAFF',
          targetId: staffProfileId,
          reason: d.positionTitle,
          metadata: { userId, roleName, linkedExistingAccount },
        },
        tx,
      );

      return {
        staffProfileId,
        userId,
        roleName,
        linkedExistingAccount,
        appointment: apptRes.rows[0],
        ...((process.env.NODE_ENV !== 'production' || process.env.ALLOW_INAPP_OTP_FALLBACK === 'true') && devTempPassword ? { devTempPassword } : {}),
      };
    });

    return result;
  }

  async listStaff() {
    const res = await this.db.query(
      `SELECT sp.*, u.full_name, u.email, u.phone_number, u.account_status,
         d.name AS department_name,
         (SELECT position_title FROM staff_appointments sa WHERE sa.staff_profile_id = sp.id ORDER BY sa.created_at DESC LIMIT 1) AS current_position,
         COALESCE(ARRAY_AGG(r.name) FILTER (WHERE ur.status = 'ACTIVE' AND r.name IS NOT NULL), '{}') AS active_roles
       FROM staff_profiles sp
       JOIN users u ON u.id = sp.user_id
       LEFT JOIN departments d ON d.id = sp.department_id
       LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.status = 'ACTIVE'
       LEFT JOIN roles r ON r.id = ur.role_id
       GROUP BY sp.id, u.id, d.name
       ORDER BY sp.created_at DESC`,
    );
    return res.rows;
  }

  async transferStaff(admin: AuthUser, staffId: string, input: unknown) {
    const parsed = TransferSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid transfer payload', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM staff_profiles WHERE id = $1`,
      [staffId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Staff record not found', HttpStatus.NOT_FOUND);
    }
    const d = parsed.data;
    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE staff_profiles
         SET department_id = COALESCE($1, department_id),
             assigned_region = COALESCE($2, assigned_region),
             updated_at = NOW()
         WHERE id = $3`,
        [d.departmentId ?? null, d.assignedRegion ?? null, staffId],
      );
      if (d.positionTitle) {
        await tx.query(
          `INSERT INTO staff_appointments (staff_profile_id, position_title, employment_type, appointment_status, appointed_by, notes)
           VALUES ($1, $2, 'FULL_TIME', 'ACTIVE', $3, $4)`,
          [staffId, d.positionTitle, admin.id, d.reason],
        );
      }
      await this.audit.log(
        {
          actorId: admin.id,
          action: 'STAFF_TRANSFERRED',
          targetType: 'STAFF',
          targetId: staffId,
          reason: d.reason,
        },
        tx,
      );
    });
    return { transferred: true, id: staffId };
  }

  // Section 14.3: Termination revokes staff/organizational roles & sessions, preserves public roles & history!
  async terminateStaff(admin: AuthUser, staffId: string, input: unknown) {
    const parsed = TerminateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Termination reason is required', HttpStatus.BAD_REQUEST);
    }

    const existing = await this.db.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM staff_profiles WHERE id = $1`,
      [staffId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Staff record not found', HttpStatus.NOT_FOUND);
    }

    const userId = existing.rows[0].user_id;
    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE staff_profiles SET employment_status = 'TERMINATED', updated_at = NOW() WHERE id = $1`,
        [staffId],
      );
      await tx.query(
        `UPDATE staff_appointments SET appointment_status = 'TERMINATED', end_date = CURRENT_DATE
         WHERE staff_profile_id = $1 AND appointment_status = 'ACTIVE'`,
        [staffId],
      );

      // Revoke ONLY organizational/staff roles; preserve FARMER, BUYER, etc.
      await tx.query(
        `UPDATE user_roles ur
         SET status = 'REVOKED', revoked_at = NOW(), revocation_reason = $1
         FROM roles r
         WHERE ur.role_id = r.id
           AND ur.user_id = $2
           AND ur.status = 'ACTIVE'
           AND r.name = ANY($3::text[])`,
        [parsed.data.reason, userId, STAFF_ROLES],
      );

      // Invalidate active refresh sessions & reset active_role to any remaining non-staff role
      await tx.query(`UPDATE refresh_sessions SET revoked_at = NOW() WHERE user_id = $1`, [userId]);
      await tx.query(
        `UPDATE users
         SET active_role = (
           SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = $1 AND ur.status = 'ACTIVE' ORDER BY ur.assigned_at ASC LIMIT 1
         )
         WHERE id = $1`,
        [userId],
      );

      await tx.query(
        `INSERT INTO permission_change_logs (actor_id, target_user_id, change_type, role_or_permission, reason)
         VALUES ($1, $2, 'STAFF_TERMINATED_ROLES_REVOKED', 'STAFF_ROLES', $3)`,
        [admin.id, userId, parsed.data.reason],
      );

      await this.audit.log(
        {
          actorId: admin.id,
          action: 'STAFF_TERMINATED',
          targetType: 'STAFF',
          targetId: staffId,
          reason: parsed.data.reason,
          metadata: { userId },
        },
        tx,
      );
    });

    return { terminated: true, staffProfileId: staffId, userId };
  }

  async recordInterview(
    admin: AuthUser,
    applicationId: string,
    input: {
      interviewMode?: 'IN_PERSON' | 'VIDEO' | 'PHONE' | 'ASSESSMENT';
      score?: number;
      outcome?: 'PENDING' | 'PASSED' | 'FAILED' | 'RESCHEDULED';
      notes?: string;
      scheduledAt?: string;
    },
  ) {
    const appRes = await this.db.query<{ id: string; status: string; applicant_user_id: string | null }>(
      `SELECT id, status, applicant_user_id FROM job_applications WHERE id = $1`,
      [applicationId],
    );
    if (appRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Application not found', HttpStatus.NOT_FOUND);
    }
    if (['REJECTED', 'WITHDRAWN', 'OFFER_DECLINED'].includes(appRes.rows[0].status)) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Cannot record an interview for a rejected or closed application',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!['SHORTLISTED', 'INTERVIEW_SCHEDULED'].includes(appRes.rows[0].status)) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Applicant must be shortlisted before an interview can be recorded',
        HttpStatus.BAD_REQUEST,
      );
    }

    const mode = input.interviewMode || 'IN_PERSON';
    const outcome = input.outcome || 'PENDING';
    if (!['IN_PERSON', 'VIDEO', 'PHONE', 'ASSESSMENT'].includes(mode) || !['PENDING', 'PASSED', 'FAILED', 'RESCHEDULED'].includes(outcome)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid interview mode or outcome', HttpStatus.BAD_REQUEST);
    }

    const row = await this.db.transaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO interview_records (application_id, interviewer_id, scheduled_at, interview_mode, score, outcome, notes)
         VALUES ($1, $2, COALESCE($3::timestamptz, NOW()), $4, $5, $6, $7)
         RETURNING *`,
        [applicationId, admin.id, input.scheduledAt ?? null, mode, input.score ?? null, outcome, input.notes || ''],
      );
      await tx.query(
        `UPDATE job_applications SET status = 'INTERVIEW_SCHEDULED', updated_at = NOW()
         WHERE id = $1 AND status IN ('SHORTLISTED', 'INTERVIEW_SCHEDULED')`,
        [applicationId],
      );
      await tx.query(
        `INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, reason)
         VALUES ($1, $2, 'INTERVIEW_SCHEDULED', $3, $4)`,
        [applicationId, appRes.rows[0].status, admin.id, `Interview recorded (${mode}: ${outcome})`],
      );
      await this.audit.log(
        {
          actorId: admin.id,
          action: 'RECRUITMENT_INTERVIEW_RECORDED',
          targetType: 'APPLICATION',
          targetId: applicationId,
          reason: `${mode}: ${outcome}`,
        },
        tx,
      );
      if (appRes.rows[0].applicant_user_id) {
        await emitNotification(tx, {
          userId: appRes.rows[0].applicant_user_id,
          type: 'INTERVIEW_SCHEDULED',
          titleKey: 'notif.application_status.title',
          bodyKey: 'notif.application_status.body',
          params: { status: 'INTERVIEW_SCHEDULED' },
          linkPath: '/careers',
          dedupeKey: `app-iv-${applicationId}-${ins.rows[0].id}`,
        });
      }
      return ins.rows[0];
    });
    return row;
  }

  async listInterviews(applicationId: string) {
    const res = await this.db.query(
      `SELECT ir.*, u.full_name AS interviewer_name
       FROM interview_records ir
       JOIN users u ON u.id = ir.interviewer_id
       WHERE ir.application_id = $1
       ORDER BY ir.created_at DESC`,
      [applicationId],
    );
    return res.rows;
  }

  async issueEmploymentOffer(
    admin: AuthUser,
    applicationId: string,
    input: { positionTitle?: string; employmentType?: string; salaryEtb?: number; notes?: string },
  ) {
    const appRes = await this.db.query<{ id: string; status: string; applicant_user_id: string | null; title: string; employment_type: string }>(
      `SELECT a.id, a.status, a.applicant_user_id, v.title, v.employment_type
       FROM job_applications a
       JOIN job_vacancies v ON v.id = a.vacancy_id
       WHERE a.id = $1`,
      [applicationId],
    );
    if (appRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Application not found', HttpStatus.NOT_FOUND);
    }
    const appRow = appRes.rows[0];
    if (['REJECTED', 'WITHDRAWN', 'OFFER_DECLINED'].includes(appRow.status)) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Cannot issue an offer for a rejected or closed application',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (appRow.status !== 'INTERVIEW_SCHEDULED') {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        'Applicant must complete the interview stage before a formal offer can be issued',
        HttpStatus.BAD_REQUEST,
      );
    }
    const salaryNum = Number(input.salaryEtb);
    if (!Number.isFinite(salaryNum) || salaryNum <= 0) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Offering salary in ETB must be greater than 0',
        HttpStatus.BAD_REQUEST,
      );
    }
    const offer = await this.db.transaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO employment_offers (application_id, offered_by, position_title, employment_type, salary_etb, status, notes)
         VALUES ($1, $2, $3, $4, $5, 'ISSUED', $6)
         RETURNING *`,
        [
          applicationId,
          admin.id,
          (input.positionTitle || appRow.title).trim(),
          input.employmentType || appRow.employment_type || 'FULL_TIME',
          salaryNum,
          input.notes || '',
        ],
      );
      await tx.query(`UPDATE job_applications SET status = 'OFFER_ISSUED', updated_at = NOW() WHERE id = $1`, [applicationId]);
      await tx.query(
        `INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, reason)
         VALUES ($1, $2, 'OFFER_ISSUED', $3, 'Formal employment offer issued')`,
        [applicationId, appRow.status, admin.id],
      );
      await this.audit.log(
        {
          actorId: admin.id,
          action: 'EMPLOYMENT_OFFER_ISSUED',
          targetType: 'APPLICATION',
          targetId: applicationId,
          reason: input.positionTitle || appRow.title,
        },
        tx,
      );
      if (appRow.applicant_user_id) {
        await emitNotification(tx, {
          userId: appRow.applicant_user_id,
          type: 'EMPLOYMENT_OFFER_ISSUED',
          titleKey: 'notif.application_status.title',
          bodyKey: 'notif.application_status.body',
          params: { status: 'OFFER_ISSUED' },
          linkPath: '/careers',
          dedupeKey: `app-offer-${applicationId}`,
        });
      }
      return ins.rows[0];
    });
    return offer;
  }

  async respondToOffer(user: AuthUser, applicationId: string, decision: 'ACCEPT' | 'DECLINE') {
    if (!['ACCEPT', 'DECLINE'].includes(decision)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Decision must be ACCEPT or DECLINE', HttpStatus.BAD_REQUEST);
    }
    const appRes = await this.db.query<{
      id: string;
      applicant_user_id: string | null;
      email: string | null;
      phone_number: string;
      status: string;
    }>(`SELECT id, applicant_user_id, email, phone_number, status FROM job_applications WHERE id = $1`, [applicationId]);
    if (appRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Application not found', HttpStatus.NOT_FOUND);
    }
    const appRow = appRes.rows[0];
    const isOwner =
      appRow.applicant_user_id === user.id ||
      (Boolean(user.email) && appRow.email?.toLowerCase() === user.email?.toLowerCase()) ||
      (Boolean(user.phoneNumber) && appRow.phone_number === user.phoneNumber);
    if (!isOwner) {
      throw new ApiDomainError('FORBIDDEN', 'Only the applicant can respond to this offer', HttpStatus.FORBIDDEN);
    }

    const offerStatus = decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED';
    const nextAppStatus = decision === 'ACCEPT' ? 'OFFER_ACCEPTED' : 'OFFER_DECLINED';

    const updated = await this.db.transaction(async (tx) => {
      const off = await tx.query(
        `UPDATE employment_offers
         SET status = $1, responded_at = NOW()
         WHERE application_id = $2 AND status = 'ISSUED'
         RETURNING *`,
        [offerStatus, applicationId],
      );
      if (off.rowCount === 0) {
        throw new ApiDomainError('NOT_FOUND', 'No open offer found for this application', HttpStatus.NOT_FOUND);
      }
      await tx.query(
        `UPDATE job_applications SET status = $1, applicant_user_id = COALESCE(applicant_user_id, $2), updated_at = NOW() WHERE id = $3`,
        [nextAppStatus, user.id, applicationId],
      );
      await tx.query(
        `INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [applicationId, appRow.status, nextAppStatus, user.id, `Applicant ${offerStatus.toLowerCase()} employment offer`],
      );
      return off.rows[0];
    });
    return updated;
  }

  async respondToPublicOffer(refRaw: string, contactRaw: string, decision: 'ACCEPT' | 'DECLINE') {
    if (!['ACCEPT', 'DECLINE'].includes(decision)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Decision must be ACCEPT or DECLINE', HttpStatus.BAD_REQUEST);
    }
    const ref = (refRaw || '').trim().toUpperCase();
    const contact = (contactRaw || '').trim();
    if (!ref || !contact) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Reference code and matching phone/email are required', HttpStatus.BAD_REQUEST);
    }
    const normalized = normalizePhone(contact) ?? contact;
    const appRes = await this.db.query<{
      id: string;
      applicant_user_id: string | null;
      status: string;
    }>(
      `SELECT id, applicant_user_id, status
       FROM job_applications
       WHERE UPPER(application_ref) = $1
         AND (phone_number = $2 OR LOWER(COALESCE(email, '')) = LOWER($3))
       LIMIT 1`,
      [ref, normalized, contact],
    );
    if (appRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'No matching application found for that reference and contact', HttpStatus.NOT_FOUND);
    }
    const appRow = appRes.rows[0];
    const offerStatus = decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED';
    const nextAppStatus = decision === 'ACCEPT' ? 'OFFER_ACCEPTED' : 'OFFER_DECLINED';

    const updated = await this.db.transaction(async (tx) => {
      const off = await tx.query(
        `UPDATE employment_offers
         SET status = $1, responded_at = NOW()
         WHERE application_id = $2 AND status = 'ISSUED'
         RETURNING *`,
        [offerStatus, appRow.id],
      );
      if (off.rowCount === 0) {
        throw new ApiDomainError('NOT_FOUND', 'No open offer found for this application', HttpStatus.NOT_FOUND);
      }
      await tx.query(
        `UPDATE job_applications SET status = $1, updated_at = NOW() WHERE id = $2`,
        [nextAppStatus, appRow.id],
      );
      await tx.query(
        `INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [appRow.id, appRow.status, nextAppStatus, appRow.applicant_user_id, `Applicant ${offerStatus.toLowerCase()} employment offer`],
      );
      return off.rows[0];
    });
    return updated;
  }

  private generateSecureTempPassword(): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '@#$%&*!';
    const all = upper + lower + digits + symbols;
    const chars = [
      upper[crypto.randomInt(0, upper.length)],
      upper[crypto.randomInt(0, upper.length)],
      lower[crypto.randomInt(0, lower.length)],
      lower[crypto.randomInt(0, lower.length)],
      digits[crypto.randomInt(0, digits.length)],
      digits[crypto.randomInt(0, digits.length)],
      symbols[crypto.randomInt(0, symbols.length)],
    ];
    while (chars.length < 16) {
      chars.push(all[crypto.randomInt(0, all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
  }
}
