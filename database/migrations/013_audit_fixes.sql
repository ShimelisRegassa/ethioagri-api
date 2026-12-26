-- Migration 013: Comprehensive Audit Fixes — Attachments, Notifications, Bank Accounts (No Branch),
-- Verification Appeals, Machinery Services vs Rental, Cooperative Constraints & Dependent Locations

-- 1. Fix file_attachments purpose CHECK constraint to support MACHINERY_IMAGE, VEHICLE_IMAGE, WAREHOUSE_IMAGE
ALTER TABLE file_attachments DROP CONSTRAINT IF EXISTS file_attachments_purpose_check;
ALTER TABLE file_attachments ADD CONSTRAINT file_attachments_purpose_check
  CHECK (purpose IN (
    'VERIFICATION_DOC', 'DELIVERY_EVIDENCE', 'LISTING_PHOTO', 'CV_DOCUMENT',
    'CONSULTATION_ATTACHMENT', 'PAYMENT_RECEIPT', 'INPUT_IMAGE',
    'PROFILE_AVATAR', 'CAROUSEL_IMAGE', 'AD_BANNER', 'APPLICATION_DOC',
    'QA_ATTACHMENT', 'COMPLAINT_EVIDENCE', 'CONTENT_IMAGE',
    'MACHINERY_IMAGE', 'VEHICLE_IMAGE', 'WAREHOUSE_IMAGE'
  ));

-- 2. Notification deduplication & unread query optimization
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_user_dedupe
  ON notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications (user_id, is_read, created_at DESC);

-- 3. Verification statuses & appeals alignment
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_verification_status_check;
ALTER TABLE users ADD CONSTRAINT users_verification_status_check
  CHECK (verification_status IN (
    'NOT_SUBMITTED', 'PENDING', 'SUBMITTED', 'UNDER_REVIEW',
    'ADDITIONAL_INFORMATION_REQUIRED', 'APPROVED', 'REJECTED',
    'SUSPENDED', 'EXPIRED', 'RESUBMISSION_REQUIRED', 'APPEALED'
  ));

ALTER TABLE verification_requests DROP CONSTRAINT IF EXISTS verification_requests_status_check;
ALTER TABLE verification_requests
  ADD COLUMN IF NOT EXISTS appeal_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS appealed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS appeal_decision_note TEXT NOT NULL DEFAULT '';
ALTER TABLE verification_requests ADD CONSTRAINT verification_requests_status_check
  CHECK (status IN (
    'NOT_SUBMITTED', 'PENDING', 'SUBMITTED', 'UNDER_REVIEW',
    'ADDITIONAL_INFORMATION_REQUIRED', 'MORE_INFORMATION_REQUIRED',
    'APPROVED', 'VERIFIED', 'REJECTED', 'SUSPENDED',
    'EXPIRED', 'RESUBMISSION_REQUIRED', 'NOT_REQUIRED', 'APPEALED'
  ));

