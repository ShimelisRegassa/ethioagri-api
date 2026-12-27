import * as bcrypt from 'bcryptjs';
import { DbService } from './db.service';
import { ETHIOPIA_ADMIN_HIERARCHY } from './ethiopia-locations.data';

export async function seedSyntheticData(db: DbService): Promise<{ seeded: boolean }> {
  await db.init();

  const existing = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM users WHERE email = 'abebe.farmer@example.et'`,
  );
  if (Number(existing.rows[0]?.count ?? 0) > 0) {
    // Ensure demo stakeholder accounts default to Level 4 verification
    await db.query(
      `UPDATE users
       SET verification_level = 4, verification_status = 'APPROVED', is_verified = TRUE
       WHERE email IN (
         'abebe.farmer@example.et', 'tigist.buyer@example.et', 'supplier@example.et',
         'expert@example.et', 'transport@example.et', 'warehouse@example.et',
         'machinery@example.et', 'coop@example.et', 'admin@ethioagri.example.et', 'officer@example.et'
       ) AND verification_level < 4`,
    );
    await refreshLatestEthiopianMarketAndWeather(db);
    return { seeded: false };
  }

  const hashPass = (pw: string) => bcrypt.hashSync(pw, 10);

  const roleRows = await db.query<{ id: string; name: string }>('SELECT id, name FROM roles');
  const roleMap = new Map(roleRows.rows.map((r) => [r.name, r.id]));

  const catRows = await db.query<{ id: string; code: string }>('SELECT id, code FROM product_categories');
  const catMap = new Map(catRows.rows.map((c) => [c.code, c.id]));

  const cropRows = await db.query<{ id: string; code: string }>('SELECT id, code FROM crops');
  const cropMap = new Map(cropRows.rows.map((c) => [c.code, c.id]));

  // 1. Users & Roles (synthetic data only)
  const createUser = async (params: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    lang: 'en' | 'om' | 'am';
    role: string;
    verified?: boolean;
  }) => {
    const res = await db.query<{ id: string }>(
      `INSERT INTO users (full_name, email, phone_number, password_hash, preferred_language, account_status, is_verified)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6)
       RETURNING id`,
      [params.fullName, params.email, params.phone, hashPass(params.password), params.lang, params.verified ?? true],
    );
    const userId = res.rows[0].id;
    const roleId = roleMap.get(params.role);
    if (roleId) {
      await db.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [userId, roleId]);
    }
    await db.query(`INSERT INTO notification_preferences (user_id, in_app, sms, email) VALUES ($1, TRUE, TRUE, FALSE)`, [userId]);
    return userId;
  };

  const farmerUserId = await createUser({
    fullName: 'Abebe Kebede',
    email: 'abebe.farmer@example.et',
    phone: '+251911000001',
    password: 'Farmer@1234',
    lang: 'en',
    role: 'FARMER',
  });

  const buyerUserId = await createUser({
    fullName: 'Tigist Bekele',
    email: 'tigist.buyer@example.et',
    phone: '+251911000002',
    password: 'Buyer@1234',
    lang: 'en',
    role: 'BUYER',
  });

  const supplierUserId = await createUser({
    fullName: 'Oromia Agro Inputs PLC',
    email: 'supplier@example.et',
    phone: '+251911000003',
    password: 'Supplier@1234',
    lang: 'en',
    role: 'INPUT_SUPPLIER',
  });

  const expertUserId = await createUser({
    fullName: 'Dr. Tadesse Gemechu',
    email: 'expert@example.et',
    phone: '+251911000004',
    password: 'Expert@1234',
    lang: 'en',
    role: 'CONSULTANT',
  });

  const adminUserId = await createUser({
    fullName: 'Platform Super Administrator',
    email: 'admin@ethioagri.example.et',
    phone: '+251911000099',
    password: 'Admin@1234',
    lang: 'en',
    role: 'SUPER_ADMIN',
  });

  await db.query(`UPDATE users SET username = 'super_admin', verification_level = 4, verification_status = 'APPROVED', mfa_enabled = TRUE, phone_verified_at = NOW(), email_verified_at = NOW() WHERE id = $1`, [adminUserId]);
  await db.query(`UPDATE users SET username = 'dr_tadesse', verification_level = 4, verification_status = 'APPROVED', mfa_enabled = TRUE, phone_verified_at = NOW(), email_verified_at = NOW() WHERE id = $1`, [expertUserId]);
  await db.query(`UPDATE users SET username = 'abebe_farmer', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [farmerUserId]);
  await db.query(`UPDATE users SET username = 'tigist_buyer', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [buyerUserId]);
  await db.query(`UPDATE users SET username = 'oromia_inputs', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [supplierUserId]);

  await db.query(
    `INSERT INTO buyer_profiles (user_id, buyer_category, business_name, location, verification_status)
     VALUES ($1, 'WHOLESALER', 'Tigist Grain Trading', 'Adama, Oromia', 'VERIFIED')
     ON CONFLICT (user_id) DO NOTHING`,
    [buyerUserId],
  );

  // 2. Farmer profile & farms
  const fpRes = await db.query<{ id: string }>(
    `INSERT INTO farmer_profiles (user_id, experience_years, region, zone, woreda, kebele)
     VALUES ($1, 9, 'Oromia', 'East Shewa', 'Adaa', 'Dukem 01')
     RETURNING id`,
    [farmerUserId],
  );
  const farmerProfileId = fpRes.rows[0].id;

  const farm1 = await db.query<{ id: string }>(
    `INSERT INTO farms (farmer_id, farm_name, location, land_size_hectares, soil_type, irrigation_available)
     VALUES ($1, 'Adaa Black Soil Farm', 'Oromia / East Shewa / Adaa', 3.50, 'VERTISOL', TRUE)
     RETURNING id`,
    [farmerProfileId],
  );
  const farm2 = await db.query<{ id: string }>(
    `INSERT INTO farms (farmer_id, farm_name, location, land_size_hectares, soil_type, irrigation_available)
     VALUES ($1, 'Adama Valley Plot', 'Oromia / East Shewa / Adama', 2.00, 'CLAY_LOAM', FALSE)
     RETURNING id`,
    [farmerProfileId],
  );

  // 3. Farm crops & expenses
  if (cropMap.get('TEFF')) {
    await db.query(
      `INSERT INTO farm_crops (farm_id, crop_id, planting_date, expected_harvest_date, cultivated_area, expected_yield, yield_unit, status)
       VALUES ($1, $2, '2026-07-10', '2026-11-25', 2.50, 45.00, 'quintal', 'GROWING')`,
      [farm1.rows[0].id, cropMap.get('TEFF')],
    );
  }
  if (cropMap.get('MAIZE')) {
    await db.query(
      `INSERT INTO farm_crops (farm_id, crop_id, planting_date, expected_harvest_date, cultivated_area, expected_yield, yield_unit, status)
       VALUES ($1, $2, '2026-06-05', '2026-10-20', 2.00, 64.00, 'quintal', 'HARVESTED')`,
      [farm2.rows[0].id, cropMap.get('MAIZE')],
    );
  }

  await db.query(
    `INSERT INTO farm_expenses (farm_id, farmer_id, category, description, amount, expense_date)
     VALUES
       ($1, $2, 'FERTILIZER', 'DAP & Urea seasonal application', 12400.00, '2026-07-15'),
       ($1, $2, 'SEEDS', 'Certified Quncho Teff seed (75 kg)', 6300.00, '2026-07-08')`,
    [farm1.rows[0].id, farmerProfileId],
  );

  // 4. Marketplace listings
  const listing1 = await db.query<{ id: string }>(
    `INSERT INTO listings (farmer_id, category_id, crop_code, product_name, description, quantity, available_quantity, unit, price_per_unit, location, harvest_date, availability_date, status, moderation_status)
     VALUES
       ($1, $2, 'TEFF', 'Magna White Teff (Grade A)', 'Clean sun-dried Quncho/Magna white teff from Adaa, packed in 50kg sacks.', 40.00, 40.00, 'quintal', 8200.00, 'Oromia / East Shewa / Adaa', '2026-11-28', '2026-12-01', 'ACTIVE', 'APPROVED')
     RETURNING id`,
    [farmerProfileId, catMap.get('CEREALS')],
  );

  await db.query(
    `INSERT INTO listings (farmer_id, category_id, crop_code, product_name, description, quantity, available_quantity, unit, price_per_unit, location, harvest_date, availability_date, status, moderation_status)
     VALUES
       ($1, $2, 'MAIZE', 'Yellow Maize (BH-660)', 'Dry grain suitable for flour mills and livestock feed.', 60.00, 60.00, 'quintal', 4300.00, 'Oromia / East Shewa / Adama', '2026-10-22', '2026-11-01', 'ACTIVE', 'APPROVED'),
       ($1, $3, 'HARICOT_BEAN', 'Red Haricot Bean', 'Export-grade red kidney beans, moisture below 12%.', 25.00, 25.00, 'quintal', 5600.00, 'Oromia / East Shewa / Adama', '2026-11-10', '2026-11-18', 'ACTIVE', 'APPROVED'),
       ($1, $4, 'ONION', 'Adama Red Onion', 'Freshly harvested irrigated red onions.', 1800.00, 1800.00, 'kg', 42.00, 'Oromia / East Shewa / Adama', '2026-12-05', '2026-12-08', 'ACTIVE', 'APPROVED')`,
    [farmerProfileId, catMap.get('CEREALS'), catMap.get('PULSES'), catMap.get('VEGETABLES')],
  );

  // 5. Buyer offer on Listing 1
  await db.query(
    `INSERT INTO offers (listing_id, buyer_id, offered_price, quantity, unit, message, status)
     VALUES ($1, $2, 8000.00, 15.00, 'quintal', 'Can arrange pickup from Dukem cooperative store this week.', 'PENDING')`,
    [listing1.rows[0].id, buyerUserId],
  );

  // 6. Supplier & input products
  const supRes = await db.query<{ id: string }>(
    `INSERT INTO suppliers (user_id, business_name, location, verification_status)
     VALUES ($1, 'Oromia Agro Inputs PLC', 'Adama, Oromia', 'VERIFIED')
     RETURNING id`,
    [supplierUserId],
  );
  await db.query(
    `INSERT INTO input_products (supplier_id, name, category, description, price, stock_quantity, unit)
     VALUES
       ($1, 'NPSB Blended Fertilizer (50 kg)', 'FERTILIZER', 'Recommended basal fertilizer for cereal crops in Ethiopian highland soils.', 4250.00, 180.00, 'bag'),
       ($1, 'Certified Quncho Teff Seed', 'SEEDS', 'High-yielding white teff variety tested by EIAR.', 95.00, 600.00, 'kg'),
       ($1, 'Mancozeb 80% WP Fungicide', 'CROP_PROTECTION', 'Broad-spectrum foliar fungicide for potato late blight and tomato.', 780.00, 90.00, 'kg'),
       ($1, '16L Knapsack Sprayer', 'TOOLS', 'Manual pressure sprayer with brass nozzle.', 3400.00, 35.00, 'piece')`,
    [supRes.rows[0].id],
  );

  // 7. Expert profile & consultation
  const expRes = await db.query<{ id: string }>(
    `INSERT INTO experts (user_id, specialization, qualifications, experience_years, verification_status)
     VALUES ($1, 'Cereal Agronomy & Plant Pathology', 'PhD Agronomy, Haramaya University', 12, 'VERIFIED')
     RETURNING id`,
    [expertUserId],
  );
  await db.query(
    `INSERT INTO consultations (farmer_id, expert_id, subject, description, expert_response, status)
     VALUES ($1, $2, 'Yellowing on wheat lower leaves', 'Noticed orange-yellow stripes on lower wheat leaves after morning dew.', 'This resembles early yellow rust symptoms. Please inspect adjacent plots and share clear close-up photos with your local development agent before spraying triazole fungicide.', 'RESPONDED')`,
    [farmerProfileId, expRes.rows[0].id],
  );

  // 8 & 9. Latest Ethiopian market prices, weather forecasts & advisories
  await refreshLatestEthiopianMarketAndWeather(db);

  // 10. Staff profiles, appointments, published vacancies, notifications, announcement & audit
  const deptRes = await db.query<{ id: string; name: string }>(`SELECT id, name FROM departments`);
  const deptMap = new Map(deptRes.rows.map((d) => [d.name, d.id]));

  const adminStaff = await db.query<{ id: string }>(
    `INSERT INTO staff_profiles (user_id, employee_number, department_id, employment_status)
     VALUES ($1, 'EMP-0001', $2, 'ACTIVE') RETURNING id`,
    [adminUserId, deptMap.get('Platform Administration & Trust') ?? null],
  );
  await db.query(
    `INSERT INTO staff_appointments (staff_profile_id, position_title, employment_type, appointment_status, appointed_by)
     VALUES ($1, 'Platform Super Administrator', 'FULL_TIME', 'ACTIVE', $2)`,
    [adminStaff.rows[0].id, adminUserId],
  );

  const consultantStaff = await db.query<{ id: string }>(
    `INSERT INTO staff_profiles (user_id, employee_number, department_id, supervisor_id, assigned_region, employment_status)
     VALUES ($1, 'EMP-0002', $2, $3, 'Oromia', 'ACTIVE') RETURNING id`,
    [expertUserId, deptMap.get('Agricultural Advisory & Extension') ?? null, adminUserId],
  );
  await db.query(
    `INSERT INTO staff_appointments (staff_profile_id, position_title, employment_type, appointment_status, appointed_by)
     VALUES ($1, 'Senior Agricultural Consultant', 'CONTRACT', 'ACTIVE', $2)`,
    [consultantStaff.rows[0].id, adminUserId],
  );

  await db.query(
    `INSERT INTO job_vacancies (
       title, department_id, target_role, description, responsibilities,
       required_qualifications, required_experience_years, required_skills,
       work_location, employment_type, deadline, positions_count, status, created_by
     ) VALUES
       (
         'Regional Agricultural Consultant — Oromia',
         $1,
         'CONSULTANT',
         'Provide agronomy guidance, crop disease screening, and farmer consultations across East Shewa and Arsi.',
         'Respond to farmer consultations, review crop symptom reports, and prepare regional extension notes.',
         'BSc or MSc in Agronomy, Plant Science, or Agricultural Extension',
         3,
         'Cereal agronomy, soil fertility, Afaan Oromoo & Amharic communication',
         'Adama / East Shewa, Oromia',
         'FULL_TIME',
         CURRENT_DATE + 45,
         2,
         'PUBLISHED',
         $3
       ),
       (
         'Marketplace Operations Administrator',
         $2,
         'MARKETPLACE_ADMIN',
         'Oversee produce listing quality, controlled units, buyer/seller verification, and dispute moderation.',
         'Review flagged listings, manage product categories, and ensure transparent market practices.',
         'Degree in Agribusiness, Economics, or Information Systems',
         2,
         'Ethiopian grain markets, moderation workflows, stakeholder support',
         'Addis Ababa',
         'FULL_TIME',
         CURRENT_DATE + 30,
         1,
         'PUBLISHED',
         $3
       )`,
    [
      deptMap.get('Agricultural Advisory & Extension') ?? null,
      deptMap.get('Marketplace Operations') ?? null,
      adminUserId,
    ],
  );

  await db.query(
    `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
     VALUES
       ($1, 'OFFER_RECEIVED', 'notif.offer_received.title', 'notif.offer_received.body', '{"product":"Magna White Teff (Grade A)","amount":"8000"}', '/offers')`,
    [farmerUserId],
  );

  await db.query(
    `INSERT INTO system_announcements (author_id, title_key, body_key, is_active)
     VALUES ($1, 'announcement.pilot_welcome.title', 'announcement.pilot_welcome.body', TRUE)`,
    [adminUserId],
  );

  await db.query(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, reason)
     VALUES ($1, 'SYSTEM_SEED_INITIALIZED', 'SYSTEM', 'bootstrap', 'Initial synthetic pilot dataset loaded')`,
    [adminUserId],
  );

  // 11. Phase 2 Sample Livestock, Machinery, Transport, Warehouses & Trilingual Knowledge Center
  await db.query(
    `INSERT INTO livestock_records (farmer_id, animal_type, breed, head_count, health_status, last_vaccination_date, notes)
     VALUES
       ($1, 'CATTLE', 'Horro Dairy Cross', 6, 'VACCINATED', '2026-09-15', 'Milking cows and two oxen for land preparation'),
       ($1, 'SHEEP', 'Arsi-Bale Highland', 14, 'HEALTHY', '2026-10-02', 'Dewormed prior to dry season')`,
    [farmerProfileId],
  );

  // Additional Dedicated Stakeholder Demo Accounts (All 10 Stakeholder Portals)
  const transportUserId = await createUser({
    fullName: 'Rift Valley Freight & Cold Logistics',
    email: 'transport@example.et',
    phone: '+251911000007',
    password: 'Transport@1234',
    lang: 'en',
    role: 'TRANSPORT_PROVIDER',
  });
  await db.query(`UPDATE users SET username = 'rift_transport', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [transportUserId]);
  await db.query(`INSERT INTO transport_provider_profiles (user_id, business_name, vehicle_types, service_regions, verification_status) VALUES ($1, 'Rift Valley Freight & Cold Logistics', 'MEDIUM_TRUCK, REFRIGERATED', 'Oromia, Addis Ababa', 'APPROVED')`, [transportUserId]);

  const warehouseUserId = await createUser({
    fullName: 'Adama Hermetic Grain Silo PLC',
    email: 'warehouse@example.et',
    phone: '+251911000008',
    password: 'Warehouse@1234',
    lang: 'en',
    role: 'WAREHOUSE_PROVIDER',
  });
  await db.query(`UPDATE users SET username = 'adama_silo', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [warehouseUserId]);
  await db.query(`INSERT INTO warehouse_provider_profiles (user_id, facility_name, location, capacity_tons, verification_status) VALUES ($1, 'Adama Hermetic Grain Silo PLC', 'Oromia / East Shewa / Dukem', 250, 'APPROVED')`, [warehouseUserId]);

  const machineryUserId = await createUser({
    fullName: 'Oromia Mechanization & Tractor Hub',
    email: 'machinery@example.et',
    phone: '+251911000009',
    password: 'Machinery@1234',
    lang: 'en',
    role: 'MACHINERY_PROVIDER',
  });
  await db.query(`UPDATE users SET username = 'oromia_machinery', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [machineryUserId]);
  await db.query(`INSERT INTO machinery_provider_profiles (user_id, business_name, equipment_types, service_regions, verification_status) VALUES ($1, 'Oromia Mechanization & Tractor Hub', 'TRACTOR, THRESHER', 'Oromia / East Shewa', 'APPROVED')`, [machineryUserId]);

  const officerUserId = await createUser({
    fullName: 'National Operations Officer',
    email: 'officer@example.et',
    phone: '+251911000010',
    password: 'Officer@1234',
    lang: 'en',
    role: 'USER_ADMIN',
  });
  await db.query(`UPDATE users SET username = 'platform_officer', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [officerUserId]);
  for (const extraRole of ['FINANCE_ADMIN', 'HR_ADMIN', 'SUPPORT_ADMIN', 'CONTENT_ADMIN', 'MARKETPLACE_ADMIN']) {
    const rId = roleMap.get(extraRole);
    if (rId) {
      await db.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [officerUserId, rId]);
    }
  }

  // Ethiopian Banks & Telebirr Payout Accounts for Stakeholders who receive payments (no branch field per specification)
  await db.query(
    `INSERT INTO bank_accounts (user_id, account_holder_name, bank_name, account_number, account_type, is_default, verification_status)
     VALUES
       ($1, 'Abebe Kebede', 'Commercial Bank of Ethiopia (CBE)', '1000245891234', 'SAVINGS', TRUE, 'VERIFIED'),
       ($1, 'Abebe Kebede', 'Telebirr (Ethio Telecom)', '+251911000001', 'MOBILE_WALLET', FALSE, 'VERIFIED'),
       ($2, 'Oromia Agro Inputs PLC', 'Awash Bank', '0132044589100', 'BUSINESS', TRUE, 'VERIFIED'),
       ($2, 'Oromia Agro Inputs PLC', 'Telebirr (Ethio Telecom)', '+251911000003', 'MOBILE_WALLET', FALSE, 'VERIFIED'),
       ($3, 'Rift Valley Freight & Cold Logistics', 'Cooperative Bank of Oromia (CBO)', '1000881234509', 'BUSINESS', TRUE, 'VERIFIED'),
       ($3, 'Rift Valley Freight & Cold Logistics', 'Telebirr (Ethio Telecom)', '+251911000007', 'MOBILE_WALLET', FALSE, 'VERIFIED'),
       ($4, 'Adama Hermetic Grain Silo PLC', 'Dashen Bank', '5012398412001', 'BUSINESS', TRUE, 'VERIFIED'),
       ($5, 'Oromia Mechanization & Tractor Hub', 'Bank of Abyssinia (BOA)', '1145092341008', 'BUSINESS', TRUE, 'VERIFIED')`,
    [farmerUserId, supplierUserId, transportUserId, warehouseUserId, machineryUserId],
  );

  await db.query(
    `INSERT INTO machinery_equipment (provider_user_id, equipment_name, equipment_type, service_mode, service_type, pricing_unit, operator_included, fuel_responsibility, service_areas, specifications, location, daily_rate_etb, image_url, maintenance_status)
     VALUES
       ($1, '75HP 4WD Farm Tractor + Disc Plough', 'TRACTOR', 'SERVICE', 'PLOUGHING', 'PER_HECTARE', TRUE, 'PROVIDER', 'East Shewa, Adaa, Lume', 'Primary land preparation & disc ploughing with trained operator included', 'Oromia / East Shewa / Adama', 3800.00, '/images/prod-tractor.jpg', 'OPERATIONAL'),
       ($1, 'Mobile Teff & Wheat Thresher Rental', 'THRESHER', 'RENTAL', 'THRESHING', 'PER_DAY', FALSE, 'FARMER', 'East Shewa, Dukem, Bishoftu', 'Capacity 15–20 quintals/hour with clean grain separation; self-operated rental', 'Oromia / East Shewa / Adaa', 3200.00, '/images/prod-tractor.jpg', 'OPERATIONAL')`,
    [machineryUserId],
  );

  await db.query(
    `INSERT INTO transport_services (provider_user_id, vehicle_title, vehicle_type, capacity_quintals, service_region, base_rate_etb, image_url)
     VALUES
       ($1, 'Isuzu FSR Grain Cargo Truck', 'MEDIUM_TRUCK', 80.00, 'Oromia / Adama - Addis Ababa Corridor', 6500.00, '/images/prod-truck.jpg'),
       ($1, 'Cold-Chain Vegetable Van', 'REFRIGERATED', 35.00, 'Meki - Ziway - Addis Ababa', 5200.00, '/images/prod-van.jpg')`,
    [transportUserId],
  );

  await db.query(
    `INSERT INTO warehouses (provider_user_id, facility_name, location, total_capacity_tons, available_capacity_tons, supported_products, fee_per_ton_month_etb, image_url)
     VALUES
       ($1, 'Adaa Cooperative Hermetic Grain Store', 'Oromia / East Shewa / Dukem', 250.00, 140.00, 'Teff, Wheat, Maize, Haricot Bean', 450.00, '/images/prod-warehouse.jpg')`,
    [warehouseUserId],
  );

  await db.query(
    `INSERT INTO knowledge_articles (
       author_id, category, crop_code,
       title_en, title_om, title_am,
       summary_en, summary_om, summary_am,
       body_en, body_om, body_am,
       source
     ) VALUES
       (
         $1, 'CROP_GUIDE', 'TEFF',
         'Quncho Teff Row Planting & Fertilizer Schedule',
         'Facaasa Sararaa Xaafii Qunchoo fi Sagantaa Xaa’oo',
         'የቁንጮ ጤፍ መስመር አዘራርና የማዳበሪያ አጠቃቀም መመሪያ',
         'Reduce seed rate from 25 kg/ha to 10–15 kg/ha with row planting and split nitrogen timing.',
         'Facaasa sararaatiin sanyii hektaara tokkotti kg 25 irraa gara kg 10–15tti hir’isii xaa’oo qoodii naqi.',
         'በመስመር በመዝራት የዘር መጠንን በሄክታር ከ25 ኪ.ግ ወደ 10–15 ኪ.ግ በመቀነስ ማዳበሪያን ከፍለው ይጠቀሙ።',
         'Prepare a firm, weed-free seedbed before onset of main Kremt rains. Apply 100 kg/ha NPSB at planting and top-dress 50 kg/ha Urea 30 days after emergence when soil moisture is adequate. Row spacing of 20 cm reduces lodging and improves grain yield.',
         'Roobni gannaa osoo hin jalqabin lafa qonnaa qulqulleessii sirriitti qopheessi. Yeroo facaasaa NPSB kg 100/hek naqii, biqiltuun erga ba’ee guyyaa 30 booda jiidhinsi biyyoo yoo jiraate Yuuriyaa kg 50/hek dabali. Sarara cm 20 gidduutti dhiisuun jiguu midhaanii hir’isa.',
         'ዋናው የክረምት ዝናብ ከመጀመሩ በፊት ማሳውን ከአረም ንጹህ አድርገው ያዘጋጁ። በዘር ጊዜ በሄክታር 100 ኪ.ግ NPSB ይጨምሩ፤ ከበቀለ ከ30 ቀን በኋላ በቂ እርጥበት ሲኖር 50 ኪ.ግ ዩሪያ ይጨምሩ። የ20 ሴ.ሜ የመስመር ርቀት ሰብሉ እንዳይወድቅ ይረዳል።',
         'Ethiopian Agricultural Extension Guidelines'
       ),
       (
         $1, 'PEST_DISEASE', 'WHEAT',
         'Early Detection & Management of Wheat Yellow Rust',
         'To’annoo fi Adda Baafannaa Dafaa Dhukkuba Wagaa Qamadii',
         'የስንዴ ቢጫ ዋግ ቅድመ መከላከል እና ቁጥጥር',
         'Scout lower leaves weekly during cool humid mornings and consult extension agents before fungicide application.',
         'Ganama qorraa fi jiidhinsa qabu baala jalaa torbanitti sakatta’ii qoricha biifuun dura ogeessa mari’achiisi.',
         'ቀዝቃዛና እርጥበታማ በሆነ ጠዋት በየሳምንቱ የታችኛውን ቅጠል ይፈትሹ እና መድሃኒት ከመርጨትዎ በፊት ባለሙያ ያማክሩ።',
         'Yellow rust appears as bright yellow-orange pustules arranged in narrow stripes along wheat leaves. Plant resistant varieties (e.g., Kakaba, Danda’a), avoid excessive nitrogen, and escalate early symptoms to a verified agricultural consultant.',
         'Dhukkubni wagaa keelloon baala qamadii irratti sarara qallaa bifa keelloo-burtukaanaa uuma. Sanyii dandamatu (akka Kakabaa, Danda’aa) fayyadami, mallattoo jalqabaa irratti ogeessa qonnaa mirkaneeffame qunnami.',
         'ቢጫ ዋግ በስንዴ ቅጠሎች ላይ በቀጭን መስመር የተደረደረ ደማቅ ቢጫ-ብርቱካንማ ነጠብጣብ ይፈጥራል። በሽታውን የሚቋቋሙ ዝርያዎችን (ለምሳሌ ካካባ፣ ዳንዳአ) ይጠቀሙ እና የመጀመሪያ ምልክቶች ሲታዩ የተረጋገጠ ባለሙያ ያማክሩ።',
         'EIAR Crop Protection Reference'
       ),
       (
         $1, 'POST_HARVEST', 'MAIZE',
         'Reducing Post-Harvest Grain Losses with Hermetic Bags',
         'Qisaasama Oomishaa Haamaa Boodaa Kiisha Qilleensa Cufaa (Hermetic) Fayyadamuun Hir’isuu',
         'ከምርት በኋላ የሚደርስ ብክነትን በሄርሜቲክ ከረጢቶች መቀነስ',
         'Dry maize and pulses below 12–13% moisture before sealing in triple-layer hermetic storage bags.',
         'Boqqolloo fi boloqqee jiidhinsa %12–13 gadi erga gogsitee booda kiisha qilleensa hin seensifne keessatti kuusi.',
         'በቆሎንና ጥራጥሬዎችን ከ12–13% በታች እርጥበት ካደረቁ በኋላ አየር በማያስገቡ ሄርሜቲክ ከረጢቶች ውስጥ ያስቀምጡ።',
         'Clean and sun-dry harvested grain on clean tarpaulins—never directly on bare soil—to prevent aflatoxin contamination. Store sealed bags on wooden pallets away from walls in dry, ventilated warehouses.',
         'Midhaan haamame lafa qullaa irra osoo hin taane shaaraa qulqulluu irratti aduutti gogsi. Kiisha cufame lafa irraa olkaasii paaleetii muka irratti mana qilleensa gaarii qabu keessa kaa’i.',
         'የታጨደ እህል በባዶ መሬት ላይ ሳይሆን ንጹህ ሸራ ላይ በፀሐይ ያድርቁ። የታሸጉ ከረጢቶችን ከግድግዳ ራቅ አድርገው በእንጨት ፓሌት ላይ በደረቅ መጋዘን ውስጥ ያስቀምጡ።',
         'Post-Harvest Management Advisory'
       )`,
    [expertUserId],
  );

  // Cooperative manager, members & bulk aggregation lot
  const coopUserId = await createUser({
    fullName: 'Adaa Lume Farmers Cooperative',
    email: 'coop@example.et',
    phone: '+251911000006',
    password: 'Coop@1234',
    lang: 'en',
    role: 'COOPERATIVE_MANAGER',
  });
  await db.query(`UPDATE users SET username = 'adaa_coop', verification_level = 4, verification_status = 'APPROVED', phone_verified_at = NOW() WHERE id = $1`, [coopUserId]);
  const coopProf = await db.query<{ id: string }>(
    `INSERT INTO cooperative_profiles (user_id, cooperative_name, registration_number, location, representative_name, verification_status)
     VALUES ($1, 'Adaa Lume Primary Farmers Cooperative', 'COOP-OR-0412', 'Oromia / East Shewa', 'Bekele Tadesse', 'VERIFIED')
     RETURNING id`,
    [coopUserId],
  );
  await db.query(
    `INSERT INTO cooperative_members (cooperative_id, member_name, phone_number, woreda, farm_size_hectares, primary_crop)
     VALUES ($1, 'Abebe Kebede', '+251911000001', 'Adaa', 2.50, 'TEFF'),
            ($1, 'Chaltu Gemechu', '+251911000011', 'Lume', 1.80, 'WHEAT')`,
    [coopProf.rows[0].id],
  );
  await db.query(
    `INSERT INTO cooperative_aggregations (cooperative_id, crop_code, total_quintals, target_price_etb, collection_location, status)
     VALUES ($1, 'TEFF', 420.00, 8150.00, 'Bishoftu Cooperative Store #2', 'READY_FOR_BULK_SALE')`,
    [coopProf.rows[0].id],
  );

  // Sample Farmer <-> Buyer Produce Order (accepted & ready to test Ethiopian bank/Telebirr payment & 4-step transport)
  const sampleOrder = await db.query<{ id: string }>(
    `INSERT INTO orders (buyer_id, farmer_id, total_amount, order_status, payment_status, delivery_location)
     VALUES ($1, $2, 41000.00, 'ACCEPTED', 'UNPAID', 'Adama Central Store, Oromia')
     RETURNING id`,
    [buyerUserId, farmerProfileId],
  );
  await db.query(
    `INSERT INTO order_items (order_id, listing_id, quantity, unit, unit_price, subtotal)
     VALUES ($1, $2, 5.00, 'quintal', 8200.00, 41000.00)`,
    [sampleOrder.rows[0].id, listing1.rows[0].id],
  );

  // Sample Input Order (Farmer buying fertilizer from Input Supplier)
  const firstInputProd = await db.query<{ id: string; price: string }>(`SELECT id, price FROM input_products WHERE supplier_id = $1 LIMIT 1`, [supRes.rows[0].id]);
  if (firstInputProd.rows[0]) {
    const inpPrice = Number(firstInputProd.rows[0].price);
    await db.query(
      `INSERT INTO input_orders (input_product_id, supplier_id, buyer_user_id, quantity, unit_price, total_amount, delivery_location, status, payment_status)
       VALUES ($1, $2, $3, 2, $4, $5, 'Dukem 01 Kebele, Adaa', 'REQUESTED', 'PENDING')`,
      [firstInputProd.rows[0].id, supRes.rows[0].id, farmerUserId, inpPrice.toFixed(2), (inpPrice * 2).toFixed(2)],
    );
  }

  // Sample Verification Request & Feedback so Officer portal has initial operational examples
  await db.query(
    `INSERT INTO verification_requests (user_id, request_type, target_level, evidence_summary, document_ref, status)
     VALUES ($1, 'FARMER_IDENTITY', 3, 'Adaa Woreda Farmer Kebele ID & Farm Registration Certificate', 'KB-OR-2026-8841', 'PENDING')`,
    [farmerUserId],
  );
  await db.query(
    `INSERT INTO feedback_entries (user_id, category, rating, subject, message, status)
     VALUES ($1, 'MARKETPLACE', 5, 'Clear Adama Teff price updates', 'Daily regional prices helped us negotiate a fair farm-gate rate directly with wholesale buyers.', 'NEW')`,
    [farmerUserId],
  );
  await db.query(
    `INSERT INTO complaints (reporter_id, reference_code, target_type, target_id, reason, details, status)
     VALUES ($1, 'CMP-2026-0001', 'ORDER', $2, 'Delivery schedule clarification requested', 'Please confirm truck arrival time window at Adama Central Store.', 'OPEN')`,
    [buyerUserId, sampleOrder.rows[0].id],
  );

  // Seed Sponsored Ads (2 PUBLISHED homepage background-image ads + 1 PENDING_REVIEW for Officer portal)
  await db.query(
    `INSERT INTO advertisements (
       submitted_by, title, description, category, advertiser_name, advertiser_contact,
       destination_url, banner_image_url, placement, status, start_at, expires_at, is_paid
     )
     SELECT $1, v.title, v.description, v.category, v.advertiser_name, 'support@ethioagri.example.et',
            v.destination_url, v.banner_image_url, 'HOMEPAGE_BANNER', v.status,
            NOW() - INTERVAL '1 day', NOW() + INTERVAL '365 days', TRUE
     FROM (VALUES
       ('Certified Highland Seed & Drip Irrigation Packages', 'Seasonal certified teff, wheat seed, and solar drip irrigation kits with regional agro-dealer pickup.', 'SEEDS_FERTILIZERS', 'Ethio Agro-Inputs & Irrigation Alliance', '/services?tab=inputs', '/images/hero-irrigation-farmers.jpg', 'PUBLISHED'),
       ('Regional Cold-Chain, Grain Silo & Heavy Freight Logistics', 'Book verified warehouse storage and scheduled crop transport across Oromia, Amhara, Sidama, and Addis Ababa.', 'TRANSPORT', 'National Agricultural Logistics Partners', '/services?tab=transport', '/images/hero-coffee-harvest.jpg', 'PUBLISHED'),
       ('Cooperative Tractor & Harvester Booking Discount', 'Save 15% on early dry-season ploughing & harvesting bookings for registered farmer cooperatives.', 'MACHINERY', 'Oromia Mechanization & Tractor Hub', '/services?tab=machinery', '/images/hero-teff-highlands.jpg', 'PENDING_APPROVAL')
     ) AS v(title, description, category, advertiser_name, destination_url, banner_image_url, status)
     WHERE NOT EXISTS (SELECT 1 FROM advertisements)`,
    [supplierUserId],
  );

  return { seeded: true };
}

export async function refreshLatestEthiopianMarketAndWeather(db: DbService): Promise<void> {
  const mpRes = await db.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM market_prices WHERE source = 'Ethiopian Commodity & Regional Market Bulletin (2026)'`,
  );
  if ((mpRes.rows[0]?.cnt ?? 0) === 0) {
    await db.query(`DELETE FROM market_prices WHERE is_verified_source = FALSE`);
    await db.query(
      `INSERT INTO market_prices (crop_code, commodity_name, market_name, region, unit, wholesale_price, retail_price, source, is_verified_source, recorded_at)
       VALUES
         ('TEFF', 'Magna White Teff', 'Addis Ababa (Ehil Berenda)', 'Addis Ababa', 'quintal', 11800.00, 12600.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('TEFF', 'White Teff', 'Adama Central Market', 'Oromia', 'quintal', 10900.00, 11700.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('TEFF', 'Red Teff', 'Bahir Dar Central Market', 'Amhara', 'quintal', 9400.00, 10200.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('MAIZE', 'Yellow Maize', 'Adama Central Market', 'Oromia', 'quintal', 4450.00, 4850.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('MAIZE', 'White Maize', 'Hawassa Central Market', 'Sidama', 'quintal', 4300.00, 4700.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('WHEAT', 'Bread Wheat', 'Assela Grain Market', 'Oromia', 'quintal', 6600.00, 7100.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('WHEAT', 'Bread Wheat', 'Hosaena Grain Market', 'Central Ethiopia', 'quintal', 6450.00, 6950.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('BARLEY', 'Malting Barley', 'Assela Grain Market', 'Oromia', 'quintal', 6200.00, 6700.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('SORGHUM', 'White Sorghum', 'Dire Dawa Market', 'Dire Dawa', 'quintal', 5700.00, 6200.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('HARICOT_BEAN', 'Red Haricot Bean', 'Adama Central Market', 'Oromia', 'quintal', 6100.00, 6600.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('CHICKPEA', 'Kabuli Chickpea', 'Gondar Grain Market', 'Amhara', 'quintal', 8200.00, 8850.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('SESAME', 'Humera Sesame', 'Mekelle Central Market', 'Tigray', 'quintal', 14200.00, 15100.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('COFFEE', 'Jimma Washed Coffee', 'Jimma Coffee Market', 'Oromia', 'quintal', 38500.00, 41500.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('ONION', 'Adama Red Onion', 'Meki Vegetable Market', 'Oromia', 'kg', 44.00, 54.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('POTATO', 'Ware Potato', 'Shashemene Market', 'Oromia', 'kg', 29.00, 36.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW()),
         ('TOMATO', 'Fresh Tomato', 'Meki Vegetable Market', 'Oromia', 'kg', 38.00, 48.00, 'Ethiopian Commodity & Regional Market Bulletin (2026)', TRUE, NOW())`,
    );
  }

  const wrRes = await db.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM weather_reports WHERE forecast_date >= CURRENT_DATE`,
  );
  if ((wrRes.rows[0]?.cnt ?? 0) < 8) {
    await db.query(`DELETE FROM weather_reports`);
    await db.query(
      `INSERT INTO weather_reports (region, forecast_date, condition_code, temp_min, temp_max, rainfall_mm, humidity_pct, advisory_code, source)
       VALUES
         ('Addis Ababa', CURRENT_DATE, 'SUNNY', 9.5, 23.0, 0.0, 42, 'GOOD_FOR_DRYING', 'Ethiopian Agro-Met Reference (2026)'),
         ('Addis Ababa', CURRENT_DATE + 1, 'PARTLY_CLOUDY', 10.0, 22.5, 0.0, 45, 'GOOD_FOR_HARVEST', 'Ethiopian Agro-Met Reference (2026)'),
         ('Oromia - Adama', CURRENT_DATE, 'SUNNY', 13.0, 27.5, 0.0, 40, 'GOOD_FOR_DRYING', 'Ethiopian Agro-Met Reference (2026)'),
         ('Oromia - Adama', CURRENT_DATE + 1, 'PARTLY_CLOUDY', 13.5, 27.0, 0.5, 44, 'GOOD_FOR_HARVEST', 'Ethiopian Agro-Met Reference (2026)'),
         ('Oromia - Jimma', CURRENT_DATE, 'PARTLY_CLOUDY', 12.0, 25.0, 2.5, 62, 'GOOD_FOR_HARVEST', 'Ethiopian Agro-Met Reference (2026)'),
         ('Amhara - Bahir Dar', CURRENT_DATE, 'SUNNY', 11.5, 26.5, 0.0, 43, 'GOOD_FOR_DRYING', 'Ethiopian Agro-Met Reference (2026)'),
         ('Sidama - Hawassa', CURRENT_DATE, 'PARTLY_CLOUDY', 12.5, 26.0, 1.0, 52, 'GOOD_FOR_HARVEST', 'Ethiopian Agro-Met Reference (2026)'),
         ('Tigray - Mekelle', CURRENT_DATE, 'SUNNY', 10.5, 24.5, 0.0, 36, 'GOOD_FOR_DRYING', 'Ethiopian Agro-Met Reference (2026)'),
         ('Dire Dawa', CURRENT_DATE, 'SUNNY', 16.0, 30.0, 0.0, 38, 'GOOD_FOR_DRYING', 'Ethiopian Agro-Met Reference (2026)'),
         ('South Ethiopia - Arba Minch', CURRENT_DATE, 'PARTLY_CLOUDY', 15.5, 29.0, 1.5, 55, 'GOOD_FOR_HARVEST', 'Ethiopian Agro-Met Reference (2026)')`,
    );
  }

  const alertRes = await db.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM weather_alerts WHERE valid_until > NOW()`,
  );
  if ((alertRes.rows[0]?.cnt ?? 0) === 0) {
    await db.query(
      `INSERT INTO weather_alerts (region, severity, title_code, message_code, valid_until)
       VALUES ('Oromia - Adama', 'ADVISORY', 'ALERT_RAIN_TITLE', 'ALERT_RAIN_BODY', NOW() + INTERVAL '3 days')`,
    );
  }

  await db.query(
    `UPDATE machinery_equipment
     SET image_url = '/images/prod-tractor.jpg'
     WHERE image_url IN ('/images/hero-teff-highlands.jpg', '/images/hero-market-grain.jpg')`,
  );
  await db.query(
    `UPDATE warehouses
     SET image_url = '/images/prod-warehouse.jpg'
     WHERE image_url = '/images/hero-coffee-harvest.jpg'`,
  );
  await db.query(
    `UPDATE transport_services
     SET image_url = CASE
       WHEN vehicle_type = 'REFRIGERATED' THEN '/images/prod-van.jpg'
       ELSE '/images/prod-truck.jpg'
     END
     WHERE image_url IN ('/images/hero-market-grain.jpg', '/images/hero-teff-highlands.jpg', '/images/hero-irrigation-farmers.jpg')`,
  );

  await db.query(`DELETE FROM administrative_locations WHERE code IN ('REG-GM', 'ZN-AA-SC')`);

  // Ensure all 14 current Ethiopian Regions & Chartered Cities have complete, deduplicated Zones and Woredas
  const validZoneIds: string[] = [];
  const validWoredaIds: string[] = [];
  for (const reg of ETHIOPIA_ADMIN_HIERARCHY) {
    let regId: string | undefined;
    const existingReg = await db.query<{ id: string }>(
      `SELECT id FROM administrative_locations WHERE level = 'REGION' AND (code = $1 OR LOWER(name_en) = LOWER($2)) LIMIT 1`,
      [reg.code, reg.nameEn],
    );
    if (existingReg.rowCount > 0) {
      regId = existingReg.rows[0].id;
    } else {
      const insReg = await db.query<{ id: string }>(
        `INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am, is_active)
         VALUES ('REGION', NULL, $1, $2, $3, $4, TRUE)
         RETURNING id`,
        [reg.code, reg.nameEn, reg.nameOm, reg.nameAm],
      );
      regId = insReg.rows[0]?.id;
    }
    if (!regId) continue;

    for (const zn of reg.zones) {
      let znId: string | undefined;
      const existingZn = await db.query<{ id: string }>(
        `SELECT id FROM administrative_locations WHERE level = 'ZONE' AND parent_id = $1 AND (code = $2 OR LOWER(name_en) = LOWER($3)) LIMIT 1`,
        [regId, zn.code, zn.nameEn],
      );
      if (existingZn.rowCount > 0) {
        znId = existingZn.rows[0].id;
        await db.query(
          `UPDATE administrative_locations SET is_active = TRUE, name_en = $2 WHERE id = $1`,
          [znId, zn.nameEn],
        );
      } else {
        const insZn = await db.query<{ id: string }>(
          `INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am, is_active)
           VALUES ('ZONE', $1, $2, $3, $3, $3, TRUE)
           RETURNING id`,
          [regId, zn.code, zn.nameEn],
        );
        znId = insZn.rows[0]?.id;
      }
      if (!znId) continue;
      validZoneIds.push(znId);

      for (let wi = 0; wi < zn.woredas.length; wi++) {
        const wName = zn.woredas[wi];
        const slug = wName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
        const wCode = `${zn.code}-W-${slug || wi + 1}`;
        if (wName.startsWith("Ada'a Berga")) {
          await db.query(
            `UPDATE administrative_locations SET name_en = $2, name_om = $2, name_am = $2
             WHERE level = 'WOREDA' AND parent_id = $1 AND LOWER(name_en) IN ('ada berga', 'adda berga')`,
            [znId, wName],
          );
        }
        const existingW = await db.query<{ id: string }>(
          `SELECT id FROM administrative_locations WHERE level = 'WOREDA' AND parent_id = $1 AND LOWER(name_en) = LOWER($2) ORDER BY created_at ASC LIMIT 1`,
          [znId, wName],
        );
        if (existingW.rowCount > 0) {
          const wId = existingW.rows[0].id;
          validWoredaIds.push(wId);
          await db.query(`UPDATE administrative_locations SET is_active = TRUE WHERE id = $1`, [wId]);
        } else {
          const insW = await db.query<{ id: string }>(
            `INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am, is_active)
             VALUES ('WOREDA', $1, $2, $3, $3, $3, TRUE)
             RETURNING id`,
            [znId, wCode, wName],
          );
          if (insW.rows[0]?.id) validWoredaIds.push(insW.rows[0].id);
        }
      }
    }
  }

  // Deactivate stale/duplicate zones and woredas not in the canonical 2026 hierarchy
  if (validZoneIds.length > 0) {
    await db.query(
      `UPDATE administrative_locations SET is_active = FALSE WHERE level = 'ZONE' AND NOT (id = ANY($1::uuid[]))`,
      [validZoneIds],
    );
  }
  if (validWoredaIds.length > 0) {
    await db.query(
      `UPDATE administrative_locations SET is_active = FALSE WHERE level = 'WOREDA' AND NOT (id = ANY($1::uuid[]))`,
      [validWoredaIds],
    );
  }

  // Ensure Admin and Cooperative accounts have initial in-app notifications (idempotent via dedupe_key)
  const adminRows = await db.query<{ id: string }>(
    `SELECT DISTINCT u.id
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE r.name IN ('ADMIN', 'SUPER_ADMIN') AND u.account_status = 'ACTIVE'`,
  );
  for (const adm of adminRows.rows) {
    await db.query(
      `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path, dedupe_key)
       VALUES
         ($1, 'SYSTEM_WELCOME', 'announcement.pilot_welcome.title', 'announcement.pilot_welcome.body', '{}'::jsonb, '/admin?section=overview', $2),
         ($1, 'VERIFICATION_SUBMITTED', 'notif.verification_submitted.title', 'notif.verification_submitted.body', '{"level":4}'::jsonb, '/admin?section=users', $3)
       ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [adm.id, `admin-welcome-${adm.id}`, `admin-verif-queue-${adm.id}`],
    );
  }

  const coopRows = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE email = 'coop@example.et' LIMIT 1`,
  );
  if (coopRows.rowCount > 0) {
    const coopId = coopRows.rows[0].id;
    await db.query(
      `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path, dedupe_key)
       VALUES ($1, 'SYSTEM_WELCOME', 'announcement.pilot_welcome.title', 'announcement.pilot_welcome.body', '{}'::jsonb, '/cooperative', $2)
       ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [coopId, `coop-welcome-${coopId}`],
    );
  }
}

if (require.main === module) {
  const db = new DbService();
  seedSyntheticData(db)
    .then((res) => {
      console.log(`[seed] ${res.seeded ? 'Synthetic pilot data inserted.' : 'Database already populated; skipped.'}`);
      return db.onModuleDestroy();
    })
    .catch((err) => {
      console.error('[seed] Failed:', err);
      process.exit(1);
    });
}
