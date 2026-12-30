import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';

const SlideSchema = z.object({
  titleEn: z.string().trim().min(2).max(160),
  titleOm: z.string().trim().max(160).optional().default(''),
  titleAm: z.string().trim().max(160).optional().default(''),
  subtitleEn: z.string().trim().max(500).optional().default(''),
  subtitleOm: z.string().trim().max(500).optional().default(''),
  subtitleAm: z.string().trim().max(500).optional().default(''),
  ctaTextEn: z.string().trim().max(60).optional().default('Explore'),
  ctaTextOm: z.string().trim().max(60).optional().default("Sakatta'i"),
  ctaTextAm: z.string().trim().max(60).optional().default('ያስሱ'),
  ctaLink: z.string().trim().min(1).max(200).default('/marketplace'),
  desktopImageUrl: z.string().trim().min(1).max(300),
  mobileImageUrl: z.string().trim().max(300).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).max(1000).optional().default(0),
  status: z.enum(['DRAFT', 'SCHEDULED', 'PUBLISHED', 'EXPIRED', 'ARCHIVED']).optional().default('PUBLISHED'),
  publishAt: z.string().optional().nullable(),
  expiresAt: z.string().optional().nullable(),
});

const ContentItemSchema = z.object({
  category: z.enum(['ANNOUNCEMENT', 'NEWS', 'EVENT', 'TRAINING', 'NOTICE']).default('ANNOUNCEMENT'),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(5).max(2000),
  status: z.enum(['DRAFT', 'SCHEDULED', 'PUBLISHED', 'EXPIRED', 'ARCHIVED']).default('PUBLISHED'),
  publishAt: z.string().optional().nullable(),
  expiresAt: z.string().optional().nullable(),
  eventDate: z.string().optional().nullable(),
  location: z.string().trim().max(160).optional().default(''),
  imageUrl: z.string().trim().max(300).optional().nullable(),
  ctaLink: z.string().trim().max(200).optional().nullable(),
});

const AdCreateSchema = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(5).max(600),
  category: z.enum([
    'INPUTS',
    'SEEDS_FERTILIZERS',
    'MACHINERY',
    'PRODUCTS',
    'TRANSPORT',
    'WAREHOUSE',
    'FINANCIAL',
    'TRAINING_EVENTS',
  ]),
  advertiserName: z.string().trim().min(2).max(140),
  advertiserContact: z.string().trim().max(120).optional().default(''),
  destinationUrl: z.string().trim().min(1).max(300).default('/marketplace'),
  bannerImageUrl: z.string().trim().max(300).optional().nullable(),
  placement: z.enum(['HOMEPAGE_BANNER', 'HOMEPAGE_SIDEBAR', 'MARKETPLACE_TOP']).optional().default('HOMEPAGE_BANNER'),
  startAt: z.string().optional(),
  expiresAt: z.string().min(4),
  isPaid: z.boolean().optional().default(false),
  paymentReference: z.string().trim().max(120).optional().default(''),
});

const AdReviewSchema = z.object({
  status: z.enum(['APPROVED', 'PUBLISHED', 'REJECTED', 'ARCHIVED', 'EXPIRED']),
  rejectionReason: z.string().trim().max(400).optional().default(''),
  placement: z.enum(['HOMEPAGE_BANNER', 'HOMEPAGE_SIDEBAR', 'MARKETPLACE_TOP']).optional(),
});

@Injectable()
export class CmsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async getHomepageBundle() {
    // Auto-expire past-due slides, content, and ads non-destructively (retaining historical rows)
    await Promise.all([
      this.db.query(`UPDATE homepage_slides SET status = 'EXPIRED', updated_at = NOW() WHERE status IN ('PUBLISHED', 'SCHEDULED') AND expires_at IS NOT NULL AND expires_at < NOW()`),
      this.db.query(`UPDATE system_announcements SET status = 'EXPIRED', is_active = FALSE, updated_at = NOW() WHERE status IN ('PUBLISHED', 'SCHEDULED') AND expires_at IS NOT NULL AND expires_at < NOW()`),
      this.db.query(`UPDATE advertisements SET status = 'EXPIRED', updated_at = NOW() WHERE status IN ('APPROVED', 'PUBLISHED') AND expires_at < NOW()`),
    ]);

