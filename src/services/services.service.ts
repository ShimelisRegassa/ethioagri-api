import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitAdminNotification, emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';
import { FarmersService } from '../farmers/farmers.service';

const InputProductSchema = z.object({
  name: z.string().trim().min(2).max(140),
  category: z.enum(['SEEDS', 'FERTILIZER', 'CROP_PROTECTION', 'TOOLS', 'IRRIGATION']),
  description: z.string().trim().max(500).default(''),
  price: z.coerce.number().positive(),
  stockQuantity: z.coerce.number().min(0),
  unit: z.enum(['kg', 'quintal', 'liter', 'piece', 'bag']),
  imageUrl: z.string().trim().max(400).optional().nullable(),
  imageUrls: z.array(z.string().trim().max(400)).optional().default([]),
  status: z.enum(['DRAFT', 'PENDING_REVIEW', 'PUBLISHED']).optional().default('PUBLISHED'),
});

const InputOrderCreateSchema = z.object({
  inputProductId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  deliveryLocation: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(400).optional().default(''),
  deliveryArrangementType: z.enum(['SUPPLIER_ARRANGED', 'BUYER_ARRANGED', 'PLATFORM_ASSISTED']).optional(),
  transportationPayer: z.enum(['BUYER_PAYS', 'SUPPLIER_PAYS', 'SHARED', 'INCLUDED']).optional(),
  transportCostEtb: z.coerce.number().min(0).optional(),
  transportServiceId: z.string().uuid().optional().nullable(),
  publishedRoutePriceId: z.string().uuid().optional().nullable(),
  pickupLocation: z.string().trim().max(240).optional(),
});

const ConsultationCreateSchema = z.object({
  expertId: z.string().uuid(),
  subject: z.string().trim().min(3).max(140),
  description: z.string().trim().min(5).max(1200),
  cropOrLivestock: z.string().trim().max(80).optional().default(''),
  attachmentUrl: z.string().trim().max(400).optional().nullable(),
});

const ConsultationRespondSchema = z.object({
  response: z.string().trim().min(3).max(2000),
  status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'RESPONDED', 'FOLLOW_UP', 'CLOSED']).default('RESPONDED'),
  followUpDate: z.string().trim().optional().nullable(),
});

const ConsultationMessageSchema = z.object({
  messageType: z.enum(['MESSAGE', 'RECOMMENDATION', 'FOLLOW_UP', 'EVIDENCE']).default('MESSAGE'),
  body: z.string().trim().min(1).max(2000),
  attachmentUrl: z.string().trim().max(400).optional().nullable(),
  followUpDate: z.string().trim().optional().nullable(),
  nextStatus: z.enum(['PENDING', 'SCHEDULED', 'IN_PROGRESS', 'RESPONDED', 'FOLLOW_UP', 'CLOSED']).optional(),
});

const ExpertProfileSchema = z.object({
  specialization: z.string().trim().min(2).max(160),
  qualifications: z.string().trim().min(2).max(400),
  experienceYears: z.coerce.number().int().min(0).max(70),
  isAvailable: z.boolean().optional().default(true),
  availabilitySchedule: z.string().trim().max(200).optional().default('Mon-Sat 08:00-17:00'),
  consultationFeeEtb: z.coerce.number().min(0).max(50000).optional().default(0),
});

const SUPPORTED_AI_CROPS = [
  'TEFF',
  'MAIZE',
  'WHEAT',
  'SORGHUM',
  'COFFEE',
  'HARICOT_BEAN',
  'SESAME',
  'POTATO',
  'ONION',
  'TOMATO',
  'BARLEY',
  'CHICKPEA',
  'AVOCADO',
  'BANANA',
  'GENERAL',
] as const;

const AiAskSchema = z.object({
  cropCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS))
    .optional(),
  question: z.string().trim().min(3).max(600),
  lang: z.enum(['en', 'om', 'am']).optional().default('en'),
});

const AiDiagnosisSchema = z.object({
  cropCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS)),
  symptoms: z.string().trim().min(3).max(800),
  imageRef: z.string().trim().max(300).optional(),
});

const ComplaintSchema = z.object({
  targetType: z.enum(['LISTING', 'USER', 'ORDER', 'PRICE', 'TRANSPORT', 'SUPPORT', 'TECHNICAL']),
  targetId: z.string().trim().max(100).optional().default(''),
  reason: z.string().trim().min(3).max(140),
  details: z.string().trim().max(800).default(''),
  evidenceUrl: z.string().trim().max(400).optional().nullable(),
});

const ETHIOPIA_WEATHER_HUBS = [
  { region: 'Addis Ababa', lat: 9.03, lon: 38.74 },
  { region: 'Oromia - Adama', lat: 8.54, lon: 39.27 },
  { region: 'Oromia - Jimma', lat: 7.67, lon: 36.83 },
  { region: 'Amhara - Bahir Dar', lat: 11.59, lon: 37.39 },
  { region: 'Sidama - Hawassa', lat: 7.06, lon: 38.48 },
  { region: 'Tigray - Mekelle', lat: 13.50, lon: 39.47 },
  { region: 'Dire Dawa', lat: 9.60, lon: 41.86 },
  { region: 'South Ethiopia - Arba Minch', lat: 6.03, lon: 37.55 },
];

let liveWeatherCache: { fetchedAt: number; rows: Record<string, unknown>[] } | null = null;

function mapWmoToCondition(code: number, rainMm: number): { condition: string; advisory: string } {
  if (rainMm >= 10 || (code >= 63 && code <= 82) || code >= 95) {
    return { condition: 'MODERATE_RAIN', advisory: 'CHECK_DRAINAGE' };
  }
  if (rainMm >= 1.5 || (code >= 51 && code <= 61)) {
    return { condition: 'LIGHT_RAIN', advisory: 'DELAY_SPRAYING' };
  }
  if (code <= 1) {
    return { condition: 'SUNNY', advisory: 'GOOD_FOR_DRYING' };
  }
  return { condition: 'PARTLY_CLOUDY', advisory: 'GOOD_FOR_HARVEST' };
}

