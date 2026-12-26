-- 016_complaints_and_split_fulfillment.sql
-- Adds 4-digit buyer delivery OTP, structured hub/distance/landmark location fields,
-- farmer handover timestamp, pickup/delivery photo columns, and transporter vehicle/window fields.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_otp_code VARCHAR(4) NULL;

UPDATE orders
SET delivery_otp_code = LPAD((FLOOR(RANDOM() * 9000) + 1000)::int::text, 4, '0')
WHERE delivery_otp_code IS NULL;

ALTER TABLE delivery_arrangements
  ADD COLUMN IF NOT EXISTS pickup_town VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pickup_road_distance VARCHAR(60) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pickup_landmark VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pickup_map_url VARCHAR(400) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dropoff_town VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dropoff_road_distance VARCHAR(60) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dropoff_landmark VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dropoff_map_url VARCHAR(400) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS farmer_handover_confirmed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS pickup_photo_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS delivery_photo_url TEXT NULL;

ALTER TABLE transport_offers
  ADD COLUMN IF NOT EXISTS vehicle_id UUID NULL REFERENCES transport_services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pickup_window VARCHAR(120) NOT NULL DEFAULT '';

ALTER TABLE feedback_entries DROP CONSTRAINT IF EXISTS feedback_entries_category_check;
ALTER TABLE feedback_entries ADD CONSTRAINT feedback_entries_category_check
  CHECK (category IN ('PLATFORM', 'SERVICE', 'UX', 'MARKETPLACE', 'CONSULTATION', 'LOGISTICS', 'OTHER'));
