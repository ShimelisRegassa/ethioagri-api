-- Cooperative member rosters & bulk produce aggregation (007)
CREATE TABLE IF NOT EXISTS cooperative_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cooperative_id UUID NOT NULL REFERENCES cooperative_profiles(id) ON DELETE CASCADE,
  member_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  member_name TEXT NOT NULL,
  phone_number TEXT NOT NULL DEFAULT '',
  woreda TEXT NOT NULL DEFAULT '',
  farm_size_hectares NUMERIC(8, 2) NOT NULL DEFAULT 1.00,
  primary_crop TEXT NOT NULL DEFAULT 'TEFF',
  membership_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (membership_status IN ('ACTIVE', 'PENDING', 'SUSPENDED')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coop_members_coop ON cooperative_members (cooperative_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS cooperative_aggregations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cooperative_id UUID NOT NULL REFERENCES cooperative_profiles(id) ON DELETE CASCADE,
  crop_code TEXT NOT NULL,
  total_quintals NUMERIC(10, 2) NOT NULL CHECK (total_quintals > 0),
  target_price_etb NUMERIC(12, 2) NOT NULL CHECK (target_price_etb > 0),
  collection_location TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'READY_FOR_BULK_SALE' CHECK (status IN ('COLLECTING', 'READY_FOR_BULK_SALE', 'SOLD', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coop_agg_coop ON cooperative_aggregations (cooperative_id, created_at DESC);