@Injectable()
export class ServicesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(FarmersService) private readonly farmers: FarmersService,
  ) {}

  async getMarketPrices(query: { crop?: string; region?: string }) {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (query.crop) {
      params.push(query.crop.toUpperCase());
      conds.push(`crop_code = $${params.length}`);
    }
    if (query.region) {
      params.push(`%${query.region.toLowerCase()}%`);
      conds.push(`LOWER(region) LIKE $${params.length}`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.db.query(
      `SELECT * FROM market_prices ${where} ORDER BY recorded_at DESC, commodity_name ASC`,
      params,
    );
    return res.rows;
  }

  async compareMarkets(cropCode?: string) {
    const code = (cropCode || 'TEFF').toUpperCase();
    const res = await this.db.query(
      `SELECT crop_code, commodity_name, market_name, region, unit, wholesale_price, retail_price, currency, source, is_verified_source, recorded_at
       FROM market_prices
       WHERE crop_code = $1
       ORDER BY wholesale_price ASC`,
      [code],
    );
    return res.rows;
  }

  async listInputProducts(query: { category?: string; q?: string }) {
    const conds = [`ip.is_active = TRUE`, `COALESCE(ip.status, 'PUBLISHED') IN ('PUBLISHED', 'ACTIVE')`];
    const params: unknown[] = [];
    if (query.category) {
      params.push(query.category.toUpperCase());
      conds.push(`ip.category = $${params.length}`);
    }
    if (query.q) {
      params.push(`%${query.q.toLowerCase()}%`);
      conds.push(`(LOWER(ip.name) LIKE $${params.length} OR LOWER(ip.description) LIKE $${params.length})`);
    }
    const res = await this.db.query(
      `SELECT ip.*, s.business_name, s.location AS supplier_location, s.verification_status
       FROM input_products ip
       JOIN suppliers s ON s.id = ip.supplier_id
       WHERE ${conds.join(' AND ')}
       ORDER BY ip.created_at DESC`,
      params,
    );
    return res.rows;
  }

  async createInputProduct(user: AuthUser, input: unknown) {
    const parsed = InputProductSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid input product fields', HttpStatus.BAD_REQUEST);
    }

    let sup = await this.db.query<{ id: string }>(`SELECT id FROM suppliers WHERE user_id = $1`, [user.id]);
    if (sup.rowCount === 0) {
      sup = await this.db.query<{ id: string }>(
        `INSERT INTO suppliers (user_id, business_name, location, verification_status)
         VALUES ($1, $2, 'Oromia', 'PENDING') RETURNING id`,
        [user.id, user.fullName],
      );
    }
    const d = parsed.data;
    const urls = d.imageUrls?.length ? d.imageUrls : d.imageUrl ? [d.imageUrl] : [];
    const primaryUrl = d.imageUrl ?? urls[0] ?? null;
    const isActive = d.status === 'PUBLISHED';
    const res = await this.db.query(
      `INSERT INTO input_products (supplier_id, name, category, description, price, stock_quantity, unit, image_url, image_urls_json, status, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
       RETURNING *`,
      [
        sup.rows[0].id,
        d.name,
        d.category,
        d.description,
        d.price.toFixed(2),
        d.stockQuantity.toFixed(2),
        d.unit,
        primaryUrl,
        JSON.stringify(urls),
        d.status,
        isActive,
      ],
    );
    return res.rows[0];
  }

  async listMyInputProducts(userId: string) {
    const res = await this.db.query(
      `SELECT ip.*, s.business_name, s.location AS supplier_location, s.verification_status
       FROM input_products ip
       JOIN suppliers s ON s.id = ip.supplier_id
       WHERE s.user_id = $1
       ORDER BY ip.created_at DESC`,
      [userId],
    );
    return res.rows;
  }

  async updateInputProduct(user: AuthUser, productId: string, input: unknown) {
    const cur = await this.db.query<{
      id: string;
      supplier_user_id: string;
      name: string;
      category: string;
      description: string;
      price: string;
      stock_quantity: string;
      unit: string;
      status?: string;
      is_active: boolean;
      image_url: string | null;
    }>(
      `SELECT ip.*, s.user_id AS supplier_user_id
       FROM input_products ip JOIN suppliers s ON s.id = ip.supplier_id
       WHERE ip.id = $1`,
      [productId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Input product not found', HttpStatus.NOT_FOUND);
    const row = cur.rows[0];
    if (row.supplier_user_id !== user.id && !isSuperAdminUser(user) && !hasEffectiveRole(user, 'ADMIN')) {
      throw new ApiDomainError('FORBIDDEN', 'Only product owner can update this input product', HttpStatus.FORBIDDEN);
    }
    const UpdateInputSchema = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      category: z.string().trim().min(2).max(60).optional(),
      unit: z.string().trim().min(1).max(32).optional(),
      description: z.string().trim().max(2000).optional(),
      price: z.coerce.number().positive().optional(),
      stockQuantity: z.coerce.number().min(0).optional(),
      isActive: z.boolean().optional(),
      status: z.enum(['PUBLISHED', 'ACTIVE', 'PAUSED', 'ARCHIVED']).optional(),
      imageUrl: z.string().max(1000).nullable().optional(),
      imageUrls: z.array(z.string().max(1000)).max(8).optional(),
    });
    const parsedPatch = UpdateInputSchema.safeParse(input || {});
    if (!parsedPatch.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid input product update fields', HttpStatus.BAD_REQUEST);
    }
    const patch = parsedPatch.data;
    const nextStatus = patch.status || (patch.isActive === false ? 'ARCHIVED' : row.status || 'PUBLISHED');
    const nextActive = patch.status ? ['PUBLISHED', 'ACTIVE'].includes(patch.status) : (patch.isActive !== undefined ? Boolean(patch.isActive) : row.is_active);
    const updated = await this.db.query(
      `UPDATE input_products
       SET name = $1, category = $2, unit = $3, description = $4, price = $5, stock_quantity = $6, is_active = $7,
           status = $8, image_url = COALESCE($9, image_url),
           image_urls_json = COALESCE($10::jsonb, image_urls_json), updated_at = NOW()
       WHERE id = $11 RETURNING *`,
      [
        patch.name?.trim() || row.name,
        patch.category?.trim().toUpperCase() || row.category,
        patch.unit?.trim() || row.unit,
        patch.description !== undefined ? patch.description.trim() : row.description,
        patch.price !== undefined && Number(patch.price) > 0 ? Number(patch.price).toFixed(2) : row.price,
        patch.stockQuantity !== undefined && Number(patch.stockQuantity) >= 0 ? Number(patch.stockQuantity).toFixed(2) : row.stock_quantity,
        nextActive,
        nextStatus,
        patch.imageUrl ?? (patch.imageUrls?.[0] ?? null),
        patch.imageUrls ? JSON.stringify(patch.imageUrls) : null,
        productId,
      ],
    );
    return updated.rows[0];
  }

  async archiveInputProduct(user: AuthUser, productId: string) {
    return this.updateInputProduct(user, productId, { status: 'ARCHIVED', isActive: false });
  }

  async createInputOrder(user: AuthUser, input: unknown) {
    const parsed = InputOrderCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid input order details', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    return await this.db.transaction(async (tx) => {
      const prodRes = await tx.query<{
        id: string;
        supplier_id: string;
        supplier_user_id: string;
        name: string;
        price: string;
        stock_quantity: string;
        is_active: boolean;
      }>(
        `SELECT ip.id, ip.supplier_id, s.user_id AS supplier_user_id, ip.name, ip.price, ip.stock_quantity, ip.is_active
         FROM input_products ip JOIN suppliers s ON s.id = ip.supplier_id
         WHERE ip.id = $1 FOR UPDATE`,
        [d.inputProductId],
      );
      if (prodRes.rowCount === 0 || !prodRes.rows[0].is_active) {
        throw new ApiDomainError('NOT_FOUND', 'Input product not available', HttpStatus.NOT_FOUND);
      }
      const prod = prodRes.rows[0];
      if (prod.supplier_user_id === user.id) {
        throw new ApiDomainError('SELF_ORDER_FORBIDDEN', 'Suppliers cannot order their own inputs', HttpStatus.BAD_REQUEST);
      }
      if (Number(prod.stock_quantity) < d.quantity) {
        throw new ApiDomainError('INSUFFICIENT_STOCK', 'Requested quantity exceeds available supplier stock', HttpStatus.BAD_REQUEST);
      }
      await tx.query(`UPDATE input_products SET stock_quantity = stock_quantity - $1 WHERE id = $2`, [
        d.quantity.toFixed(2),
        prod.id,
      ]);

      // Auto-select supplier's default active bank/Telebirr account
      const bankRes = await tx.query<{ id: string }>(
        `SELECT id FROM bank_accounts
         WHERE user_id = $1 AND is_active = TRUE
         ORDER BY is_default DESC, created_at ASC LIMIT 1`,
        [prod.supplier_user_id],
      );
      const selectedBankAccountId = bankRes.rows[0]?.id ?? null;

      let arrType = d.deliveryArrangementType ?? 'NOT_ARRANGED';
      let payer = d.transportationPayer ?? (arrType === 'BUYER_ARRANGED' ? 'BUYER_PAYS' : 'BUYER_PAYS');
      let transportCost = d.transportCostEtb ?? 0;
      let transportServiceId: string | null = null;
      let transportProviderName: string | null = null;
      let deliveryStatus = 'NOT_ARRANGED';

      if (d.publishedRoutePriceId) {
        const rpRes = await tx.query<{
          price_etb: string;
          transport_service_id: string;
          provider_name: string;
        }>(
          `SELECT rp.price_etb, rp.transport_service_id, u.full_name AS provider_name
           FROM transport_route_prices rp
           JOIN transport_services ts ON ts.id = rp.transport_service_id
           JOIN users u ON u.id = ts.provider_user_id
           WHERE rp.id = $1 AND rp.is_active = TRUE AND ts.is_available = TRUE`,
          [d.publishedRoutePriceId],
        );
        if (rpRes.rowCount === 0) {
          throw new ApiDomainError('NOT_FOUND', 'Selected route price is not available', HttpStatus.NOT_FOUND);
        }
        arrType = 'PLATFORM_ASSISTED';
        payer = 'BUYER_PAYS';
        transportCost = Number(rpRes.rows[0].price_etb);
        transportServiceId = rpRes.rows[0].transport_service_id;
        transportProviderName = rpRes.rows[0].provider_name;
        deliveryStatus = 'ARRANGED';
      } else if (d.transportServiceId) {
        const tsRes = await tx.query<{ id: string; provider_name: string; base_rate_etb: string }>(
          `SELECT ts.id, u.full_name AS provider_name, ts.base_rate_etb
           FROM transport_services ts JOIN users u ON u.id = ts.provider_user_id
           WHERE ts.id = $1 AND ts.is_available = TRUE`,
          [d.transportServiceId],
        );
        if (tsRes.rowCount === 0) {
          throw new ApiDomainError('NOT_FOUND', 'Selected transport provider is not available', HttpStatus.NOT_FOUND);
        }
        arrType = 'PLATFORM_ASSISTED';
        transportServiceId = tsRes.rows[0].id;
        transportProviderName = tsRes.rows[0].provider_name;
        if (d.transportCostEtb === undefined) {
          transportCost = Number(tsRes.rows[0].base_rate_etb);
        }
        deliveryStatus = 'ARRANGED';
      } else if (d.deliveryArrangementType) {
        deliveryStatus = 'ARRANGED';
        if (arrType === 'BUYER_ARRANGED') {
          transportCost = 0;
          payer = 'BUYER_PAYS';
        }
      }

      const unitPrice = Number(prod.price);
      const total = unitPrice * d.quantity;
      const orderRes = await tx.query(
        `INSERT INTO input_orders (
           input_product_id, supplier_id, buyer_user_id, quantity, unit_price, total_amount,
           delivery_location, notes, selected_bank_account_id,
           delivery_arrangement_type, arranged_by_user_id, transportation_payer,
           transport_cost_etb, transport_service_id, transport_provider_name,
           delivery_status, pickup_location
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING *`,
        [
          prod.id,
          prod.supplier_id,
          user.id,
          d.quantity.toFixed(2),
          unitPrice.toFixed(2),
          total.toFixed(2),
          d.deliveryLocation,
          d.notes,
          selectedBankAccountId,
          arrType,
          d.deliveryArrangementType ? user.id : null,
          payer,
          transportCost.toFixed(2),
          transportServiceId,
          transportProviderName,
          deliveryStatus,
          d.pickupLocation || '',
        ],
      );
      await emitNotification(tx, {
        userId: prod.supplier_user_id,
        type: 'INPUT_ORDER_PLACED',
        titleKey: 'notif.input_order.title',
        bodyKey: 'notif.input_order.body',
        params: { product: prod.name, quantity: d.quantity },
        linkPath: '/supplier',
        dedupeKey: `input-order-placed-${orderRes.rows[0].id}`,
      });
      return orderRes.rows[0];
    });
  }

  async listInputOrders(user: AuthUser) {
    const isSup = hasEffectiveRole(user, 'INPUT_SUPPLIER', 'SUPPLIER');
    const isFinOrAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN');
    const where = isFinOrAdmin ? '1=1' : isSup ? `s.user_id = $1 AND io.status <> 'CANCELLED'` : 'io.buyer_user_id = $1';
    const params = isFinOrAdmin ? [] : [user.id];
    const res = await this.db.query<{
      status: string;
      selected_account_number: string | null;
      [key: string]: unknown;
    }>(
      `SELECT io.*, ip.name AS product_name, ip.unit, ip.category,
         s.business_name AS supplier_name, s.user_id AS supplier_user_id,
         u.full_name AS buyer_name,
         ba.bank_name AS selected_bank_name,
         ba.account_holder_name AS selected_account_holder,
         ba.account_number AS selected_account_number
       FROM input_orders io
       JOIN input_products ip ON ip.id = io.input_product_id
       JOIN suppliers s ON s.id = io.supplier_id
       JOIN users u ON u.id = io.buyer_user_id
       LEFT JOIN bank_accounts ba ON ba.id = io.selected_bank_account_id
       WHERE ${where}
       ORDER BY io.created_at DESC`,
      params,
    );
    return res.rows.map((r) => {
      const revealFull = isFinOrAdmin || isSup || ['CONFIRMED', 'DISPATCHED', 'DELIVERED'].includes(r.status);
      return {
        ...r,
        selected_account_number: r.selected_account_number
          ? revealFull
            ? r.selected_account_number
            : `${'*'.repeat(Math.max(4, r.selected_account_number.length - 4))}${r.selected_account_number.slice(-4)}`
          : null,
      };
    });
  }

  async updateInputOrderStatus(user: AuthUser, orderId: string, input: unknown) {
    const bodySchema = z.object({
      status: z.enum(['CONFIRMED', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REJECTED']).optional(),
      paymentStatus: z.enum(['PENDING', 'SUBMITTED', 'PAID', 'REJECTED']).optional(),
      selectedBankAccountId: z.string().uuid().optional().nullable(),
      paymentReference: z.string().trim().max(160).optional(),
      receiptUrl: z.string().trim().max(400).optional(),
      deliveryArrangementType: z.enum(['SUPPLIER_ARRANGED', 'BUYER_ARRANGED', 'PLATFORM_ASSISTED']).optional(),
      transportationPayer: z.enum(['BUYER_PAYS', 'SUPPLIER_PAYS', 'SHARED', 'INCLUDED']).optional(),
      transportCostEtb: z.coerce.number().min(0).optional(),
      transportServiceId: z.string().uuid().optional().nullable(),
      deliveryStatus: z.enum(['NOT_ARRANGED', 'ARRANGED', 'IN_TRANSIT', 'DELIVERED']).optional(),
      pickupLocation: z.string().trim().max(240).optional(),
      deliveryVehicleInfo: z.string().trim().max(240).optional(),
      transportPaymentStatus: z.enum(['UNPAID', 'SUBMITTED', 'VERIFIED', 'REJECTED']).optional(),
      transportPaymentRef: z.string().trim().max(160).optional(),
      transportReceiptUrl: z.string().trim().max(400).optional(),
      deliveryEvidenceUrl: z.string().trim().max(400).optional(),
    });
    const parsedBody = bodySchema.safeParse(input || {});
    if (!parsedBody.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid input order update fields', HttpStatus.BAD_REQUEST);
    }
    const body = parsedBody.data;
    return await this.db.transaction(async (tx) => {
      const curRes = await tx.query<{
        id: string;
        input_product_id: string;
        quantity: string;
        buyer_user_id: string;
        supplier_user_id: string;
        status: string;
        payment_status: string;
        delivery_arrangement_type: string;
        arranged_by_user_id: string | null;
        transportation_payer: string;
        transport_cost_etb: string;
        delivery_status: string;
        pickup_location: string;
        delivery_vehicle_info: string;
        transport_payment_status: string;
        transport_verified_by: string | null;
      }>(
        `SELECT io.*, s.user_id AS supplier_user_id
         FROM input_orders io JOIN suppliers s ON s.id = io.supplier_id
         WHERE io.id = $1 FOR UPDATE`,
        [orderId],
      );
      if (curRes.rowCount === 0) throw new ApiDomainError('ORDER_NOT_FOUND', 'Input order not found', HttpStatus.NOT_FOUND);
      const ord = curRes.rows[0];
      const isSupplier = ord.supplier_user_id === user.id;
      const isBuyer = ord.buyer_user_id === user.id;
      const isFin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN');
      if (!isSupplier && !isBuyer && !isFin) {
        throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
      }

      if (body.paymentReference || body.paymentStatus || body.receiptUrl) {
        if ((body.paymentStatus === 'PAID' || body.paymentStatus === 'REJECTED') && ((!isSupplier && !isFin) || (isBuyer && !isFin))) {
          throw new ApiDomainError('FORBIDDEN', 'Only supplier or finance admin may verify payment', HttpStatus.FORBIDDEN);
        }
      }

      if (body.selectedBankAccountId) {
        if (!isSupplier && !isFin) {
          throw new ApiDomainError('FORBIDDEN', 'Only supplier may select payout account', HttpStatus.FORBIDDEN);
        }
        const bkRes = await tx.query<{ id: string; user_id: string; is_active: boolean }>(
          `SELECT id, user_id, is_active FROM bank_accounts WHERE id = $1`,
          [body.selectedBankAccountId],
        );
        if (bkRes.rowCount === 0 || !bkRes.rows[0].is_active || bkRes.rows[0].user_id !== ord.supplier_user_id) {
          throw new ApiDomainError('VALIDATION_ERROR', 'Selected payout account must belong to supplier and be active', HttpStatus.BAD_REQUEST);
        }
      }

      let chosenTransportProvider: { id: string; provider_name: string; base_rate_etb: string; provider_user_id: string } | null = null;
      if (body.transportServiceId) {
        const tsRes = await tx.query<{ id: string; provider_name: string; base_rate_etb: string; provider_user_id: string }>(
          `SELECT ts.id, u.full_name AS provider_name, ts.base_rate_etb, ts.provider_user_id
           FROM transport_services ts JOIN users u ON u.id = ts.provider_user_id
           WHERE ts.id = $1 AND ts.is_available = TRUE`,
          [body.transportServiceId],
        );
        if (tsRes.rowCount === 0) {
          throw new ApiDomainError('NOT_FOUND', 'Selected transport provider is not available', HttpStatus.NOT_FOUND);
        }
        chosenTransportProvider = tsRes.rows[0];
      }

      if (body.status) {
        if (['CONFIRMED', 'DISPATCHED', 'REJECTED'].includes(body.status) && !isSupplier && !isFin) {
          throw new ApiDomainError('FORBIDDEN', 'Only supplier can confirm, dispatch, or reject this order', HttpStatus.FORBIDDEN);
        }
        if (body.status === 'DELIVERED' && !isBuyer && !isSupplier && !isFin) {
          throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
        }
        if (body.status === 'CANCELLED' && (!isBuyer || ord.status !== 'REQUESTED') && !isFin) {
          throw new ApiDomainError('FORBIDDEN', 'Only buyer may cancel a requested input order before confirmation', HttpStatus.FORBIDDEN);
        }
        if (['REJECTED', 'CANCELLED'].includes(body.status) && !['REJECTED', 'CANCELLED'].includes(ord.status)) {
          await tx.query(`UPDATE input_products SET stock_quantity = stock_quantity + $1 WHERE id = $2`, [
            ord.quantity,
            ord.input_product_id,
          ]);
        }
      }

      if (body.transportPaymentStatus && ['VERIFIED', 'REJECTED'].includes(body.transportPaymentStatus)) {
        let isAssignedTransporter = false;
        const tsId = (ord as { transport_service_id?: string | null }).transport_service_id;
        if (tsId) {
          const tsOwner = await tx.query<{ provider_user_id: string }>(
            `SELECT provider_user_id FROM transport_services WHERE id = $1`,
            [tsId],
          );
          isAssignedTransporter = tsOwner.rows[0]?.provider_user_id === user.id;
        }
        const canVerifyTransport =
          isFin ||
          hasEffectiveRole(user, 'LOGISTICS_ADMIN') ||
          isAssignedTransporter ||
          (isSupplier && !tsId);
        if (!canVerifyTransport || (isBuyer && !isFin)) {
          throw new ApiDomainError('FORBIDDEN', 'Only assigned deliverer, supplier, or finance admin can verify transport payment', HttpStatus.FORBIDDEN);
        }
      }

      const nextStatus = body.status ?? ord.status;
      const nextPayStatus = body.paymentStatus ?? ((body.paymentReference || body.receiptUrl) && isBuyer ? 'SUBMITTED' : ord.payment_status);
      const nextTransPayStatus = body.transportPaymentStatus
        ? body.transportPaymentStatus
        : body.transportPaymentRef || body.transportReceiptUrl
          ? 'SUBMITTED'
          : ord.transport_payment_status;
      const nextTransVerifiedBy = body.transportPaymentStatus && ['VERIFIED', 'REJECTED'].includes(body.transportPaymentStatus)
        ? user.id
        : ord.transport_verified_by;
      const nextArrType = body.deliveryArrangementType && ['SUPPLIER_ARRANGED', 'BUYER_ARRANGED', 'PLATFORM_ASSISTED'].includes(body.deliveryArrangementType)
        ? body.deliveryArrangementType
        : ord.delivery_arrangement_type;
      const nextPayer = body.transportationPayer && ['BUYER_PAYS', 'SUPPLIER_PAYS', 'SHARED', 'INCLUDED'].includes(body.transportationPayer)
        ? body.transportationPayer
        : ord.transportation_payer;
      const nextCost = body.transportCostEtb !== undefined && Number(body.transportCostEtb) >= 0
        ? Number(body.transportCostEtb).toFixed(2)
        : chosenTransportProvider
          ? Number(chosenTransportProvider.base_rate_etb).toFixed(2)
          : ord.transport_cost_etb;
      const nextDelStatus = body.deliveryStatus && ['NOT_ARRANGED', 'ARRANGED', 'IN_TRANSIT', 'DELIVERED'].includes(body.deliveryStatus)
        ? body.deliveryStatus
        : body.deliveryArrangementType && ord.delivery_status === 'NOT_ARRANGED'
          ? 'ARRANGED'
          : ord.delivery_status;
      const nextArrangedBy = body.deliveryArrangementType ? user.id : ord.arranged_by_user_id;

      const updated = await tx.query(
        `UPDATE input_orders
         SET status = $1,
             payment_status = $2,
             payment_reference = COALESCE($3, payment_reference),
             receipt_url = COALESCE($4, receipt_url),
             delivery_arrangement_type = $5,
             arranged_by_user_id = $6,
             transportation_payer = $7,
             transport_cost_etb = $8,
             delivery_status = $9,
             pickup_location = COALESCE($10, pickup_location),
             delivery_vehicle_info = COALESCE($11, delivery_vehicle_info),
             transport_payment_status = $12,
             transport_payment_ref = COALESCE($13, transport_payment_ref),
             transport_receipt_url = COALESCE($14, transport_receipt_url),
             transport_verified_by = $15,
             delivery_evidence_url = COALESCE($16, delivery_evidence_url),
             selected_bank_account_id = COALESCE($18, selected_bank_account_id),
             transport_service_id = COALESCE($19, transport_service_id),
             transport_provider_name = COALESCE($20, transport_provider_name),
             updated_at = NOW()
         WHERE id = $17 RETURNING *`,
        [
          nextStatus,
          nextPayStatus,
          body.paymentReference?.trim() || null,
          body.receiptUrl?.trim() || null,
          nextArrType,
          nextArrangedBy,
          nextPayer,
          nextCost,
          nextDelStatus,
          body.pickupLocation !== undefined ? body.pickupLocation.trim() : null,
          body.deliveryVehicleInfo !== undefined ? body.deliveryVehicleInfo.trim() : null,
          nextTransPayStatus,
          body.transportPaymentRef?.trim() || null,
          body.transportReceiptUrl?.trim() || null,
          nextTransVerifiedBy,
          body.deliveryEvidenceUrl?.trim() || null,
          orderId,
          body.selectedBankAccountId ?? null,
          chosenTransportProvider?.id ?? null,
          chosenTransportProvider?.provider_name ?? null,
        ],
      );
      if (chosenTransportProvider && chosenTransportProvider.provider_user_id !== user.id) {
        await emitNotification(tx, {
          userId: chosenTransportProvider.provider_user_id,
          type: 'TRANSPORT_REQUEST',
          titleKey: 'notif.transport_request.title',
          bodyKey: 'notif.transport_request.body',
          params: { cargo: 'Agricultural input order' },
          linkPath: '/transport',
          dedupeKey: `inp-prov-${orderId}-${chosenTransportProvider.id}`,
        });
      }
      if (body.status && body.status !== ord.status) {
        const target = isSupplier ? ord.buyer_user_id : ord.supplier_user_id;
        await emitNotification(tx, {
          userId: target,
          type: 'INPUT_ORDER_STATUS',
          titleKey: 'notif.input_order_status.title',
          bodyKey: 'notif.input_order_status.body',
          params: { status: body.status },
          linkPath: isSupplier ? '/services?tab=inputs' : '/supplier',
          dedupeKey: `input-order-st-${orderId}-${body.status}`,
        });
      }
      if (nextPayStatus !== ord.payment_status) {
        const payTarget = nextPayStatus === 'SUBMITTED' ? ord.supplier_user_id : ord.buyer_user_id;
        await emitNotification(tx, {
          userId: payTarget,
          type: 'INPUT_PAYMENT_STATUS',
          titleKey: 'notif.payment_status.title',
          bodyKey: 'notif.payment_status.body',
          params: { status: nextPayStatus },
          linkPath: payTarget === ord.supplier_user_id ? '/supplier' : '/services?tab=inputs',
          dedupeKey: `input-order-pay-${orderId}-${nextPayStatus}`,
        });
      }
      if (nextTransPayStatus !== ord.transport_payment_status) {
        const tpTarget = nextTransPayStatus === 'SUBMITTED' ? ord.supplier_user_id : ord.buyer_user_id;
        await emitNotification(tx, {
          userId: tpTarget,
          type: 'TRANSPORT_PAYMENT_STATUS',
          titleKey: 'notif.transport_payment.title',
          bodyKey: 'notif.transport_payment.body',
          params: { status: nextTransPayStatus },
          linkPath: tpTarget === ord.supplier_user_id ? '/supplier' : '/services?tab=inputs',
          dedupeKey: `input-order-tpay-${orderId}-${nextTransPayStatus}`,
        });
      }
      return updated.rows[0];
    });
  }

  async deleteInputOrder(user: AuthUser, orderId: string) {
    return this.db.transaction(async (tx) => {
      const curRes = await tx.query<{
        id: string;
        input_product_id: string;
        quantity: string;
        buyer_user_id: string;
        supplier_user_id: string;
        status: string;
      }>(
        `SELECT io.id, io.input_product_id, io.quantity, io.buyer_user_id, io.status, s.user_id AS supplier_user_id
         FROM input_orders io JOIN suppliers s ON s.id = io.supplier_id
         WHERE io.id = $1 FOR UPDATE`,
        [orderId],
      );
      if (curRes.rowCount === 0) {
        throw new ApiDomainError('ORDER_NOT_FOUND', 'Input order not found', HttpStatus.NOT_FOUND);
      }
      const ord = curRes.rows[0];
      if (ord.buyer_user_id !== user.id && ord.supplier_user_id !== user.id && !isSuperAdminUser(user)) {
        throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
      }
      if (ord.status === 'DISPATCHED') {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot delete an input order currently in transit', HttpStatus.BAD_REQUEST);
      }
      if (ord.status === 'CONFIRMED') {
        await tx.query(
          `UPDATE input_products SET stock_quantity = stock_quantity + $1, updated_at = NOW() WHERE id = $2`,
          [ord.quantity, ord.input_product_id],
        );
      }
      await tx.query(`DELETE FROM input_orders WHERE id = $1`, [orderId]);
      return { deleted: true, id: orderId };
    });
  }

  async listExperts() {
    const res = await this.db.query(
      `SELECT e.id, e.user_id, e.specialization, e.qualifications, e.experience_years, e.verification_status,
         u.full_name, u.is_verified, u.avatar_url
       FROM experts e
       JOIN users u ON u.id = e.user_id
       WHERE e.verification_status = 'VERIFIED' AND u.account_status = 'ACTIVE'
       ORDER BY e.experience_years DESC`,
    );
    return res.rows;
  }

  async getMyExpertProfile(user: AuthUser) {
    const res = await this.db.query(
      `SELECT e.*, u.full_name, u.is_verified
       FROM experts e JOIN users u ON u.id = e.user_id
       WHERE e.user_id = $1`,
      [user.id],
    );
    return res.rows[0] ?? null;
  }

  async updateMyExpertProfile(user: AuthUser, input: unknown) {
    const parsed = ExpertProfileSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid consultant profile fields', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string }>(`SELECT id FROM experts WHERE user_id = $1`, [user.id]);
    const d = parsed.data;
    if (existing.rowCount === 0) {
      const initialStatus = isSuperAdminUser(user) ? 'VERIFIED' : 'PENDING';
      const created = await this.db.query(
        `INSERT INTO experts (user_id, specialization, qualifications, experience_years, is_available, availability_schedule, consultation_fee_etb, verification_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [user.id, d.specialization, d.qualifications, d.experienceYears, d.isAvailable, d.availabilitySchedule, d.consultationFeeEtb.toFixed(2), initialStatus],
      );
      return created.rows[0];
    }
    const updated = await this.db.query(
      `UPDATE experts
       SET specialization = $1, qualifications = $2, experience_years = $3,
           is_available = $4, availability_schedule = $5, consultation_fee_etb = $6
       WHERE user_id = $7 RETURNING *`,
      [d.specialization, d.qualifications, d.experienceYears, d.isAvailable, d.availabilitySchedule, d.consultationFeeEtb.toFixed(2), user.id],
    );
    return updated.rows[0];
  }

  async listConsultations(user: AuthUser) {
    const baseSelect = `SELECT c.*, fu.full_name AS farmer_name, fp.region AS farmer_region,
                               eu.full_name AS expert_name, e.specialization, e.user_id AS expert_user_id,
                               ba.bank_name AS expert_bank_name, ba.account_holder_name AS expert_account_holder, ba.account_number AS expert_account_number
                        FROM consultations c
                        JOIN farmer_profiles fp ON fp.id = c.farmer_id
                        JOIN users fu ON fu.id = fp.user_id
                        JOIN experts e ON e.id = c.expert_id
                        JOIN users eu ON eu.id = e.user_id
                        LEFT JOIN LATERAL (
                          SELECT bank_name, account_holder_name, account_number
                          FROM bank_accounts
                          WHERE user_id = e.user_id AND is_active = TRUE
                          ORDER BY is_default DESC, created_at DESC
                          LIMIT 1
                        ) ba ON TRUE`;
    if (isSuperAdminUser(user) || hasEffectiveRole(user, 'CONSULTANT_ADMIN')) {
      const res = await this.db.query(`${baseSelect} ORDER BY c.updated_at DESC`);
      return res.rows;
    }

    if (hasEffectiveRole(user, 'CONSULTANT', 'EXPERT')) {
      const exp = await this.db.query<{ id: string }>(`SELECT id FROM experts WHERE user_id = $1`, [user.id]);
      if (exp.rowCount === 0) return [];
      const res = await this.db.query(`${baseSelect} WHERE c.expert_id = $1 ORDER BY c.updated_at DESC`, [exp.rows[0].id]);
      return res.rows;
    }

    const profile = await this.farmers.ensureFarmerProfile(user.id);
    const res = await this.db.query(`${baseSelect} WHERE c.farmer_id = $1 ORDER BY c.updated_at DESC`, [profile.id]);
    return res.rows;
  }

  async createConsultation(user: AuthUser, input: unknown) {
    const parsed = ConsultationCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid consultation request', HttpStatus.BAD_REQUEST);
    }
    const profile = await this.farmers.ensureFarmerProfile(user.id);
    const exp = await this.db.query<{ id: string; user_id: string; consultation_fee_etb: string }>(
      `SELECT id, user_id, COALESCE(consultation_fee_etb, 0) AS consultation_fee_etb FROM experts WHERE id = $1`,
      [parsed.data.expertId],
    );
    if (exp.rowCount === 0) {
      throw new ApiDomainError('EXPERT_NOT_FOUND', 'Expert not found', HttpStatus.NOT_FOUND);
    }

    const row = await this.db.transaction(async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO consultations (farmer_id, expert_id, subject, description, crop_or_livestock, attachment_url, fee_etb, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING')
         RETURNING *`,
        [
          profile.id,
          parsed.data.expertId,
          parsed.data.subject,
          parsed.data.description,
          parsed.data.cropOrLivestock || '',
          parsed.data.attachmentUrl ?? null,
          Number(exp.rows[0].consultation_fee_etb || 0).toFixed(2),
        ],
      );
      const consultId = inserted.rows[0].id;
      await tx.query(
        `INSERT INTO consultation_messages (consultation_id, sender_user_id, sender_role, message_type, body, attachment_url)
         VALUES ($1, $2, 'FARMER', $3, $4, $5)`,
        [
          consultId,
          user.id,
          parsed.data.attachmentUrl ? 'EVIDENCE' : 'MESSAGE',
          parsed.data.description,
          parsed.data.attachmentUrl ?? null,
        ],
      );
      await emitNotification(tx, {
        userId: exp.rows[0].user_id,
        type: 'CONSULTATION_REQUESTED',
        titleKey: 'notif.consultation_requested.title',
        bodyKey: 'notif.consultation_requested.body',
        params: { subject: parsed.data.subject },
        linkPath: '/consultations',
        dedupeKey: `consult-req-${consultId}`,
      });
      return inserted.rows[0];
    });

    return row;
  }

  private async loadAuthorizedConsultation(user: AuthUser, consultationId: string) {
    const cRes = await this.db.query<{
      id: string;
      expert_user_id: string;
      farmer_user_id: string;
      subject: string;
      status: string;
    }>(
      `SELECT c.id, eu.id AS expert_user_id, fp.user_id AS farmer_user_id, c.subject, c.status
       FROM consultations c
       JOIN experts e ON e.id = c.expert_id
       JOIN users eu ON eu.id = e.user_id
       JOIN farmer_profiles fp ON fp.id = c.farmer_id
       WHERE c.id = $1`,
      [consultationId],
    );
    if (cRes.rowCount === 0) {
      throw new ApiDomainError('CONSULTATION_NOT_FOUND', 'Consultation not found', HttpStatus.NOT_FOUND);
    }
    const c = cRes.rows[0];
    const isAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'CONSULTANT_ADMIN');
    if (!isAdmin && c.expert_user_id !== user.id && c.farmer_user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only assigned farmer and consultant may access this consultation', HttpStatus.FORBIDDEN);
    }
    return c;
  }

  async listConsultationMessages(user: AuthUser, consultationId: string) {
    await this.loadAuthorizedConsultation(user, consultationId);
    const res = await this.db.query(
      `SELECT cm.*, u.full_name AS sender_name
       FROM consultation_messages cm
       JOIN users u ON u.id = cm.sender_user_id
       WHERE cm.consultation_id = $1
       ORDER BY cm.created_at ASC`,
      [consultationId],
    );
    return res.rows;
  }

  async postConsultationMessage(user: AuthUser, consultationId: string, input: unknown) {
    const parsed = ConsultationMessageSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid consultation message', HttpStatus.BAD_REQUEST);
    }
    const c = await this.loadAuthorizedConsultation(user, consultationId);
    const d = parsed.data;
    const isConsultant = hasEffectiveRole(user, 'CONSULTANT', 'EXPERT') || c.expert_user_id === user.id;

    if (d.messageType === 'RECOMMENDATION' && !isConsultant && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only consultants can issue clinical recommendations', HttpStatus.FORBIDDEN);
    }

    const senderRole = isConsultant ? 'CONSULTANT' : 'FARMER';
    const nextStatus =
      d.nextStatus ??
      (isConsultant
        ? d.followUpDate
          ? 'FOLLOW_UP'
          : 'RESPONDED'
        : c.status === 'CLOSED'
          ? 'IN_PROGRESS'
          : c.status);

    const msg = await this.db.transaction(async (tx) => {
      const mRes = await tx.query(
        `INSERT INTO consultation_messages (consultation_id, sender_user_id, sender_role, message_type, body, attachment_url)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [consultationId, user.id, senderRole, d.messageType, d.body, d.attachmentUrl ?? null],
      );
      await tx.query(
        `UPDATE consultations
         SET status = $1,
             expert_response = CASE WHEN $2 = 'CONSULTANT' THEN $3 ELSE expert_response END,
             follow_up_date = COALESCE($4::date, follow_up_date),
             updated_at = NOW()
         WHERE id = $5`,
        [nextStatus, senderRole, d.body, d.followUpDate || null, consultationId],
      );
      const notifyTarget = senderRole === 'CONSULTANT' ? c.farmer_user_id : c.expert_user_id;
      if (notifyTarget !== user.id) {
        await emitNotification(tx, {
          userId: notifyTarget,
          type: 'CONSULTATION_RESPONDED',
          titleKey: 'notif.consultation_responded.title',
          bodyKey: 'notif.consultation_responded.body',
          params: { subject: c.subject },
          linkPath: '/consultations',
        });
      }
      return mRes.rows[0];
    });

    return msg;
  }

  async respondToConsultation(user: AuthUser, consultationId: string, input: unknown) {
    const parsed = ConsultationRespondSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid consultation response', HttpStatus.BAD_REQUEST);
    }

    const c = await this.loadAuthorizedConsultation(user, consultationId);
    if (!isSuperAdminUser(user) && c.expert_user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only assigned consultant can respond', HttpStatus.FORBIDDEN);
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE consultations
         SET expert_response = $1, status = $2, follow_up_date = COALESCE($3::date, follow_up_date), updated_at = NOW()
         WHERE id = $4`,
        [parsed.data.response, parsed.data.status, parsed.data.followUpDate || null, consultationId],
      );
      await tx.query(
        `INSERT INTO consultation_messages (consultation_id, sender_user_id, sender_role, message_type, body)
         VALUES ($1, $2, 'CONSULTANT', 'RECOMMENDATION', $3)`,
        [consultationId, user.id, parsed.data.response],
      );
      await emitNotification(tx, {
        userId: c.farmer_user_id,
        type: 'CONSULTATION_RESPONDED',
        titleKey: 'notif.consultation_responded.title',
        bodyKey: 'notif.consultation_responded.body',
        params: { subject: c.subject },
        linkPath: '/consultations',
      });
    });

    return { id: consultationId, status: parsed.data.status, expert_response: parsed.data.response };
  }

  async getWeatherForecast(region?: string) {
    let liveRows: Record<string, unknown>[] | null = null;
    if (process.env.NODE_ENV !== 'test') {
      const now = Date.now();
      if (liveWeatherCache && now - liveWeatherCache.fetchedAt < 3600_000) {
        liveRows = liveWeatherCache.rows;
      } else {
        try {
          const lats = ETHIOPIA_WEATHER_HUBS.map((h) => h.lat).join(',');
          const lons = ETHIOPIA_WEATHER_HUBS.map((h) => h.lon).join(',');
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean&forecast_days=3&timezone=Africa%2FAddis_Ababa`;
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2500);
          const resp = await fetch(url, { signal: ctrl.signal });
          clearTimeout(timer);
          if (resp.ok) {
            const payload = (await resp.json()) as Array<{
              daily?: {
                time?: string[];
                weather_code?: number[];
                temperature_2m_max?: number[];
                temperature_2m_min?: number[];
                precipitation_sum?: number[];
                relative_humidity_2m_mean?: number[];
              };
            }>;
            const list = Array.isArray(payload) ? payload : [payload];
            const parsed: Record<string, unknown>[] = [];
            list.forEach((loc, idx) => {
              const hub = ETHIOPIA_WEATHER_HUBS[idx];
              const d = loc.daily;
              if (!hub || !d?.time) return;
              d.time.forEach((day, di) => {
                const rain = Number(d.precipitation_sum?.[di] ?? 0);
                const wmo = Number(d.weather_code?.[di] ?? 2);
                const { condition, advisory } = mapWmoToCondition(wmo, rain);
                parsed.push({
                  id: `live-${idx}-${di}`,
                  region: hub.region,
                  forecast_date: day,
                  condition_code: condition,
                  temp_min: Number(d.temperature_2m_min?.[di] ?? 14).toFixed(1),
                  temp_max: Number(d.temperature_2m_max?.[di] ?? 25).toFixed(1),
                  rainfall_mm: rain.toFixed(1),
                  humidity_pct: Math.round(Number(d.relative_humidity_2m_mean?.[di] ?? 50)),
                  advisory_code: advisory,
                  source: 'Ethiopian Live Agro-Met Feed (Open-Meteo)',
                });
              });
            });
            if (parsed.length > 0) {
              liveWeatherCache = { fetchedAt: now, rows: parsed };
              liveRows = parsed;
            }
          }
        } catch {
          // Fallback cleanly to PostgreSQL weather_reports
        }
      }
    }

    let forecastRows: Record<string, unknown>[];
    if (liveRows && liveRows.length > 0) {
      forecastRows = region
        ? liveRows.filter((r) => String(r.region).toLowerCase().includes(region.toLowerCase()))
        : liveRows;
    } else {
      const params: unknown[] = [];
      let where = '';
      if (region) {
        params.push(`%${region.toLowerCase()}%`);
        where = `WHERE LOWER(region) LIKE $1`;
      }
      const forecasts = await this.db.query(
        `SELECT * FROM weather_reports ${where} ORDER BY forecast_date ASC`,
        params,
      );
      forecastRows = forecasts.rows as Record<string, unknown>[];
    }

    const alerts = await this.db.query(
      `SELECT * FROM weather_alerts WHERE valid_until > NOW() ORDER BY created_at DESC`,
    );
    return {
      forecasts: forecastRows,
      alerts: alerts.rows,
      limitationNoteKey: 'weather.limitation_notice',
    };
  }

  async aiAsk(input: unknown) {
    const parsed = AiAskSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid AI question', HttpStatus.BAD_REQUEST);
    }
    const q = parsed.data.question.toLowerCase();
    const crop = (parsed.data.cropCode || 'GENERAL').toUpperCase();
    const lang = parsed.data.lang || 'en';

    const isAgriTopic =
      /(crop|farm|seed|plant|harvest|yield|teff|wheat|maize|corn|coffee|tomato|onion|potato|sorghum|sesame|bean|barley|fertilizer|dap|urea|npsb|compost|lime|soil|ph|water|irrigat|rain|drought|rust|blight|pest|worm|insect|fung|rot|rotat|legume|intercrop|livestock|cattle|poultry|storage|warehouse|market|price|xaaf|qonna|midhaan|biqilt|sanyii|xaa|bishaan|jallisi|biyyoo|nooraa|dhukkub|wagaa|marsaa|ግብርና|ሰብል|ጤፍ|ስንዴ|በቆሎ|ቲማቲም|ሽንኩርት|ዘር|ማዳበሪያ|አፈር|ኖራ|ውሃ|መስኖ|በሽታ|ዋግ|ተባይ|ማፈራረቅ)/i.test(
        q,
      );

    let guidanceKey = 'ai.guidance.general';
    let confidenceLevel: 'LOW' | 'MODERATE' = 'MODERATE';
    let recommendExpertEscalation = false;

    if (!isAgriTopic) {
      guidanceKey = 'ai.guidance.off_topic';
      confidenceLevel = 'LOW';
    } else if (/(fertilizer|dap|urea|npsb|compost|nutrient|xaa|ማዳበሪያ|ዩሪያ|ኮምፖስት)/i.test(q)) {
      guidanceKey = 'ai.guidance.fertilizer';
    } else if (/(rust|blight|pest|worm|insect|disease|fung|spot|dhukkub|wagaa|በሽታ|ዋግ|ተባይ)/i.test(q)) {
      guidanceKey = 'ai.guidance.pest';
      recommendExpertEscalation = true;
    } else if (/(water|irrigat|rain|moisture|drought|bishaan|jallisi|መስኖ|ውሃ|እርጥበት)/i.test(q)) {
      guidanceKey = 'ai.guidance.irrigation';
    } else if (/(soil|ph|acid|lime|vertisol|clay|biyyoo|nooraa|አፈር|ኖራ|አሲድ)/i.test(q)) {
      guidanceKey = 'ai.guidance.soil';
    } else if (/(rotat|legume|intercrop|fallow|marsaa|ማፈራረቅ)/i.test(q)) {
      guidanceKey = 'ai.guidance.rotation';
    }

    let answerText: string | undefined;
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (geminiKey && isAgriTopic) {
      try {
        const langName = lang === 'am' ? 'Amharic' : lang === 'om' ? 'Afaan Oromoo' : 'English';
        const prompt = `You are EthioAgri AI Advisor for Ethiopian farmers. Reply concisely in ${langName} (max 4 sentences) about crop "${crop}". Question: "${parsed.data.question}". Include practical Ethiopian agronomic steps and state uncertainty; remind them to confirm chemical treatments with a certified agricultural consultant.`;
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text) answerText = text;
        }
      } catch {
        // Fallback to deterministic guidanceKey
      }
    }

    return {
      cropCode: crop,
      guidanceKey,
      ...(answerText ? { answerText } : {}),
      confidenceLevel,
      disclaimerKey: 'ai.disclaimer',
      recommendExpertEscalation,
    };
  }

  async aiCropDiagnosis(user: AuthUser | undefined, input: unknown) {
    const parsed = AiDiagnosisSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid diagnosis request', HttpStatus.BAD_REQUEST);
    }

    const s = parsed.data.symptoms.toLowerCase();
    let conditionKey = 'ai.diag.unknown';
    let confidence: 'LOW' | 'MODERATE' = 'LOW';
    let escalate = true;

    if (s.includes('yellow') || s.includes('rust') || s.includes('stripe') || s.includes('orange')) {
      conditionKey = 'ai.diag.rust_risk';
      confidence = 'MODERATE';
    } else if (s.includes('spot') || s.includes('blight') || s.includes('dark') || s.includes('rot')) {
      conditionKey = 'ai.diag.blight_risk';
      confidence = 'MODERATE';
    } else if (s.includes('hole') || s.includes('chew') || s.includes('worm') || s.includes('larva')) {
      conditionKey = 'ai.diag.armyworm_risk';
      confidence = 'MODERATE';
    }

    if (user && hasEffectiveRole(user, 'FARMER')) {
      const profile = await this.farmers.ensureFarmerProfile(user.id);
      const rep = await this.db.query<{ id: string }>(
        `INSERT INTO disease_reports (farmer_id, crop_code, symptoms, image_ref)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [profile.id, parsed.data.cropCode.toUpperCase(), parsed.data.symptoms, parsed.data.imageRef ?? null],
      );
      await this.db.query(
        `INSERT INTO diagnosis_results (report_id, possible_condition, confidence_level, recommendations, disclaimer, escalated_to_expert)
         VALUES ($1, $2, $3, 'Consult certified extension agent before chemical application', 'AI preliminary guidance only; not a confirmed diagnosis.', $4)`,
        [rep.rows[0].id, conditionKey, confidence, escalate],
      );
    }

    return {
      cropCode: parsed.data.cropCode.toUpperCase(),
      conditionKey,
      confidenceLevel: confidence,
      escalatedToExpertRecommended: escalate,
      disclaimerKey: 'ai.disclaimer',
    };
  }

  async listNotifications(userId: string, opts?: { unreadOnly?: boolean; limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(Number(opts?.limit) || 40, 1), 100);
    const offset = Math.max(Number(opts?.offset) || 0, 0);
    const unreadClause = opts?.unreadOnly ? 'AND is_read = FALSE' : '';
    const res = await this.db.query(
      `SELECT id, user_id, type, title_key, body_key, params_json, link_path, channel, delivery_status, is_read, created_at
       FROM notifications
       WHERE user_id = $1 ${unreadClause}
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset],
    );
    return res.rows;
  }

  async getUnreadNotificationCount(userId: string) {
    const res = await this.db.query<{ unread_count: string }>(
      `SELECT COUNT(*)::int AS unread_count FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
      [userId],
    );
    return { unreadCount: Number(res.rows[0]?.unread_count || 0) };
  }

  async listNotificationsPaged(userId: string, opts?: { unreadOnly?: boolean; limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(Number(opts?.limit) || 20, 1), 100);
    const offset = Math.max(Number(opts?.offset) || 0, 0);
    const unreadClause = opts?.unreadOnly ? 'AND is_read = FALSE' : '';
    const [itemsRes, countRes, unreadRes] = await Promise.all([
      this.db.query(
        `SELECT id, user_id, type, title_key, body_key, params_json, link_path, channel, delivery_status, is_read, created_at
         FROM notifications
         WHERE user_id = $1 ${unreadClause}
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      ),
      this.db.query<{ total: string }>(
        `SELECT COUNT(*)::int AS total FROM notifications WHERE user_id = $1 ${unreadClause}`,
        [userId],
      ),
      this.getUnreadNotificationCount(userId),
    ]);
    const total = Number(countRes.rows[0]?.total || 0);
    return {
      items: itemsRes.rows,
      total,
      unreadCount: unreadRes.unreadCount,
      limit,
      offset,
      hasMore: offset + itemsRes.rows.length < total,
    };
  }

  async markNotificationRead(userId: string, notificationId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificationId)) {
      throw new ApiDomainError('NOT_FOUND', 'Notification not found', HttpStatus.NOT_FOUND);
    }
    const res = await this.db.query<{ id: string }>(
      `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2 RETURNING id`,
      [notificationId, userId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Notification not found', HttpStatus.NOT_FOUND);
    }
    const { unreadCount } = await this.getUnreadNotificationCount(userId);
    return { read: true, id: notificationId, unreadCount };
  }

  async markAllNotificationsRead(userId: string) {
    const res = await this.db.query<{ id: string }>(
      `UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE RETURNING id`,
      [userId],
    );
    return { readAll: true, updatedCount: res.rowCount, unreadCount: 0 };
  }

  async deleteNotification(userId: string, notificationId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificationId)) {
      throw new ApiDomainError('NOT_FOUND', 'Notification not found', HttpStatus.NOT_FOUND);
    }
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM notifications WHERE id = $1 AND user_id = $2 RETURNING id`,
      [notificationId, userId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Notification not found', HttpStatus.NOT_FOUND);
    }
    const { unreadCount } = await this.getUnreadNotificationCount(userId);
    return { deleted: true, id: notificationId, unreadCount };
  }

  async clearReadNotifications(userId: string) {
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM notifications WHERE user_id = $1 AND is_read = TRUE RETURNING id`,
      [userId],
    );
    const { unreadCount } = await this.getUnreadNotificationCount(userId);
    return { cleared: true, deletedCount: res.rowCount, unreadCount };
  }

  async submitComplaint(user: AuthUser, input: unknown) {
    const parsed = ComplaintSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid complaint details', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const effectiveTargetId = d.targetId.trim() || user.id;
    const refCode = `CMP-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO complaints (reporter_id, target_type, target_id, reason, details, evidence_url, status, reference_code)
       VALUES ($1, $2, $3, $4, $5, $6, 'OPEN', $7)
       RETURNING id, reporter_id, target_type, target_id, reason, details, evidence_url, status,
                 resolution_note, reference_code, appeal_status, appeal_note, appealed_at,
                 appeal_resolution_note, created_at, updated_at`,
      [user.id, d.targetType, effectiveTargetId, d.reason, d.details, d.evidenceUrl ?? null, refCode],
    );
    await emitNotification(this.db, {
      userId: user.id,
      type: 'COMPLAINT_SUBMITTED',
      titleKey: 'notif.complaint_submitted.title',
      bodyKey: 'notif.complaint_submitted.body',
      params: { refCode },
      linkPath: '/complaints',
      dedupeKey: `complaint-open-${res.rows[0].id}`,
    });
    await emitAdminNotification(this.db, {
      type: 'COMPLAINT_SUBMITTED',
      titleKey: 'notif.complaint_submitted.title',
      bodyKey: 'notif.complaint_submitted.body',
      params: { refCode },
      linkPath: '/admin?section=operations',
      dedupeKey: `admin-complaint-open-${res.rows[0].id}`,
    });
    return res.rows[0];
  }

  async listMyComplaints(userId: string) {
    // Strip private staff investigation internal_notes from user view
    const res = await this.db.query(
      `SELECT id, reporter_id, target_type, target_id, reason, details, evidence_url, status,
              resolution_note, reference_code, appeal_status, appeal_note, appealed_at,
              appeal_resolution_note, created_at, updated_at
       FROM complaints
       WHERE reporter_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );
    return res.rows;
  }

  async submitComplaintAppeal(user: AuthUser, complaintId: string, input: { appealNote?: string }) {
    const note = (input?.appealNote || '').trim();
    if (note.length < 5) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Appeal justification is required', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.db.query<{ id: string; reporter_id: string; status: string; appeal_status: string }>(
      `SELECT id, reporter_id, status, appeal_status FROM complaints WHERE id = $1`,
      [complaintId],
    );
    if (existing.rowCount === 0) {
      throw new ApiDomainError('COMPLAINT_NOT_FOUND', 'Complaint not found', HttpStatus.NOT_FOUND);
    }
    const c = existing.rows[0];
    if (c.reporter_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only the original reporter can appeal this complaint', HttpStatus.FORBIDDEN);
    }
    if (!['RESOLVED', 'DISMISSED'].includes(c.status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Only resolved or dismissed complaints can be appealed', HttpStatus.BAD_REQUEST);
    }
    if (c.appeal_status !== 'NONE') {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'An appeal has already been submitted', HttpStatus.CONFLICT);
    }
    const res = await this.db.query(
      `UPDATE complaints
       SET appeal_status = 'SUBMITTED', appeal_note = $1, appealed_at = NOW(), updated_at = NOW()
       WHERE id = $2
       RETURNING id, reporter_id, target_type, target_id, reason, details, evidence_url, status,
                 resolution_note, reference_code, appeal_status, appeal_note, appealed_at,
                 appeal_resolution_note, created_at, updated_at`,
      [note, complaintId],
    );
    return res.rows[0];
  }

  async listAnnouncements() {
    const res = await this.db.query(
      `SELECT * FROM system_announcements
       WHERE is_active = TRUE
         AND status = 'PUBLISHED'
         AND (publish_at IS NULL OR publish_at <= NOW())
         AND (expires_at IS NULL OR expires_at > NOW())
       ORDER BY created_at DESC LIMIT 20`,
    );
    return res.rows;
  }

  async getNotificationPreferences(userId: string) {
    const res = await this.db.query<{ in_app: boolean; sms: boolean; email: boolean }>(
      `SELECT in_app, sms, email FROM notification_preferences WHERE user_id = $1`,
      [userId],
    );
    if (res.rowCount === 0) {
      await this.db.query(
        `INSERT INTO notification_preferences (user_id, in_app, sms, email) VALUES ($1, TRUE, FALSE, FALSE) ON CONFLICT (user_id) DO NOTHING`,
        [userId],
      );
      return { inApp: true, sms: false, email: false };
    }
    return {
      inApp: res.rows[0].in_app,
      sms: res.rows[0].sms,
      email: res.rows[0].email,
    };
  }

  async updateNotificationPreferences(userId: string, input: { inApp?: boolean; sms?: boolean; email?: boolean }) {
    const curr = await this.getNotificationPreferences(userId);
    const inApp = input.inApp !== undefined ? Boolean(input.inApp) : curr.inApp;
    const sms = input.sms !== undefined ? Boolean(input.sms) : curr.sms;
    const email = input.email !== undefined ? Boolean(input.email) : curr.email;
    await this.db.query(
      `INSERT INTO notification_preferences (user_id, in_app, sms, email)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET in_app = EXCLUDED.in_app, sms = EXCLUDED.sms, email = EXCLUDED.email`,
      [userId, inApp, sms, email],
    );
    return { inApp, sms, email };
  }

  async listLocations(filters: { level?: string; parentId?: string }) {
    const conds = [`is_active = TRUE`];
    const params: unknown[] = [];
    if (filters.level) {
      params.push(filters.level.toUpperCase());
      conds.push(`level = $${params.length}`);
    }
    if (filters.parentId) {
      params.push(filters.parentId);
      conds.push(`parent_id = $${params.length}`);
    }
    const res = await this.db.query(
      `SELECT id, level, parent_id, code, name_en, name_om, name_am
       FROM administrative_locations
       WHERE ${conds.join(' AND ')}
       ORDER BY name_en ASC`,
      params,
    );
    return res.rows;
  }

  async listPublicQuestions(filters: { category?: string; q?: string; status?: string }) {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters.category) {
      params.push(filters.category.toUpperCase());
      conds.push(`pq.category = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status.toUpperCase());
      conds.push(`pq.status = $${params.length}`);
    }
    if (filters.q && filters.q.trim()) {
      params.push(`%${filters.q.trim().toLowerCase()}%`);
      conds.push(`(LOWER(pq.title) LIKE $${params.length} OR LOWER(pq.body) LIKE $${params.length})`);
    }
    const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.db.query(
      `SELECT pq.*, u.full_name AS author_name,
         (SELECT COUNT(*)::int FROM public_answers pa WHERE pa.question_id = pq.id) AS answers_count
       FROM public_questions pq
       JOIN users u ON u.id = pq.author_user_id
       ${whereSql}
       ORDER BY pq.created_at DESC LIMIT 60`,
      params,
    );
    return res.rows;
  }

  async getPublicQuestionDetail(id: string) {
    const qRes = await this.db.query(
      `SELECT pq.*, u.full_name AS author_name
       FROM public_questions pq
       JOIN users u ON u.id = pq.author_user_id
       WHERE pq.id = $1`,
      [id],
    );
    if (qRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Question not found', HttpStatus.NOT_FOUND);
    }
    const ansRes = await this.db.query(
      `SELECT pa.*, u.full_name AS author_name, u.avatar_url AS author_avatar
       FROM public_answers pa
       JOIN users u ON u.id = pa.author_user_id
       WHERE pa.question_id = $1
       ORDER BY pa.is_accepted DESC, pa.created_at ASC`,
      [id],
    );
    return { question: qRes.rows[0], answers: ansRes.rows };
  }

  async createPublicQuestion(user: AuthUser, input: unknown) {
    const schema = z.object({
      category: z.enum(['CROPS', 'LIVESTOCK', 'PESTS_DISEASES', 'SOIL', 'IRRIGATION', 'FERTILIZERS', 'TECHNIQUES']),
      title: z.string().trim().min(4).max(160),
      body: z.string().trim().min(8).max(2000),
      region: z.string().trim().max(80).optional().default(''),
      attachmentUrl: z.string().trim().max(300).optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid category, title, and question description required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO public_questions (author_user_id, category, title, body, region, attachment_url)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user.id, d.category, d.title, d.body, d.region, d.attachmentUrl ?? null],
    );
    return res.rows[0];
  }

  async answerPublicQuestion(user: AuthUser, questionId: string, input: unknown) {
    const schema = z.object({
      body: z.string().trim().min(5).max(2000),
      attachmentUrl: z.string().trim().max(300).optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid answer body required', HttpStatus.BAD_REQUEST);
    }
    const q = await this.db.query<{ id: string; author_user_id: string; title: string }>(
      `SELECT id, author_user_id, title FROM public_questions WHERE id = $1`,
      [questionId],
    );
    if (q.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Question not found', HttpStatus.NOT_FOUND);
    const isConsultant = hasEffectiveRole(user, 'CONSULTANT', 'EXPERT') || isSuperAdminUser(user);
    const d = parsed.data;
    const inserted = await this.db.transaction(async (tx) => {
      const a = await tx.query(
        `INSERT INTO public_answers (question_id, author_user_id, is_consultant, body, attachment_url)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [questionId, user.id, isConsultant, d.body, d.attachmentUrl ?? null],
      );
      await tx.query(
        `UPDATE public_questions SET status = 'ANSWERED', updated_at = NOW() WHERE id = $1 AND status = 'OPEN'`,
        [questionId],
      );
      if (q.rows[0].author_user_id !== user.id) {
        await emitNotification(tx, {
          userId: q.rows[0].author_user_id,
          type: 'QA_ANSWERED',
          titleKey: 'notif.qa_answered.title',
          bodyKey: 'notif.qa_answered.body',
          params: { subject: q.rows[0].title },
          linkPath: `/consultations?tab=qa&questionId=${questionId}`,
        });
      }
      return a.rows[0];
    });
    return inserted;
  }

  async acceptPublicAnswer(user: AuthUser, questionId: string, answerId: string) {
    const q = await this.db.query<{ id: string; author_user_id: string; title: string }>(
      `SELECT id, author_user_id, title FROM public_questions WHERE id = $1`,
      [questionId],
    );
    if (q.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Question not found', HttpStatus.NOT_FOUND);
    if (q.rows[0].author_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only question author can accept an answer', HttpStatus.FORBIDDEN);
    }
    const ansRes = await this.db.query<{ id: string; author_user_id: string }>(
      `SELECT id, author_user_id FROM public_answers WHERE id = $1 AND question_id = $2`,
      [answerId, questionId],
    );
    if (ansRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Answer does not belong to this question', HttpStatus.NOT_FOUND);
    }
    await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE public_answers SET is_accepted = FALSE WHERE question_id = $1`, [questionId]);
      await tx.query(`UPDATE public_answers SET is_accepted = TRUE WHERE id = $1 AND question_id = $2`, [answerId, questionId]);
      await tx.query(`UPDATE public_questions SET accepted_answer_id = $1, status = 'ANSWERED', updated_at = NOW() WHERE id = $2`, [answerId, questionId]);
      if (ansRes.rows[0].author_user_id !== user.id) {
        await emitNotification(tx, {
          userId: ansRes.rows[0].author_user_id,
          type: 'QA_ANSWER_ACCEPTED',
          titleKey: 'notif.qa_accepted.title',
          bodyKey: 'notif.qa_accepted.body',
          params: { subject: q.rows[0].title },
          linkPath: `/consultations?tab=qa&questionId=${questionId}`,
          dedupeKey: `qa-accept-${questionId}-${answerId}`,
        });
      }
    });
    return { accepted: true };
  }

  async submitFeedback(user: AuthUser, input: unknown) {
    const schema = z.object({
      category: z.enum(['PLATFORM', 'SERVICE', 'UX', 'MARKETPLACE', 'CONSULTATION', 'LOGISTICS', 'OTHER']).default('PLATFORM'),
      rating: z.coerce.number().int().min(1).max(5).default(5),
      subject: z.string().trim().min(3).max(140),
      message: z.string().trim().min(10).max(1000),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid feedback subject, rating, and message required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO feedback_entries (user_id, category, rating, subject, message)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [user.id, d.category, d.rating, d.subject, d.message],
    );
    return res.rows[0];
  }

  async listMyFeedback(userId: string) {
    const res = await this.db.query(`SELECT * FROM feedback_entries WHERE user_id = $1 ORDER BY created_at DESC`, [userId]);
    return res.rows;
  }

  async updateConsultationStatus(user: AuthUser, consultationId: string, input: unknown) {
    const schema = z.object({
      status: z.enum(['PENDING', 'RESPONDED', 'FOLLOW_UP', 'CLOSED']),
      followUpDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Valid consultation status required', HttpStatus.BAD_REQUEST);
    const cur = await this.db.query<{ id: string; expert_user_id: string }>(
      `SELECT c.id, e.user_id AS expert_user_id FROM consultations c JOIN experts e ON e.id = c.expert_id WHERE c.id = $1`,
      [consultationId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Consultation not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].expert_user_id !== user.id && !isSuperAdminUser(user) && !hasEffectiveRole(user, 'CONSULTANT_ADMIN')) {
      throw new ApiDomainError('FORBIDDEN', 'Only assigned consultant can update status', HttpStatus.FORBIDDEN);
    }
    const updated = await this.db.query(
      `UPDATE consultations SET status = $1, follow_up_date = COALESCE($2::date, follow_up_date), updated_at = NOW() WHERE id = $3 RETURNING *`,
      [parsed.data.status, parsed.data.followUpDate ?? null, consultationId],
    );
    return updated.rows[0];
  }

  async submitConsultationPayment(user: AuthUser, consultationId: string, input: unknown) {
    const schema = z.object({
      paymentRef: z.string().trim().min(2).max(120),
      receiptUrl: z.string().trim().max(400).optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Payment reference required', HttpStatus.BAD_REQUEST);
    const cur = await this.db.query<{ id: string; farmer_user_id: string; expert_user_id: string }>(
      `SELECT c.id, fp.user_id AS farmer_user_id, e.user_id AS expert_user_id
       FROM consultations c
       JOIN farmer_profiles fp ON fp.id = c.farmer_id
       JOIN experts e ON e.id = c.expert_id
       WHERE c.id = $1`,
      [consultationId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Consultation not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].farmer_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only requesting farmer can submit consultation payment', HttpStatus.FORBIDDEN);
    }
    const updated = await this.db.query(
      `UPDATE consultations
       SET payment_status = 'SUBMITTED', payment_ref = $1, receipt_url = COALESCE($2, receipt_url), updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [parsed.data.paymentRef, parsed.data.receiptUrl ?? null, consultationId],
    );
    await emitNotification(this.db, {
      userId: cur.rows[0].expert_user_id,
      type: 'CONSULTATION_PAYMENT_SUBMITTED',
      titleKey: 'notif.payment_submitted.title',
      bodyKey: 'notif.payment_submitted.body',
      params: { ref: parsed.data.paymentRef },
      linkPath: '/consultations',
      dedupeKey: `cons-pay-${consultationId}-${parsed.data.paymentRef}`,
    });
    return updated.rows[0];
  }

  async verifyConsultationPayment(user: AuthUser, consultationId: string, input: unknown) {
    const schema = z.object({ status: z.enum(['VERIFIED', 'REJECTED']) });
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Valid status required', HttpStatus.BAD_REQUEST);
    const cur = await this.db.query<{ id: string; farmer_user_id: string; expert_user_id: string }>(
      `SELECT c.id, fp.user_id AS farmer_user_id, e.user_id AS expert_user_id
       FROM consultations c
       JOIN farmer_profiles fp ON fp.id = c.farmer_id
       JOIN experts e ON e.id = c.expert_id
       WHERE c.id = $1`,
      [consultationId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Consultation not found', HttpStatus.NOT_FOUND);
    if (
      cur.rows[0].expert_user_id !== user.id &&
      !isSuperAdminUser(user) &&
      !hasEffectiveRole(user, 'FINANCE_ADMIN')
    ) {
      throw new ApiDomainError('FORBIDDEN', 'Only assigned consultant or finance officer can verify payment', HttpStatus.FORBIDDEN);
    }
    const updated = await this.db.query(
      `UPDATE consultations SET payment_status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [parsed.data.status, consultationId],
    );
    await emitNotification(this.db, {
      userId: cur.rows[0].farmer_user_id,
      type: 'CONSULTATION_PAYMENT_VERIFIED',
      titleKey: parsed.data.status === 'VERIFIED' ? 'notif.payment_verified.title' : 'notif.payment_failed.title',
      bodyKey: parsed.data.status === 'VERIFIED' ? 'notif.payment_verified.body' : 'notif.payment_failed.body',
      params: { status: parsed.data.status },
      linkPath: '/consultations',
      dedupeKey: `cons-ver-${consultationId}-${parsed.data.status}`,
    });
    return updated.rows[0];
  }
}