-- 4. Bank & Payment Accounts: remove bank branch field (Part G #22) and add is_active flag
ALTER TABLE bank_accounts
  DROP COLUMN IF EXISTS branch_name,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

-- 5. Machinery Services vs Rental Separation & CONFIRMED status fix
ALTER TABLE machinery_equipment
  ADD COLUMN IF NOT EXISTS service_mode TEXT NOT NULL DEFAULT 'RENTAL',
  ADD COLUMN IF NOT EXISTS service_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pricing_unit TEXT NOT NULL DEFAULT 'PER_DAY',
  ADD COLUMN IF NOT EXISTS operator_included BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS fuel_responsibility TEXT NOT NULL DEFAULT 'PROVIDER',
  ADD COLUMN IF NOT EXISTS service_areas TEXT NOT NULL DEFAULT '';
ALTER TABLE machinery_equipment DROP CONSTRAINT IF EXISTS machinery_equipment_service_mode_check;
ALTER TABLE machinery_equipment ADD CONSTRAINT machinery_equipment_service_mode_check
  CHECK (service_mode IN ('RENTAL', 'SERVICE', 'BOTH'));
ALTER TABLE machinery_equipment DROP CONSTRAINT IF EXISTS machinery_equipment_pricing_unit_check;
ALTER TABLE machinery_equipment ADD CONSTRAINT machinery_equipment_pricing_unit_check
  CHECK (pricing_unit IN ('PER_DAY', 'PER_HOUR', 'PER_HECTARE', 'PER_QUINTAL', 'QUOTATION'));

ALTER TABLE machinery_bookings
  ADD COLUMN IF NOT EXISTS booking_mode TEXT NOT NULL DEFAULT 'RENTAL',
  ADD COLUMN IF NOT EXISTS land_size_hectares DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS quoted_amount_etb DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS quote_notes TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS operator_requested BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE machinery_bookings DROP CONSTRAINT IF EXISTS machinery_bookings_booking_mode_check;
ALTER TABLE machinery_bookings ADD CONSTRAINT machinery_bookings_booking_mode_check
  CHECK (booking_mode IN ('RENTAL', 'SERVICE'));
ALTER TABLE machinery_bookings DROP CONSTRAINT IF EXISTS machinery_bookings_status_check;
ALTER TABLE machinery_bookings ADD CONSTRAINT machinery_bookings_status_check
  CHECK (status IN ('PENDING', 'QUOTED', 'CONFIRMED', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED'));
ALTER TABLE machinery_bookings DROP CONSTRAINT IF EXISTS machinery_bookings_total_estimated_etb_check;
ALTER TABLE machinery_bookings ADD CONSTRAINT machinery_bookings_total_estimated_etb_check
  CHECK (total_estimated_etb >= 0);

-- 6. Cooperative member & aggregation status CHECK alignment
ALTER TABLE cooperative_members DROP CONSTRAINT IF EXISTS cooperative_members_membership_status_check;
ALTER TABLE cooperative_members ADD CONSTRAINT cooperative_members_membership_status_check
  CHECK (membership_status IN ('ACTIVE', 'PENDING', 'SUSPENDED', 'INACTIVE'));

ALTER TABLE cooperative_aggregations DROP CONSTRAINT IF EXISTS cooperative_aggregations_status_check;
ALTER TABLE cooperative_aggregations ADD CONSTRAINT cooperative_aggregations_status_check
  CHECK (status IN ('COLLECTING', 'READY_FOR_BULK_SALE', 'SOLD', 'CANCELLED', 'CLOSED'));

-- 7. Prevent duplicate orders from same accepted offer
ALTER TABLE offers
  ADD COLUMN IF NOT EXISTS consumed_order_id UUID REFERENCES orders(id) ON DELETE SET NULL;

-- 8. Consultations request-level attachment persistence
ALTER TABLE consultations
  ADD COLUMN IF NOT EXISTS attachment_url TEXT;

-- 9. Dependent Ethiopian Administrative Locations (Zones, Woredas, and Kebeles)
-- Oromia Zones
INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-OR-Z-ESH', 'East Shewa', 'Shawaa Bahaa', 'ምስራቅ ሸዋ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-OR'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-OR-Z-WSH', 'West Shewa', 'Shawaa Lixaa', 'ምዕራብ ሸዋ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-OR'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-OR-Z-ARS', 'Arsi', 'Arsii', 'አርሲ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-OR'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-OR-Z-JIM', 'Jimma', 'Jimmaa', 'ጅማ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-OR'
ON CONFLICT (level, code) DO NOTHING;

-- Amhara Zones
INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-AM-Z-WGJ', 'West Gojjam', 'Gojjaam Lixaa', 'ምዕራብ ጎጃም'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-AM'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-AM-Z-NSH', 'North Shewa', 'Shawaa Kaabaa', 'ሰሜን ሸዋ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-AM'
ON CONFLICT (level, code) DO NOTHING;

-- Sidama Zones
INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-SI-Z-CTL', 'Central Sidama', 'Sidaamaa Giddugaleessaa', 'ማዕከላዊ ሲዳማ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-SI'
ON CONFLICT (level, code) DO NOTHING;

-- Addis Ababa Sub-Cities as Zones
INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-AA-Z-BOL', 'Bole Sub-City', 'Kutaa Magaalaa Boolee', 'ቦሌ ክፍለ ከተማ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-AA'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'ZONE', id, 'ET-AA-Z-AKK', 'Akaki Kality Sub-City', 'Kutaa Magaalaa Aqaqii Qaallittii', 'አቃቂ ቃሊቲ ክፍለ ከተማ'
FROM administrative_locations WHERE level = 'REGION' AND code = 'ET-AA'
ON CONFLICT (level, code) DO NOTHING;

-- Woredas under East Shewa, Arsi, West Shewa, Jimma, West Gojjam, North Shewa, Central Sidama, Bole
INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-OR-W-ADA', 'Adaa', 'Ada''aa', 'አዳአ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-OR-Z-ESH'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-OR-W-LUM', 'Lume', 'Luume', 'ሉሜ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-OR-Z-ESH'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-OR-W-DUG', 'Dugda', 'Dugdaa', 'ዱግዳ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-OR-Z-ESH'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-OR-W-TIY', 'Tiyo', 'Xiyoo', 'ጢዮ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-OR-Z-ARS'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-OR-W-AMB', 'Ambo Zuria', 'Aanaa Amboo', 'አምቦ ዙሪያ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-OR-Z-WSH'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-OR-W-GOM', 'Gomma', 'Gommaa', 'ጎማ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-OR-Z-JIM'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-AM-W-BDZ', 'Bahir Dar Zuria', 'Baahir Daar Zuriyaa', 'ባህር ዳር ዙሪያ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-AM-Z-WGJ'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-AM-W-BAS', 'Basona Werana', 'Baasonaa Waraanaa', 'ባሶና ወራና'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-AM-Z-NSH'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-SI-W-HAW', 'Hawassa Zuria', 'Hawaasaa Zuriyaa', 'ሀዋሳ ዙሪያ'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-SI-Z-CTL'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'WOREDA', id, 'ET-AA-W-B03', 'Bole Woreda 03', 'Aanaa 03 Boolee', 'ቦሌ ወረዳ 03'
FROM administrative_locations WHERE level = 'ZONE' AND code = 'ET-AA-Z-BOL'
ON CONFLICT (level, code) DO NOTHING;

-- Sample Kebeles under Adaa, Lume, Tiyo, Gomma, Bahir Dar Zuria, Hawassa Zuria
INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-OR-K-UDD', 'Ude Denkaka', 'Udee Dankaakaa', 'ኡዴ ደንካካ'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-OR-W-ADA'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-OR-K-KJK', 'Kajima Kebele', 'Qajimaa', 'ቀጂማ ቀበሌ'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-OR-W-ADA'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-OR-K-MOJ', 'Mojo Rural 01', 'Moojoo Baadiyyaa 01', 'ሞጆ ገጠር 01'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-OR-W-LUM'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-OR-K-KAT', 'Katar Genet', 'Qaxar Gannat', 'ቀጠር ገነት'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-OR-W-TIY'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-OR-K-AGG', 'Aggaro Coffee Cooperative Kebele', 'Aggaaroo Buna 01', 'አጋሮ ቡና 01'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-OR-W-GOM'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-AM-K-ZEG', 'Zegie Peninsula', 'Zegee', 'ዘጌ'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-AM-W-BDZ'
ON CONFLICT (level, code) DO NOTHING;

INSERT INTO administrative_locations (level, parent_id, code, name_en, name_om, name_am)
SELECT 'KEBELE', id, 'ET-SI-K-SHM', 'Shamena Kebele', 'Shaamanaa', 'ሻመና ቀበሌ'
FROM administrative_locations WHERE level = 'WOREDA' AND code = 'ET-SI-W-HAW'
ON CONFLICT (level, code) DO NOTHING;
