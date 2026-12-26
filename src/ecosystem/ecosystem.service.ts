import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser, hasEffectiveRole, isSuperAdminUser } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { emitNotification } from '../common/notify.helper';
import { DbService } from '../database/db.service';
import { FarmersService } from '../farmers/farmers.service';

const LivestockSchema = z.object({
  animalType: z.enum(['CATTLE', 'SHEEP', 'GOAT', 'POULTRY', 'BEEHIVES', 'EQUINE', 'OTHER']),
  breed: z.string().trim().max(100).default(''),
  headCount: z.coerce.number().int().positive().max(100000),
  healthStatus: z.enum(['HEALTHY', 'NEEDS_CARE', 'VACCINATED', 'UNDER_TREATMENT']).default('HEALTHY'),
  lastVaccinationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  notes: z.string().trim().max(400).default(''),
});

const MachinerySchema = z.object({
  equipmentName: z.string().trim().min(2).max(140),
  equipmentType: z.enum(['TRACTOR', 'HARVESTER', 'THRESHER', 'PUMP', 'SPRAYER', 'PLANTER', 'PLOUGH']),
  serviceMode: z.enum(['RENTAL', 'SERVICE', 'BOTH']).optional().default('RENTAL'),
  serviceType: z.string().trim().max(80).optional().default(''),
  pricingUnit: z.enum(['PER_DAY', 'PER_HOUR', 'PER_HECTARE', 'PER_QUINTAL', 'QUOTATION']).optional().default('PER_DAY'),
  operatorIncluded: z.boolean().optional().default(true),
  fuelResponsibility: z.string().trim().max(60).optional().default('PROVIDER'),
  serviceAreas: z.string().trim().max(240).optional().default(''),
  specifications: z.string().trim().max(400).default(''),
  location: z.string().trim().min(2).max(160),
  dailyRateEtb: z.coerce.number().positive(),
  condition: z.enum(['NEW', 'GOOD', 'FAIR']).optional().default('GOOD'),
  imageUrl: z.string().trim().max(300).optional().nullable(),
});

const MachineryBookingSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  daysCount: z.coerce.number().int().min(1).max(90).optional().default(1),
  bookingMode: z.enum(['RENTAL', 'SERVICE']).optional(),
  landSizeHectares: z.coerce.number().positive().max(10000).optional().nullable(),
  operatorRequested: z.boolean().optional().default(true),
  location: z.string().trim().min(2).max(160),
  notes: z.string().trim().max(300).default(''),
});

const TransportSchema = z.object({
  vehicleTitle: z.string().trim().min(2).max(140),
  vehicleType: z.enum(['PICKUP', 'MEDIUM_TRUCK', 'HEAVY_TRUCK', 'REFRIGERATED', 'THREE_WHEELER']),
  capacityQuintals: z.coerce.number().positive(),
  serviceRegion: z.string().trim().min(2).max(160),
  baseRateEtb: z.coerce.number().positive(),
  imageUrl: z.string().trim().max(300).optional().nullable(),
});

