import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';

const ArrangementCreateSchema = z.object({
  arrangementType: z.enum(['FARMER_ARRANGED', 'BUYER_ARRANGED', 'PLATFORM_ASSISTED']),
  transportationPayer: z.enum(['BUYER_PAYS', 'FARMER_PAYS', 'SHARED', 'INCLUDED_IN_PRODUCT_PRICE']).default('BUYER_PAYS'),
  costInclusionType: z.enum(['SEPARATE', 'INCLUDED_IN_PRICE']).default('SEPARATE'),
  transportCostEtb: z.coerce.number().min(0).default(0),
  additionalChargesEtb: z.coerce.number().min(0).default(0),
  agreedPickupLocation: z.string().trim().max(200).optional().default(''),
  agreedDeliveryLocation: z.string().trim().max(200).optional().default(''),
  pickupTown: z.string().trim().max(120).optional().default(''),
  pickupRoadDistance: z.string().trim().max(60).optional().default(''),
  pickupLandmark: z.string().trim().max(200).optional().default(''),
  pickupMapUrl: z.string().trim().max(400).optional().default(''),
  dropoffTown: z.string().trim().max(120).optional().default(''),
  dropoffRoadDistance: z.string().trim().max(60).optional().default(''),
  dropoffLandmark: z.string().trim().max(200).optional().default(''),
  dropoffMapUrl: z.string().trim().max(400).optional().default(''),
  expectedPickupAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  expectedDeliveryAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  selectedTransportServiceId: z.string().uuid().optional().nullable(),
  publishedRoutePriceId: z.string().uuid().optional().nullable(),
  handlingNotes: z.string().trim().max(400).optional().default(''),
  cargoWeightQuintals: z.coerce.number().positive().optional().nullable(),
  vehicleInfo: z.string().trim().max(200).default(''),
  loadingResponsibility: z.string().trim().max(160).default('FARMER_LOADS_BUYER_UNLOADS'),
  responsibilityTransferTerms: z
    .string()
    .trim()
    .max(500)
    .default('Responsibility transfers upon verified pickup/delivery confirmation. Platform is not liable as carrier.'),
});

const ArrangementPatchSchema = z.object({
  action: z.enum(['ACCEPT', 'REJECT', 'CANCEL', 'UPDATE_STATUS']).optional(),
  deliveryStatus: z
    .enum([
      'NOT_ARRANGED',
      'REQUESTED',
      'OFFERS_RECEIVED',
      'PROVIDER_SELECTED',
      'BOOKING_CONFIRMED',
      'AWAITING_PICKUP',
      'PRODUCTS_COLLECTED',
      'IN_TRANSIT',
      'ARRIVED',
      'DELIVERED',
      'AWAITING_CONFIRMATION',
      'COMPLETED',
      'DISPUTED',
      'CANCELLED',
    ])
    .optional(),
  vehicleInfo: z.string().trim().max(200).optional(),
  reason: z.string().trim().max(300).optional(),
});

