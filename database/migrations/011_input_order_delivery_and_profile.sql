-- Migration 011: Separate input purchase payment from delivery arrangement & add user bio profile field

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';

ALTER TABLE input_orders
  ADD COLUMN IF NOT EXISTS receipt_url TEXT,
  ADD COLUMN IF NOT EXISTS delivery_arrangement_type TEXT NOT NULL DEFAULT 'SUPPLIER_ARRANGED',
  ADD COLUMN IF NOT EXISTS arranged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS transportation_payer TEXT NOT NULL DEFAULT 'BUYER_PAYS',
  ADD COLUMN IF NOT EXISTS transport_cost_etb DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'NOT_ARRANGED',
  ADD COLUMN IF NOT EXISTS pickup_location TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_vehicle_info TEXT NOT NULL DEFAULT '';
