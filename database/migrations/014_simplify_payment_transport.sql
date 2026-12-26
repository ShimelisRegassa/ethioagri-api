-- 014_simplify_payment_transport.sql
-- Simplifies buyer-farmer and farmer-supplier payment account selection
-- and direct 3-choice transportation (including direct transport provider selection).

-- 1. Selected payout bank/Telebirr account per order
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS selected_bank_account_id UUID NULL REFERENCES bank_accounts(id) ON DELETE SET NULL;

ALTER TABLE input_orders
  ADD COLUMN IF NOT EXISTS selected_bank_account_id UUID NULL REFERENCES bank_accounts(id) ON DELETE SET NULL;

-- Expand orders.payment_status & input_orders.payment_status cleanly
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_status_check
  CHECK (payment_status IN ('UNPAID', 'PENDING', 'SUBMITTED', 'PAID', 'REFUNDED', 'FAILED', 'REJECTED'));

ALTER TABLE input_orders DROP CONSTRAINT IF EXISTS input_orders_payment_status_check;
ALTER TABLE input_orders ADD CONSTRAINT input_orders_payment_status_check
  CHECK (payment_status IN ('PENDING', 'SUBMITTED', 'PAID', 'REJECTED'));

-- 2. Direct transport provider selection on delivery_arrangements & input_orders
ALTER TABLE delivery_arrangements
  ADD COLUMN IF NOT EXISTS selected_transport_service_id UUID NULL REFERENCES transport_services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS selected_transport_provider_name VARCHAR(160) NULL,
  ADD COLUMN IF NOT EXISTS selected_transport_provider_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE input_orders
  ADD COLUMN IF NOT EXISTS transport_service_id UUID NULL REFERENCES transport_services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS transport_provider_name VARCHAR(160) NULL;

CREATE INDEX IF NOT EXISTS idx_orders_selected_bank ON orders(selected_bank_account_id);
CREATE INDEX IF NOT EXISTS idx_input_orders_selected_bank ON input_orders(selected_bank_account_id);
CREATE INDEX IF NOT EXISTS idx_delivery_arr_provider ON delivery_arrangements(selected_transport_provider_user_id);