    const [slides, content, consultants, cooperatives, ads, listingCnt, marketCnt, expertCnt, coopCnt] = await Promise.all([
      this.db.query(
        `SELECT * FROM homepage_slides
         WHERE status = 'PUBLISHED'
           AND (publish_at IS NULL OR publish_at <= NOW())
           AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY sort_order ASC, created_at DESC`,
      ),
      this.db.query(
        `SELECT * FROM system_announcements
         WHERE status = 'PUBLISHED' AND is_active = TRUE
           AND (publish_at IS NULL OR publish_at <= NOW())
           AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY created_at DESC LIMIT 30`,
      ),
      this.db.query(
        `SELECT e.id, u.full_name, u.avatar_url, e.specialization, e.qualifications, e.experience_years, e.service_regions, e.is_featured
         FROM experts e
         JOIN users u ON u.id = e.user_id
         WHERE e.verification_status = 'VERIFIED' AND u.account_status = 'ACTIVE'
         ORDER BY e.is_featured DESC, e.experience_years DESC
         LIMIT 6`,
      ),
      this.db.query(
        `SELECT cp.id, cp.cooperative_name, cp.location, cp.representative_name, cp.description, cp.is_featured, cp.verification_status
         FROM cooperative_profiles cp
         ORDER BY cp.is_featured DESC, cp.created_at DESC
         LIMIT 6`,
      ),
      this.db.query(
        `SELECT id, title, description, category, advertiser_name, destination_url, banner_image_url, placement, start_at, expires_at, view_count, click_count
         FROM advertisements
         WHERE status = 'PUBLISHED'
           AND start_at <= NOW()
           AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 8`,
      ),
      this.db.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM listings WHERE status = 'ACTIVE'`),
      this.db.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM market_prices`),
      this.db.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM experts e
         JOIN users u ON u.id = e.user_id
         WHERE e.verification_status = 'VERIFIED' AND u.account_status = 'ACTIVE'`,
      ),
      this.db.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM cooperative_profiles`),
    ]);

    return {
      slides: slides.rows,
      announcements: content.rows.filter((r) => ['ANNOUNCEMENT', 'NOTICE'].includes(String(r.category || 'ANNOUNCEMENT'))),
      news: content.rows.filter((r) => r.category === 'NEWS'),
      events: content.rows.filter((r) => ['EVENT', 'TRAINING'].includes(String(r.category || ''))),
      featuredConsultants: consultants.rows,
      featuredCooperatives: cooperatives.rows,
      advertisements: ads.rows,
      stats: {
        activeListingsCount: listingCnt.rows[0]?.cnt ?? 0,
        trackedMarketsCount: marketCnt.rows[0]?.cnt ?? 0,
        verifiedConsultantsCount: expertCnt.rows[0]?.cnt ?? 0,
        cooperativesCount: coopCnt.rows[0]?.cnt ?? 0,
      },
    };
  }

  async listAllSlides() {
    const res = await this.db.query(`SELECT * FROM homepage_slides ORDER BY sort_order ASC, created_at DESC`);
    return res.rows;
  }

  async createSlide(admin: AuthUser, input: unknown) {
    const parsed = SlideSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid slide title and desktop image are required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO homepage_slides (
         title_en, title_om, title_am, subtitle_en, subtitle_om, subtitle_am,
         cta_text_en, cta_text_om, cta_text_am, cta_link, desktop_image_url, mobile_image_url,
         sort_order, status, publish_at, expires_at, created_by, updated_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)
       RETURNING *`,
      [
        d.titleEn,
        d.titleOm || d.titleEn,
        d.titleAm || d.titleEn,
        d.subtitleEn,
        d.subtitleOm || d.subtitleEn,
        d.subtitleAm || d.subtitleEn,
        d.ctaTextEn,
        d.ctaTextOm || d.ctaTextEn,
        d.ctaTextAm || d.ctaTextEn,
        d.ctaLink,
        d.desktopImageUrl,
        d.mobileImageUrl || null,
        d.sortOrder,
        d.status,
        d.publishAt || null,
        d.expiresAt || null,
        admin.id,
      ],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'CMS_SLIDE_CREATED',
      targetType: 'HOMEPAGE_SLIDE',
      targetId: res.rows[0].id,
      reason: d.titleEn,
    });
    return res.rows[0];
  }

  async updateSlide(admin: AuthUser, id: string, input: unknown) {
    const partialSchema = SlideSchema.partial();
    const parsed = partialSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid slide update payload', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<Record<string, unknown>>(`SELECT * FROM homepage_slides WHERE id = $1`, [id]);
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Slide not found', HttpStatus.NOT_FOUND);
    }
    const cur = existing.rows[0];
    const d = parsed.data;
    const res = await this.db.query(
      `UPDATE homepage_slides
       SET title_en = $1, title_om = $2, title_am = $3,
           subtitle_en = $4, subtitle_om = $5, subtitle_am = $6,
           cta_text_en = $7, cta_text_om = $8, cta_text_am = $9,
           cta_link = $10, desktop_image_url = $11, mobile_image_url = $12,
           sort_order = $13, status = $14, publish_at = $15, expires_at = $16,
           updated_by = $17, updated_at = NOW()
       WHERE id = $18 RETURNING *`,
      [
        d.titleEn ?? cur.title_en,
        d.titleOm ?? cur.title_om,
        d.titleAm ?? cur.title_am,
        d.subtitleEn ?? cur.subtitle_en,
        d.subtitleOm ?? cur.subtitle_om,
        d.subtitleAm ?? cur.subtitle_am,
        d.ctaTextEn ?? cur.cta_text_en,
        d.ctaTextOm ?? cur.cta_text_om,
        d.ctaTextAm ?? cur.cta_text_am,
        d.ctaLink ?? cur.cta_link,
        d.desktopImageUrl ?? cur.desktop_image_url,
        d.mobileImageUrl !== undefined ? d.mobileImageUrl : cur.mobile_image_url,
        d.sortOrder ?? cur.sort_order,
        d.status ?? cur.status,
        d.publishAt !== undefined ? d.publishAt : cur.publish_at,
        d.expiresAt !== undefined ? d.expiresAt : cur.expires_at,
        admin.id,
        id,
      ],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'CMS_SLIDE_UPDATED',
      targetType: 'HOMEPAGE_SLIDE',
      targetId: id,
    });
    return res.rows[0];
  }

  async reorderSlides(admin: AuthUser, orderedIds: string[]) {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      throw new ApiDomainError('VALIDATION_ERROR', 'orderedIds array is required', HttpStatus.BAD_REQUEST);
    }
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < orderedIds.length; i += 1) {
        await tx.query(`UPDATE homepage_slides SET sort_order = $1, updated_by = $2, updated_at = NOW() WHERE id = $3`, [
          i,
          admin.id,
          orderedIds[i],
        ]);
      }
      await this.audit.log(
        { actorId: admin.id, action: 'CMS_SLIDES_REORDERED', targetType: 'HOMEPAGE_SLIDE', targetId: orderedIds[0] },
        tx,
      );
    });
    return this.listAllSlides();
  }

  async deleteSlide(admin: AuthUser, id: string) {
    const res = await this.db.query(`DELETE FROM homepage_slides WHERE id = $1 RETURNING id`, [id]);
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Slide not found', HttpStatus.NOT_FOUND);
    }
    await this.audit.log({
      actorId: admin.id,
      action: 'CMS_SLIDE_DELETED',
      targetType: 'HOMEPAGE_SLIDE',
      targetId: id,
    });
    return { deleted: true };
  }

  async listAllContent() {
    const res = await this.db.query(
      `SELECT sa.*, u.full_name AS author_name
       FROM system_announcements sa
       JOIN users u ON u.id = sa.author_id
       ORDER BY sa.created_at DESC LIMIT 80`,
    );
    return res.rows;
  }

  async createContentItem(admin: AuthUser, input: unknown) {
    const parsed = ContentItemSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid CMS content title and body are required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const isActive = d.status === 'PUBLISHED';
    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO system_announcements (
         author_id, custom_title, custom_body, category, status, is_active,
         publish_at, expires_at, event_date, location, image_url, cta_link
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        admin.id,
        d.title,
        d.body,
        d.category,
        d.status,
        isActive,
        d.publishAt || null,
        d.expiresAt || null,
        d.eventDate || null,
        d.location,
        d.imageUrl || null,
        d.ctaLink || null,
      ],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'CMS_CONTENT_CREATED',
      targetType: 'CONTENT_ITEM',
      targetId: res.rows[0].id,
      reason: `${d.category}: ${d.title}`,
    });
    return res.rows[0];
  }

  async updateContentItem(admin: AuthUser, id: string, input: unknown) {
    const parsed = ContentItemSchema.partial().safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid content update payload', HttpStatus.BAD_REQUEST);
    }
    const curRes = await this.db.query<Record<string, unknown>>(`SELECT * FROM system_announcements WHERE id = $1`, [id]);
    if (curRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Content item not found', HttpStatus.NOT_FOUND);
    }
    const cur = curRes.rows[0];
    const d = parsed.data;
    const nextStatus = d.status ?? String(cur.status);
    const isActive = nextStatus === 'PUBLISHED';
    const updated = await this.db.query(
      `UPDATE system_announcements
       SET custom_title = $1, custom_body = $2, category = $3, status = $4, is_active = $5,
           publish_at = $6, expires_at = $7, event_date = $8, location = $9, image_url = $10, cta_link = $11,
           updated_at = NOW()
       WHERE id = $12 RETURNING *`,
      [
        d.title ?? cur.custom_title,
        d.body ?? cur.custom_body,
        d.category ?? cur.category,
        nextStatus,
        isActive,
        d.publishAt !== undefined ? d.publishAt : cur.publish_at,
        d.expiresAt !== undefined ? d.expiresAt : cur.expires_at,
        d.eventDate !== undefined ? d.eventDate : cur.event_date,
        d.location ?? cur.location,
        d.imageUrl !== undefined ? d.imageUrl : cur.image_url,
        d.ctaLink !== undefined ? d.ctaLink : cur.cta_link,
        id,
      ],
    );
    await this.audit.log({
      actorId: admin.id,
      action: 'CMS_CONTENT_UPDATED',
      targetType: 'CONTENT_ITEM',
      targetId: id,
      reason: nextStatus,
    });
    return updated.rows[0];
  }

  async toggleFeaturedProvider(admin: AuthUser, input: { kind: 'CONSULTANT' | 'COOPERATIVE'; id: string; isFeatured: boolean }) {
    if (input.kind === 'CONSULTANT') {
      const r = await this.db.query(`UPDATE experts SET is_featured = $1 WHERE id = $2 RETURNING *`, [Boolean(input.isFeatured), input.id]);
      if (r.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Consultant not found', HttpStatus.NOT_FOUND);
      await this.audit.log({ actorId: admin.id, action: 'FEATURED_CONSULTANT_UPDATED', targetType: 'EXPERT', targetId: input.id });
      return r.rows[0];
    }
    const r = await this.db.query(`UPDATE cooperative_profiles SET is_featured = $1 WHERE id = $2 RETURNING *`, [Boolean(input.isFeatured), input.id]);
    if (r.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Cooperative not found', HttpStatus.NOT_FOUND);
    await this.audit.log({ actorId: admin.id, action: 'FEATURED_COOP_UPDATED', targetType: 'COOPERATIVE', targetId: input.id });
    return r.rows[0];
  }

  // Sponsored Advertisements
  async submitAd(user: AuthUser, input: unknown) {
    const parsed = AdCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid advertisement title, category, and expiry date required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const startAt = d.startAt || new Date().toISOString();
    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO advertisements (
         submitted_by, title, description, category, advertiser_name, advertiser_contact,
         destination_url, banner_image_url, placement, status, start_at, expires_at, is_paid, payment_reference
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING_APPROVAL', $10, $11, $12, $13)
       RETURNING *`,
      [
        user.id,
        d.title,
        d.description,
        d.category,
        d.advertiserName,
        d.advertiserContact,
        d.destinationUrl,
        d.bannerImageUrl || null,
        d.placement,
        startAt,
        d.expiresAt,
        false,
        d.paymentReference,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      action: 'AD_SUBMITTED',
      targetType: 'ADVERTISEMENT',
      targetId: res.rows[0].id,
      reason: d.title,
    });
    return res.rows[0];
  }

  async listMyAds(userId: string) {
    const res = await this.db.query(`SELECT * FROM advertisements WHERE submitted_by = $1 ORDER BY created_at DESC`, [userId]);
    return res.rows;
  }

  async listAllAds() {
    const res = await this.db.query(
      `SELECT a.*, u.full_name AS submitter_name
       FROM advertisements a
       JOIN users u ON u.id = a.submitted_by
       ORDER BY a.created_at DESC`,
    );
    return res.rows;
  }

  async reviewAd(admin: AuthUser, adId: string, input: unknown) {
    const parsed = AdReviewSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid review status required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    if (d.status === 'REJECTED' && d.rejectionReason.length < 3) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Rejection reason is required when rejecting an advertisement', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ placement: string; submitted_by: string; title: string }>(
      `SELECT placement, submitted_by, title FROM advertisements WHERE id = $1`,
      [adId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Advertisement not found', HttpStatus.NOT_FOUND);
    }
    const nextStatus = d.status === 'APPROVED' ? 'PUBLISHED' : d.status;
    const res = await this.db.query(
      `UPDATE advertisements
       SET status = $1, rejection_reason = $2, placement = COALESCE($3, placement),
           reviewed_by = $4, reviewed_at = NOW(), updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [nextStatus, d.rejectionReason, d.placement || null, admin.id, adId],
    );
    await this.audit.log({
      actorId: admin.id,
      action: `AD_${nextStatus}`,
      targetType: 'ADVERTISEMENT',
      targetId: adId,
      reason: d.rejectionReason || nextStatus,
    });
    if (existing.rows[0].submitted_by) {
      await emitNotification(this.db, {
        userId: existing.rows[0].submitted_by,
        type: 'AD_REVIEWED',
        titleKey: 'notif.ad_reviewed.title',
        bodyKey: 'notif.ad_reviewed.body',
        params: { title: existing.rows[0].title, status: nextStatus },
        linkPath: '/supplier',
        dedupeKey: `ad-rev-${adId}-${nextStatus}`,
      });
    }
    return res.rows[0];
  }

  async recordAdView(adId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adId)) {
      return { tracked: false };
    }
    await this.db.query(`UPDATE advertisements SET view_count = view_count + 1 WHERE id = $1 AND status = 'PUBLISHED'`, [adId]);
    return { tracked: true };
  }

  async recordAdClick(adId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adId)) {
      return { tracked: false };
    }
    await this.db.query(`UPDATE advertisements SET click_count = click_count + 1 WHERE id = $1 AND status = 'PUBLISHED'`, [adId]);
    return { tracked: true };
  }
}
