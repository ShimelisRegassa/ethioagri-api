import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';
import { FarmersService } from '../farmers/farmers.service';

const ListingCreateSchema = z.object({
  categoryId: z.string().uuid(),
  cropCode: z.string().trim().max(40).optional().nullable(),
  productName: z.string().trim().min(2).max(140),
  description: z.string().trim().max(1000).default(''),
  quantity: z.coerce.number().positive(),
  unit: z.enum(['kg', 'quintal', 'ton', 'piece', 'liter']),
  pricePerUnit: z.coerce.number().positive(),
  location: z.string().trim().min(2).max(160),
  harvestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  availabilityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  status: z.enum(['DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'PUBLISHED']).default('ACTIVE'),
  images: z.array(z.string().trim().max(500)).max(5).optional().default([]),
});

const ListingPatchSchema = z.object({
  productName: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().max(1000).optional(),
  quantity: z.coerce.number().positive().optional(),
  unit: z.enum(['kg', 'quintal', 'ton', 'piece', 'liter']).optional(),
  pricePerUnit: z.coerce.number().positive().optional(),
  location: z.string().trim().min(2).max(160).optional(),
  availabilityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  status: z
    .enum(['DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'PUBLISHED', 'PAUSED', 'SOLD', 'SOLD_OUT', 'UNAVAILABLE', 'REJECTED', 'ARCHIVED'])
    .optional(),
  images: z.array(z.string().trim().max(500)).max(5).optional(),
});

const OfferCreateSchema = z.object({
  offeredPrice: z.coerce.number().positive(),
  quantity: z.coerce.number().positive(),
  message: z.string().trim().max(500).default(''),
});

const OfferRespondSchema = z.object({
  action: z.enum(['ACCEPT', 'REJECT', 'COUNTER', 'WITHDRAW']),
  counterPrice: z.coerce.number().positive().optional(),
  note: z.string().trim().max(500).default(''),
});

const BuyerRequestCreateSchema = z.object({
  cropCode: z.string().trim().max(40).optional().nullable(),
  productName: z.string().trim().min(2).max(140),
  quantity: z.coerce.number().positive().max(100000),
  unit: z.enum(['kg', 'quintal', 'ton', 'piece', 'liter']),
  maxPricePerUnit: z.coerce.number().positive().optional().nullable(),
  deliveryRegion: z.string().trim().min(2).max(140),
  neededByDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  notes: z.string().trim().max(800).default(''),
});

@Injectable()
export class MarketplaceService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(FarmersService) private readonly farmers: FarmersService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async listCategories() {
    const res = await this.db.query(`SELECT * FROM product_categories ORDER BY name ASC`);
    return res.rows;
  }

  async createListing(user: AuthUser, input: unknown) {
    const parsed = ListingCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid listing details',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    const d = parsed.data;
    const catCheck = await this.db.query(`SELECT id FROM product_categories WHERE id = $1`, [d.categoryId]);
    if (catCheck.rowCount === 0) {
      throw new ApiDomainError('CATEGORY_NOT_FOUND', 'Product category not found', HttpStatus.BAD_REQUEST);
    }

    const profile = await this.farmers.ensureFarmerProfile(user.id);

    const listingId = await this.db.transaction(async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO listings (
           farmer_id, category_id, crop_code, product_name, description,
           quantity, available_quantity, unit, price_per_unit, location,
           harvest_date, availability_date, status, moderation_status
         ) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, $12, 'APPROVED')
         RETURNING id`,
        [
          profile.id,
          d.categoryId,
          d.cropCode ?? null,
          d.productName,
          d.description,
          d.quantity.toFixed(2),
          d.unit,
          d.pricePerUnit.toFixed(2),
          d.location,
          d.harvestDate ?? null,
          d.availabilityDate ?? null,
          d.status,
        ],
      );
      const id = res.rows[0].id;

      for (let i = 0; i < d.images.length; i++) {
        const url = d.images[i];
        if (/^https?:\/\//i.test(url) || url.startsWith('/')) {
          await tx.query(`INSERT INTO listing_images (listing_id, image_url, sort_order) VALUES ($1, $2, $3)`, [
            id,
            url,
            i,
          ]);
        }
      }
      return id;
    });

    return this.getListingById(listingId, user);
  }

  async browseListings(query: {
    q?: string;
    category?: string;
    location?: string;
    unit?: string;
    verifiedOnly?: string;
    sortBy?: string;
    page?: string;
    limit?: string;
  }) {
    const rawPage = Number(query.page);
    const rawLimit = Number(query.limit);
    const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
    const offset = (page - 1) * limit;

    const conditions: string[] = [
      `l.status IN ('ACTIVE', 'PUBLISHED')`,
      `l.moderation_status = 'APPROVED'`,
      `l.available_quantity > 0`,
    ];
    const params: unknown[] = [];

    if (query.q && query.q.trim()) {
      params.push(`%${query.q.trim().toLowerCase()}%`);
      conditions.push(`(LOWER(l.product_name) LIKE $${params.length} OR LOWER(l.description) LIKE $${params.length} OR LOWER(l.location) LIKE $${params.length})`);
    }
    if (query.category && query.category.trim()) {
      params.push(query.category.trim().toUpperCase());
      conditions.push(`pc.code = $${params.length}`);
    }
    if (query.location && query.location.trim()) {
      params.push(`%${query.location.trim().toLowerCase()}%`);
      conditions.push(`LOWER(l.location) LIKE $${params.length}`);
    }
    if (query.unit && query.unit.trim()) {
      params.push(query.unit.trim().toLowerCase());
      conditions.push(`l.unit = $${params.length}`);
    }
    if (query.verifiedOnly === 'true') {
      conditions.push(`u.is_verified = TRUE`);
    }

    const orderBy =
      query.sortBy === 'price_asc'
        ? 'l.price_per_unit ASC, l.created_at DESC'
        : query.sortBy === 'price_desc'
          ? 'l.price_per_unit DESC, l.created_at DESC'
          : 'l.created_at DESC';

    const whereSql = conditions.join(' AND ');
    const countRes = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM listings l
       JOIN product_categories pc ON pc.id = l.category_id
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       JOIN users u ON u.id = fp.user_id
       WHERE ${whereSql}`,
      params,
    );

    const listParams = [...params, limit, offset];
    const res = await this.db.query(
      `SELECT
         l.id, l.farmer_id, l.category_id, l.crop_code, l.product_name, l.description,
         l.quantity, l.available_quantity, l.unit, l.price_per_unit, l.currency,
         l.location, l.harvest_date, l.availability_date, l.status, l.moderation_status,
         l.created_at, l.updated_at,
         pc.code AS category_code, pc.name AS category_name,
         (SELECT li.image_url FROM listing_images li WHERE li.listing_id = l.id ORDER BY li.sort_order ASC LIMIT 1) AS primary_image_url,
         u.full_name AS seller_name, u.is_verified AS seller_verified, fp.region AS seller_region
       FROM listings l
       JOIN product_categories pc ON pc.id = l.category_id
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       JOIN users u ON u.id = fp.user_id
       WHERE ${whereSql}
       ORDER BY ${orderBy}
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      items: res.rows,
      pagination: {
        page,
        limit,
        total: Number(countRes.rows[0]?.total ?? 0),
      },
    };
  }

  async listMyListings(user: AuthUser) {
    const profile = await this.farmers.ensureFarmerProfile(user.id);
    const res = await this.db.query(
      `SELECT l.*, pc.code AS category_code, pc.name AS category_name,
        (SELECT li.image_url FROM listing_images li WHERE li.listing_id = l.id ORDER BY li.sort_order ASC LIMIT 1) AS primary_image_url,
        (SELECT COUNT(*)::int FROM offers o WHERE o.listing_id = l.id AND o.status = 'PENDING') AS pending_offers
       FROM listings l
       JOIN product_categories pc ON pc.id = l.category_id
       WHERE l.farmer_id = $1
       ORDER BY l.created_at DESC`,
      [profile.id],
    );
    return res.rows;
  }

  async getListingById(listingId: string, viewer?: AuthUser) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(listingId)) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
    }
    const res = await this.db.query<{
      id: string;
      farmer_id: string;
      status: string;
      moderation_status: string;
      [key: string]: unknown;
    }>(
      `SELECT
         l.id, l.farmer_id, l.category_id, l.crop_code, l.product_name, l.description,
         l.quantity, l.available_quantity, l.unit, l.price_per_unit, l.currency,
         l.location, l.harvest_date, l.availability_date, l.status, l.moderation_status,
         l.moderation_reason, l.created_at, l.updated_at,
         pc.code AS category_code, pc.name AS category_name,
         u.id AS seller_user_id, u.full_name AS seller_name, u.is_verified AS seller_verified,
         fp.region AS seller_region, fp.experience_years AS seller_experience_years
       FROM listings l
       JOIN product_categories pc ON pc.id = l.category_id
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       JOIN users u ON u.id = fp.user_id
       WHERE l.id = $1`,
      [listingId],
    );

    if (res.rowCount === 0) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
    }

    const row = res.rows[0];
    const isOwnerOrAdmin =
      viewer && (isSuperAdminUser(viewer) || hasEffectiveRole(viewer, 'MARKETPLACE_ADMIN') || row.seller_user_id === viewer.id);

    if (!isOwnerOrAdmin && (!['ACTIVE', 'PUBLISHED'].includes(row.status) || row.moderation_status !== 'APPROVED')) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not available', HttpStatus.NOT_FOUND);
    }

    const images = await this.db.query<{ image_url: string }>(
      `SELECT image_url FROM listing_images WHERE listing_id = $1 ORDER BY sort_order ASC`,
      [listingId],
    );

    // Strip internal seller_user_id from public response if viewer is not owner/admin
    const { seller_user_id: _omit, ...safeListing } = row;
    return {
      ...safeListing,
      images: images.rows.map((i) => i.image_url),
    };
  }

  async updateListing(user: AuthUser, listingId: string, input: unknown) {
    const existing = await this.db.query<{
      id: string;
      farmer_id: string;
      seller_user_id: string;
      product_name: string;
      description: string;
      quantity: string;
      available_quantity: string;
      unit: string;
      price_per_unit: string;
      location: string;
      availability_date: string | null;
      status: string;
    }>(
      `SELECT l.*, fp.user_id AS seller_user_id
       FROM listings l
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       WHERE l.id = $1`,
      [listingId],
    );

    if (existing.rowCount === 0) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
    }

    const row = existing.rows[0];
    const isAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'MARKETPLACE_ADMIN');
    if (!isAdmin && row.seller_user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only the listing owner or admin can update this listing', HttpStatus.FORBIDDEN);
    }

    const parsed = ListingPatchSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid listing update', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const oldQty = Number(row.quantity);
    const oldAvail = Number(row.available_quantity);
    const newQtyNum = d.quantity !== undefined ? d.quantity : oldQty;
    const newQty = newQtyNum.toFixed(2);
    const newAvail = d.quantity !== undefined ? Math.max(0, oldAvail + (newQtyNum - oldQty)).toFixed(2) : row.available_quantity;

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE listings
         SET product_name = $1, description = $2, quantity = $3, available_quantity = $4,
             unit = $5, price_per_unit = $6, location = $7, availability_date = $8,
             status = $9, updated_at = NOW()
         WHERE id = $10`,
        [
          d.productName ?? row.product_name,
          d.description ?? row.description,
          newQty,
          newAvail,
          d.unit ?? row.unit,
          d.pricePerUnit !== undefined ? d.pricePerUnit.toFixed(2) : row.price_per_unit,
          d.location ?? row.location,
          d.availabilityDate !== undefined ? d.availabilityDate : row.availability_date,
          d.status ?? row.status,
          listingId,
        ],
      );

      if (d.images) {
        await tx.query(`DELETE FROM listing_images WHERE listing_id = $1`, [listingId]);
        for (let i = 0; i < d.images.length; i++) {
          const url = d.images[i];
          if (/^https?:\/\//i.test(url) || url.startsWith('/')) {
            await tx.query(`INSERT INTO listing_images (listing_id, image_url, sort_order) VALUES ($1, $2, $3)`, [
              listingId,
              url,
              i,
            ]);
          }
        }
      }
    });

    return this.getListingById(listingId, user);
  }

  async archiveListing(user: AuthUser, listingId: string) {
    const existing = await this.db.query<{ id: string; seller_user_id: string }>(
      `SELECT l.id, fp.user_id AS seller_user_id
       FROM listings l
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       WHERE l.id = $1`,
      [listingId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
    }
    if (!isSuperAdminUser(user) && !hasEffectiveRole(user, 'MARKETPLACE_ADMIN') && existing.rows[0].seller_user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only the owner or admin can archive this listing', HttpStatus.FORBIDDEN);
    }

    await this.db.query(`UPDATE listings SET status = 'ARCHIVED', updated_at = NOW() WHERE id = $1`, [listingId]);
    await this.audit.log({
      actorId: user.id,
      action: 'LISTING_ARCHIVED',
      targetType: 'LISTING',
      targetId: listingId,
    });
    return { archived: true, id: listingId };
  }

  async submitOffer(user: AuthUser, listingId: string, input: unknown) {
    const parsed = OfferCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid offer payload',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    const d = parsed.data;
    const listingRes = await this.db.query<{
      id: string;
      product_name: string;
      available_quantity: string;
      unit: string;
      status: string;
      moderation_status: string;
      seller_user_id: string;
    }>(
      `SELECT l.id, l.product_name, l.available_quantity, l.unit, l.status, l.moderation_status, fp.user_id AS seller_user_id
       FROM listings l
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       WHERE l.id = $1`,
      [listingId],
    );

    if (listingRes.rowCount === 0) {
      throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
    }

    const listing = listingRes.rows[0];
    if (!['ACTIVE', 'PUBLISHED'].includes(listing.status) || listing.moderation_status !== 'APPROVED') {
      throw new ApiDomainError('LISTING_INACTIVE', 'Offers can only be placed on active listings', HttpStatus.BAD_REQUEST);
    }
    if (listing.seller_user_id === user.id) {
      throw new ApiDomainError('SELF_OFFER_NOT_ALLOWED', 'Cannot submit an offer on your own listing', HttpStatus.BAD_REQUEST);
    }
    if (d.quantity > Number(listing.available_quantity)) {
      throw new ApiDomainError('INSUFFICIENT_STOCK', 'Requested quantity exceeds available stock', HttpStatus.BAD_REQUEST);
    }

    const offer = await this.db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO offers (listing_id, buyer_id, offered_price, quantity, unit, message, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
         RETURNING *`,
        [listingId, user.id, d.offeredPrice.toFixed(2), d.quantity.toFixed(2), listing.unit, d.message],
      );

      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, 'OFFER_RECEIVED', 'notif.offer_received.title', 'notif.offer_received.body', $2::jsonb, '/offers')`,
        [
          listing.seller_user_id,
          JSON.stringify({ product: listing.product_name, amount: d.offeredPrice.toFixed(2) }),
        ],
      );

      return inserted.rows[0];
    });

    return offer;
  }

  async listOffersForUser(user: AuthUser) {
    const res = await this.db.query(
      `SELECT o.*,
         l.product_name, l.price_per_unit AS listing_price_per_unit, l.location AS listing_location,
         l.available_quantity AS listing_available_quantity,
         bu.full_name AS buyer_name,
         fu.full_name AS farmer_name,
         fp.user_id AS farmer_user_id
       FROM offers o
       JOIN listings l ON l.id = o.listing_id
       JOIN users bu ON bu.id = o.buyer_id
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       JOIN users fu ON fu.id = fp.user_id
       WHERE o.buyer_id = $1 OR fp.user_id = $1
       ORDER BY o.created_at DESC`,
      [user.id],
    );
    return res.rows;
  }

  async respondToOffer(user: AuthUser, offerId: string, input: unknown) {
    const parsed = OfferRespondSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid offer response', HttpStatus.BAD_REQUEST);
    }

    const res = await this.db.query<{
      id: string;
      listing_id: string;
      buyer_id: string;
      status: string;
      offered_price: string;
      quantity: string;
      unit: string;
      farmer_user_id: string;
      product_name: string;
    }>(
      `SELECT o.*, fp.user_id AS farmer_user_id, l.product_name
       FROM offers o
       JOIN listings l ON l.id = o.listing_id
       JOIN farmer_profiles fp ON fp.id = l.farmer_id
       WHERE o.id = $1`,
      [offerId],
    );

    if (res.rowCount === 0) {
      throw new ApiDomainError('OFFER_NOT_FOUND', 'Offer not found', HttpStatus.NOT_FOUND);
    }

    const offer = res.rows[0];
    const isFarmer = offer.farmer_user_id === user.id;
    const isBuyer = offer.buyer_id === user.id;
    const isAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'MARKETPLACE_ADMIN');

    if (!isFarmer && !isBuyer && !isAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'You do not have access to this offer', HttpStatus.FORBIDDEN);
    }

    const d = parsed.data;
    if (d.action === 'WITHDRAW') {
      if (!isBuyer) {
        throw new ApiDomainError('FORBIDDEN', 'Only the buyer can withdraw an offer', HttpStatus.FORBIDDEN);
      }
      if (!['PENDING', 'COUNTERED'].includes(offer.status)) {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Offer can no longer be withdrawn', HttpStatus.BAD_REQUEST);
      }
      await this.db.query(`UPDATE offers SET status = 'WITHDRAWN', updated_at = NOW() WHERE id = $1`, [offerId]);
      await emitNotification(this.db, {
        userId: offer.farmer_user_id,
        type: 'OFFER_WITHDRAWN',
        titleKey: 'notif.offer_withdrawn.title',
        bodyKey: 'notif.offer_withdrawn.body',
        params: { product: offer.product_name },
        linkPath: '/offers',
        dedupeKey: `offer-withdraw-${offerId}`,
      });
      return { id: offerId, status: 'WITHDRAWN' };
    }

    // Farmer response actions (or buyer accepting a farmer counter)
    if (offer.status === 'COUNTERED') {
      if (d.action === 'ACCEPT' && isBuyer) {
        // Buyer accepts farmer counter-offer
      } else {
        throw new ApiDomainError('FORBIDDEN', 'Only the buyer can accept a countered offer', HttpStatus.FORBIDDEN);
      }
    } else if (!isFarmer && !isAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'Only the listing farmer can accept, reject, or counter this offer', HttpStatus.FORBIDDEN);
    }

    if (!['PENDING', 'COUNTERED'].includes(offer.status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Offer already finalized', HttpStatus.BAD_REQUEST);
    }

    const nextStatus =
      d.action === 'ACCEPT' ? 'ACCEPTED' : d.action === 'REJECT' ? 'REJECTED' : 'COUNTERED';
    const updatedPrice =
      d.action === 'COUNTER' && d.counterPrice ? d.counterPrice.toFixed(2) : offer.offered_price;

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE offers
         SET status = $1, offered_price = $2, farmer_response_note = $3, updated_at = NOW()
         WHERE id = $4`,
        [nextStatus, updatedPrice, d.note, offerId],
      );

      const recipientId = isBuyer ? offer.farmer_user_id : offer.buyer_id;
      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, $2, $3, $4, $5::jsonb, '/offers')`,
        [
          recipientId,
          `OFFER_${nextStatus}`,
          `notif.offer_${nextStatus.toLowerCase()}.title`,
          `notif.offer_${nextStatus.toLowerCase()}.body`,
          JSON.stringify({ product: offer.product_name, amount: updatedPrice }),
        ],
      );
    });

    return { id: offerId, status: nextStatus, offered_price: updatedPrice };
  }

  async listBuyerRequests(viewer?: AuthUser) {
    const cond = viewer ? `WHERE br.status = 'OPEN' OR br.buyer_id = $1` : `WHERE br.status = 'OPEN'`;
    const params = viewer ? [viewer.id] : [];
    const res = await this.db.query(
      `SELECT br.*, u.full_name AS buyer_name, u.is_verified AS buyer_verified
       FROM buyer_requests br
       JOIN users u ON u.id = br.buyer_id
       ${cond}
       ORDER BY br.created_at DESC LIMIT 60`,
      params,
    );
    return res.rows;
  }

  async createBuyerRequest(user: AuthUser, input: unknown) {
    const parsed = BuyerRequestCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid buyer procurement request', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO buyer_requests (buyer_id, crop_code, product_name, quantity, unit, max_price_per_unit, delivery_region, needed_by_date, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [
        user.id,
        d.cropCode ? d.cropCode.toUpperCase() : null,
        d.productName,
        d.quantity.toFixed(2),
        d.unit,
        d.maxPricePerUnit ? d.maxPricePerUnit.toFixed(2) : null,
        d.deliveryRegion,
        d.neededByDate ?? null,
        d.notes,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      action: 'BUYER_REQUEST_CREATED',
      targetType: 'BUYER_REQUEST',
      targetId: (res.rows[0] as { id: string }).id,
      reason: d.productName,
    });
    return res.rows[0];
  }

  async closeBuyerRequest(user: AuthUser, requestId: string, status: 'FULFILLED' | 'CANCELLED' = 'FULFILLED') {
    if (!['FULFILLED', 'CANCELLED'].includes(status)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Status must be FULFILLED or CANCELLED', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; buyer_id: string }>(`SELECT id, buyer_id FROM buyer_requests WHERE id = $1`, [
      requestId,
    ]);
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Buyer request not found', HttpStatus.NOT_FOUND);
    }
    if (existing.rows[0].buyer_id !== user.id && !user.roles.some((r) => ['SUPER_ADMIN', 'ADMIN', 'MARKETPLACE_ADMIN'].includes(r))) {
      throw new ApiDomainError('FORBIDDEN', 'Only the request owner can close this procurement post', HttpStatus.FORBIDDEN);
    }
    const res = await this.db.query(
      `UPDATE buyer_requests SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [status, requestId],
    );
    return res.rows[0];
  }
}
