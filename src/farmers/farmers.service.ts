import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ApiDomainError } from '../common/api-response';
import { DbService } from '../database/db.service';

const ProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  experienceYears: z.coerce.number().int().min(0).max(90),
  region: z.string().trim().min(2).max(80),
  zone: z.string().trim().max(80).default(''),
  woreda: z.string().trim().max(80).default(''),
  kebele: z.string().trim().max(80).default(''),
});

const FarmSchema = z.object({
  farmName: z.string().trim().min(2).max(120),
  location: z.string().trim().min(2).max(160),
  landSizeHectares: z.coerce.number().positive().max(100000),
  soilType: z.string().trim().min(2).max(60),
  irrigationAvailable: z.boolean().default(false),
});

const FarmPatchSchema = FarmSchema.partial();

const FarmCropSchema = z.object({
  cropId: z.string().uuid(),
  plantingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedHarvestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  cultivatedArea: z.coerce.number().positive(),
  expectedYield: z.coerce.number().min(0).optional().nullable(),
  yieldUnit: z.enum(['kg', 'quintal', 'ton']).default('quintal'),
  status: z.enum(['PLANNED', 'PLANTED', 'GROWING', 'HARVESTED', 'FAILED']).default('PLANTED'),
});

const ExpenseSchema = z.object({
  category: z.string().trim().min(2).max(60),
  description: z.string().trim().max(240).default(''),
  amount: z.coerce.number().min(0),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

@Injectable()
export class FarmersService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async ensureFarmerProfile(userId: string) {
    const existing = await this.db.query<{
      id: string;
      user_id: string;
      experience_years: number;
      region: string;
      zone: string;
      woreda: string;
      kebele: string;
    }>(`SELECT * FROM farmer_profiles WHERE user_id = $1`, [userId]);

    if (existing.rowCount > 0) return existing.rows[0];

    const created = await this.db.query<{
      id: string;
      user_id: string;
      experience_years: number;
      region: string;
      zone: string;
      woreda: string;
      kebele: string;
    }>(
      `INSERT INTO farmer_profiles (user_id, region) VALUES ($1, 'Oromia') RETURNING *`,
      [userId],
    );
    return created.rows[0];
  }

  async getProfile(userId: string) {
    const profile = await this.ensureFarmerProfile(userId);
    const userRes = await this.db.query<{ full_name: string; email: string | null; phone_number: string | null; is_verified: boolean }>(
      `SELECT full_name, email, phone_number, is_verified FROM users WHERE id = $1`,
      [userId],
    );
    return {
      ...profile,
      full_name: userRes.rows[0]?.full_name,
      email: userRes.rows[0]?.email,
      phone_number: userRes.rows[0]?.phone_number,
      is_verified: userRes.rows[0]?.is_verified,
    };
  }

  async updateProfile(userId: string, input: unknown) {
    const parsed = ProfileSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid farmer profile fields',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }

    await this.ensureFarmerProfile(userId);
    const d = parsed.data;
    if (d.fullName) {
      await this.db.query(`UPDATE users SET full_name = $1, updated_at = NOW() WHERE id = $2`, [d.fullName, userId]);
    }
    await this.db.query(
      `UPDATE farmer_profiles
       SET experience_years = $1, region = $2, zone = $3, woreda = $4, kebele = $5, updated_at = NOW()
       WHERE user_id = $6`,
      [d.experienceYears, d.region, d.zone, d.woreda, d.kebele, userId],
    );
    return this.getProfile(userId);
  }

  async createFarm(userId: string, input: unknown) {
    const parsed = FarmSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid farm details',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }
    const profile = await this.ensureFarmerProfile(userId);
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO farms (farmer_id, farm_name, location, land_size_hectares, soil_type, irrigation_available)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [profile.id, d.farmName, d.location, d.landSizeHectares.toFixed(2), d.soilType, d.irrigationAvailable],
    );
    return res.rows[0];
  }

  async listFarms(userId: string) {
    const profile = await this.ensureFarmerProfile(userId);
    const res = await this.db.query(
      `SELECT f.*,
        (SELECT COUNT(*)::int FROM farm_crops fc WHERE fc.farm_id = f.id) AS crop_count
       FROM farms f
       WHERE f.farmer_id = $1 AND f.is_archived = FALSE
       ORDER BY f.created_at DESC`,
      [profile.id],
    );
    return res.rows;
  }

  async getFarmOwned(userId: string, farmId: string) {
    const profile = await this.ensureFarmerProfile(userId);
    const res = await this.db.query<{ id: string; farmer_id: string }>(
      `SELECT * FROM farms WHERE id = $1 AND is_archived = FALSE`,
      [farmId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('FARM_NOT_FOUND', 'Farm not found', HttpStatus.NOT_FOUND);
    }
    if (res.rows[0].farmer_id !== profile.id) {
      throw new ApiDomainError('FORBIDDEN', 'You do not own this farm', HttpStatus.FORBIDDEN);
    }
    return res.rows[0];
  }

  async updateFarm(userId: string, farmId: string, input: unknown) {
    await this.getFarmOwned(userId, farmId);
    const parsed = FarmPatchSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid farm update', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const current = await this.db.query<{
      farm_name: string;
      location: string;
      land_size_hectares: string;
      soil_type: string;
      irrigation_available: boolean;
    }>(`SELECT * FROM farms WHERE id = $1`, [farmId]);
    const c = current.rows[0];

    const updated = await this.db.query(
      `UPDATE farms
       SET farm_name = $1, location = $2, land_size_hectares = $3, soil_type = $4, irrigation_available = $5, updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        d.farmName ?? c.farm_name,
        d.location ?? c.location,
        d.landSizeHectares !== undefined ? d.landSizeHectares.toFixed(2) : c.land_size_hectares,
        d.soilType ?? c.soil_type,
        d.irrigationAvailable ?? c.irrigation_available,
        farmId,
      ],
    );
    return updated.rows[0];
  }

  async archiveFarm(userId: string, farmId: string) {
    await this.getFarmOwned(userId, farmId);
    await this.db.query(`UPDATE farms SET is_archived = TRUE, updated_at = NOW() WHERE id = $1`, [farmId]);
    return { archived: true, id: farmId };
  }

  async listCropsCatalog() {
    const res = await this.db.query(`SELECT * FROM crops ORDER BY name ASC`);
    return res.rows;
  }

  async addCropToFarm(userId: string, farmId: string, input: unknown) {
    await this.getFarmOwned(userId, farmId);
    const parsed = FarmCropSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        'Invalid crop record',
        HttpStatus.BAD_REQUEST,
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO farm_crops (farm_id, crop_id, planting_date, expected_harvest_date, cultivated_area, expected_yield, yield_unit, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        farmId,
        d.cropId,
        d.plantingDate,
        d.expectedHarvestDate ?? null,
        d.cultivatedArea.toFixed(2),
        d.expectedYield !== undefined && d.expectedYield !== null ? d.expectedYield.toFixed(2) : null,
        d.yieldUnit,
        d.status,
      ],
    );
    return res.rows[0];
  }

  async listFarmCrops(userId: string, farmId: string) {
    await this.getFarmOwned(userId, farmId);
    const res = await this.db.query(
      `SELECT fc.*, c.code AS crop_code, c.name AS crop_name, c.category AS crop_category
       FROM farm_crops fc
       JOIN crops c ON c.id = fc.crop_id
       WHERE fc.farm_id = $1
       ORDER BY fc.planting_date DESC`,
      [farmId],
    );
    return res.rows;
  }

  async updateFarmCrop(userId: string, cropRecordId: string, input: unknown) {
    const schema = z.object({
      status: z.enum(['PLANNED', 'PLANTED', 'GROWING', 'HARVESTED', 'FAILED']).optional(),
      actualYield: z.coerce.number().min(0).optional().nullable(),
      expectedHarvestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    });
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid crop update payload', HttpStatus.BAD_REQUEST);
    }
    const check = await this.db.query<{ id: string; user_id: string }>(
      `SELECT fc.id, fp.user_id
       FROM farm_crops fc
       JOIN farms f ON f.id = fc.farm_id
       JOIN farmer_profiles fp ON fp.id = f.farmer_id
       WHERE fc.id = $1`,
      [cropRecordId],
    );
    if (check.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Crop record not found', HttpStatus.NOT_FOUND);
    if (check.rows[0].user_id !== userId) throw new ApiDomainError('FORBIDDEN', 'Not crop owner', HttpStatus.FORBIDDEN);

    const d = parsed.data;
    const res = await this.db.query(
      `UPDATE farm_crops
       SET status = COALESCE($1, status),
           actual_yield = COALESCE($2, actual_yield),
           expected_harvest_date = COALESCE($3::date, expected_harvest_date)
       WHERE id = $4 RETURNING *`,
      [
        d.status ?? null,
        d.actualYield !== undefined && d.actualYield !== null ? d.actualYield.toFixed(2) : null,
        d.expectedHarvestDate ?? null,
        cropRecordId,
      ],
    );
    return res.rows[0];
  }

  async deleteFarmCrop(userId: string, cropRecordId: string) {
    const check = await this.db.query<{ id: string; user_id: string }>(
      `SELECT fc.id, fp.user_id
       FROM farm_crops fc
       JOIN farms f ON f.id = fc.farm_id
       JOIN farmer_profiles fp ON fp.id = f.farmer_id
       WHERE fc.id = $1`,
      [cropRecordId],
    );
    if (check.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Crop record not found', HttpStatus.NOT_FOUND);
    if (check.rows[0].user_id !== userId) throw new ApiDomainError('FORBIDDEN', 'Not crop owner', HttpStatus.FORBIDDEN);
    await this.db.query(`DELETE FROM farm_crops WHERE id = $1`, [cropRecordId]);
    return { deleted: true, id: cropRecordId };
  }

  async deleteExpense(userId: string, expenseId: string) {
    const check = await this.db.query<{ id: string; user_id: string }>(
      `SELECT fe.id, fp.user_id
       FROM farm_expenses fe
       JOIN farmer_profiles fp ON fp.id = fe.farmer_id
       WHERE fe.id = $1`,
      [expenseId],
    );
    if (check.rowCount === 0) throw new ApiDomainError('NOT_FOUND', 'Expense record not found', HttpStatus.NOT_FOUND);
    if (check.rows[0].user_id !== userId) throw new ApiDomainError('FORBIDDEN', 'Not expense owner', HttpStatus.FORBIDDEN);
    await this.db.query(`DELETE FROM farm_expenses WHERE id = $1`, [expenseId]);
    return { deleted: true };
  }

  async addExpense(userId: string, farmId: string, input: unknown) {
    const farm = await this.getFarmOwned(userId, farmId);
    const parsed = ExpenseSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid expense payload', HttpStatus.BAD_REQUEST);
    }
    const d = parsed.data;
    const res = await this.db.query(
      `INSERT INTO farm_expenses (farm_id, farmer_id, category, description, amount, expense_date)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE))
       RETURNING *`,
      [farmId, farm.farmer_id, d.category, d.description, d.amount.toFixed(2), d.expenseDate ?? null],
    );
    return res.rows[0];
  }

  async listExpenses(userId: string, farmId: string) {
    await this.getFarmOwned(userId, farmId);
    const res = await this.db.query(
      `SELECT * FROM farm_expenses WHERE farm_id = $1 ORDER BY expense_date DESC, created_at DESC`,
      [farmId],
    );
    return res.rows;
  }

  async getEthiopianCropCalendar() {
    return [
      {
        cropCode: 'TEFF',
        season: 'MEHER',
        regions: 'Oromia, Amhara, Central Ethiopia',
        plantingWindow: 'July – Early August',
        harvestWindow: 'November – December',
        fertilizerNote: '100 kg/ha NPSB at planting + 50 kg/ha Urea split',
        source: 'Ethiopian Ministry & Research Extension Reference',
      },
      {
        cropCode: 'WHEAT',
        season: 'MEHER',
        regions: 'Arsi, Bale, East Gojjam',
        plantingWindow: 'June – July',
        harvestWindow: 'November – December',
        fertilizerNote: '100 kg/ha NPS + 100 kg/ha Urea split; scout for yellow rust',
        source: 'Ethiopian Ministry & Research Extension Reference',
      },
      {
        cropCode: 'MAIZE',
        season: 'BELG_AND_MEHER',
        regions: 'West Oromia, Sidama, Central Rift',
        plantingWindow: 'March – May',
        harvestWindow: 'September – November',
        fertilizerNote: '100 kg/ha NPS at planting + 100 kg/ha Urea knee-height',
        source: 'Ethiopian Ministry & Research Extension Reference',
      },
      {
        cropCode: 'COFFEE',
        season: 'PERENNIAL',
        regions: 'Jimma, Sidama, Yirgacheffe, Guji',
        plantingWindow: 'June – July (seedlings)',
        harvestWindow: 'October – January (red cherries)',
        fertilizerNote: 'Compost mulch + shade tree management',
        source: 'Ethiopian Coffee & Tea Extension Reference',
      },
      {
        cropCode: 'ONION',
        season: 'IRRIGATED_DRY',
        regions: 'Meki, Ziway, Adama, Kobo',
        plantingWindow: 'October – January',
        harvestWindow: 'January – April',
        fertilizerNote: 'Drip/furrow irrigation every 5–7 days; cure bulbs before storage',
        source: 'Rift Valley Horticulture Reference',
      },
    ];
  }
}