const TransportBookingSchema = z.object({
  pickupLocation: z.string().trim().min(2).max(160),
  destinationLocation: z.string().trim().min(2).max(160),
  cargoDescription: z.string().trim().min(2).max(200),
  cargoQuintals: z.coerce.number().positive(),
  requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const WarehouseSchema = z.object({
  facilityName: z.string().trim().min(2).max(140),
  location: z.string().trim().min(2).max(160),
  totalCapacityTons: z.coerce.number().positive(),
  supportedProducts: z.string().trim().max(240).default('Cereals, Pulses'),
  feePerTonMonthEtb: z.coerce.number().positive(),
  imageUrl: z.string().trim().max(300).optional().nullable(),
});

const StorageBookingSchema = z.object({
  productName: z.string().trim().min(2).max(120),
  quantityTons: z.coerce.number().positive(),
  monthsCount: z.coerce.number().int().min(1).max(36),
});

const KnowledgeSchema = z.object({
  category: z.enum(['CROP_GUIDE', 'SOIL_FERTILIZER', 'PEST_DISEASE', 'IRRIGATION', 'LIVESTOCK', 'POST_HARVEST', 'AGRIBUSINESS']),
  cropCode: z.string().trim().max(40).optional().nullable(),
  titleEn: z.string().trim().min(3).max(180),
  titleOm: z.string().trim().max(180).default(''),
  titleAm: z.string().trim().max(180).default(''),
  summaryEn: z.string().trim().min(5).max(400),
  summaryOm: z.string().trim().max(400).default(''),
  summaryAm: z.string().trim().max(400).default(''),
  bodyEn: z.string().trim().min(10).max(3000),
  bodyOm: z.string().trim().max(3000).default(''),
  bodyAm: z.string().trim().max(3000).default(''),
  source: z.string().trim().max(160).default('Ethiopian Agricultural Extension Guidelines'),
});

@Injectable()
export class EcosystemService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(FarmersService) private readonly farmers: FarmersService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // Livestock
  async listLivestock(userId: string) {
    const profile = await this.farmers.ensureFarmerProfile(userId);
    const res = await this.db.query(
      `SELECT * FROM livestock_records WHERE farmer_id = $1 ORDER BY created_at DESC`,
      [profile.id],
    );
    return res.rows;
  }

  async addLivestock(userId: string, input: unknown) {
    const parsed = LivestockSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid livestock record', HttpStatus.BAD_REQUEST);
    }
    const profile = await this.farmers.ensureFarmerProfile(userId);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO livestock_records (farmer_id, animal_type, breed, head_count, health_status, last_vaccination_date, notes)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7) RETURNING *`,
      [profile.id, d.animalType, d.breed, d.headCount, d.healthStatus, d.lastVaccinationDate ?? null, d.notes],
    );
    return res.rows[0];
  }

  async updateLivestock(userId: string, id: string, input: { healthStatus?: string; headCount?: number }) {
    const profile = await this.farmers.ensureFarmerProfile(userId);
    const existing = await this.db.query<{ id: string; farmer_id: string }>(
      `SELECT id, farmer_id FROM livestock_records WHERE id = $1`,
      [id],
    );
    if (existing.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Livestock record not found', HttpStatus.NOT_FOUND);
    if (existing.rows[0].farmer_id !== profile.id) throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);

    const res = await this.db.query(
      `UPDATE livestock_records
       SET health_status = COALESCE($1, health_status),
           head_count = COALESCE($2, head_count),
           updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [input.healthStatus ?? null, input.headCount ?? null, id],
    );
    return res.rows[0];
  }

  async deleteLivestock(userId: string, id: string) {
    const profile = await this.farmers.ensureFarmerProfile(userId);
    const existing = await this.db.query<{ id: string; farmer_id: string }>(
      `SELECT id, farmer_id FROM livestock_records WHERE id = $1`,
      [id],
    );
    if (existing.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Livestock record not found', HttpStatus.NOT_FOUND);
    if (existing.rows[0].farmer_id !== profile.id) throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    await this.db.query(`DELETE FROM livestock_records WHERE id = $1`, [id]);
    return { deleted: true, id };
  }

  // Machinery
  async listMachinery() {
    const res = await this.db.query(
      `SELECT m.*, u.full_name AS provider_name, u.is_verified AS provider_verified
       FROM machinery_equipment m
       JOIN users u ON u.id = m.provider_user_id
       WHERE m.is_available = TRUE AND COALESCE(m.is_archived, FALSE) = FALSE
       ORDER BY m.created_at DESC`,
    );
    return res.rows;
  }

  async listMyMachinery(userId: string) {
    const res = await this.db.query(`SELECT * FROM machinery_equipment WHERE provider_user_id = $1 AND COALESCE(is_archived, FALSE) = FALSE ORDER BY created_at DESC`, [userId]);
    return res.rows;
  }

  async createMachinery(user: AuthUser, input: unknown) {
    const parsed = MachinerySchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid equipment details', HttpStatus.BAD_REQUEST);
    const d = parsed.data;
    const res = await this.db.query<{ id: string }>(
      `INSERT INTO machinery_equipment (
         provider_user_id, equipment_name, equipment_type, service_mode, service_type, pricing_unit,
         operator_included, fuel_responsibility, service_areas, specifications, location, daily_rate_etb, condition, image_url
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [
        user.id,
        d.equipmentName,
        d.equipmentType,
        d.serviceMode,
        d.serviceType,
        d.pricingUnit,
        d.operatorIncluded,
        d.fuelResponsibility,
        d.serviceAreas,
        d.specifications,
        d.location,
        d.dailyRateEtb.toFixed(2),
        d.condition,
        d.imageUrl ?? null,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'MACHINERY',
      action: 'MACHINERY_CREATED',
      targetType: 'MACHINERY',
      targetId: res.rows[0].id,
      updatedValues: { equipmentName: d.equipmentName, dailyRateEtb: d.dailyRateEtb, condition: d.condition },
    });
    return res.rows[0];
  }

  async updateMachinery(user: AuthUser, id: string, input: unknown) {
    const cur = await this.db.query<{
      provider_user_id: string;
      equipment_name: string;
      equipment_type: string;
      service_mode: string;
      service_type: string;
      pricing_unit: string;
      operator_included: boolean;
      fuel_responsibility: string;
      service_areas: string;
      specifications: string;
      daily_rate_etb: string;
      is_available: boolean;
      location: string;
      condition: string;
      image_url: string | null;
      maintenance_status: string;
      maintenance_notes: string;
      last_maintenance_date: string | null;
    }>(
      `SELECT provider_user_id, equipment_name, equipment_type, service_mode, service_type, pricing_unit,
              operator_included, fuel_responsibility, service_areas, specifications, daily_rate_etb,
              is_available, location, COALESCE(condition, 'GOOD') AS condition, image_url,
              maintenance_status, maintenance_notes, last_maintenance_date
       FROM machinery_equipment WHERE id = $1`,
      [id],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Equipment not found', HttpStatus.NOT_FOUND);
    const c = cur.rows[0];
    if (c.provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only equipment owner can modify this asset', HttpStatus.FORBIDDEN);
    }
    const patch = (input || {}) as {
      equipmentName?: string;
      equipmentType?: string;
      serviceMode?: string;
      serviceType?: string;
      pricingUnit?: string;
      operatorIncluded?: boolean;
      fuelResponsibility?: string;
      serviceAreas?: string;
      specifications?: string;
      dailyRateEtb?: number;
      isAvailable?: boolean;
      location?: string;
      condition?: string;
      imageUrl?: string | null;
      maintenanceStatus?: string;
      maintenanceNotes?: string;
      lastMaintenanceDate?: string;
    };
    const nextMaintStatus = patch.maintenanceStatus && ['OPERATIONAL', 'MAINTENANCE', 'REPAIR'].includes(patch.maintenanceStatus)
      ? patch.maintenanceStatus
      : c.maintenance_status;
    const nextCondition = patch.condition && ['NEW', 'GOOD', 'FAIR'].includes(patch.condition) ? patch.condition : c.condition;
    const nextImageUrl = patch.imageUrl === undefined ? c.image_url : patch.imageUrl || null;
    const updated = await this.db.query(
      `UPDATE machinery_equipment
       SET equipment_name = $1,
           equipment_type = $2,
           service_mode = $3,
           service_type = $4,
           pricing_unit = $5,
           operator_included = $6,
           fuel_responsibility = $7,
           service_areas = $8,
           specifications = $9,
           daily_rate_etb = $10,
           is_available = $11,
           location = $12,
           condition = $13,
           image_url = $14,
           maintenance_status = $15,
           maintenance_notes = $16,
           last_maintenance_date = COALESCE($17::date, last_maintenance_date)
       WHERE id = $18 RETURNING *`,
      [
        patch.equipmentName?.trim() || c.equipment_name,
        patch.equipmentType && ['TRACTOR', 'HARVESTER', 'THRESHER', 'PUMP', 'SPRAYER', 'PLANTER', 'PLOUGH'].includes(patch.equipmentType)
          ? patch.equipmentType
          : c.equipment_type,
        patch.serviceMode && ['RENTAL', 'SERVICE', 'BOTH'].includes(patch.serviceMode) ? patch.serviceMode : c.service_mode,
        patch.serviceType !== undefined ? patch.serviceType.trim() : c.service_type,
        patch.pricingUnit && ['PER_DAY', 'PER_HOUR', 'PER_HECTARE', 'PER_QUINTAL', 'QUOTATION'].includes(patch.pricingUnit)
          ? patch.pricingUnit
          : c.pricing_unit,
        patch.operatorIncluded !== undefined ? Boolean(patch.operatorIncluded) : c.operator_included,
        patch.fuelResponsibility !== undefined ? patch.fuelResponsibility.trim() : c.fuel_responsibility,
        patch.serviceAreas !== undefined ? patch.serviceAreas.trim() : c.service_areas,
        patch.specifications !== undefined ? patch.specifications.trim() : c.specifications,
        patch.dailyRateEtb && Number(patch.dailyRateEtb) > 0 ? Number(patch.dailyRateEtb).toFixed(2) : c.daily_rate_etb,
        patch.isAvailable !== undefined ? Boolean(patch.isAvailable) : c.is_available,
        patch.location?.trim() || c.location,
        nextCondition,
        nextImageUrl,
        nextMaintStatus,
        patch.maintenanceNotes !== undefined ? patch.maintenanceNotes.trim().slice(0, 300) : c.maintenance_notes,
        patch.lastMaintenanceDate || null,
        id,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'MACHINERY',
      action: 'MACHINERY_UPDATED',
      targetType: 'MACHINERY',
      targetId: id,
      previousValues: { daily_rate_etb: c.daily_rate_etb, is_available: c.is_available, condition: c.condition },
      updatedValues: { daily_rate_etb: updated.rows[0].daily_rate_etb, is_available: updated.rows[0].is_available, condition: updated.rows[0].condition },
    });
    return updated.rows[0];
  }

  async archiveMachinery(user: AuthUser, id: string) {
    const cur = await this.db.query<{ provider_user_id: string }>(`SELECT provider_user_id FROM machinery_equipment WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Equipment not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    const activeBk = await this.db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM machinery_bookings WHERE equipment_id = $1 AND status IN ('CONFIRMED', 'APPROVED', 'IN_PROGRESS')`,
      [id],
    );
    if ((activeBk.rows[0]?.cnt ?? 0) > 0) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot remove equipment with active rentals', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query(
      `UPDATE machinery_equipment SET is_archived = TRUE, is_available = FALSE WHERE id = $1 RETURNING *`,
      [id],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'MACHINERY',
      action: 'MACHINERY_ARCHIVED',
      targetType: 'MACHINERY',
      targetId: id,
    });
    return res.rows[0];
  }

  async listMaintenanceLogs(user: AuthUser, equipmentId: string) {
    const eq = await this.db.query<{ provider_user_id: string }>(`SELECT provider_user_id FROM machinery_equipment WHERE id = $1`, [equipmentId]);
    if (eq.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Equipment not found', HttpStatus.NOT_FOUND);
    if (eq.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    const res = await this.db.query(
      `SELECT l.*, u.full_name AS recorded_by_name
       FROM machinery_maintenance_logs l
       JOIN users u ON u.id = l.recorded_by
       WHERE l.equipment_id = $1
       ORDER BY l.logged_at DESC`,
      [equipmentId],
    );
    return res.rows;
  }

  async addMaintenanceLog(user: AuthUser, equipmentId: string, input: unknown) {
    const eq = await this.db.query<{ provider_user_id: string }>(`SELECT provider_user_id FROM machinery_equipment WHERE id = $1`, [equipmentId]);
    if (eq.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Equipment not found', HttpStatus.NOT_FOUND);
    if (eq.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    const schema = z.object({
      maintenanceType: z.enum(['ROUTINE', 'REPAIR', 'INSPECTION']).default('ROUTINE'),
      notes: z.string().trim().min(2).max(500),
      costEtb: z.coerce.number().min(0).default(0),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid maintenance log', HttpStatus.BAD_REQUEST);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO machinery_maintenance_logs (equipment_id, recorded_by, maintenance_type, notes, cost_etb)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [equipmentId, user.id, d.maintenanceType, d.notes, d.costEtb.toFixed(2)],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'MACHINERY',
      action: 'MACHINERY_MAINTENANCE_LOGGED',
      targetType: 'MACHINERY',
      targetId: equipmentId,
      reason: d.maintenanceType,
    });
    return res.rows[0];
  }

  async bookMachinery(user: AuthUser, equipmentId: string, input: unknown) {
    const parsed = MachineryBookingSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid booking details', HttpStatus.BAD_REQUEST);

    const eqRes = await this.db.query<{
      id: string;
      provider_user_id: string;
      daily_rate_etb: string;
      equipment_name: string;
      service_mode: string;
      pricing_unit: string;
      maintenance_status: string;
    }>(
      `SELECT id, provider_user_id, daily_rate_etb, equipment_name, service_mode, pricing_unit, maintenance_status
       FROM machinery_equipment WHERE id = $1 AND is_available = TRUE`,
      [equipmentId],
    );
    if (eqRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Equipment not found', HttpStatus.NOT_FOUND);
    const eq = eqRes.rows[0];
    if (eq.provider_user_id === user.id) {
      throw new ApiDomainError('SELF_BOOKING_FORBIDDEN', 'Providers cannot book their own machinery', HttpStatus.BAD_REQUEST);
    }
    if (eq.maintenance_status && eq.maintenance_status !== 'OPERATIONAL') {
      throw new ApiDomainError('UNAVAILABLE', 'This machinery is currently under maintenance or repair', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const mode = d.bookingMode || (eq.service_mode === 'SERVICE' ? 'SERVICE' : 'RENTAL');
    const isQuotation = eq.pricing_unit === 'QUOTATION';
    const multiplier =
      mode === 'SERVICE' && eq.pricing_unit === 'PER_HECTARE' && d.landSizeHectares
        ? d.landSizeHectares
        : d.daysCount;
    const total = isQuotation ? '0.00' : (Number(eq.daily_rate_etb) * multiplier).toFixed(2);

    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO machinery_bookings (
         equipment_id, requester_user_id, booking_mode, land_size_hectares, operator_requested,
         start_date, days_count, location, total_estimated_etb, notes
       )
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10) RETURNING *`,
      [
        equipmentId,
        user.id,
        mode,
        d.landSizeHectares ?? null,
        d.operatorRequested,
        d.startDate,
        d.daysCount,
        d.location,
        total,
        d.notes,
      ],
    );
    await emitNotification(this.db, {
      userId: eq.provider_user_id,
      type: 'MACHINERY_BOOKING_CREATED',
      titleKey: 'notif.machinery_booking.title',
      bodyKey: 'notif.machinery_booking.body',
      params: { equipment: eq.equipment_name, date: d.startDate },
      linkPath: '/machinery',
      dedupeKey: `mach-book-${res.rows[0].id}`,
    });
    return res.rows[0];
  }

  async listMachineryBookings(user: AuthUser) {
    const res = await this.db.query(
      `SELECT mb.*, m.equipment_name, m.equipment_type, m.service_mode, m.pricing_unit, m.provider_user_id, u.full_name AS requester_name,
              ba.bank_name AS provider_bank_name, ba.account_holder_name AS provider_account_holder, ba.account_number AS provider_account_number
       FROM machinery_bookings mb
       JOIN machinery_equipment m ON m.id = mb.equipment_id
       JOIN users u ON u.id = mb.requester_user_id
       LEFT JOIN LATERAL (
         SELECT bank_name, account_holder_name, account_number
         FROM bank_accounts
         WHERE user_id = m.provider_user_id AND is_active = TRUE
         ORDER BY is_default DESC, created_at DESC
         LIMIT 1
       ) ba ON TRUE
       WHERE mb.requester_user_id = $1 OR (m.provider_user_id = $1 AND mb.status <> 'CANCELLED')
       ORDER BY mb.created_at DESC`,
      [user.id],
    );
    return res.rows;
  }

  async updateMachineryBooking(
    user: AuthUser,
    bookingId: string,
    status: string,
    quote?: { quotedAmountEtb?: number; quoteNotes?: string },
  ) {
    const next = (status || '').toUpperCase();
    if (!['QUOTED', 'CONFIRMED', 'APPROVED', 'RETURNED', 'COMPLETED', 'CANCELLED', 'REJECTED'].includes(next)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid machinery booking status', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query<{ id: string; requester_user_id: string; provider_user_id: string; status: string; total_estimated_etb: string }>(
      `SELECT mb.id, mb.requester_user_id, mb.status, mb.total_estimated_etb, m.provider_user_id
       FROM machinery_bookings mb JOIN machinery_equipment m ON m.id = mb.equipment_id WHERE mb.id = $1`,
      [bookingId],
    );
    if (res.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
    const b = res.rows[0];
    const isProvider = b.provider_user_id === user.id;
    const isRequester = b.requester_user_id === user.id;
    const isAdmin = isSuperAdminUser(user);
    if (!isProvider && !isRequester && !isAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    if (['QUOTED', 'CONFIRMED', 'APPROVED', 'RETURNED', 'COMPLETED', 'REJECTED'].includes(next) && !isProvider && !isAdmin) {
      if (!(next === 'CONFIRMED' && isRequester && b.status === 'QUOTED')) {
        throw new ApiDomainError('FORBIDDEN', 'Only equipment provider can quote, approve, reject, or complete booking', HttpStatus.FORBIDDEN);
      }
    }
    if (next === 'CANCELLED' && isRequester && !isAdmin && !['PENDING', 'REQUESTED', 'QUOTED'].includes(b.status)) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot cancel after booking is finalized', HttpStatus.BAD_REQUEST);
    }
    const quotedVal = quote?.quotedAmountEtb && Number(quote.quotedAmountEtb) > 0 ? Number(quote.quotedAmountEtb).toFixed(2) : null;
    const updated = await this.db.query(
      `UPDATE machinery_bookings
       SET status = $1,
           quoted_amount_etb = COALESCE($2, quoted_amount_etb),
           total_estimated_etb = COALESCE($2, total_estimated_etb),
           quote_notes = COALESCE(NULLIF($3, ''), quote_notes),
           updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [next, quotedVal, quote?.quoteNotes?.trim() || '', bookingId],
    );
    const target = user.id === b.provider_user_id ? b.requester_user_id : b.provider_user_id;
    await emitNotification(this.db, {
      userId: target,
      type: 'MACHINERY_BOOKING_STATUS',
      titleKey: 'notif.machinery_status.title',
      bodyKey: 'notif.machinery_status.body',
      params: { status: next },
      linkPath: target === b.provider_user_id ? '/machinery' : '/services?tab=machinery',
      dedupeKey: `mach-st-${bookingId}-${next}`,
    });
    return updated.rows[0];
  }

  // Transport
  async listTransport() {
    const res = await this.db.query(
      `SELECT ts.*, u.full_name AS provider_name, u.is_verified AS provider_verified
       FROM transport_services ts
       JOIN users u ON u.id = ts.provider_user_id
       WHERE ts.is_available = TRUE AND COALESCE(ts.is_archived, FALSE) = FALSE
       ORDER BY ts.created_at DESC`,
    );
    return res.rows;
  }

  async listMyTransport(userId: string) {
    const res = await this.db.query(`SELECT * FROM transport_services WHERE provider_user_id = $1 AND COALESCE(is_archived, FALSE) = FALSE ORDER BY created_at DESC`, [userId]);
    return res.rows;
  }

  async listPublishedRoutePrices(pickup?: string, destination?: string, minCapacity?: string) {
    const conds = [`rp.is_active = TRUE`, `ts.is_available = TRUE`];
    const params: unknown[] = [];
    if (pickup?.trim()) {
      params.push(`%${pickup.trim().toLowerCase()}%`);
      conds.push(`LOWER(rp.pickup_area) LIKE $${params.length}`);
    }
    if (destination?.trim()) {
      params.push(`%${destination.trim().toLowerCase()}%`);
      conds.push(`LOWER(rp.destination_area) LIKE $${params.length}`);
    }
    const minCap = Number(minCapacity);
    if (!Number.isNaN(minCap) && minCap > 0) {
      params.push(minCap);
      conds.push(`rp.capacity_quintals >= $${params.length}`);
    }
    const res = await this.db.query(
      `SELECT rp.*, ts.vehicle_title, ts.service_region, u.full_name AS provider_name, u.is_verified AS provider_verified
       FROM transport_route_prices rp
       JOIN transport_services ts ON ts.id = rp.transport_service_id
       JOIN users u ON u.id = rp.provider_user_id
       WHERE ${conds.join(' AND ')}
       ORDER BY rp.price_etb ASC, rp.created_at DESC`,
      params,
    );
    return res.rows;
  }

  async listMyRoutePrices(userId: string) {
    const res = await this.db.query(
      `SELECT rp.*, ts.vehicle_title
       FROM transport_route_prices rp
       JOIN transport_services ts ON ts.id = rp.transport_service_id
       WHERE rp.provider_user_id = $1
       ORDER BY rp.created_at DESC`,
      [userId],
    );
    return res.rows;
  }

  async createRoutePrice(user: AuthUser, input: unknown) {
    const schema = z.object({
      transportServiceId: z.string().uuid(),
      pickupArea: z.string().trim().min(2).max(160),
      destinationArea: z.string().trim().min(2).max(160),
      priceEtb: z.coerce.number().positive(),
      capacityQuintals: z.coerce.number().positive().optional(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Valid vehicle, pickup area, destination area, and ETB price required', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const veh = await this.db.query<{ id: string; provider_user_id: string; vehicle_type: string; capacity_quintals: string }>(
      `SELECT id, provider_user_id, vehicle_type, capacity_quintals FROM transport_services WHERE id = $1`,
      [d.transportServiceId],
    );
    if (veh.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Vehicle not found', HttpStatus.NOT_FOUND);
    if (veh.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only vehicle owner can publish route prices', HttpStatus.FORBIDDEN);
    }
    const cap = d.capacityQuintals ?? Number(veh.rows[0].capacity_quintals);
    const res = await this.db.query(
      `INSERT INTO transport_route_prices (transport_service_id, provider_user_id, pickup_area, destination_area, vehicle_type, capacity_quintals, price_etb, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE) RETURNING *`,
      [d.transportServiceId, veh.rows[0].provider_user_id, d.pickupArea, d.destinationArea, veh.rows[0].vehicle_type, cap.toFixed(2), d.priceEtb.toFixed(2)],
    );
    return res.rows[0];
  }

  async updateRoutePrice(user: AuthUser, id: string, input: unknown) {
    const cur = await this.db.query<{ id: string; provider_user_id: string; pickup_area: string; destination_area: string; price_etb: string; capacity_quintals: string; is_active: boolean }>(
      `SELECT * FROM transport_route_prices WHERE id = $1`,
      [id],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Route price not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    const p = (input || {}) as { pickupArea?: string; destinationArea?: string; priceEtb?: number; capacityQuintals?: number; isActive?: boolean };
    const row = cur.rows[0];
    const updated = await this.db.query(
      `UPDATE transport_route_prices
       SET pickup_area = $1, destination_area = $2, price_etb = $3, capacity_quintals = $4, is_active = $5, updated_at = NOW()
       WHERE id = $6 RETURNING *`,
      [
        p.pickupArea?.trim() || row.pickup_area,
        p.destinationArea?.trim() || row.destination_area,
        p.priceEtb && Number(p.priceEtb) > 0 ? Number(p.priceEtb).toFixed(2) : row.price_etb,
        p.capacityQuintals && Number(p.capacityQuintals) > 0 ? Number(p.capacityQuintals).toFixed(2) : row.capacity_quintals,
        p.isActive !== undefined ? Boolean(p.isActive) : row.is_active,
        id,
      ],
    );
    return updated.rows[0];
  }

  async deleteRoutePrice(user: AuthUser, id: string) {
    const cur = await this.db.query<{ provider_user_id: string }>(`SELECT provider_user_id FROM transport_route_prices WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Route price not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    await this.db.query(`DELETE FROM transport_route_prices WHERE id = $1`, [id]);
    return { deleted: true };
  }

  async createTransport(user: AuthUser, input: unknown) {
    const parsed = TransportSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid vehicle details', HttpStatus.BAD_REQUEST);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO transport_services (provider_user_id, vehicle_title, vehicle_type, capacity_quintals, service_region, base_rate_etb, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [user.id, d.vehicleTitle, d.vehicleType, d.capacityQuintals.toFixed(2), d.serviceRegion, d.baseRateEtb.toFixed(2), d.imageUrl ?? null],
    );
    return res.rows[0];
  }

  async updateTransport(user: AuthUser, id: string, input: unknown) {
    const cur = await this.db.query<{
      provider_user_id: string;
      vehicle_title: string;
      vehicle_type: string;
      capacity_quintals: string;
      base_rate_etb: string;
      is_available: boolean;
      service_region: string;
      image_url: string | null;
    }>(
      `SELECT provider_user_id, vehicle_title, vehicle_type, capacity_quintals, base_rate_etb, is_available, service_region, image_url FROM transport_services WHERE id = $1`,
      [id],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Transport service not found', HttpStatus.NOT_FOUND);
    const c = cur.rows[0];
    if (c.provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only vehicle owner can modify this vehicle', HttpStatus.FORBIDDEN);
    }
    const patch = (input || {}) as {
      vehicleTitle?: string;
      vehicleType?: string;
      capacityQuintals?: number;
      baseRateEtb?: number;
      isAvailable?: boolean;
      serviceRegion?: string;
      imageUrl?: string | null;
    };
    const updated = await this.db.query(
      `UPDATE transport_services
       SET vehicle_title = $1,
           vehicle_type = $2,
           capacity_quintals = $3,
           base_rate_etb = $4,
           is_available = $5,
           service_region = $6,
           image_url = $7
       WHERE id = $8 RETURNING *`,
      [
        patch.vehicleTitle?.trim() || c.vehicle_title,
        patch.vehicleType && ['PICKUP', 'ISUZU', 'MEDIUM_TRUCK', 'HEAVY_TRUCK', 'REFRIGERATED', 'MOTORBIKE_CART'].includes(patch.vehicleType)
          ? patch.vehicleType
          : c.vehicle_type,
        patch.capacityQuintals && Number(patch.capacityQuintals) > 0 ? Number(patch.capacityQuintals).toFixed(2) : c.capacity_quintals,
        patch.baseRateEtb && Number(patch.baseRateEtb) > 0 ? Number(patch.baseRateEtb).toFixed(2) : c.base_rate_etb,
        patch.isAvailable !== undefined ? Boolean(patch.isAvailable) : c.is_available,
        patch.serviceRegion?.trim() || c.service_region,
        patch.imageUrl === undefined ? c.image_url : patch.imageUrl || null,
        id,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'TRANSPORT',
      action: 'VEHICLE_UPDATED',
      targetType: 'TRANSPORT_SERVICE',
      targetId: id,
    });
    return updated.rows[0];
  }

  async archiveTransport(user: AuthUser, id: string) {
    const cur = await this.db.query<{ provider_user_id: string }>(`SELECT provider_user_id FROM transport_services WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Transport service not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    const res = await this.db.query(
      `UPDATE transport_services SET is_archived = TRUE, is_available = FALSE WHERE id = $1 RETURNING *`,
      [id],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'TRANSPORT',
      action: 'VEHICLE_ARCHIVED',
      targetType: 'TRANSPORT_SERVICE',
      targetId: id,
    });
    return res.rows[0];
  }

  async bookTransport(user: AuthUser, serviceId: string, input: unknown) {
    const parsed = TransportBookingSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid transport request', HttpStatus.BAD_REQUEST);
    const ts = await this.db.query<{ id: string; provider_user_id: string; vehicle_title: string; capacity_quintals: string }>(
      `SELECT id, provider_user_id, vehicle_title, capacity_quintals FROM transport_services WHERE id = $1 AND is_available = TRUE`,
      [serviceId],
    );
    if (ts.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Transport service not found', HttpStatus.NOT_FOUND);
    if (ts.rows[0].provider_user_id === user.id) {
      throw new ApiDomainError('SELF_BOOKING_FORBIDDEN', 'Providers cannot book their own transport vehicle', HttpStatus.BAD_REQUEST);
    }

    const d = parsed.data;
    if (d.cargoQuintals > Number(ts.rows[0].capacity_quintals)) {
      throw new ApiDomainError('CAPACITY_EXCEEDED', 'Cargo weight exceeds selected vehicle capacity', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query<{ id: string } & Record<string, unknown>>(
      `INSERT INTO transport_bookings (service_id, requester_user_id, pickup_location, destination_location, cargo_description, cargo_quintals, requested_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7::date) RETURNING *`,
      [serviceId, user.id, d.pickupLocation, d.destinationLocation, d.cargoDescription, d.cargoQuintals.toFixed(2), d.requestedDate],
    );
    await emitNotification(this.db, {
      userId: ts.rows[0].provider_user_id,
      type: 'TRANSPORT_BOOKING_CREATED',
      titleKey: 'notif.transport_booking.title',
      bodyKey: 'notif.transport_booking.body',
      params: { vehicle: ts.rows[0].vehicle_title, route: `${d.pickupLocation} -> ${d.destinationLocation}` },
      linkPath: '/transport',
      dedupeKey: `trans-book-${res.rows[0].id}`,
    });
    return res.rows[0];
  }

  async listTransportBookings(user: AuthUser) {
    const res = await this.db.query(
      `SELECT tb.*, ts.vehicle_title, ts.provider_user_id, u.full_name AS requester_name,
              ba.bank_name AS provider_bank_name, ba.account_holder_name AS provider_account_holder, ba.account_number AS provider_account_number
       FROM transport_bookings tb
       JOIN transport_services ts ON ts.id = tb.service_id
       JOIN users u ON u.id = tb.requester_user_id
       LEFT JOIN LATERAL (
         SELECT bank_name, account_holder_name, account_number
         FROM bank_accounts
         WHERE user_id = ts.provider_user_id AND is_active = TRUE
         ORDER BY is_default DESC, created_at DESC
         LIMIT 1
       ) ba ON TRUE
       WHERE tb.requester_user_id = $1 OR (ts.provider_user_id = $1 AND tb.status <> 'CANCELLED')
       ORDER BY tb.created_at DESC`,
      [user.id],
    );
    return res.rows;
  }

  async updateTransportBooking(user: AuthUser, bookingId: string, status: string, deliveryEvidenceUrl?: string) {
    const next = (status || '').toUpperCase();
    if (!['CONFIRMED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'].includes(next)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid transport booking status', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query<{ id: string; requester_user_id: string; provider_user_id: string; status: string }>(
      `SELECT tb.id, tb.requester_user_id, tb.status, ts.provider_user_id
       FROM transport_bookings tb JOIN transport_services ts ON ts.id = tb.service_id WHERE tb.id = $1`,
      [bookingId],
    );
    if (res.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
    const b = res.rows[0];
    const isProvider = b.provider_user_id === user.id;
    const isRequester = b.requester_user_id === user.id;
    const isAdmin = isSuperAdminUser(user);
    if (!isProvider && !isRequester && !isAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    if (['CONFIRMED', 'IN_TRANSIT', 'DELIVERED'].includes(next) && !isProvider && !isAdmin) {
      throw new ApiDomainError('FORBIDDEN', 'Only transport provider can confirm or update delivery status', HttpStatus.FORBIDDEN);
    }
    if (next === 'CANCELLED' && isRequester && !isAdmin && b.status !== 'REQUESTED') {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot cancel after dispatch', HttpStatus.BAD_REQUEST);
    }
    const updated = await this.db.query(
      `UPDATE transport_bookings
       SET status = $1, delivery_evidence_url = COALESCE($2, delivery_evidence_url), updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [next, deliveryEvidenceUrl?.trim() || null, bookingId],
    );
    const target = user.id === b.provider_user_id ? b.requester_user_id : b.provider_user_id;
    await emitNotification(this.db, {
      userId: target,
      type: 'TRANSPORT_BOOKING_STATUS',
      titleKey: 'notif.transport_status.title',
      bodyKey: 'notif.transport_status.body',
      params: { status: next },
      linkPath: target === b.provider_user_id ? '/transport' : '/services?tab=transport',
      dedupeKey: `trans-st-${bookingId}-${next}`,
    });
    return updated.rows[0];
  }

  async submitServiceBookingPayment(
    user: AuthUser,
    kind: 'TRANSPORT' | 'MACHINERY' | 'WAREHOUSE',
    bookingId: string,
    input: unknown,
  ) {
    const schema = z.object({
      paymentRef: z.string().trim().max(120).optional().default(''),
      receiptUrl: z.string().trim().max(400).optional().nullable(),
      paymentMethod: z.string().trim().max(40).optional(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Valid payment reference or receipt required', HttpStatus.BAD_REQUEST);
    const effectiveRef = parsed.data.paymentRef.trim() || (parsed.data.receiptUrl ? 'RECEIPT_UPLOADED' : '');
    if (!effectiveRef) throw new ApiDomainError('VALIDATION_ERROR', 'Provide payment reference or upload receipt', HttpStatus.BAD_REQUEST);
    const joinSql =
      kind === 'TRANSPORT'
        ? `FROM transport_bookings b JOIN transport_services p ON p.id = b.service_id`
        : kind === 'MACHINERY'
          ? `FROM machinery_bookings b JOIN machinery_equipment p ON p.id = b.equipment_id`
          : `FROM storage_bookings b JOIN warehouses p ON p.id = b.warehouse_id`;
    const cur = await this.db.query<{ id: string; status: string; requester_user_id: string; provider_user_id: string; payment_status?: string }>(
      `SELECT b.id, b.status, b.requester_user_id, b.payment_status, p.provider_user_id ${joinSql} WHERE b.id = $1`,
      [bookingId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].requester_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only requester can submit booking payment proof', HttpStatus.FORBIDDEN);
    }
    if (!['CONFIRMED', 'APPROVED', 'ACCEPTED', 'IN_TRANSIT', 'STORED'].includes(cur.rows[0].status || '')) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Payment opens only after the provider accepts this booking', HttpStatus.BAD_REQUEST);
    }
    if (['SUBMITTED', 'VERIFIED'].includes(cur.rows[0].payment_status || '')) {
      throw new ApiDomainError('DUPLICATE_PAYMENT', 'Payment already submitted or confirmed for this booking', HttpStatus.BAD_REQUEST);
    }
    const table = kind === 'TRANSPORT' ? 'transport_bookings' : kind === 'MACHINERY' ? 'machinery_bookings' : 'storage_bookings';
    const res = await this.db.query(
      `UPDATE ${table} SET payment_status = 'SUBMITTED', payment_ref = $1, receipt_url = COALESCE($2, receipt_url), updated_at = NOW() WHERE id = $3 RETURNING *`,
      [effectiveRef, parsed.data.receiptUrl ?? null, bookingId],
    );
    const linkPath = kind === 'TRANSPORT' ? '/transport' : kind === 'MACHINERY' ? '/machinery' : '/warehouse';
    await emitNotification(this.db, {
      userId: cur.rows[0].provider_user_id,
      type: 'SERVICE_PAYMENT_SUBMITTED',
      titleKey: 'notif.payment_submitted.title',
      bodyKey: 'notif.payment_submitted.body',
      params: { ref: effectiveRef },
      linkPath,
      dedupeKey: `svc-pay-sub-${kind}-${bookingId}-${effectiveRef}`,
    });
    return res.rows[0];
  }

  async verifyServiceBookingPayment(
    user: AuthUser,
    kind: 'TRANSPORT' | 'MACHINERY' | 'WAREHOUSE',
    bookingId: string,
    input: unknown,
  ) {
    const schema = z.object({ status: z.enum(['VERIFIED', 'REJECTED']) });
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Valid payment verification status required', HttpStatus.BAD_REQUEST);

    const joinSql =
      kind === 'TRANSPORT'
        ? `FROM transport_bookings b JOIN transport_services p ON p.id = b.service_id`
        : kind === 'MACHINERY'
          ? `FROM machinery_bookings b JOIN machinery_equipment p ON p.id = b.equipment_id`
          : `FROM storage_bookings b JOIN warehouses p ON p.id = b.warehouse_id`;
    const cur = await this.db.query<{ id: string; provider_user_id: string; requester_user_id: string }>(
      `SELECT b.id, b.requester_user_id, p.provider_user_id ${joinSql} WHERE b.id = $1`,
      [bookingId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
    const isFinance = isSuperAdminUser(user) || hasEffectiveRole(user, 'FINANCE_ADMIN');
    if (cur.rows[0].provider_user_id !== user.id && !isFinance) {
      throw new ApiDomainError('FORBIDDEN', 'Only service provider or finance staff can verify payment', HttpStatus.FORBIDDEN);
    }
    const table = kind === 'TRANSPORT' ? 'transport_bookings' : kind === 'MACHINERY' ? 'machinery_bookings' : 'storage_bookings';
    const res = await this.db.query(
      `UPDATE ${table} SET payment_status = $1, payment_verified_by = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
      [parsed.data.status, user.id, bookingId],
    );
    const tab = kind === 'TRANSPORT' ? 'transport' : kind === 'MACHINERY' ? 'machinery' : 'warehouse';
    await emitNotification(this.db, {
      userId: cur.rows[0].requester_user_id,
      type: 'SERVICE_PAYMENT_VERIFIED',
      titleKey: parsed.data.status === 'VERIFIED' ? 'notif.payment_verified.title' : 'notif.payment_failed.title',
      bodyKey: parsed.data.status === 'VERIFIED' ? 'notif.payment_verified.body' : 'notif.payment_failed.body',
      params: { status: parsed.data.status },
      linkPath: `/services?tab=${tab}`,
      dedupeKey: `svc-pay-ver-${kind}-${bookingId}-${parsed.data.status}`,
    });
    return res.rows[0];
  }

  // Warehouses
  async listWarehouses() {
    const res = await this.db.query(
      `SELECT w.*, u.full_name AS provider_name, u.is_verified AS provider_verified
       FROM warehouses w
       JOIN users u ON u.id = w.provider_user_id
       WHERE w.is_active = TRUE AND COALESCE(w.is_archived, FALSE) = FALSE
       ORDER BY w.created_at DESC`,
    );
    return res.rows;
  }

  async listMyWarehouses(userId: string) {
    const res = await this.db.query(`SELECT * FROM warehouses WHERE provider_user_id = $1 AND COALESCE(is_archived, FALSE) = FALSE ORDER BY created_at DESC`, [userId]);
    return res.rows;
  }

  async createWarehouse(user: AuthUser, input: unknown) {
    const parsed = WarehouseSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid warehouse details', HttpStatus.BAD_REQUEST);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO warehouses (provider_user_id, facility_name, location, total_capacity_tons, available_capacity_tons, supported_products, fee_per_ton_month_etb, image_url)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7) RETURNING *`,
      [user.id, d.facilityName, d.location, d.totalCapacityTons.toFixed(2), d.supportedProducts, d.feePerTonMonthEtb.toFixed(2), d.imageUrl ?? null],
    );
    return res.rows[0];
  }

  async updateWarehouse(user: AuthUser, id: string, input: unknown) {
    const cur = await this.db.query<{
      provider_user_id: string;
      facility_name: string;
      location: string;
      total_capacity_tons: string;
      available_capacity_tons: string;
      supported_products: string;
      fee_per_ton_month_etb: string;
      is_active: boolean;
      image_url: string | null;
    }>(
      `SELECT provider_user_id, facility_name, location, total_capacity_tons, available_capacity_tons,
              supported_products, fee_per_ton_month_etb, is_active, image_url
       FROM warehouses WHERE id = $1`,
      [id],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Warehouse not found', HttpStatus.NOT_FOUND);
    const c = cur.rows[0];
    if (c.provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only facility owner can modify this warehouse', HttpStatus.FORBIDDEN);
    }
    const patch = (input || {}) as {
      facilityName?: string;
      location?: string;
      totalCapacityTons?: number;
      availableCapacityTons?: number;
      supportedProducts?: string;
      feePerTonMonthEtb?: number;
      isActive?: boolean;
      imageUrl?: string | null;
    };
    const nextTotal = patch.totalCapacityTons && Number(patch.totalCapacityTons) > 0
      ? Number(patch.totalCapacityTons)
      : Number(c.total_capacity_tons);
    const nextAvail = patch.availableCapacityTons !== undefined && Number(patch.availableCapacityTons) >= 0
      ? Number(patch.availableCapacityTons)
      : Number(c.available_capacity_tons);
    if (nextAvail > nextTotal) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Available capacity cannot exceed total capacity', HttpStatus.BAD_REQUEST);
    }
    const updated = await this.db.query(
      `UPDATE warehouses
       SET facility_name = $1,
           location = $2,
           total_capacity_tons = $3,
           available_capacity_tons = $4,
           supported_products = $5,
           fee_per_ton_month_etb = $6,
           is_active = $7,
           image_url = $8
       WHERE id = $9 RETURNING *`,
      [
        patch.facilityName?.trim() || c.facility_name,
        patch.location?.trim() || c.location,
        nextTotal.toFixed(2),
        nextAvail.toFixed(2),
        patch.supportedProducts !== undefined ? patch.supportedProducts.trim() : c.supported_products,
        patch.feePerTonMonthEtb && Number(patch.feePerTonMonthEtb) > 0
          ? Number(patch.feePerTonMonthEtb).toFixed(2)
          : c.fee_per_ton_month_etb,
        patch.isActive !== undefined ? Boolean(patch.isActive) : c.is_active,
        patch.imageUrl === undefined ? c.image_url : patch.imageUrl || null,
        id,
      ],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'WAREHOUSE',
      action: 'WAREHOUSE_UPDATED',
      targetType: 'WAREHOUSE',
      targetId: id,
    });
    return updated.rows[0];
  }

  async archiveWarehouse(user: AuthUser, id: string) {
    const cur = await this.db.query<{ provider_user_id: string }>(`SELECT provider_user_id FROM warehouses WHERE id = $1`, [id]);
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Warehouse not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
    }
    const activeBk = await this.db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM storage_bookings WHERE warehouse_id = $1 AND status IN ('APPROVED', 'STORED')`,
      [id],
    );
    if ((activeBk.rows[0]?.cnt ?? 0) > 0) {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot remove warehouse with active stored goods', HttpStatus.BAD_REQUEST);
    }
    const res = await this.db.query(
      `UPDATE warehouses SET is_archived = TRUE, is_active = FALSE WHERE id = $1 RETURNING *`,
      [id],
    );
    await this.audit.log({
      actorId: user.id,
      module: 'WAREHOUSE',
      action: 'WAREHOUSE_ARCHIVED',
      targetType: 'WAREHOUSE',
      targetId: id,
    });
    return res.rows[0];
  }

  async bookWarehouse(user: AuthUser, warehouseId: string, input: unknown) {
    const parsed = StorageBookingSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid storage booking', HttpStatus.BAD_REQUEST);

    return await this.db.transaction(async (tx) => {
      const wRes = await tx.query<{
        id: string;
        provider_user_id: string;
        facility_name: string;
        available_capacity_tons: string;
        fee_per_ton_month_etb: string;
      }>(`SELECT * FROM warehouses WHERE id = $1 AND is_active = TRUE FOR UPDATE`, [warehouseId]);
      if (wRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Warehouse not found', HttpStatus.NOT_FOUND);
      const w = wRes.rows[0];
      if (w.provider_user_id === user.id) {
        throw new ApiDomainError('SELF_BOOKING_FORBIDDEN', 'Warehouse operators cannot book their own facility', HttpStatus.BAD_REQUEST);
      }
      if (parsed.data.quantityTons > Number(w.available_capacity_tons)) {
        throw new ApiDomainError('INSUFFICIENT_STOCK', 'Requested tonnage exceeds available warehouse capacity', HttpStatus.BAD_REQUEST);
      }
      const fee = (parsed.data.quantityTons * parsed.data.monthsCount * Number(w.fee_per_ton_month_etb)).toFixed(2);
      const res = await tx.query<{ id: string } & Record<string, unknown>>(
        `INSERT INTO storage_bookings (warehouse_id, requester_user_id, product_name, quantity_tons, months_count, estimated_fee_etb)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [warehouseId, user.id, parsed.data.productName, parsed.data.quantityTons.toFixed(2), parsed.data.monthsCount, fee],
      );
      await emitNotification(tx, {
        userId: w.provider_user_id,
        type: 'WAREHOUSE_BOOKING_CREATED',
        titleKey: 'notif.warehouse_booking.title',
        bodyKey: 'notif.warehouse_booking.body',
        params: { facility: w.facility_name, tons: parsed.data.quantityTons },
        linkPath: '/warehouse',
        dedupeKey: `wh-book-${res.rows[0].id}`,
      });
      return res.rows[0];
    });
  }

  async listWarehouseBookings(user: AuthUser) {
    const res = await this.db.query(
      `SELECT sb.*, w.facility_name, w.provider_user_id, u.full_name AS requester_name,
              ba.bank_name AS provider_bank_name, ba.account_holder_name AS provider_account_holder, ba.account_number AS provider_account_number
       FROM storage_bookings sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN users u ON u.id = sb.requester_user_id
       LEFT JOIN LATERAL (
         SELECT bank_name, account_holder_name, account_number
         FROM bank_accounts
         WHERE user_id = w.provider_user_id AND is_active = TRUE
         ORDER BY is_default DESC, created_at DESC
         LIMIT 1
       ) ba ON TRUE
       WHERE sb.requester_user_id = $1 OR (w.provider_user_id = $1 AND sb.status <> 'CANCELLED')
       ORDER BY sb.created_at DESC`,
      [user.id],
    );
    return res.rows;
  }

  async updateWarehouseBooking(user: AuthUser, bookingId: string, status: string) {
    const next = (status || '').toUpperCase();
    if (!['APPROVED', 'REJECTED', 'STORED', 'RELEASED', 'CANCELLED'].includes(next)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid storage booking status', HttpStatus.BAD_REQUEST);
    }
    return await this.db.transaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        warehouse_id: string;
        quantity_tons: string;
        status: string;
        requester_user_id: string;
        provider_user_id: string;
      }>(
        `SELECT sb.*, w.provider_user_id
         FROM storage_bookings sb JOIN warehouses w ON w.id = sb.warehouse_id WHERE sb.id = $1`,
        [bookingId],
      );
      if (res.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Storage booking not found', HttpStatus.NOT_FOUND);
      const b = res.rows[0];
      const isProvider = b.provider_user_id === user.id;
      const isRequester = b.requester_user_id === user.id;
      const isAdmin = isSuperAdminUser(user);
      if (!isProvider && !isRequester && !isAdmin) {
        throw new ApiDomainError('FORBIDDEN', 'Forbidden', HttpStatus.FORBIDDEN);
      }
      if (['APPROVED', 'REJECTED', 'STORED', 'RELEASED'].includes(next) && !isProvider && !isAdmin) {
        throw new ApiDomainError('FORBIDDEN', 'Only warehouse provider can approve, store, reject, or release bookings', HttpStatus.FORBIDDEN);
      }
      if (next === 'CANCELLED' && isRequester && !isAdmin && b.status !== 'PENDING') {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Only pending storage bookings can be cancelled by requester', HttpStatus.BAD_REQUEST);
      }

      if (next === 'APPROVED') {
        if (b.status !== 'PENDING') {
          throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Only pending storage bookings can be approved', HttpStatus.BAD_REQUEST);
        }
        const whLock = await tx.query<{ available_capacity_tons: string }>(
          `SELECT available_capacity_tons FROM warehouses WHERE id = $1 FOR UPDATE`,
          [b.warehouse_id],
        );
        if (whLock.rowCount === 0 || Number(whLock.rows[0].available_capacity_tons) < Number(b.quantity_tons)) {
          throw new ApiDomainError(
            'CAPACITY_EXCEEDED',
            'Insufficient remaining warehouse capacity to approve this booking',
            HttpStatus.CONFLICT,
          );
        }
        await tx.query(
          `UPDATE warehouses SET available_capacity_tons = available_capacity_tons - $1 WHERE id = $2`,
          [b.quantity_tons, b.warehouse_id],
        );
      } else if (next === 'REJECTED' && b.status !== 'PENDING') {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Only pending storage bookings can be rejected', HttpStatus.BAD_REQUEST);
      } else if (next === 'STORED' && b.status !== 'APPROVED') {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Booking must be approved before storing goods', HttpStatus.BAD_REQUEST);
      } else if (['RELEASED', 'CANCELLED'].includes(next) && ['APPROVED', 'STORED'].includes(b.status)) {
        await tx.query(
          `UPDATE warehouses
           SET available_capacity_tons = LEAST(total_capacity_tons, available_capacity_tons + $1)
           WHERE id = $2`,
          [b.quantity_tons, b.warehouse_id],
        );
      } else if (next === 'RELEASED' && b.status !== 'STORED' && b.status !== 'APPROVED') {
        throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Goods must be approved or stored before release', HttpStatus.BAD_REQUEST);
      }

      const updated = await tx.query(
        `UPDATE storage_bookings SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [next, bookingId],
      );
      const target = user.id === b.provider_user_id ? b.requester_user_id : b.provider_user_id;
      await emitNotification(tx, {
        userId: target,
        type: 'WAREHOUSE_BOOKING_STATUS',
        titleKey: 'notif.warehouse_status.title',
        bodyKey: 'notif.warehouse_status.body',
        params: { status: next },
        linkPath: target === b.provider_user_id ? '/warehouse' : '/services?tab=warehouse',
        dedupeKey: `wh-st-${bookingId}-${next}`,
      });
      return updated.rows[0];
    });
  }

  async listWarehouseLots(user: AuthUser) {
    const res = await this.db.query(
      `SELECT l.*, w.facility_name
       FROM warehouse_inventory_lots l
       JOIN warehouses w ON w.id = l.warehouse_id
       WHERE w.provider_user_id = $1
       ORDER BY l.checked_in_at DESC`,
      [user.id],
    );
    return res.rows;
  }

  async createWarehouseLot(user: AuthUser, warehouseId: string, input: unknown) {
    const wRes = await this.db.query<{ id: string; provider_user_id: string }>(
      `SELECT id, provider_user_id FROM warehouses WHERE id = $1`,
      [warehouseId],
    );
    if (wRes.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Warehouse not found', HttpStatus.NOT_FOUND);
    if (wRes.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only warehouse owner can record stored lots', HttpStatus.FORBIDDEN);
    }
    const body = (input || {}) as {
      depositorName?: string;
      batchCode?: string;
      productName?: string;
      quantityTons?: number;
      conditionNotes?: string;
      bookingId?: string;
    };
    if (!body.depositorName?.trim() || !body.productName?.trim() || !(Number(body.quantityTons) > 0)) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Depositor name, product, and positive tonnage are required', HttpStatus.BAD_REQUEST);
    }
    const batch = body.batchCode?.trim() || `LOT-${Date.now().toString(36).toUpperCase()}`;
    const res = await this.db.query(
      `INSERT INTO warehouse_inventory_lots (warehouse_id, booking_id, depositor_name, batch_code, product_name, quantity_tons, condition_notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        warehouseId,
        body.bookingId || null,
        body.depositorName.trim(),
        batch,
        body.productName.trim(),
        Number(body.quantityTons).toFixed(2),
        (body.conditionNotes || '').trim(),
      ],
    );
    return res.rows[0];
  }

  async updateWarehouseLot(
    user: AuthUser,
    lotId: string,
    body: { status: 'STORED' | 'INSPECTED' | 'RELEASED'; conditionNotes?: string },
  ) {
    const cur = await this.db.query<{ id: string; provider_user_id: string }>(
      `SELECT l.id, w.provider_user_id
       FROM warehouse_inventory_lots l JOIN warehouses w ON w.id = l.warehouse_id
       WHERE l.id = $1`,
      [lotId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Inventory lot not found', HttpStatus.NOT_FOUND);
    if (cur.rows[0].provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only warehouse owner can update stored lot', HttpStatus.FORBIDDEN);
    }
    const updated = await this.db.query(
      `UPDATE warehouse_inventory_lots
       SET status = $1, condition_notes = COALESCE($2, condition_notes),
           released_at = CASE WHEN $1 = 'RELEASED' THEN NOW() ELSE released_at END
       WHERE id = $3 RETURNING *`,
      [body.status, body.conditionNotes?.trim() || null, lotId],
    );
    return updated.rows[0];
  }

  // Knowledge Center
  async listKnowledge(query: { category?: string; q?: string }) {
    const conds = [`ka.is_published = TRUE`];
    const params: unknown[] = [];
    if (query.category) {
      params.push(query.category.toUpperCase());
      conds.push(`ka.category = $${params.length}`);
    }
    if (query.q && query.q.trim()) {
      params.push(`%${query.q.trim().toLowerCase()}%`);
      conds.push(`(LOWER(ka.title_en) LIKE $${params.length} OR LOWER(ka.title_om) LIKE $${params.length} OR LOWER(ka.title_am) LIKE $${params.length} OR LOWER(ka.summary_en) LIKE $${params.length})`);
    }
    const res = await this.db.query(
      `SELECT ka.*, u.full_name AS author_name
       FROM knowledge_articles ka
       LEFT JOIN users u ON u.id = ka.author_id
       WHERE ${conds.join(' AND ')}
       ORDER BY ka.created_at DESC`,
      params,
    );
    return res.rows;
  }

  async createKnowledge(user: AuthUser, input: unknown) {
    const parsed = KnowledgeSchema.safeParse(input);
    if (!parsed.success) throw new ApiDomainError('VALIDATION_ERROR', 'Invalid knowledge article fields', HttpStatus.BAD_REQUEST);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO knowledge_articles (
         author_id, category, crop_code, title_en, title_om, title_am,
         summary_en, summary_om, summary_am, body_en, body_om, body_am, source
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [
        user.id,
        d.category,
        d.cropCode ?? null,
        d.titleEn,
        d.titleOm || d.titleEn,
        d.titleAm || d.titleEn,
        d.summaryEn,
        d.summaryOm || d.summaryEn,
        d.summaryAm || d.summaryEn,
        d.bodyEn,
        d.bodyOm || d.bodyEn,
        d.bodyAm || d.bodyEn,
        d.source,
      ],
    );
    return res.rows[0];
  }

  async deleteServiceBooking(user: AuthUser, kind: 'TRANSPORT' | 'MACHINERY' | 'WAREHOUSE', bookingId: string) {
    const joinSql =
      kind === 'TRANSPORT'
        ? `FROM transport_bookings b JOIN transport_services p ON p.id = b.service_id`
        : kind === 'MACHINERY'
          ? `FROM machinery_bookings b JOIN machinery_equipment p ON p.id = b.equipment_id`
          : `FROM storage_bookings b JOIN warehouses p ON p.id = b.warehouse_id`;
    const table = kind === 'TRANSPORT' ? 'transport_bookings' : kind === 'MACHINERY' ? 'machinery_bookings' : 'storage_bookings';
    const cur = await this.db.query<{ id: string; status: string; requester_user_id: string; provider_user_id: string }>(
      `SELECT b.id, b.status, b.requester_user_id, p.provider_user_id ${joinSql} WHERE b.id = $1`,
      [bookingId],
    );
    if (cur.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Booking not found', HttpStatus.NOT_FOUND);
    const b = cur.rows[0];
    if (b.requester_user_id !== user.id && b.provider_user_id !== user.id && !isSuperAdminUser(user)) {
      throw new ApiDomainError('FORBIDDEN', 'Only booking participants can delete this booking', HttpStatus.FORBIDDEN);
    }
    if (b.status === 'IN_TRANSIT') {
      throw new ApiDomainError('INVALID_STATE_TRANSITION', 'Cannot delete a booking currently in transit', HttpStatus.BAD_REQUEST);
    }
    await this.db.query(`DELETE FROM ${table} WHERE id = $1`, [bookingId]);
    return { deleted: true, id: bookingId };
  }
}
