import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitAdminNotification, emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';

const CreateOrderSchema = z.object({
  listingId: z.string().uuid().optional(),
  offerId: z.string().uuid().optional(),
  quantity: z.coerce.number().positive().optional(),
  deliveryLocation: z.string().trim().min(2).max(200),
});

const UpdateOrderStatusSchema = z.object({
  status: z.enum([
    'PENDING',
    'ACCEPTED',
    'REJECTED',
    'PAID',
    'PROCESSING',
    'SHIPPED',
    'DELIVERED',
    'COMPLETED',
    'CANCELLED',
    'DISPUTED',
  ]),
  reason: z.string().trim().max(300).optional().default(''),
});

const SubmitPaymentSchema = z.object({
  provider: z.enum([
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
    'COOPERATIVE_SETTLEMENT',
  ]).default('BANK_TRANSFER'),
  amount: z.coerce.number().positive(),
  providerReference: z.string().trim().max(120).optional().default(''),
  receiptUrl: z.string().trim().max(400).optional().nullable(),
  note: z.string().trim().max(400).default(''),
});

const ConfirmPaymentSchema = z.object({
  status: z.enum(['VERIFIED', 'FAILED', 'REJECTED', 'MORE_INFO_REQUIRED']),
  note: z.string().trim().max(400).default(''),
  rejectionReason: z.string().trim().max(400).optional().default(''),
});

type OrderStatus = z.infer<typeof UpdateOrderStatusSchema>['status'];