const TransportRequestSchema = z.object({
  deliveryArrangementId: z.string().uuid(),
  cargoSummary: z.string().trim().max(200).optional().default(''),
  cargoQuintals: z.coerce.number().positive().optional(),
  requestedPickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

const TransportOfferSchema = z.object({
  vehicleDescription: z.string().trim().min(2).max(200),
  vehicleId: z.string().uuid().optional().nullable(),
  offeredFeeEtb: z.coerce.number().positive(),
  estimatedDeliveryHours: z.coerce.number().int().min(1).max(720).default(24),
  pickupWindow: z.string().trim().max(120).optional().default(''),
  termsAcknowledged: z.boolean().refine((v) => v === true, 'Provider must acknowledge responsibility terms'),
  notes: z.string().trim().max(400).default(''),
});

const ConfirmationSchema = z.object({
  location: z.string().trim().max(200).default(''),
  recipientName: z.string().trim().max(120).default(''),
  quantityConfirmed: z.coerce.number().positive().optional().nullable(),
  conditionNotes: z.string().trim().max(400).default('Good condition'),
  evidenceReference: z.string().trim().max(300).default(''),
  otpCode: z.string().trim().max(10).optional().default(''),
});

const DisputeSchema = z.object({
  issueType: z.enum([
    'LATE_PICKUP',
    'LATE_DELIVERY',
    'MISSING_PRODUCTS',
    'DAMAGED_PRODUCTS',
    'INCORRECT_QUANTITY',
    'POOR_HANDLING',
    'FAILED_DELIVERY',
    'UNAUTHORIZED_COLLECTION',
    'COST_DISAGREEMENT',
  ]),
  description: z.string().trim().min(5).max(800),
  evidenceReference: z.string().trim().max(300).default(''),
});

@Injectable()
export class DeliveryService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async getOrderParticipants(orderId: string) {
    const res = await this.db.query<{
      id: string;
      buyer_id: string;
      farmer_id: string;
      farmer_user_id: string;
      total_amount: string;
      delivery_location: string;
      order_status: string;
      product_name: string | null;
      listing_location: string | null;
      quantity: string | null;
      unit: string | null;
    }>(
      `SELECT o.id, o.buyer_id, o.farmer_id, fp.user_id AS farmer_user_id, o.total_amount, o.delivery_location, o.order_status,
              l.product_name, l.location AS listing_location, oi.quantity, oi.unit
       FROM orders o
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN listings l ON l.id = oi.listing_id
       WHERE o.id = $1
       LIMIT 1`,
      [orderId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('ORDER_NOT_FOUND', 'Order not found', HttpStatus.NOT_FOUND);
    }
    return res.rows[0];
  }

  private assertOrderAccess(user: AuthUser, order: { buyer_id: string; farmer_user_id: string }, assignedProviderId?: string | null) {
    const isAdmin =
      isSuperAdminUser(user) || hasEffectiveRole(user, 'SUPPORT_ADMIN', 'MARKETPLACE_ADMIN', 'LOGISTICS_ADMIN');
    if (
      !isAdmin &&
      order.buyer_id !== user.id &&
      order.farmer_user_id !== user.id &&
      (!assignedProviderId || assignedProviderId !== user.id)
    ) {
      throw new ApiDomainError('FORBIDDEN', 'You are not authorized for this delivery record', HttpStatus.FORBIDDEN);
    }
  }

  async createArrangement(user: AuthUser, orderId: string, input: unknown) {
    const order = await this.getOrderParticipants(orderId);
    this.assertOrderAccess(user, order);
    if (['REJECTED', 'CANCELLED'].includes(order.order_status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot arrange delivery for a rejected or cancelled order', HttpStatus.BAD_REQUEST);
    }

    const parsed = ArrangementCreateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid delivery arrangement',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    const d = parsed.data;
    const pickupLoc =
      d.agreedPickupLocation ||
      [d.pickupTown, d.pickupLandmark].filter(Boolean).join(' · ') ||
      order.listing_location ||
      'Seller Farm Gate';
    const deliveryLoc =
      d.agreedDeliveryLocation ||
      [d.dropoffTown, d.dropoffLandmark].filter(Boolean).join(' · ') ||
      order.delivery_location ||
      'Buyer Destination';
    const productPrice = Number(order.total_amount);
    const orderWeightQtl =
      d.cargoWeightQuintals ??
      Math.max(1, order.unit === 'kg' ? Number(order.quantity || 100) / 100 : Number(order.quantity || 1));

    let chosenProvider: { id: string; provider_user_id: string; provider_name: string; vehicle_title: string; base_rate_etb: string; capacity_quintals: string } | null = null;
    let publishedRoute: { id: string; transport_service_id: string; provider_user_id: string; provider_name: string; vehicle_title: string; price_etb: string; capacity_quintals: string } | null = null;

    if (d.arrangementType === 'PLATFORM_ASSISTED' && d.publishedRoutePriceId) {
      const rpRes = await this.db.query<{
        id: string;
        transport_service_id: string;
        provider_user_id: string;
        provider_name: string;
        vehicle_title: string;
        price_etb: string;
        capacity_quintals: string;
      }>(
        `SELECT rp.id, rp.transport_service_id, rp.provider_user_id, u.full_name AS provider_name,
                ts.vehicle_title, rp.price_etb, rp.capacity_quintals
         FROM transport_route_prices rp
         JOIN transport_services ts ON ts.id = rp.transport_service_id
         JOIN users u ON u.id = rp.provider_user_id
         WHERE rp.id = $1 AND rp.is_active = TRUE AND ts.is_available = TRUE`,
        [d.publishedRoutePriceId],
      );
      if (rpRes.rowCount === 0) {
        throw new ApiDomainError('NOT_FOUND', 'Published route price is not available', HttpStatus.NOT_FOUND);
      }
      publishedRoute = rpRes.rows[0];
      if (orderWeightQtl > Number(publishedRoute.capacity_quintals)) {
        throw new ApiDomainError('CAPACITY_EXCEEDED', 'Cargo weight exceeds selected vehicle capacity', HttpStatus.BAD_REQUEST);
      }
    } else if (d.arrangementType === 'PLATFORM_ASSISTED' && d.selectedTransportServiceId) {
      const pRes = await this.db.query<{ id: string; provider_user_id: string; provider_name: string; vehicle_title: string; base_rate_etb: string; capacity_quintals: string }>(
        `SELECT ts.id, ts.provider_user_id, u.full_name AS provider_name, ts.vehicle_title, ts.base_rate_etb, ts.capacity_quintals
         FROM transport_services ts
         JOIN users u ON u.id = ts.provider_user_id
         WHERE ts.id = $1 AND ts.is_available = TRUE`,
        [d.selectedTransportServiceId],
      );
      if (pRes.rowCount === 0) {
        throw new ApiDomainError('NOT_FOUND', 'Selected transport provider is not available', HttpStatus.NOT_FOUND);
      }
      chosenProvider = pRes.rows[0];
      if (orderWeightQtl > Number(chosenProvider.capacity_quintals)) {
        throw new ApiDomainError('CAPACITY_EXCEEDED', 'Cargo weight exceeds selected vehicle capacity', HttpStatus.BAD_REQUEST);
      }
    }

    const effectiveTransportCost =
      d.arrangementType === 'BUYER_ARRANGED'
        ? 0
        : publishedRoute
          ? Number(publishedRoute.price_etb)
          : d.transportCostEtb > 0
            ? d.transportCostEtb
            : chosenProvider
              ? Number(chosenProvider.base_rate_etb)
              : 0;
    const transportCost = d.costInclusionType === 'INCLUDED_IN_PRICE' ? 0 : effectiveTransportCost;
    const totalPayable = Number((productPrice + transportCost + d.additionalChargesEtb).toFixed(2));
    const initialAgreementStatus = 'ACCEPTED';
    const initialDeliveryStatus =
      d.arrangementType === 'PLATFORM_ASSISTED'
        ? publishedRoute
          ? 'BOOKING_CONFIRMED'
          : chosenProvider
            ? 'PROVIDER_SELECTED'
            : 'NOT_ARRANGED'
        : 'AWAITING_PICKUP';
    const vehicleLabel = d.vehicleInfo || publishedRoute?.vehicle_title || chosenProvider?.vehicle_title || '';
    const providerServiceId = publishedRoute?.transport_service_id ?? chosenProvider?.id ?? null;
    const providerUserId = publishedRoute?.provider_user_id ?? chosenProvider?.provider_user_id ?? null;
    const providerName = publishedRoute?.provider_name ?? chosenProvider?.provider_name ?? null;

    const row = await this.db.transaction(async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO delivery_arrangements (
           order_id, arrangement_type, arranged_by_user_id, transportation_payer,
           cost_inclusion_type, product_price_etb, transport_cost_etb, additional_charges_etb,
           total_payable_etb, agreed_pickup_location, agreed_delivery_location,
           expected_pickup_at, expected_delivery_at, vehicle_info,
           loading_responsibility, responsibility_transfer_terms,
           selected_transport_service_id, selected_transport_provider_name, selected_transport_provider_user_id,
           published_route_price_id, handling_notes, cargo_weight_quintals,
           pickup_town, pickup_road_distance, pickup_landmark, pickup_map_url,
           dropoff_town, dropoff_road_distance, dropoff_landmark, dropoff_map_url,
           agreement_status, delivery_status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13::date, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32)
         RETURNING *`,
        [
          orderId,
          d.arrangementType,
          user.id,
          d.arrangementType === 'BUYER_ARRANGED' ? 'BUYER_PAYS' : d.transportationPayer,
          d.costInclusionType,
          productPrice.toFixed(2),
          effectiveTransportCost.toFixed(2),
          d.additionalChargesEtb.toFixed(2),
          totalPayable.toFixed(2),
          pickupLoc,
          deliveryLoc,
          d.expectedPickupAt ?? null,
          d.expectedDeliveryAt ?? null,
          vehicleLabel,
          d.loadingResponsibility,
          d.responsibilityTransferTerms,
          providerServiceId,
          providerName,
          providerUserId,
          publishedRoute?.id ?? null,
          d.handlingNotes || '',
          orderWeightQtl.toFixed(2),
          d.pickupTown || '',
          d.pickupRoadDistance || '',
          d.pickupLandmark || '',
          d.pickupMapUrl || '',
          d.dropoffTown || '',
          d.dropoffRoadDistance || '',
          d.dropoffLandmark || '',
          d.dropoffMapUrl || '',
          initialAgreementStatus,
          initialDeliveryStatus,
        ],
      );

      await tx.query(
        `INSERT INTO delivery_events (order_id, delivery_arrangement_id, event_type, event_description, recorded_by_user_id, location)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          orderId,
          inserted.rows[0].id,
          publishedRoute ? 'BOOKING_CONFIRMED' : chosenProvider ? 'PROVIDER_SELECTED' : 'ARRANGEMENT_ACCEPTED',
          publishedRoute
            ? `Confirmed published route price: ${publishedRoute.provider_name} (${publishedRoute.price_etb} ETB)`
            : chosenProvider
              ? `Selected transport provider: ${chosenProvider.provider_name} (${chosenProvider.vehicle_title})`
              : `Selected ${d.arrangementType} (${d.transportationPayer})`,
          user.id,
          pickupLoc,
        ],
      );

      const counterparty = order.buyer_id === user.id ? order.farmer_user_id : order.buyer_id;
      await emitNotification(tx, {
        userId: counterparty,
        type: 'DELIVERY_PROPOSED',
        titleKey: 'notif.delivery_proposed.title',
        bodyKey: 'notif.delivery_proposed.body',
        params: { type: providerName || d.arrangementType },
        linkPath: '/orders',
        dedupeKey: `del-sel-${inserted.rows[0].id}`,
      });
      if (providerUserId && providerUserId !== user.id) {
        await emitNotification(tx, {
          userId: providerUserId,
          type: 'TRANSPORT_REQUEST',
          titleKey: 'notif.transport_request.title',
          bodyKey: 'notif.transport_request.body',
          params: { cargo: order.product_name || 'Agricultural goods' },
          linkPath: '/transport',
          dedupeKey: `del-prov-${inserted.rows[0].id}`,
        });
      }

      return inserted.rows[0];
    });

    return row;
  }

  async getOrderDeliveryBundle(user: AuthUser, orderId: string) {
    const order = await this.getOrderParticipants(orderId);
    const arrangements = await this.db.query(
      `SELECT * FROM delivery_arrangements WHERE order_id = $1 ORDER BY created_at DESC`,
      [orderId],
    );
    const bookings = await this.db.query(
      `SELECT ob.*, u.full_name AS provider_name
       FROM order_transport_bookings ob
       JOIN delivery_arrangements da ON da.id = ob.delivery_arrangement_id
       JOIN users u ON u.id = ob.transport_provider_id
       WHERE da.order_id = $1
       ORDER BY ob.created_at DESC`,
      [orderId],
    );
    const assignedProviderId =
      (bookings.rows[0] as { transport_provider_id?: string } | undefined)?.transport_provider_id ??
      (arrangements.rows[0] as { selected_transport_provider_user_id?: string } | undefined)?.selected_transport_provider_user_id ??
      null;
    this.assertOrderAccess(user, order, assignedProviderId);

    const requests = await this.db.query(
      `SELECT * FROM transport_requests WHERE order_id = $1 ORDER BY created_at DESC`,
      [orderId],
    );
    const offers = await this.db.query(
      `SELECT toff.*, u.full_name AS provider_name, u.is_verified AS provider_verified
       FROM transport_offers toff
       JOIN transport_requests tr ON tr.id = toff.transport_request_id
       JOIN users u ON u.id = toff.transport_provider_id
       WHERE tr.order_id = $1
       ORDER BY toff.created_at DESC`,
      [orderId],
    );
    const events = await this.db.query(
      `SELECT de.*, u.full_name AS recorded_by_name
       FROM delivery_events de
       JOIN users u ON u.id = de.recorded_by_user_id
       WHERE de.order_id = $1
       ORDER BY de.event_time DESC`,
      [orderId],
    );
    const disputes = await this.db.query(
      `SELECT dd.*, u.full_name AS reporter_name
       FROM delivery_disputes dd
       JOIN users u ON u.id = dd.reported_by_user_id
       WHERE dd.order_id = $1
       ORDER BY dd.created_at DESC`,
      [orderId],
    );

    return {
      arrangements: arrangements.rows,
      transportRequests: requests.rows,
      transportOffers: offers.rows,
      transportBookings: bookings.rows,
      events: events.rows,
      disputes: disputes.rows,
    };
  }

  async updateArrangement(user: AuthUser, arrangementId: string, input: unknown) {
    const existingRes = await this.db.query<{
      id: string;
      order_id: string;
      arranged_by_user_id: string;
      agreement_status: string;
      delivery_status: string;
    }>(`SELECT * FROM delivery_arrangements WHERE id = $1`, [arrangementId]);
    if (existingRes.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    }
    const arr = existingRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    this.assertOrderAccess(user, order);

    const parsed = ArrangementPatchSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid arrangement update', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;

    let nextAgreementStatus = arr.agreement_status;
    let nextDeliveryStatus = d.deliveryStatus ?? arr.delivery_status;
    let acceptedBy: string | null = null;

    if (d.action === 'ACCEPT') {
      if (arr.arranged_by_user_id === user.id && !isSuperAdminUser(user)) {
        throw new ApiDomainError('FORBIDDEN', 'Counterparty must accept the proposed arrangement', HttpStatus.FORBIDDEN);
      }
      nextAgreementStatus = 'ACCEPTED';
      acceptedBy = user.id;
    } else if (d.action === 'REJECT') {
      nextAgreementStatus = 'REJECTED';
    } else if (d.action === 'CANCEL') {
      nextAgreementStatus = 'CANCELLED';
      nextDeliveryStatus = 'CANCELLED';
    }

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE delivery_arrangements
         SET agreement_status = $1,
             accepted_by_user_id = COALESCE($2, accepted_by_user_id),
             delivery_status = $3,
             vehicle_info = COALESCE($4, vehicle_info),
             updated_at = NOW()
         WHERE id = $5`,
        [nextAgreementStatus, acceptedBy, nextDeliveryStatus, d.vehicleInfo ?? null, arrangementId],
      );

      if (d.action === 'ACCEPT') {
        await tx.query(
          `INSERT INTO delivery_events (order_id, delivery_arrangement_id, event_type, event_description, recorded_by_user_id)
           VALUES ($1, $2, 'ARRANGEMENT_ACCEPTED', 'Delivery arrangement accepted', $3)`,
          [arr.order_id, arrangementId, user.id],
        );
        await tx.query(
          `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
           VALUES ($1, 'DELIVERY_ACCEPTED', 'notif.delivery_accepted.title', 'notif.delivery_accepted.body', '{}'::jsonb, '/orders')`,
          [arr.arranged_by_user_id],
        );
      }
    });

    return { id: arrangementId, agreement_status: nextAgreementStatus, delivery_status: nextDeliveryStatus };
  }

  async createTransportRequest(user: AuthUser, input: unknown) {
    const parsed = TransportRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid transport request', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const arrRes = await this.db.query<{
      id: string;
      order_id: string;
      agreed_pickup_location: string;
      agreed_delivery_location: string;
    }>(`SELECT * FROM delivery_arrangements WHERE id = $1`, [d.deliveryArrangementId]);
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    this.assertOrderAccess(user, order);

    const cargoSummary = d.cargoSummary || `${order.product_name || 'Agricultural Produce'} (${order.quantity || 1} ${order.unit || 'units'})`;
    const cargoQuintals = d.cargoQuintals ?? Math.max(1, order.unit === 'kg' ? Number(order.quantity || 100) / 100 : Number(order.quantity || 10));

    const row = await this.db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO transport_requests (
           delivery_arrangement_id, order_id, requester_user_id, cargo_summary,
           cargo_quintals, pickup_location, delivery_location, requested_pickup_date, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, 'OPEN') RETURNING *`,
        [
          arr.id,
          arr.order_id,
          user.id,
          cargoSummary,
          cargoQuintals.toFixed(2),
          arr.agreed_pickup_location,
          arr.agreed_delivery_location,
          d.requestedPickupDate ?? null,
        ],
      );
      await tx.query(
        `UPDATE delivery_arrangements SET delivery_status = 'REQUESTED', updated_at = NOW() WHERE id = $1`,
        [arr.id],
      );
      await tx.query(
        `INSERT INTO delivery_events (order_id, delivery_arrangement_id, event_type, event_description, recorded_by_user_id, location)
         VALUES ($1, $2, 'TRANSPORT_REQUESTED', $3, $4, $5)`,
        [arr.order_id, arr.id, `${cargoSummary} (${cargoQuintals} quintals)`, user.id, arr.agreed_pickup_location],
      );
      return inserted.rows[0];
    });
    return row;
  }

  async listOpenTransportRequests(user: AuthUser) {
    const isProvider =
      isSuperAdminUser(user) || hasEffectiveRole(user, 'TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'LOGISTICS_ADMIN');
    const where = isProvider
      ? `WHERE tr.status IN ('OPEN', 'OFFERS_RECEIVED') OR tr.requester_user_id = $1`
      : `WHERE tr.requester_user_id = $1`;
    const res = await this.db.query(
      `SELECT tr.*, u.full_name AS requester_name,
              da.pickup_town, da.pickup_road_distance, da.pickup_landmark, da.pickup_map_url,
              da.dropoff_town, da.dropoff_road_distance, da.dropoff_landmark, da.dropoff_map_url,
              da.handling_notes
       FROM transport_requests tr
       JOIN users u ON u.id = tr.requester_user_id
       LEFT JOIN delivery_arrangements da ON da.id = tr.delivery_arrangement_id
       ${where}
       ORDER BY tr.created_at DESC`,
      [user.id],
    );
    return res.rows;
  }

  async submitTransportOffer(user: AuthUser, requestId: string, input: unknown) {
    const parsed = TransportOfferSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid transport offer (acknowledge responsibility terms)', HttpStatus.BAD_REQUEST);
    }
    const reqRes = await this.db.query<{
      id: string;
      delivery_arrangement_id: string;
      order_id: string;
      requester_user_id: string;
      cargo_quintals: string;
      status: string;
    }>(`SELECT * FROM transport_requests WHERE id = $1`, [requestId]);
    if (reqRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Transport request not found', HttpStatus.NOT_FOUND);
    const trRow = reqRes.rows[0];
    if (!['OPEN', 'OFFERS_RECEIVED'].includes(trRow.status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Transport request is no longer accepting offers', HttpStatus.BAD_REQUEST);
    }
    const maxCapRes = await this.db.query<{ max_cap: string | null }>(
      `SELECT MAX(capacity_quintals) AS max_cap FROM transport_services WHERE provider_user_id = $1 AND is_available = TRUE`,
      [user.id],
    );
    const maxCap = Number(maxCapRes.rows[0]?.max_cap || 0);
    if (maxCap > 0 && Number(trRow.cargo_quintals) > maxCap) {
      throw new ApiDomainError('CAPACITY_EXCEEDED', 'Cargo weight exceeds your available vehicle capacity', HttpStatus.BAD_REQUEST);
    }

    const d = parsed.data;
    const offer = await this.db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO transport_offers (
           transport_request_id, transport_provider_id, vehicle_id, vehicle_description,
           offered_fee_etb, estimated_delivery_hours, pickup_window, terms_acknowledged, notes, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING') RETURNING *`,
        [
          requestId,
          user.id,
          d.vehicleId ?? null,
          d.vehicleDescription,
          d.offeredFeeEtb.toFixed(2),
          d.estimatedDeliveryHours,
          d.pickupWindow || '',
          d.termsAcknowledged,
          d.notes,
        ],
      );
      await tx.query(`UPDATE transport_requests SET status = 'OFFERS_RECEIVED' WHERE id = $1`, [requestId]);
      await tx.query(
        `UPDATE delivery_arrangements SET delivery_status = 'OFFERS_RECEIVED', updated_at = NOW() WHERE id = $1`,
        [trRow.delivery_arrangement_id],
      );
      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, 'TRANSPORT_OFFER_RECEIVED', 'notif.transport_offer.title', 'notif.transport_offer.body', $2::jsonb, '/orders')`,
        [trRow.requester_user_id, JSON.stringify({ amount: d.offeredFeeEtb.toFixed(2) })],
      );
      return inserted.rows[0];
    });
    return offer;
  }

  async selectTransportOfferAndBook(user: AuthUser, input: { transportOfferId: string }) {
    if (!input?.transportOfferId) {
      throw new ApiDomainError('VALIDATION_ERROR', 'transportOfferId is required', HttpStatus.BAD_REQUEST);
    }
    const offRes = await this.db.query<{
      id: string;
      transport_request_id: string;
      transport_provider_id: string;
      offered_fee_etb: string;
      vehicle_description: string;
      offer_status: string;
      request_status: string;
      delivery_arrangement_id: string;
      order_id: string;
      requester_user_id: string;
    }>(
      `SELECT toff.*, toff.status AS offer_status, tr.status AS request_status, tr.delivery_arrangement_id, tr.order_id, tr.requester_user_id
       FROM transport_offers toff
       JOIN transport_requests tr ON tr.id = toff.transport_request_id
       WHERE toff.id = $1`,
      [input.transportOfferId],
    );
    if (offRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Transport offer not found', HttpStatus.NOT_FOUND);
    const off = offRes.rows[0];
    if (off.request_status === 'ASSIGNED' || off.offer_status !== 'PENDING') {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'This transport request already has an assigned provider or offer is no longer pending', HttpStatus.CONFLICT);
    }
    const order = await this.getOrderParticipants(off.order_id);
    this.assertOrderAccess(user, order);

    const booking = await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE transport_offers SET status = 'SELECTED' WHERE id = $1`, [off.id]);
      await tx.query(
        `UPDATE transport_offers SET status = 'REJECTED' WHERE transport_request_id = $1 AND id <> $2 AND status = 'PENDING'`,
        [off.transport_request_id, off.id],
      );
      await tx.query(`UPDATE transport_requests SET status = 'ASSIGNED' WHERE id = $1`, [off.transport_request_id]);

      const bk = await tx.query(
        `INSERT INTO order_transport_bookings (
           delivery_arrangement_id, transport_request_id, transport_offer_id,
           transport_provider_id, agreed_transport_fee, provider_acknowledged, booking_status
         ) VALUES ($1, $2, $3, $4, $5, FALSE, 'PENDING_CONFIRMATION') RETURNING *`,
        [off.delivery_arrangement_id, off.transport_request_id, off.id, off.transport_provider_id, off.offered_fee_etb],
      );

      // Update transport cost & total_payable on delivery arrangement if not included in product price
      const arrRes = await tx.query<{ product_price_etb: string; additional_charges_etb: string; cost_inclusion_type: string }>(
        `SELECT product_price_etb, additional_charges_etb, cost_inclusion_type FROM delivery_arrangements WHERE id = $1`,
        [off.delivery_arrangement_id],
      );
      const arr = arrRes.rows[0];
      const fee = Number(off.offered_fee_etb);
      const newTotal =
        arr.cost_inclusion_type === 'INCLUDED_IN_PRICE'
          ? Number(arr.product_price_etb) + Number(arr.additional_charges_etb)
          : Number(arr.product_price_etb) + Number(arr.additional_charges_etb) + fee;

      await tx.query(
        `UPDATE delivery_arrangements
         SET transport_cost_etb = $1, total_payable_etb = $2, vehicle_info = $3,
             selected_transport_provider_user_id = $5,
             selected_transport_provider_name = (SELECT full_name FROM users WHERE id = $5),
             delivery_status = 'PROVIDER_SELECTED', updated_at = NOW()
         WHERE id = $4`,
        [fee.toFixed(2), newTotal.toFixed(2), off.vehicle_description, off.delivery_arrangement_id, off.transport_provider_id],
      );

      await tx.query(
        `INSERT INTO delivery_events (order_id, delivery_arrangement_id, transport_booking_id, event_type, event_description, recorded_by_user_id)
         VALUES ($1, $2, $3, 'PROVIDER_SELECTED', 'Transport provider offer selected', $4)`,
        [off.order_id, off.delivery_arrangement_id, (bk.rows[0] as { id: string }).id, user.id],
      );

      await emitNotification(tx, {
        userId: off.transport_provider_id,
        type: 'PROVIDER_SELECTED',
        titleKey: 'notif.provider_selected.title',
        bodyKey: 'notif.provider_selected.body',
        params: {},
        linkPath: '/transport',
        dedupeKey: `prov-sel-${(bk.rows[0] as { id: string }).id}`,
      });

      return bk.rows[0];
    });
    return booking;
  }

  async updateOrderTransportBooking(
    user: AuthUser,
    bookingId: string,
    input: { action: 'CONFIRM' | 'CANCEL'; reason?: string },
  ) {
    const res = await this.db.query<{
      id: string;
      delivery_arrangement_id: string;
      transport_provider_id: string;
      order_id: string;
    }>(
      `SELECT ob.*, da.order_id
       FROM order_transport_bookings ob
       JOIN delivery_arrangements da ON da.id = ob.delivery_arrangement_id
       WHERE ob.id = $1`,
      [bookingId],
    );
    if (res.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
    const bk = res.rows[0];
    const order = await this.getOrderParticipants(bk.order_id);
    this.assertOrderAccess(user, order, bk.transport_provider_id);

    if (input.action === 'CONFIRM' && bk.transport_provider_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only assigned transport provider can confirm booking', HttpStatus.FORBIDDEN);
    }

    const nextBookingStatus = input.action === 'CONFIRM' ? 'CONFIRMED' : 'CANCELLED';
    const nextDeliveryStatus = input.action === 'CONFIRM' ? 'BOOKING_CONFIRMED' : 'CANCELLED';

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE order_transport_bookings
         SET booking_status = $1, provider_acknowledged = ($1 = 'CONFIRMED'),
             confirmed_at = CASE WHEN $1 = 'CONFIRMED' THEN NOW() ELSE confirmed_at END,
             cancellation_reason = $2
         WHERE id = $3`,
        [nextBookingStatus, input.reason || null, bookingId],
      );
      await tx.query(
        `UPDATE delivery_arrangements SET delivery_status = $1, updated_at = NOW() WHERE id = $2`,
        [nextDeliveryStatus, bk.delivery_arrangement_id],
      );
      await tx.query(
        `INSERT INTO delivery_events (order_id, delivery_arrangement_id, transport_booking_id, event_type, event_description, recorded_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          bk.order_id,
          bk.delivery_arrangement_id,
          bookingId,
          input.action === 'CONFIRM' ? 'BOOKING_CONFIRMED' : 'BOOKING_CANCELLED',
          input.reason || nextBookingStatus,
          user.id,
        ],
      );
      const counterparty = order.buyer_id === user.id ? order.farmer_user_id : order.buyer_id;
      await emitNotification(tx, {
        userId: counterparty,
        type: 'TRANSPORT_BOOKING_STATUS',
        titleKey: 'notif.transport_status.title',
        bodyKey: 'notif.transport_status.body',
        params: { status: nextBookingStatus },
        linkPath: '/orders',
        dedupeKey: `ord-tb-${bookingId}-${nextBookingStatus}`,
      });
    });

    return { id: bookingId, booking_status: nextBookingStatus, delivery_status: nextDeliveryStatus };
  }

  async confirmFarmerHandover(user: AuthUser, arrangementId: string, input: unknown) {
    const arrRes = await this.db.query<{ id: string; order_id: string; selected_transport_provider_user_id: string | null }>(
      `SELECT id, order_id, selected_transport_provider_user_id FROM delivery_arrangements WHERE id = $1`,
      [arrangementId],
    );
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    if (order.farmer_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only the seller can confirm handover to driver', HttpStatus.FORBIDDEN);
    }
    const parsed = ConfirmationSchema.safeParse(input || {});
    const d = parsed.success ? parsed.data : { conditionNotes: 'Handed over to driver', evidenceReference: '' };
    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE delivery_arrangements SET farmer_handover_confirmed_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [arrangementId],
      );
      await tx.query(
        `INSERT INTO delivery_events (
           order_id, delivery_arrangement_id, event_type, event_description, recorded_by_user_id, condition_notes, evidence_reference
         ) VALUES ($1, $2, 'PICKUP_CONFIRMED', 'Farmer confirmed handover to driver', $3, $4, $5)`,
        [arr.order_id, arrangementId, user.id, d.conditionNotes || 'Handed over to driver', d.evidenceReference || ''],
      );
      const targets = [order.buyer_id, arr.selected_transport_provider_user_id].filter(Boolean) as string[];
      for (const uid of targets) {
        await emitNotification(tx, {
          userId: uid,
          type: 'PICKUP_CONFIRMED',
          titleKey: 'notif.pickup_confirmed.title',
          bodyKey: 'notif.pickup_confirmed.body',
          params: {},
          linkPath: uid === order.buyer_id ? '/orders' : '/transport',
          dedupeKey: `handover-${arrangementId}-${uid}`,
        });
      }
    });
    return { id: arrangementId, farmer_handover_confirmed_at: new Date().toISOString() };
  }

  async confirmPickup(user: AuthUser, arrangementId: string, input: unknown) {
    const arrRes = await this.db.query<{ id: string; order_id: string; selected_transport_provider_user_id: string | null }>(
      `SELECT id, order_id, selected_transport_provider_user_id FROM delivery_arrangements WHERE id = $1`,
      [arrangementId],
    );
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    const bkRes = await this.db.query<{ id: string; transport_provider_id: string }>(
      `SELECT id, transport_provider_id FROM order_transport_bookings WHERE delivery_arrangement_id = $1 LIMIT 1`,
      [arrangementId],
    );
    const provId = bkRes.rows[0]?.transport_provider_id ?? arr.selected_transport_provider_user_id ?? null;
    this.assertOrderAccess(user, order, provId);

    const parsed = ConfirmationSchema.safeParse(input || {});
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid pickup confirmation', HttpStatus.BAD_REQUEST);
    const d = parsed.data;

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE delivery_arrangements
         SET delivery_status = 'IN_TRANSIT',
             pickup_photo_url = COALESCE(NULLIF($2, ''), pickup_photo_url),
             updated_at = NOW()
         WHERE id = $1`,
        [arrangementId, d.evidenceReference || ''],
      );
      await tx.query(
        `UPDATE orders SET order_status = 'SHIPPED', updated_at = NOW()
         WHERE id = $1 AND order_status IN ('ACCEPTED', 'PAID', 'PROCESSING')`,
        [arr.order_id],
      );
      await tx.query(
        `INSERT INTO delivery_events (
           order_id, delivery_arrangement_id, transport_booking_id, event_type,
           event_description, recorded_by_user_id, location, recipient_name,
           quantity_confirmed, condition_notes, evidence_reference
         ) VALUES ($1, $2, $3, 'IN_TRANSIT', 'Load picked up and in transit', $4, $5, $6, $7, $8, $9)`,
        [
          arr.order_id,
          arrangementId,
          bkRes.rows[0]?.id ?? null,
          user.id,
          d.location,
          d.recipientName,
          d.quantityConfirmed ?? null,
          d.conditionNotes,
          d.evidenceReference,
        ],
      );
      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, 'PICKUP_CONFIRMED', 'notif.pickup_confirmed.title', 'notif.pickup_confirmed.body', '{}'::jsonb, '/orders')`,
        [order.buyer_id],
      );
    });

    return { id: arrangementId, delivery_status: 'IN_TRANSIT' };
  }

  async confirmDelivery(user: AuthUser, arrangementId: string, input: unknown) {
    const arrRes = await this.db.query<{ id: string; order_id: string; selected_transport_provider_user_id: string | null }>(
      `SELECT id, order_id, selected_transport_provider_user_id FROM delivery_arrangements WHERE id = $1`,
      [arrangementId],
    );
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    const bkRes = await this.db.query<{ transport_provider_id: string }>(
      `SELECT transport_provider_id FROM order_transport_bookings WHERE delivery_arrangement_id = $1 LIMIT 1`,
      [arrangementId],
    );
    const provId = bkRes.rows[0]?.transport_provider_id ?? arr.selected_transport_provider_user_id ?? null;
    this.assertOrderAccess(user, order, provId);

    const parsed = ConfirmationSchema.safeParse(input || {});
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid delivery confirmation', HttpStatus.BAD_REQUEST);
    const d = parsed.data;

    const isBuyer = order.buyer_id === user.id;
    const isProvider = provId === user.id;
    let otpVerified = isBuyer || isSuperAdminUser(user);

    if (isProvider && !isBuyer && !isSuperAdminUser(user)) {
      const otpRes = await this.db.query<{ delivery_otp_code: string | null }>(
        `SELECT delivery_otp_code FROM orders WHERE id = $1`,
        [arr.order_id],
      );
      const expectedOtp = otpRes.rows[0]?.delivery_otp_code || '';
      if (!d.otpCode || d.otpCode !== expectedOtp) {
        throw new ApiDomainError('INVALID_OTP', 'Invalid 4-digit delivery confirmation code', HttpStatus.BAD_REQUEST);
      }
      otpVerified = true;
    }

    const nextStatus = otpVerified ? 'COMPLETED' : 'AWAITING_CONFIRMATION';

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE delivery_arrangements
         SET delivery_status = $1,
             delivery_photo_url = COALESCE(NULLIF($3, ''), delivery_photo_url),
             updated_at = NOW()
         WHERE id = $2`,
        [nextStatus, arrangementId, d.evidenceReference || ''],
      );
      if (otpVerified) {
        await tx.query(`UPDATE orders SET order_status = 'COMPLETED', updated_at = NOW() WHERE id = $1 AND order_status IN ('SHIPPED', 'DELIVERED', 'PROCESSING', 'ACCEPTED', 'PAID')`, [
          arr.order_id,
        ]);
      }
      await tx.query(
        `INSERT INTO delivery_events (
           order_id, delivery_arrangement_id, event_type, event_description,
           recorded_by_user_id, location, recipient_name, quantity_confirmed, condition_notes, evidence_reference
         ) VALUES ($1, $2, 'DELIVERY_CONFIRMED', $3, $4, $5, $6, $7, $8, $9)`,
        [
          arr.order_id,
          arrangementId,
          otpVerified ? 'Delivery verified and order completed' : 'Delivery recorded; awaiting buyer confirmation',
          user.id,
          d.location,
          d.recipientName,
          d.quantityConfirmed ?? null,
          d.conditionNotes,
          d.evidenceReference,
        ],
      );
      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, 'DELIVERY_CONFIRMED', 'notif.delivery_confirmed.title', 'notif.delivery_confirmed.body', '{}'::jsonb, '/orders')`,
        [isBuyer ? order.farmer_user_id : order.buyer_id],
      );
    });

    return { id: arrangementId, delivery_status: nextStatus };
  }

  async addEvidence(user: AuthUser, arrangementId: string, input: unknown) {
    const arrRes = await this.db.query<{ id: string; order_id: string }>(`SELECT id, order_id FROM delivery_arrangements WHERE id = $1`, [arrangementId]);
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    this.assertOrderAccess(user, order);

    const parsed = ConfirmationSchema.safeParse(input || {});
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid evidence record', HttpStatus.BAD_REQUEST);
    const d = parsed.data;

    const ev = await this.db.query(
      `INSERT INTO delivery_events (
         order_id, delivery_arrangement_id, event_type, event_description,
         recorded_by_user_id, location, condition_notes, evidence_reference
       ) VALUES ($1, $2, 'EVIDENCE_UPLOADED', 'Delivery evidence submitted', $3, $4, $5, $6) RETURNING *`,
      [arr.order_id, arrangementId, user.id, d.location, d.conditionNotes, d.evidenceReference],
    );
    return ev.rows[0];
  }

  async openDispute(user: AuthUser, arrangementId: string, input: unknown) {
    const arrRes = await this.db.query<{ id: string; order_id: string }>(`SELECT id, order_id FROM delivery_arrangements WHERE id = $1`, [arrangementId]);
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    this.assertOrderAccess(user, order);

    const parsed = DisputeSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid dispute details', HttpStatus.BAD_REQUEST);
    const d = parsed.data;

    const dispute = await this.db.transaction(async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO delivery_disputes (order_id, delivery_arrangement_id, reported_by_user_id, issue_type, description, evidence_reference)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [arr.order_id, arrangementId, user.id, d.issueType, d.description, d.evidenceReference],
      );
      await tx.query(`UPDATE delivery_arrangements SET delivery_status = 'DISPUTED', updated_at = NOW() WHERE id = $1`, [
        arrangementId,
      ]);
      await tx.query(`UPDATE orders SET order_status = 'DISPUTED', updated_at = NOW() WHERE id = $1`, [arr.order_id]);
      await tx.query(
        `INSERT INTO delivery_events (order_id, delivery_arrangement_id, event_type, event_description, recorded_by_user_id, evidence_reference)
         VALUES ($1, $2, 'DISPUTE_OPENED', $3, $4, $5)`,
        [arr.order_id, arrangementId, `${d.issueType}: ${d.description}`, user.id, d.evidenceReference],
      );

      const counterparty = order.buyer_id === user.id ? order.farmer_user_id : order.buyer_id;
      await tx.query(
        `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
         VALUES ($1, 'DELIVERY_DISPUTED', 'notif.delivery_disputed.title', 'notif.delivery_disputed.body', $2::jsonb, '/orders')`,
        [counterparty, JSON.stringify({ issue: d.issueType })],
      );

      return inserted.rows[0];
    });
    return dispute;
  }

  async resolveDispute(admin: AuthUser, disputeId: string, input: { status: 'RESOLVED' | 'DISMISSED'; resolutionNote: string }) {
    const res = await this.db.query<{ id: string; order_id: string; delivery_arrangement_id: string }>(
      `SELECT id, order_id, delivery_arrangement_id FROM delivery_disputes WHERE id = $1`,
      [disputeId],
    );
    if (res.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Dispute not found', HttpStatus.NOT_FOUND);
    const disp = res.rows[0];

    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE delivery_disputes SET status = $1, resolution_note = $2, resolved_by = $3, updated_at = NOW() WHERE id = $4`,
        [input.status, input.resolutionNote || 'Resolved by admin', admin.id, disputeId],
      );
      await tx.query(
        `INSERT INTO delivery_events (order_id, delivery_arrangement_id, event_type, event_description, recorded_by_user_id)
         VALUES ($1, $2, 'DISPUTE_RESOLVED', $3, $4)`,
        [disp.order_id, disp.delivery_arrangement_id, input.resolutionNote || input.status, admin.id],
      );
      await this.audit.log(
        { actorId: admin.id, action: `DELIVERY_DISPUTE_${input.status}`, targetType: 'DISPUTE', targetId: disputeId, reason: input.resolutionNote },
        tx,
      );
      const ord = await this.getOrderParticipants(disp.order_id);
      for (const uid of [ord.buyer_id, ord.farmer_user_id]) {
        await emitNotification(tx, {
          userId: uid,
          type: 'DISPUTE_RESOLVED',
          titleKey: 'notif.dispute_resolved.title',
          bodyKey: 'notif.dispute_resolved.body',
          params: { status: input.status },
          linkPath: '/orders',
          dedupeKey: `disp-res-${disputeId}-${uid}`,
        });
      }
    });
    return { id: disputeId, status: input.status };
  }

  async submitTransportPayment(user: AuthUser, arrangementId: string, input: unknown) {
    const schema = z.object({
      method: z
        .enum([
          'TELEBIRR',
          'CBE',
          'AWASH_BANK',
          'DASHEN_BANK',
          'BANK_OF_ABYSSINIA',
          'COOP_BANK_OROMIA',
          'HIBRET_BANK',
          'BANK_TRANSFER',
          'MOBILE_MONEY_REF',
          'CASH_ON_DELIVERY',
        ])
        .default('BANK_TRANSFER'),
      reference: z.string().trim().max(120).optional().default(''),
      receiptUrl: z.string().trim().max(400).optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid transport payment reference or receipt required', HttpStatus.BAD_REQUEST);
    }
    const effectiveRef = parsed.data.reference.trim() || (parsed.data.receiptUrl ? 'RECEIPT_UPLOADED' : '');
    if (!effectiveRef) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Provide a payment reference or upload a receipt', HttpStatus.BAD_REQUEST);
    }
    const arrRes = await this.db.query<{ id: string; order_id: string; selected_transport_provider_user_id: string | null; transport_payment_status?: string }>(
      `SELECT id, order_id, selected_transport_provider_user_id, transport_payment_status FROM delivery_arrangements WHERE id = $1`,
      [arrangementId],
    );
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    if (['SUBMITTED', 'VERIFIED'].includes(arr.transport_payment_status || '')) {
      throw new ApiDomainError('DUPLICATE_PAYMENT', 'Transport payment already submitted or verified', HttpStatus.BAD_REQUEST);
    }
    const order = await this.getOrderParticipants(arr.order_id);
    this.assertOrderAccess(user, order);

    const d = parsed.data;
    const res = await this.db.query(
      `UPDATE delivery_arrangements
       SET transport_payment_status = 'SUBMITTED',
           transport_payment_method = $1,
           transport_payment_ref = $2,
           transport_receipt_url = COALESCE($3, transport_receipt_url),
           transport_paid_by = $4,
           updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [d.method, effectiveRef, d.receiptUrl ?? null, user.id, arrangementId],
    );
    await this.audit.log({
      actorId: user.id,
      action: 'TRANSPORT_PAYMENT_SUBMITTED',
      targetType: 'DELIVERY_ARRANGEMENT',
      targetId: arrangementId,
      reason: d.reference,
    });
    const bkRes = await this.db.query<{ transport_provider_id: string }>(
      `SELECT transport_provider_id FROM order_transport_bookings WHERE delivery_arrangement_id = $1 LIMIT 1`,
      [arrangementId],
    );
    const provId = bkRes.rows[0]?.transport_provider_id || arr.selected_transport_provider_user_id;
    const receiver = provId || (order.buyer_id === user.id ? order.farmer_user_id : order.buyer_id);
    await emitNotification(this.db, {
      userId: receiver,
      type: 'TRANSPORT_PAYMENT_SUBMITTED',
      titleKey: 'notif.payment_submitted.title',
      bodyKey: 'notif.payment_submitted.body',
      params: { ref: d.reference },
      linkPath: provId ? '/transport' : '/orders',
      dedupeKey: `tpay-sub-${arrangementId}-${d.reference}`,
    });
    return res.rows[0];
  }

  async verifyTransportPayment(user: AuthUser, arrangementId: string, input: unknown) {
    const schema = z.object({
      status: z.enum(['VERIFIED', 'REJECTED']),
      note: z.string().trim().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid verification status required', HttpStatus.BAD_REQUEST);
    }
    const arrRes = await this.db.query<{ id: string; order_id: string; arrangement_type: string; transport_paid_by: string | null; selected_transport_provider_user_id: string | null }>(
      `SELECT id, order_id, arrangement_type, transport_paid_by, selected_transport_provider_user_id FROM delivery_arrangements WHERE id = $1`,
      [arrangementId],
    );
    if (arrRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Delivery arrangement not found', HttpStatus.NOT_FOUND);
    const arr = arrRes.rows[0];
    const order = await this.getOrderParticipants(arr.order_id);
    const bkRes = await this.db.query<{ transport_provider_id: string }>(
      `SELECT transport_provider_id FROM order_transport_bookings WHERE delivery_arrangement_id = $1 LIMIT 1`,
      [arrangementId],
    );
    const assignedProviderId = bkRes.rows[0]?.transport_provider_id ?? arr.selected_transport_provider_user_id ?? null;
    const isAdminOrFin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN', 'LOGISTICS_ADMIN');
    const isDeliverer = assignedProviderId === user.id || (arr.arrangement_type === 'FARMER_ARRANGED' && order.farmer_user_id === user.id);

    if (!isDeliverer && !isAdminOrFin) {
      throw new ApiDomainError('FORBIDDEN', 'Only assigned deliverer or authorized finance/logistics staff can verify delivery payment', HttpStatus.FORBIDDEN);
    }
    if (arr.transport_paid_by === user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Payer cannot self-verify delivery payment', HttpStatus.FORBIDDEN);
    }

    const res = await this.db.query(
      `UPDATE delivery_arrangements
       SET transport_payment_status = $1,
           transport_verified_by = $2,
           transport_verified_at = NOW(),
           delivery_status = CASE
             WHEN $1 = 'VERIFIED'
              AND EXISTS (SELECT 1 FROM orders o WHERE o.id = delivery_arrangements.order_id AND o.payment_status = 'PAID')
              AND delivery_status IN ('PROVIDER_SELECTED', 'BOOKING_CONFIRMED', 'NOT_ARRANGED', 'REQUESTED', 'OFFERS_RECEIVED')
             THEN 'AWAITING_PICKUP'
             ELSE delivery_status
           END,
           updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [parsed.data.status, user.id, arrangementId],
    );
    await this.audit.log({
      actorId: user.id,
      action: `TRANSPORT_PAYMENT_${parsed.data.status}`,
      targetType: 'DELIVERY_ARRANGEMENT',
      targetId: arrangementId,
      reason: parsed.data.note || parsed.data.status,
    });
    const payer = arr.transport_paid_by || order.buyer_id;
    await emitNotification(this.db, {
      userId: payer,
      type: 'TRANSPORT_PAYMENT_VERIFIED',
      titleKey: parsed.data.status === 'VERIFIED' ? 'notif.payment_verified.title' : 'notif.payment_failed.title',
      bodyKey: parsed.data.status === 'VERIFIED' ? 'notif.payment_verified.body' : 'notif.payment_failed.body',
      params: { status: parsed.data.status },
      linkPath: '/orders',
      dedupeKey: `tpay-ver-${arrangementId}-${parsed.data.status}`,
    });
    return res.rows[0];
  }

  async listMyTransportAssignments(user: AuthUser) {
    const res = await this.db.query(
      `SELECT b.id, b.agreed_transport_fee AS agreed_fee_etb, b.booking_status,
              da.id AS arrangement_id, da.order_id, da.agreed_pickup_location, da.agreed_delivery_location,
              da.pickup_town, da.pickup_road_distance, da.pickup_landmark,
              da.dropoff_town, da.dropoff_road_distance, da.dropoff_landmark,
              da.farmer_handover_confirmed_at, da.pickup_photo_url, da.delivery_photo_url,
              da.expected_pickup_at, da.expected_delivery_at, da.delivery_status,
              da.arrangement_type, da.transport_payment_status, da.transport_payment_method,
              da.transport_payment_ref, da.transport_receipt_url,
              tr.cargo_summary, tr.cargo_quintals,
              ub.full_name AS buyer_name, uf.full_name AS farmer_name
       FROM order_transport_bookings b
       JOIN delivery_arrangements da ON da.id = b.delivery_arrangement_id
       JOIN transport_requests tr ON tr.id = b.transport_request_id
       JOIN orders o ON o.id = da.order_id
       JOIN users ub ON ub.id = o.buyer_id
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       JOIN users uf ON uf.id = fp.user_id
       WHERE b.transport_provider_id = $1
       UNION ALL
       SELECT da.id, da.transport_cost_etb AS agreed_fee_etb, 'CONFIRMED' AS booking_status,
              da.id AS arrangement_id, da.order_id, da.agreed_pickup_location, da.agreed_delivery_location,
              da.pickup_town, da.pickup_road_distance, da.pickup_landmark,
              da.dropoff_town, da.dropoff_road_distance, da.dropoff_landmark,
              da.farmer_handover_confirmed_at, da.pickup_photo_url, da.delivery_photo_url,
              da.expected_pickup_at, da.expected_delivery_at, da.delivery_status,
              da.arrangement_type, da.transport_payment_status, da.transport_payment_method,
              da.transport_payment_ref, da.transport_receipt_url,
              COALESCE(l.product_name, 'Order Cargo') AS cargo_summary,
              COALESCE(da.cargo_weight_quintals, oi.quantity, 1) AS cargo_quintals,
              ub.full_name AS buyer_name, uf.full_name AS farmer_name
       FROM delivery_arrangements da
       JOIN orders o ON o.id = da.order_id
       JOIN users ub ON ub.id = o.buyer_id
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       JOIN users uf ON uf.id = fp.user_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN listings l ON l.id = oi.listing_id
       WHERE da.selected_transport_provider_user_id = $1
         AND NOT EXISTS (SELECT 1 FROM order_transport_bookings b2 WHERE b2.delivery_arrangement_id = da.id)
       ORDER BY expected_pickup_at DESC NULLS LAST`,
      [user.id],
    );
    return res.rows;
  }
}
