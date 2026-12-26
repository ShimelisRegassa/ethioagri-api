-- 015_transport_route_prices_and_delivery.sql
-- Adds published fixed route prices (Method A), unregistered route quotation fields (Method B),
-- vehicle capacity & handling notes, and supplier/cooperative delivery option fields.

CREATE TABLE IF NOT EXISTS transport_route_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transport_service_id UUID NOT NULL REFERENCES transport_services(id) ON DELETE CASCADE,
  provider_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pickup_area VARCHAR(160) NOT NULL,
  destination_area VARCHAR(160) NOT NULL,
  vehicle_type VARCHAR(60) NOT NULL,
  capacity_quintals NUMERIC(12,2) NOT NULL CHECK (capacity_quintals > 0),
  price_etb NUMERIC(12,2) NOT NULL CHECK (price_etb > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_route_prices_provider ON transport_route_prices(provider_user_id);
CREATE INDEX IF NOT EXISTS idx_route_prices_active_areas ON transport_route_prices(is_active, pickup_area, destination_area);

ALTER TABLE delivery_arrangements
  ADD COLUMN IF NOT EXISTS handling_notes TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cargo_weight_quintals NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS published_route_price_id UUID NULL REFERENCES transport_route_prices(id) ON DELETE SET NULL;

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS offers_delivery BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS offers_pickup BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS default_delivery_fee_etb NUMERIC(12,2) NOT NULL DEFAULT 0;

-- Seed initial published route prices for existing seeded transport services if table is empty
INSERT INTO transport_route_prices (
  transport_service_id, provider_user_id, pickup_area, destination_area, vehicle_type, capacity_quintals, price_etb, is_active
)
SELECT ts.id, ts.provider_user_id, 'Adama', 'Addis Ababa', ts.vehicle_type, ts.capacity_quintals, ts.base_rate_etb, TRUE
FROM transport_services ts
WHERE NOT EXISTS (SELECT 1 FROM transport_route_prices)
LIMIT 1;