const ALLOWED_TRANSITIONS: Record<OrderStatus, { next: OrderStatus; actors: ('BUYER' | 'FARMER' | 'ADMIN')[] }[]> = {
  PENDING: [
    { next: 'ACCEPTED', actors: ['FARMER', 'ADMIN'] },
    { next: 'REJECTED', actors: ['FARMER', 'ADMIN'] },
    { next: 'CANCELLED', actors: ['BUYER', 'ADMIN'] },
  ],
  ACCEPTED: [
    { next: 'PAID', actors: ['FARMER', 'ADMIN'] },
    { next: 'PROCESSING', actors: ['FARMER', 'ADMIN'] },
    { next: 'CANCELLED', actors: ['BUYER', 'FARMER', 'ADMIN'] },
  ],
  PAID: [
    { next: 'PROCESSING', actors: ['FARMER', 'ADMIN'] },
    { next: 'DISPUTED', actors: ['BUYER', 'FARMER', 'ADMIN'] },
  ],
  PROCESSING: [
    { next: 'SHIPPED', actors: ['FARMER', 'ADMIN'] },
    { next: 'DISPUTED', actors: ['BUYER', 'FARMER', 'ADMIN'] },
  ],
  SHIPPED: [
    { next: 'DELIVERED', actors: ['BUYER', 'FARMER', 'ADMIN'] },
    { next: 'DISPUTED', actors: ['BUYER', 'FARMER', 'ADMIN'] },
  ],
  DELIVERED: [
    { next: 'COMPLETED', actors: ['BUYER', 'ADMIN'] },
    { next: 'DISPUTED', actors: ['BUYER', 'FARMER', 'ADMIN'] },
  ],
  REJECTED: [],
  CANCELLED: [],
  COMPLETED: [],
  DISPUTED: [
    { next: 'COMPLETED', actors: ['ADMIN'] },
    { next: 'CANCELLED', actors: ['ADMIN'] },
  ],
};

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async createOrder(user: AuthUser, input: unknown) {
    const parsed = CreateOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid order request', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    if (!d.offerId && (!d.listingId || !d.quantity)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Provide either offerId or listingId and quantity', HttpStatus.BAD_REQUEST);
    }

    const orderId = await this.db.transaction(async (tx) => {
      let targetListingId = d.listingId;
      let orderQty = d.quantity ?? 0;
      let unitPrice = 0;

      if (d.offerId) {
        const offerRes = await tx.query<{
          id: string;
          listing_id: string;
          buyer_id: string;
          offered_price: string;
          quantity: string;
          status: string;
          consumed_order_id: string | null;
        }>(`SELECT * FROM offers WHERE id = $1 FOR UPDATE`, [d.offerId]);

        if (offerRes.rowCount === 0) {
          throw new ApiDomainError('OFFER_NOT_FOUND', 'Offer not found', HttpStatus.NOT_FOUND);
        }
        const offer = offerRes.rows[0];
        if (offer.buyer_id !== user.id) {
          throw new ApiDomainError('FORBIDDEN', 'Only the buyer of this offer can place an order', HttpStatus.FORBIDDEN);
        }
        if (offer.status !== 'ACCEPTED') {
          throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Offer must be accepted before ordering', HttpStatus.BAD_REQUEST);
        }
        if (offer.consumed_order_id) {
          throw new ApiDomainError('DUPLICATE_ORDER', 'An order has already been created from this accepted offer', HttpStatus.CONFLICT);
        }
        targetListingId = offer.listing_id;
        orderQty = Number(offer.quantity);
        unitPrice = Number(offer.offered_price);
      }

      const listingRes = await tx.query<{
        id: string;
        farmer_id: string;
        product_name: string;
        available_quantity: string;
        unit: string;
        price_per_unit: string;
        status: string;
        moderation_status: string;
        farmer_user_id: string;
      }>(
        `SELECT l.*, fp.user_id AS farmer_user_id
         FROM listings l
         JOIN farmer_profiles fp ON fp.id = l.farmer_id
         WHERE l.id = $1`,
        [targetListingId],
      );

      if (listingRes.rowCount === 0) {
        throw new ApiDomainError('PRODUCT_NOT_FOUND', 'Listing not found', HttpStatus.NOT_FOUND);
      }

      const listing = listingRes.rows[0];
      if (!['ACTIVE', 'PUBLISHED'].includes(listing.status) || listing.moderation_status !== 'APPROVED') {
        throw new ApiDomainError('LISTING_INACTIVE', 'Listing is not active', HttpStatus.BAD_REQUEST);
      }
      if (listing.farmer_user_id === user.id) {
        throw new ApiDomainError('SELF_ORDER_NOT_ALLOWED', 'Cannot place an order on your own listing', HttpStatus.BAD_REQUEST);
      }

      const available = Number(listing.available_quantity);
      if (orderQty <= 0 || orderQty > available) {
        throw new ApiDomainError('INSUFFICIENT_STOCK', 'Requested quantity exceeds available stock', HttpStatus.BAD_REQUEST);
      }

      if (!d.offerId) {
        unitPrice = Number(listing.price_per_unit);
      }

      const subtotal = Number((orderQty * unitPrice).toFixed(2));
      const newAvail = Number((available - orderQty).toFixed(2));
      const newStatus = newAvail <= 0 ? 'SOLD_OUT' : 'ACTIVE';

      await tx.query(
        `UPDATE listings SET available_quantity = $1, status = $2, updated_at = NOW() WHERE id = $3`,
        [newAvail.toFixed(2), newStatus, listing.id],
      );

      const defaultBankRes = await tx.query<{ id: string }>(
        `SELECT id FROM bank_accounts WHERE user_id = $1 AND is_active = TRUE ORDER BY is_default DESC, created_at DESC LIMIT 1`,
        [listing.farmer_user_id],
      );
      const defaultBankId = defaultBankRes.rows[0]?.id ?? null;

      const otpCode = String(Math.floor(1000 + Math.random() * 9000));
      const orderRes = await tx.query<{ id: string }>(
        `INSERT INTO orders (buyer_id, farmer_id, total_amount, order_status, payment_status, delivery_location, delivery_otp_code, selected_bank_account_id)
         VALUES ($1, $2, $3, $4, 'UNPAID', $5, $6, $7)
         RETURNING id`,
        [user.id, listing.farmer_id, subtotal.toFixed(2), d.offerId ? 'ACCEPTED' : 'PENDING', d.deliveryLocation, otpCode, defaultBankId],
      );
      const id = orderRes.rows[0].id;

      if (d.offerId) {
        await tx.query(`UPDATE offers SET consumed_order_id = $1 WHERE id = $2`, [id, d.offerId]);
      }

      await tx.query(
        `INSERT INTO order_items (order_id, listing_id, quantity, unit, unit_price, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, listing.id, orderQty.toFixed(2), listing.unit, unitPrice.toFixed(2), subtotal.toFixed(2)],
      );

      await emitNotification(tx, {
        userId: listing.farmer_user_id,
        type: 'ORDER_CREATED',
        titleKey: 'notif.order_created.title',
        bodyKey: 'notif.order_created.body',
        params: { product: listing.product_name, amount: subtotal.toFixed(2) },
        linkPath: '/orders',
        dedupeKey: `order-created-${id}`,
      });

      return id;
    });

    return this.getOrderById(user, orderId);
  }

  async listOrders(user: AuthUser, historyOnly = false) {
    const isAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN');
    const statusFilter = historyOnly
      ? `AND o.order_status IN ('COMPLETED', 'CANCELLED', 'REJECTED')`
      : '';
    const ownerFilter = isAdmin
      ? '1=1'
      : `(o.buyer_id = $1 OR (fp.user_id = $1 AND o.order_status <> 'CANCELLED'))`;
    const params = isAdmin ? [] : [user.id];

    const res = await this.db.query<{
      order_status: string;
      selected_account_number: string | null;
      [key: string]: unknown;
    }>(
      `SELECT o.*,
         bu.full_name AS buyer_name,
         fu.full_name AS farmer_name,
         fp.user_id AS farmer_user_id,
         oi.listing_id, oi.quantity, oi.unit, oi.unit_price, oi.subtotal,
         l.product_name,
         ba.bank_name AS selected_bank_name,
         ba.account_holder_name AS selected_account_holder,
         ba.account_type AS selected_account_type,
         ba.account_number AS selected_account_number,
         da_latest.arrangement_id,
         da_latest.delivery_status,
         da_latest.arrangement_type,
         da_latest.transport_payment_status,
         da_latest.farmer_handover_confirmed_at
       FROM orders o
       JOIN users bu ON bu.id = o.buyer_id
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       JOIN users fu ON fu.id = fp.user_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN listings l ON l.id = oi.listing_id
       LEFT JOIN bank_accounts ba ON ba.id = o.selected_bank_account_id
       LEFT JOIN LATERAL (
         SELECT da.id AS arrangement_id, da.delivery_status, da.arrangement_type,
                da.transport_payment_status, da.farmer_handover_confirmed_at
         FROM delivery_arrangements da
         WHERE da.order_id = o.id
         ORDER BY da.created_at DESC
         LIMIT 1
       ) da_latest ON TRUE
       WHERE ${ownerFilter} ${statusFilter}
       ORDER BY o.created_at DESC`,
      params,
    );
    return res.rows.map((r) => {
      const revealFull = isAdmin || ['ACCEPTED', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED'].includes(r.order_status);
      const canSeeOtp = isAdmin || r.buyer_id === user.id;
      return {
        ...r,
        delivery_otp_code: canSeeOtp ? r.delivery_otp_code : undefined,
        selected_account_number: r.selected_account_number
          ? revealFull
            ? r.selected_account_number
            : this.maskAccountNumber(r.selected_account_number)
          : null,
      };
    });
  }

  async getOrderById(user: AuthUser, orderId: string) {
    const res = await this.db.query<{
      id: string;
      buyer_id: string;
      farmer_user_id: string;
      order_status: string;
      payment_status: string;
      selected_account_number: string | null;
      [key: string]: unknown;
    }>(
      `SELECT o.*,
         bu.full_name AS buyer_name,
         fu.full_name AS farmer_name,
         fp.user_id AS farmer_user_id,
         ba.bank_name AS selected_bank_name,
         ba.account_holder_name AS selected_account_holder,
         ba.account_type AS selected_account_type,
         ba.account_number AS selected_account_number
       FROM orders o
       JOIN users bu ON bu.id = o.buyer_id
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       JOIN users fu ON fu.id = fp.user_id
       LEFT JOIN bank_accounts ba ON ba.id = o.selected_bank_account_id
       WHERE o.id = $1`,
      [orderId],
    );

    if (res.rowCount === 0) {
      throw new ApiDomainError('ORDER_NOT_FOUND', 'Order not found', HttpStatus.NOT_FOUND);
    }
    const order = res.rows[0];
    const isAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN');
    if (!isAdmin && order.buyer_id !== user.id && order.farmer_user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'You do not have access to this order', HttpStatus.FORBIDDEN);
    }

    const items = await this.db.query(
      `SELECT oi.*, l.product_name, l.location
       FROM order_items oi
       JOIN listings l ON l.id = oi.listing_id
       WHERE oi.order_id = $1`,
      [orderId],
    );
    const revealFull = isAdmin || ['ACCEPTED', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED'].includes(order.order_status);
    const canSeeOtp = isAdmin || order.buyer_id === user.id;

    return {
      ...order,
      delivery_otp_code: canSeeOtp ? order.delivery_otp_code : undefined,
      selected_account_number: order.selected_account_number
        ? revealFull
          ? order.selected_account_number
          : this.maskAccountNumber(order.selected_account_number)
        : null,
      items: items.rows,
    };
  }

  async selectPaymentAccount(user: AuthUser, orderId: string, input: unknown) {
    const parsed = z.object({ bankAccountId: z.string().uuid() }).safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid bankAccountId is required', HttpStatus.BAD_REQUEST);
    }
    const order = await this.getOrderById(user, orderId);
    const isAdmin = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN');
    if (order.farmer_user_id !== user.id && !isAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'Only the seller may select the receiving account for this order', HttpStatus.FORBIDDEN);
    }
    const accRes = await this.db.query<{ id: string; user_id: string; bank_name: string; account_holder_name: string; account_number: string; is_active: boolean }>(
      `SELECT id, user_id, bank_name, account_holder_name, account_number, is_active FROM bank_accounts WHERE id = $1`,
      [parsed.data.bankAccountId],
    );
    if (accRes.rowCount === 0 || !accRes.rows[0].is_active || accRes.rows[0].user_id !== order.farmer_user_id) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Selected payout account must belong to the seller and be active', HttpStatus.BAD_REQUEST);
    }
    const acc = accRes.rows[0];
    await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE orders SET selected_bank_account_id = $1, updated_at = NOW() WHERE id = $2`, [acc.id, orderId]);
      await emitNotification(tx, {
        userId: order.buyer_id,
        type: 'ORDER_STATUS',
        titleKey: 'notif.order_accepted.title',
        bodyKey: 'notif.order_accepted.body',
        params: { ref: `${acc.bank_name}` },
        linkPath: '/orders',
        dedupeKey: `order-bank-sel-${orderId}-${acc.id}`,
      });
    });
    return {
      orderId,
      selected_bank_account_id: acc.id,
      selected_bank_name: acc.bank_name,
      selected_account_holder: acc.account_holder_name,
      selected_account_number: acc.account_number,
    };
  }

  async updateOrderStatus(user: AuthUser, orderId: string, input: unknown) {
    const parsed = UpdateOrderStatusSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid order status payload', HttpStatus.BAD_REQUEST);
    }

    const order = await this.getOrderById(user, orderId);
    const current = order.order_status as OrderStatus;
    const next = parsed.data.status;

    const actorTypes: ('BUYER' | 'FARMER' | 'ADMIN')[] = [];
    if (order.buyer_id === user.id) actorTypes.push('BUYER');
    if (order.farmer_user_id === user.id) actorTypes.push('FARMER');
    if (isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN')) {
      actorTypes.push('ADMIN');
    }

    const transitions = ALLOWED_TRANSITIONS[current] ?? [];
    const rule = transitions.find((t) => t.next === next);
    if (!rule) {
      throw new ApiDomainError(
        'INVALID_STATE_TRANSITION',
        `Cannot transition order from ${current} to ${next}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!actorTypes.some((a) => rule.actors.includes(a))) {
      throw new ApiDomainError('FORBIDDEN', 'Your role is not permitted to perform this order transition', HttpStatus.FORBIDDEN);
    }

    await this.db.transaction(async (tx) => {
      const nextPaymentStatus = next === 'PAID' ? 'PAID' : (order.payment_status as string);
      await tx.query(
        `UPDATE orders SET order_status = $1, payment_status = $2, updated_at = NOW() WHERE id = $3`,
        [next, nextPaymentStatus, orderId],
      );

      // Restore stock if rejected or cancelled before shipment
      if (next === 'REJECTED' || next === 'CANCELLED') {
        const items = await tx.query<{ listing_id: string; quantity: string }>(
          `SELECT listing_id, quantity FROM order_items WHERE order_id = $1`,
          [orderId],
        );
        for (const item of items.rows) {
          await tx.query(
            `UPDATE listings
             SET available_quantity = available_quantity + $1,
                 status = CASE WHEN status = 'SOLD_OUT' THEN 'ACTIVE' ELSE status END,
                 updated_at = NOW()
             WHERE id = $2`,
            [item.quantity, item.listing_id],
          );
        }
      }

      const recipientId = order.buyer_id === user.id ? order.farmer_user_id : order.buyer_id;
      await emitNotification(tx, {
        userId: recipientId,
        type: 'ORDER_STATUS',
        titleKey: 'notif.order_status.title',
        bodyKey: 'notif.order_status.body',
        params: { status: next },
        linkPath: '/orders',
        dedupeKey: `order-status-${orderId}-${next}`,
      });

      await this.audit.log(
        {
          actorId: user.id,
          action: `ORDER_${next}`,
          targetType: 'ORDER',
          targetId: orderId,
          reason: parsed.data.reason,
        },
        tx,
      );
    });

    return this.getOrderById(user, orderId);
  }

  async submitPaymentRecord(user: AuthUser, orderId: string, input: unknown) {
    const parsed = SubmitPaymentSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid payment proof payload', HttpStatus.BAD_REQUEST);
    }
    const order = await this.getOrderById(user, orderId);
    if (
      order.buyer_id !== user.id &&
      !isSuperAdminUser(user) &&
      !hasEffectiveRole(user, 'FINANCE_ADMIN')
    ) {
      throw new ApiDomainError('FORBIDDEN', 'Only the order buyer or finance staff can submit payment proof', HttpStatus.FORBIDDEN);
    }
    if (order.payment_status === 'PAID') {
      throw new ApiDomainError('PAYMENT_ALREADY_CONFIRMED', 'Order payment is already confirmed', HttpStatus.BAD_REQUEST);
    }
    const existingPending = await this.db.query<{ id: string }>(
      `SELECT id FROM payments WHERE order_id = $1 AND status = 'PENDING' LIMIT 1`,
      [orderId],
    );
    if ((existingPending.rowCount ?? 0) > 0) {
      throw new ApiDomainError('DUPLICATE_PAYMENT', 'A payment receipt is already awaiting verification for this order', HttpStatus.BAD_REQUEST);
    }

    const d = parsed.data;
    const effectiveRef = d.providerReference.trim() || (d.receiptUrl ? 'RECEIPT_UPLOADED' : '');
    if (!effectiveRef) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Provide a payment reference or upload a receipt', HttpStatus.BAD_REQUEST);
    }
    const payment = await this.db.transaction(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO payments (order_id, amount, currency, provider, provider_reference, status, submitted_by, receipt_url, note)
         VALUES ($1, $2, 'ETB', $3, $4, 'PENDING', $5, $6, $7) RETURNING *`,
        [orderId, d.amount.toFixed(2), d.provider, effectiveRef, user.id, d.receiptUrl ?? null, d.note],
      );
      const payRow = ins.rows[0];
      // Receipt upload NEVER marks an order as PAID — set SUBMITTED pending seller/finance verification
      await tx.query(
        `UPDATE orders
         SET payment_status = CASE WHEN payment_status = 'PAID' THEN 'PAID' ELSE 'SUBMITTED' END,
             updated_at = NOW()
         WHERE id = $1`,
        [orderId],
      );
      await tx.query(
        `INSERT INTO payment_transactions (payment_id, event_type, provider_reference, payload_reference)
         VALUES ($1, 'PAYMENT_SUBMITTED', $2, $3)`,
        [payRow.id, effectiveRef, d.receiptUrl ?? d.note],
      );
      await emitNotification(tx, {
        userId: order.farmer_user_id,
        type: 'ORDER_STATUS',
        titleKey: 'notif.payment_submitted.title',
        bodyKey: 'notif.payment_submitted.body',
        params: { amount: d.amount.toFixed(2), ref: effectiveRef },
        linkPath: '/orders',
        dedupeKey: `payment-submitted-${payRow.id}`,
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'PAYMENT_PROOF_SUBMITTED',
          targetType: 'PAYMENT',
          targetId: payRow.id,
          reason: `${d.provider}: ${effectiveRef}`,
        },
        tx,
      );
      return payRow;
    });

    return payment;
  }

  async listOrderPayments(user: AuthUser, orderId: string) {
    if (!isSuperAdminUser(user) && !hasEffectiveRole(user, 'FINANCE_ADMIN')) {
      await this.getOrderById(user, orderId);
    }
    const [paymentsRes, txRes] = await Promise.all([
      this.db.query(
        `SELECT p.*, u1.full_name AS submitted_by_name, u2.full_name AS verified_by_name
         FROM payments p
         LEFT JOIN users u1 ON u1.id = p.submitted_by
         LEFT JOIN users u2 ON u2.id = p.verified_by
         WHERE p.order_id = $1
         ORDER BY p.created_at DESC`,
        [orderId],
      ),
      this.db.query(
        `SELECT pt.*
         FROM payment_transactions pt
         JOIN payments p ON p.id = pt.payment_id
         WHERE p.order_id = $1
         ORDER BY pt.created_at DESC`,
        [orderId],
      ),
    ]);
    return { payments: paymentsRes.rows, transactions: txRes.rows };
  }

  async confirmPayment(user: AuthUser, paymentId: string, input: unknown) {
    const parsed = ConfirmPaymentSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid payment confirmation payload', HttpStatus.BAD_REQUEST);
    }

    const res = await this.db.query<{
      id: string;
      order_id: string;
      status: string;
      buyer_id: string;
      farmer_user_id: string;
      provider_reference: string | null;
      amount: string;
    }>(
      `SELECT p.id, p.order_id, p.status, p.provider_reference, p.amount, o.buyer_id, fp.user_id AS farmer_user_id
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN farmer_profiles fp ON fp.id = o.farmer_id
       WHERE p.id = $1`,
      [paymentId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Payment record not found', HttpStatus.NOT_FOUND);
    }
    const pRow = res.rows[0];
    const isFinanceAdmin =
      isSuperAdminUser(user) ||
      hasEffectiveRole(user, 'FINANCE_ADMIN') ||
      user.permissions.includes('finance.reconcile');

    if (pRow.farmer_user_id !== user.id && !isFinanceAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'Only the seller or authorized finance staff can confirm receipt', HttpStatus.FORBIDDEN);
    }
    if (!['PENDING', 'MORE_INFO_REQUIRED'].includes(pRow.status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Payment record is already finalized', HttpStatus.BAD_REQUEST);
    }

    const d = parsed.data;
    const notifKeySuffix = d.status === 'VERIFIED' ? 'verified' : 'failed';
    const updated = await this.db.transaction(async (tx) => {
      const u = await tx.query(
        `UPDATE payments
         SET status = $1, verified_by = $2, verified_at = NOW(),
             note = COALESCE(NULLIF($3, ''), note),
             rejection_reason = COALESCE(NULLIF($4, ''), rejection_reason)
         WHERE id = $5 RETURNING *`,
        [d.status, user.id, d.note, d.rejectionReason || '', paymentId],
      );
      await tx.query(
        `INSERT INTO payment_transactions (payment_id, event_type, provider_reference, payload_reference)
         VALUES ($1, $2, $3, $4)`,
        [paymentId, `PAYMENT_${d.status}`, pRow.provider_reference, d.rejectionReason || d.note],
      );
      if (d.status === 'VERIFIED') {
        await tx.query(
          `UPDATE orders
           SET payment_status = 'PAID',
               order_status = CASE WHEN order_status IN ('PENDING', 'ACCEPTED') THEN 'PAID' ELSE order_status END,
               updated_at = NOW()
           WHERE id = $1`,
          [pRow.order_id],
        );
        // Auto-advance transport arrangement to Ready for Pickup (AWAITING_PICKUP) if transport payment is also verified or self-arranged
        await tx.query(
          `UPDATE delivery_arrangements
           SET delivery_status = 'AWAITING_PICKUP', updated_at = NOW()
           WHERE order_id = $1
             AND delivery_status IN ('PROVIDER_SELECTED', 'BOOKING_CONFIRMED', 'NOT_ARRANGED', 'REQUESTED', 'OFFERS_RECEIVED')
             AND (transport_payment_status = 'VERIFIED' OR arrangement_type = 'BUYER_ARRANGED' OR transport_cost_etb = 0)`,
          [pRow.order_id],
        );
      } else if (d.status === 'REJECTED') {
        await tx.query(`UPDATE orders SET payment_status = 'REJECTED', updated_at = NOW() WHERE id = $1`, [pRow.order_id]);
      } else if (d.status === 'FAILED') {
        await tx.query(`UPDATE orders SET payment_status = 'FAILED', updated_at = NOW() WHERE id = $1`, [pRow.order_id]);
      }
      await emitNotification(tx, {
        userId: pRow.buyer_id,
        type: 'ORDER_STATUS',
        titleKey: `notif.payment_${notifKeySuffix}.title`,
        bodyKey: `notif.payment_${notifKeySuffix}.body`,
        params: { amount: pRow.amount, ref: pRow.provider_reference || '' },
        linkPath: '/orders',
        dedupeKey: `payment-${notifKeySuffix}-${paymentId}`,
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: `PAYMENT_${d.status}`,
          targetType: 'PAYMENT',
          targetId: paymentId,
          reason: d.note || d.status,
        },
        tx,
      );
      return u.rows[0];
    });
    return updated;
  }

  private maskAccountNumber(num: string): string {
    const clean = (num || '').trim();
    if (clean.length <= 4) return '****';
    return `${'*'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
  }

  async listMyBankAccounts(userId: string) {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      account_holder_name: string;
      bank_name: string;
      account_number: string;
      account_type: string;
      is_default: boolean;
      is_active: boolean;
      verification_status: string;
      created_at: string;
    }>(`SELECT id, user_id, account_holder_name, bank_name, account_number, account_type, is_default, is_active, verification_status, created_at FROM bank_accounts WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC`, [userId]);

    return res.rows.map((r) => ({
      ...r,
      masked_account_number: this.maskAccountNumber(r.account_number),
    }));
  }

  async listRecipientBankAccounts(requester: AuthUser, recipientUserId: string, orderId?: string) {
    const isSelfOrAdmin =
      requester.id === recipientUserId ||
      isSuperAdminUser(requester) ||
      hasEffectiveRole(requester, 'FINANCE_ADMIN');

    let hasAcceptedRelationship = isSelfOrAdmin;
    let hasAnyRelationship = isSelfOrAdmin;

    if (!isSelfOrAdmin) {
      const relRes = await this.db.query<{ accepted: boolean }>(
        `SELECT
           (o.order_status IN ('ACCEPTED', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED')) AS accepted
         FROM orders o
         JOIN farmer_profiles fp ON fp.id = o.farmer_id
         WHERE ((o.buyer_id = $1 AND fp.user_id = $2) OR (fp.user_id = $1 AND o.buyer_id = $2))
           AND ($3::text IS NULL OR o.id::text = $3)
         UNION ALL
         SELECT
           (io.status IN ('CONFIRMED', 'DISPATCHED', 'DELIVERED')) AS accepted
         FROM input_orders io
         JOIN suppliers s ON s.id = io.supplier_id
         WHERE io.buyer_user_id = $1 AND s.user_id = $2
         UNION ALL
         SELECT
           (otb.booking_status IN ('CONFIRMED', 'IN_PROGRESS', 'COMPLETED')) AS accepted
         FROM order_transport_bookings otb
         JOIN transport_requests tr ON tr.id = otb.transport_request_id
         JOIN delivery_arrangements da ON da.id = tr.delivery_arrangement_id
         JOIN orders o ON o.id = da.order_id
         JOIN farmer_profiles fp ON fp.id = o.farmer_id
         WHERE (o.buyer_id = $1 OR fp.user_id = $1) AND otb.transport_provider_id = $2
         UNION ALL
         SELECT
           (da.delivery_status IN ('PROVIDER_SELECTED', 'BOOKING_CONFIRMED', 'AWAITING_PICKUP', 'PRODUCTS_COLLECTED', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED')) AS accepted
         FROM delivery_arrangements da
         JOIN orders o ON o.id = da.order_id
         JOIN farmer_profiles fp ON fp.id = o.farmer_id
         WHERE (o.buyer_id = $1 OR fp.user_id = $1) AND da.selected_transport_provider_user_id = $2
         UNION ALL
         SELECT
           (tb.status IN ('APPROVED', 'CONFIRMED', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED')) AS accepted
         FROM transport_bookings tb
         JOIN transport_services ts ON ts.id = tb.service_id
         WHERE tb.requester_user_id = $1 AND ts.provider_user_id = $2
         UNION ALL
         SELECT
           (mb.status IN ('QUOTED', 'CONFIRMED', 'APPROVED', 'COMPLETED')) AS accepted
         FROM machinery_bookings mb
         JOIN machinery_equipment me ON me.id = mb.equipment_id
         WHERE mb.requester_user_id = $1 AND me.provider_user_id = $2
         UNION ALL
         SELECT
           (sb.status IN ('APPROVED', 'STORED', 'RELEASED', 'COMPLETED')) AS accepted
         FROM storage_bookings sb
         JOIN warehouses w ON w.id = sb.warehouse_id
         WHERE sb.requester_user_id = $1 AND w.provider_user_id = $2`,
        [requester.id, recipientUserId, orderId || null],
      );
      hasAnyRelationship = relRes.rowCount > 0;
      hasAcceptedRelationship = relRes.rows.some((r) => Boolean(r.accepted));
    }

    if (!hasAnyRelationship) {
      throw new ApiDomainError(
        'FORBIDDEN',
        'Receiving payout account is only visible to an authorized payer with an active order or service booking',
        HttpStatus.FORBIDDEN,
      );
    }

    const res = await this.db.query<{
      id: string;
      account_holder_name: string;
      bank_name: string;
      account_number: string;
      account_type: string;
      is_default: boolean;
      is_active: boolean;
      verification_status: string;
    }>(
      `SELECT id, account_holder_name, bank_name, account_number, account_type, is_default, is_active, verification_status
       FROM bank_accounts
       WHERE user_id = $1 AND is_active = TRUE AND verification_status != 'REJECTED'
       ORDER BY is_default DESC, created_at DESC`,
      [recipientUserId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      account_holder_name: r.account_holder_name,
      bank_name: r.bank_name,
      masked_account_number: this.maskAccountNumber(r.account_number),
      ...(hasAcceptedRelationship ? { account_number: r.account_number } : {}),
      account_type: r.account_type,
      is_default: r.is_default,
      verification_status: r.verification_status,
    }));
  }

  async createBankAccount(user: AuthUser, input: unknown) {
    const schema = z.object({
      accountHolderName: z.string().trim().min(2).max(120),
      bankName: z.string().trim().min(2).max(120),
      accountNumber: z.string().trim().min(6).max(40),
      accountType: z.enum(['SAVINGS', 'CHECKING', 'BUSINESS', 'COOPERATIVE', 'MOBILE_WALLET']).optional().default('SAVINGS'),
      isDefault: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid bank account details required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const row = await this.db.transaction(async (tx) => {
      if (d.isDefault) {
        await tx.query(`UPDATE bank_accounts SET is_default = FALSE WHERE user_id = $1`, [user.id]);
      }
      const inserted = await tx.query<{ id: string; account_number: string } & Record<string, unknown>>(
        `INSERT INTO bank_accounts (user_id, account_holder_name, bank_name, account_number, account_type, is_default)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [user.id, d.accountHolderName, d.bankName, d.accountNumber, d.accountType, d.isDefault],
      );
      await this.audit.log(
        { actorId: user.id, action: 'BANK_ACCOUNT_ADDED', targetType: 'BANK_ACCOUNT', targetId: inserted.rows[0].id },
        tx,
      );
      return inserted.rows[0];
    });
    return { ...row, masked_account_number: this.maskAccountNumber(row.account_number) };
  }

  async updateBankAccount(user: AuthUser, accountId: string, input: unknown) {
    const existing = await this.db.query<{
      id: string;
      user_id: string;
      account_holder_name: string;
      bank_name: string;
      account_number: string;
      account_type: string;
      is_active: boolean;
    }>(`SELECT * FROM bank_accounts WHERE id = $1`, [accountId]);
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Bank account not found', HttpStatus.NOT_FOUND);
    }
    const row = existing.rows[0];
    if (row.user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only account owner can edit this payout account', HttpStatus.FORBIDDEN);
    }
    const schema = z.object({
      accountHolderName: z.string().trim().min(2).max(120).optional(),
      bankName: z.string().trim().min(2).max(120).optional(),
      accountNumber: z.string().trim().min(6).max(40).optional(),
      accountType: z.enum(['SAVINGS', 'CHECKING', 'BUSINESS', 'COOPERATIVE', 'MOBILE_WALLET']).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(input || {});
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid bank account update fields', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const numberChanged = Boolean(d.accountNumber && d.accountNumber !== row.account_number);
    const updated = await this.db.query<{ id: string; account_number: string } & Record<string, unknown>>(
      `UPDATE bank_accounts
       SET account_holder_name = $1,
           bank_name = $2,
           account_number = $3,
           account_type = $4,
           is_active = $5,
           verification_status = CASE WHEN $6 THEN 'PENDING' ELSE verification_status END,
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [
        d.accountHolderName ?? row.account_holder_name,
        d.bankName ?? row.bank_name,
        d.accountNumber ?? row.account_number,
        d.accountType ?? row.account_type,
        d.isActive ?? row.is_active,
        numberChanged,
        accountId,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      action: numberChanged ? 'BANK_ACCOUNT_NUMBER_CHANGED' : 'BANK_ACCOUNT_UPDATED',
      targetType: 'BANK_ACCOUNT',
      targetId: accountId,
    });
    return { ...updated.rows[0], masked_account_number: this.maskAccountNumber(updated.rows[0].account_number) };
  }

  async setDefaultBankAccount(user: AuthUser, accountId: string) {
    const existing = await this.db.query<{ user_id: string }>(`SELECT user_id FROM bank_accounts WHERE id = $1`, [accountId]);
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Bank account not found', HttpStatus.NOT_FOUND);
    }
    if (existing.rows[0].user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only account owner can update default payout account', HttpStatus.FORBIDDEN);
    }
    await this.db.transaction(async (tx) => {
      await tx.query(`UPDATE bank_accounts SET is_default = FALSE WHERE user_id = $1`, [user.id]);
      await tx.query(`UPDATE bank_accounts SET is_default = TRUE, updated_at = NOW() WHERE id = $1`, [accountId]);
    });
    return { updated: true };
  }

  async deleteBankAccount(user: AuthUser, accountId: string) {
    const existing = await this.db.query<{ user_id: string }>(`SELECT user_id FROM bank_accounts WHERE id = $1`, [accountId]);
    if (existing.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Bank account not found', HttpStatus.NOT_FOUND);
    }
    if (existing.rows[0].user_id !== user.id) {
      throw new ApiDomainError('FORBIDDEN', 'Only account owner can delete bank account', HttpStatus.FORBIDDEN);
    }
    await this.db.query(`DELETE FROM bank_accounts WHERE id = $1`, [accountId]);
    return { deleted: true };
  }

  async requestRefund(user: AuthUser, orderId: string, input: unknown) {
    const schema = z.object({
      amount: z.coerce.number().positive(),
      reason: z.string().trim().min(5).max(500),
      paymentId: z.string().uuid().optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid refund amount and reason are required', HttpStatus.BAD_REQUEST);
    }
    const order = await this.getOrderById(user, orderId);
    if (order.buyer_id !== user.id && order.farmer_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only order participants can submit a refund request', HttpStatus.FORBIDDEN);
    }
    const d = parsed.data;
    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO refund_requests (order_id, payment_id, requested_by, amount, reason, status)
       VALUES ($1, $2, $3, $4, $5, 'REQUESTED')
       RETURNING *`,
      [orderId, d.paymentId ?? null, user.id, d.amount.toFixed(2), d.reason],
    );
    await this.audit.log({
      actorId: user.id,
      action: 'REFUND_REQUESTED',
      targetType: 'REFUND_REQUEST',
      targetId: res.rows[0].id,
      reason: d.reason,
    });
    const counterparty = order.buyer_id === user.id ? order.farmer_user_id : order.buyer_id;
    await emitNotification(this.db, {
      userId: counterparty,
      type: 'REFUND_REQUESTED',
      titleKey: 'notif.refund_requested.title',
      bodyKey: 'notif.refund_requested.body',
      params: { amount: d.amount.toFixed(2) },
      linkPath: '/orders',
      dedupeKey: `refund-req-${res.rows[0].id}`,
    });
    await emitAdminNotification(this.db, {
      type: 'REFUND_REQUESTED',
      titleKey: 'notif.refund_requested.title',
      bodyKey: 'notif.refund_requested.body',
      params: { amount: d.amount.toFixed(2) },
      linkPath: '/admin?section=operations',
      dedupeKey: `admin-refund-req-${res.rows[0].id}`,
    });
    return res.rows[0];
  }

  async listOrderRefunds(user: AuthUser, orderId: string) {
    await this.getOrderById(user, orderId);
    const res = await this.db.query(
      `SELECT rr.*, u.full_name AS requester_name
       FROM refund_requests rr
       JOIN users u ON u.id = rr.requested_by
       WHERE rr.order_id = $1
       ORDER BY rr.created_at DESC`,
      [orderId],
    );
    return res.rows;
  }

  async createReview(user: AuthUser, input: unknown) {
    const schema = z.object({
      targetType: z.enum(['ORDER', 'LISTING', 'SUPPLIER', 'TRANSPORT', 'CONSULTANT', 'WAREHOUSE', 'MACHINERY']),
      targetId: z.string().trim().min(1).max(120),
      orderId: z.string().uuid().optional().nullable(),
      rating: z.coerce.number().int().min(1).max(5),
      comment: z.string().trim().max(500).optional().default(''),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid review target and 1-5 rating required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO service_reviews (reviewer_id, target_type, target_id, order_id, rating, comment)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user.id, d.targetType, d.targetId, d.orderId ?? null, d.rating, d.comment],
    );
    return res.rows[0];
  }

  async listReviews(targetType: string, targetId: string) {
    const res = await this.db.query(
      `SELECT sr.*, u.full_name AS reviewer_name
       FROM service_reviews sr
       JOIN users u ON u.id = sr.reviewer_id
       WHERE sr.target_type = $1 AND sr.target_id = $2
       ORDER BY sr.created_at DESC`,
      [targetType.toUpperCase(), targetId],
    );
    return res.rows;
  }

  async listMyPaymentHistory(user: AuthUser) {
    const res = await this.db.query(
      `SELECT * FROM (
         SELECT p.id::text AS id,
                'CROP_ORDER'::text AS purpose,
                o.id::text AS reference_id,
                p.amount::numeric AS amount_etb,
                p.provider::text AS payment_method,
                p.provider_reference::text AS payment_ref,
                p.receipt_url::text AS receipt_url,
                p.status::text AS status,
                CASE WHEN o.buyer_id = $1 THEN 'OUTGOING' ELSE 'INCOMING' END AS direction,
                CASE WHEN o.buyer_id = $1 THEN fu.full_name ELSE bu.full_name END AS counterparty_name,
                p.created_at
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         JOIN users bu ON bu.id = o.buyer_id
         JOIN farmer_profiles fp ON fp.id = o.farmer_id
         JOIN users fu ON fu.id = fp.user_id
         WHERE o.buyer_id = $1 OR fp.user_id = $1

         UNION ALL

         SELECT da.id::text AS id,
                'TRANSPORT_ORDER'::text AS purpose,
                da.order_id::text AS reference_id,
                da.transport_cost_etb::numeric AS amount_etb,
                COALESCE(da.transport_payment_method, 'BANK_TRANSFER')::text AS payment_method,
                da.transport_payment_ref::text AS payment_ref,
                da.transport_receipt_url::text AS receipt_url,
                COALESCE(da.transport_payment_status, 'UNPAID')::text AS status,
                CASE WHEN da.selected_transport_provider_user_id = $1 THEN 'INCOMING' ELSE 'OUTGOING' END AS direction,
                CASE WHEN da.selected_transport_provider_user_id = $1 THEN bu.full_name ELSE COALESCE(pu.full_name, 'Transport Provider') END AS counterparty_name,
                da.updated_at AS created_at
         FROM delivery_arrangements da
         JOIN orders o ON o.id = da.order_id
         JOIN users bu ON bu.id = o.buyer_id
         LEFT JOIN users pu ON pu.id = da.selected_transport_provider_user_id
         WHERE (da.transport_paid_by = $1 OR da.selected_transport_provider_user_id = $1)
           AND da.transport_payment_status IS NOT NULL
           AND da.transport_payment_status <> 'UNPAID'

         UNION ALL

         SELECT tb.id::text AS id,
                'TRANSPORT_BOOKING'::text AS purpose,
                tb.id::text AS reference_id,
                COALESCE(ts.base_rate_etb, 0)::numeric AS amount_etb,
                'BANK_TRANSFER'::text AS payment_method,
                tb.payment_ref::text AS payment_ref,
                tb.receipt_url::text AS receipt_url,
                COALESCE(tb.payment_status, 'UNPAID')::text AS status,
                CASE WHEN ts.provider_user_id = $1 THEN 'INCOMING' ELSE 'OUTGOING' END AS direction,
                CASE WHEN ts.provider_user_id = $1 THEN ru.full_name ELSE pu.full_name END AS counterparty_name,
                tb.created_at
         FROM transport_bookings tb
         JOIN transport_services ts ON ts.id = tb.service_id
         JOIN users ru ON ru.id = tb.requester_user_id
         JOIN users pu ON pu.id = ts.provider_user_id
         WHERE (tb.requester_user_id = $1 OR ts.provider_user_id = $1)
           AND tb.payment_status IS NOT NULL
           AND tb.payment_status <> 'UNPAID'

         UNION ALL

         SELECT io.id::text AS id,
                'INPUT_ORDER'::text AS purpose,
                io.id::text AS reference_id,
                io.total_amount::numeric AS amount_etb,
                'BANK_TRANSFER'::text AS payment_method,
                io.payment_reference::text AS payment_ref,
                io.receipt_url::text AS receipt_url,
                COALESCE(io.payment_status, 'UNPAID')::text AS status,
                CASE WHEN io.buyer_user_id = $1 THEN 'OUTGOING' ELSE 'INCOMING' END AS direction,
                CASE WHEN io.buyer_user_id = $1 THEN su.full_name ELSE bu.full_name END AS counterparty_name,
                io.created_at
         FROM input_orders io
         JOIN input_products ip ON ip.id = io.input_product_id
         JOIN suppliers s ON s.id = ip.supplier_id
         JOIN users bu ON bu.id = io.buyer_user_id
         JOIN users su ON su.id = s.user_id
         WHERE (io.buyer_user_id = $1 OR s.user_id = $1)
           AND io.payment_status IS NOT NULL
           AND io.payment_status <> 'UNPAID'

         UNION ALL

         SELECT mb.id::text AS id,
                'MACHINERY_BOOKING'::text AS purpose,
                mb.id::text AS reference_id,
                mb.total_estimated_etb::numeric AS amount_etb,
                'BANK_TRANSFER'::text AS payment_method,
                mb.payment_ref::text AS payment_ref,
                mb.receipt_url::text AS receipt_url,
                COALESCE(mb.payment_status, 'UNPAID')::text AS status,
                CASE WHEN m.provider_user_id = $1 THEN 'INCOMING' ELSE 'OUTGOING' END AS direction,
                CASE WHEN m.provider_user_id = $1 THEN ru.full_name ELSE pu.full_name END AS counterparty_name,
                mb.created_at
         FROM machinery_bookings mb
         JOIN machinery_equipment m ON m.id = mb.equipment_id
         JOIN users ru ON ru.id = mb.requester_user_id
         JOIN users pu ON pu.id = m.provider_user_id
         WHERE (mb.requester_user_id = $1 OR m.provider_user_id = $1)
           AND mb.payment_status IS NOT NULL
           AND mb.payment_status <> 'UNPAID'

         UNION ALL

         SELECT sb.id::text AS id,
                'WAREHOUSE_BOOKING'::text AS purpose,
                sb.id::text AS reference_id,
                sb.estimated_fee_etb::numeric AS amount_etb,
                'BANK_TRANSFER'::text AS payment_method,
                sb.payment_ref::text AS payment_ref,
                sb.receipt_url::text AS receipt_url,
                COALESCE(sb.payment_status, 'UNPAID')::text AS status,
                CASE WHEN w.provider_user_id = $1 THEN 'INCOMING' ELSE 'OUTGOING' END AS direction,
                CASE WHEN w.provider_user_id = $1 THEN ru.full_name ELSE pu.full_name END AS counterparty_name,
                sb.created_at
         FROM storage_bookings sb
         JOIN warehouses w ON w.id = sb.warehouse_id
         JOIN users ru ON ru.id = sb.requester_user_id
         JOIN users pu ON pu.id = w.provider_user_id
         WHERE (sb.requester_user_id = $1 OR w.provider_user_id = $1)
           AND sb.payment_status IS NOT NULL
           AND sb.payment_status <> 'UNPAID'

         UNION ALL

         SELECT c.id::text AS id,
                'CONSULTATION'::text AS purpose,
                c.id::text AS reference_id,
                c.fee_etb::numeric AS amount_etb,
                'BANK_TRANSFER'::text AS payment_method,
                c.payment_ref::text AS payment_ref,
                c.receipt_url::text AS receipt_url,
                COALESCE(c.payment_status, 'UNPAID')::text AS status,
                CASE WHEN fp.user_id = $1 THEN 'OUTGOING' ELSE 'INCOMING' END AS direction,
                CASE WHEN fp.user_id = $1 THEN COALESCE(eu.full_name, 'Consultant') ELSE fu.full_name END AS counterparty_name,
                c.created_at
         FROM consultations c
         JOIN farmer_profiles fp ON fp.id = c.farmer_id
         JOIN users fu ON fu.id = fp.user_id
         LEFT JOIN experts ex ON ex.id = c.expert_id
         LEFT JOIN users eu ON eu.id = ex.user_id
         WHERE (fp.user_id = $1 OR ex.user_id = $1)
           AND c.payment_status IS NOT NULL
           AND c.payment_status <> 'UNPAID'
       ) unified_payments
       ORDER BY created_at DESC
       LIMIT 200`,
      [user.id],
    );
    return res.rows;
  }

  async deleteOrder(user: AuthUser, orderId: string) {
    const deletedStatus = await this.db.transaction(async (tx) => {
      const ordRes = await tx.query<{
        id: string;
        buyer_id: string;
        farmer_user_id: string;
        order_status: string;
      }>(
        `SELECT o.id, o.buyer_id, o.order_status, fp.user_id AS farmer_user_id
         FROM orders o
         JOIN farmer_profiles fp ON fp.id = o.farmer_id
         WHERE o.id = $1 FOR UPDATE`,
        [orderId],
      );
      if (ordRes.rowCount === 0) {
        throw new ApiDomainError('ORDER_NOT_FOUND', 'Order not found', HttpStatus.NOT_FOUND);
      }
      const ord = ordRes.rows[0];
      const isParticipant = ord.buyer_id === user.id || ord.farmer_user_id === user.id;
      if (!isParticipant && !isSuperAdminUser(user)) {
        throw new ApiDomainError('FORBIDDEN', 'Only order participants can delete this order', HttpStatus.FORBIDDEN);
      }
      if (['SHIPPED', 'IN_TRANSIT'].includes(ord.order_status)) {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot delete an order currently in transit', HttpStatus.BAD_REQUEST);
      }
      if (['PENDING', 'ACCEPTED', 'PAID', 'PROCESSING'].includes(ord.order_status)) {
        const items = await tx.query<{ listing_id: string; quantity: string }>(
          `SELECT listing_id, quantity FROM order_items WHERE order_id = $1`,
          [orderId],
        );
        for (const item of items.rows) {
          await tx.query(
            `UPDATE listings
             SET available_quantity = available_quantity + $1,
                 status = CASE WHEN status = 'SOLD_OUT' THEN 'ACTIVE' ELSE status END,
                 updated_at = NOW()
             WHERE id = $2`,
            [item.quantity, item.listing_id],
          );
        }
      }
      await tx.query(
        `DELETE FROM payment_transactions WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)`,
        [orderId],
      );
      await tx.query(`DELETE FROM payments WHERE order_id = $1`, [orderId]);
      await tx.query(`DELETE FROM order_items WHERE order_id = $1`, [orderId]);
      await tx.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
      return ord.order_status;
    });

    await this.audit.log({
      actorId: user.id,
      action: 'ORDER_DELETED',
      targetType: 'ORDER',
      targetId: orderId,
      reason: `Cleared order (${deletedStatus}) from history`,
    });
    return { deleted: true, id: orderId };
  }
}
