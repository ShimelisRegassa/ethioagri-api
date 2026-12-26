-- EAP-MASTER-001: Username Login, 4-Level Verification Tiers & Phase 2 Agricultural Services

-- 1. Username & 4-Level Verification Tiers on users (Section 5.3 - 5.5)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS verification_level INT NOT NULL DEFAULT 1 CHECK (verification_level BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED' CHECK (
    verification_status IN ('NOT_SUBMITTED', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'EXPIRED', 'RESUBMISSION_REQUIRED')
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users (LOWER(username)) WHERE username IS NOT NULL;

ALTER TABLE verification_requests DROP CONSTRAINT IF EXISTS verification_requests_status_check;
ALTER TABLE verification_requests
  ADD COLUMN IF NOT EXISTS target_level INT NOT NULL DEFAULT 3 CHECK (target_level BETWEEN 2 AND 4),
  ADD COLUMN IF NOT EXISTS document_ref TEXT NOT NULL DEFAULT '';
ALTER TABLE verification_requests
  ADD CONSTRAINT verification_requests_status_check
  CHECK (status IN ('NOT_SUBMITTED', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'EXPIRED', 'RESUBMISSION_REQUIRED', 'PENDING', 'VERIFIED', 'NOT_REQUIRED', 'MORE_INFORMATION_REQUIRED'));

-- 2. Livestock Management (Section 7.4)
CREATE TABLE IF NOT EXISTS livestock_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id UUID NOT NULL REFERENCES farmer_profiles(id) ON DELETE CASCADE,
  animal_type TEXT NOT NULL CHECK (animal_type IN ('CATTLE', 'SHEEP', 'GOAT', 'POULTRY', 'BEEHIVES', 'EQUINE', 'OTHER')),
  breed TEXT NOT NULL DEFAULT '',
  head_count INT NOT NULL CHECK (head_count > 0),
  health_status TEXT NOT NULL DEFAULT 'HEALTHY' CHECK (health_status IN ('HEALTHY', 'NEEDS_CARE', 'VACCINATED', 'UNDER_TREATMENT')),
  last_vaccination_date DATE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_livestock_farmer ON livestock_records (farmer_id);

-- 3. Machinery & Equipment Rental (Section 11)
CREATE TABLE IF NOT EXISTS machinery_equipment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  equipment_name TEXT NOT NULL,
  equipment_type TEXT NOT NULL CHECK (equipment_type IN ('TRACTOR', 'HARVESTER', 'THRESHER', 'PUMP', 'SPRAYER', 'PLANTER', 'PLOUGH')),
  specifications TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  daily_rate_etb DECIMAL(12,2) NOT NULL CHECK (daily_rate_etb > 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS machinery_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id UUID NOT NULL REFERENCES machinery_equipment(id) ON DELETE CASCADE,
  requester_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  days_count INT NOT NULL CHECK (days_count > 0),
  location TEXT NOT NULL,
  total_estimated_etb DECIMAL(12,2) NOT NULL CHECK (total_estimated_etb > 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Transport & Agricultural Logistics (Section 12)
CREATE TABLE IF NOT EXISTS transport_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_title TEXT NOT NULL,
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('PICKUP', 'MEDIUM_TRUCK', 'HEAVY_TRUCK', 'REFRIGERATED', 'THREE_WHEELER')),
  capacity_quintals DECIMAL(10,2) NOT NULL CHECK (capacity_quintals > 0),
  service_region TEXT NOT NULL,
  base_rate_etb DECIMAL(12,2) NOT NULL CHECK (base_rate_etb > 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transport_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES transport_services(id) ON DELETE CASCADE,
  requester_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pickup_location TEXT NOT NULL,
  destination_location TEXT NOT NULL,
  cargo_description TEXT NOT NULL,
  cargo_quintals DECIMAL(10,2) NOT NULL CHECK (cargo_quintals > 0),
  requested_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'CONFIRMED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Warehouse & Storage Management (Section 13)
CREATE TABLE IF NOT EXISTS warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  facility_name TEXT NOT NULL,
  location TEXT NOT NULL,
  total_capacity_tons DECIMAL(10,2) NOT NULL CHECK (total_capacity_tons > 0),
  available_capacity_tons DECIMAL(10,2) NOT NULL CHECK (available_capacity_tons >= 0),
  supported_products TEXT NOT NULL DEFAULT 'Cereals, Pulses, Oilseeds',
  fee_per_ton_month_etb DECIMAL(12,2) NOT NULL CHECK (fee_per_ton_month_etb > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS storage_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  requester_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  quantity_tons DECIMAL(10,2) NOT NULL CHECK (quantity_tons > 0),
  months_count INT NOT NULL CHECK (months_count > 0),
  estimated_fee_etb DECIMAL(12,2) NOT NULL CHECK (estimated_fee_etb > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'STORED', 'RELEASED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Agricultural Knowledge & Education Center (Section 16)
CREATE TABLE IF NOT EXISTS knowledge_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('CROP_GUIDE', 'SOIL_FERTILIZER', 'PEST_DISEASE', 'IRRIGATION', 'LIVESTOCK', 'POST_HARVEST', 'AGRIBUSINESS')),
  crop_code TEXT,
  title_en TEXT NOT NULL,
  title_om TEXT NOT NULL DEFAULT '',
  title_am TEXT NOT NULL DEFAULT '',
  summary_en TEXT NOT NULL,
  summary_om TEXT NOT NULL DEFAULT '',
  summary_am TEXT NOT NULL DEFAULT '',
  body_en TEXT NOT NULL,
  body_om TEXT NOT NULL DEFAULT '',
  body_am TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'Ethiopian Agricultural Extension Guidelines',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
