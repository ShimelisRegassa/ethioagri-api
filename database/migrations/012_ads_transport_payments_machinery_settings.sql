-- Migration 012: Independent Transport/Delivery Payment & Deliverer Verification,
-- Machinery Maintenance, Multi-Stakeholder Asset Images, and Demo Sponsored Ads

ALTER TABLE machinery_equipment
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS maintenance_status TEXT NOT NULL DEFAULT 'OPERATIONAL',
  ADD COLUMN IF NOT EXISTS maintenance_notes TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_maintenance_date DATE;

ALTER TABLE transport_services
  ADD COLUMN IF NOT EXISTS image_url TEXT;

ALTER TABLE warehouses
  ADD COLUMN IF NOT EXISTS image_url TEXT;

ALTER TABLE delivery_arrangements
  ADD COLUMN IF NOT EXISTS transport_payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS transport_payment_method TEXT,
  ADD COLUMN IF NOT EXISTS transport_payment_ref TEXT,
  ADD COLUMN IF NOT EXISTS transport_receipt_url TEXT,
  ADD COLUMN IF NOT EXISTS transport_paid_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS transport_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS transport_verified_at TIMESTAMPTZ;

ALTER TABLE input_orders
  ADD COLUMN IF NOT EXISTS transport_payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS transport_payment_ref TEXT,
  ADD COLUMN IF NOT EXISTS transport_receipt_url TEXT,
  ADD COLUMN IF NOT EXISTS transport_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_evidence_url TEXT;

ALTER TABLE transport_bookings
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS payment_ref TEXT,
  ADD COLUMN IF NOT EXISTS receipt_url TEXT,
  ADD COLUMN IF NOT EXISTS payment_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_evidence_url TEXT;

ALTER TABLE machinery_bookings
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS payment_ref TEXT,
  ADD COLUMN IF NOT EXISTS receipt_url TEXT,
  ADD COLUMN IF NOT EXISTS payment_verified_by UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE storage_bookings
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS payment_ref TEXT,
  ADD COLUMN IF NOT EXISTS receipt_url TEXT,
  ADD COLUMN IF NOT EXISTS payment_verified_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Seed two initial Sponsored Advertisement showcase banners when none exist (clearly labeled Sponsored in UI)
INSERT INTO advertisements (
  submitted_by, title, description, category, advertiser_name, advertiser_contact,
  destination_url, banner_image_url, placement, status, start_at, expires_at, is_paid
)
SELECT
  (SELECT id FROM users ORDER BY created_at ASC LIMIT 1),
  'Certified Highland Seed & Drip Irrigation Packages',
  'Seasonal certified teff, wheat seed, and solar drip irrigation kits with regional agro-dealer pickup.',
  'SEEDS_FERTILIZERS',
  'Ethio Agro-Inputs & Irrigation Alliance',
  'support@ethioagri.example.et',
  '/services?tab=inputs',
  '/images/hero-irrigation-farmers.jpg',
  'HOMEPAGE_BANNER',
  'PUBLISHED',
  NOW() - INTERVAL '1 day',
  NOW() + INTERVAL '365 days',
  TRUE
WHERE EXISTS (SELECT 1 FROM users)
  AND NOT EXISTS (SELECT 1 FROM advertisements);

INSERT INTO advertisements (
  submitted_by, title, description, category, advertiser_name, advertiser_contact,
  destination_url, banner_image_url, placement, status, start_at, expires_at, is_paid
)
SELECT
  (SELECT id FROM users ORDER BY created_at ASC LIMIT 1),
  'Regional Cold-Chain, Grain Silo & Heavy Freight Logistics',
  'Book verified warehouse storage and scheduled crop transport across Oromia, Amhara, Sidama, and Addis Ababa.',
  'TRANSPORT',
  'National Agricultural Logistics Partners',
  'support@ethioagri.example.et',
  '/services?tab=transport',
  '/images/hero-coffee-harvest.jpg',
  'HOMEPAGE_BANNER',
  'PUBLISHED',
  NOW() - INTERVAL '1 day',
  NOW() + INTERVAL '365 days',
  TRUE
WHERE EXISTS (SELECT 1 FROM users)
  AND (SELECT COUNT(*) FROM advertisements) < 2;
