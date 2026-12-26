-- Migration 017: Centralized Audit Log Metadata, Stakeholder CRUD, Machinery Condition/Maintenance/Returns, Safe Archiving & Consultation Payments

-- 1. Centralized Audit Log Enhancements
ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS actor_role VARCHAR(60),
  ADD COLUMN IF NOT EXISTS module VARCHAR(60) NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN IF NOT EXISTS previous_values JSONB,
  ADD COLUMN IF NOT EXISTS updated_values JSONB,
  ADD COLUMN IF NOT EXISTS result VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
  ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_audit_logs_module_created ON audit_logs (module, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_role_created ON audit_logs (actor_role, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_result_created ON audit_logs (result, created_at DESC);

-- 2. Machinery Condition, Archiving, Maintenance Logs & Rental Return Status
ALTER TABLE machinery_equipment
  ADD COLUMN IF NOT EXISTS condition VARCHAR(20) NOT NULL DEFAULT 'GOOD',
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS machinery_maintenance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id UUID NOT NULL REFERENCES machinery_equipment(id) ON DELETE CASCADE,
  recorded_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  maintenance_type VARCHAR(40) NOT NULL DEFAULT 'ROUTINE',
  notes TEXT NOT NULL DEFAULT '',
  cost_etb NUMERIC(12,2) NOT NULL DEFAULT 0,
  logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_machinery_maint_equip ON machinery_maintenance_logs (equipment_id, logged_at DESC);

ALTER TABLE machinery_bookings DROP CONSTRAINT IF EXISTS machinery_bookings_status_check;
ALTER TABLE machinery_bookings
  ADD CONSTRAINT machinery_bookings_status_check
  CHECK (status IN ('PENDING', 'REQUESTED', 'QUOTED', 'CONFIRMED', 'APPROVED', 'IN_PROGRESS', 'RETURNED', 'COMPLETED', 'CANCELLED', 'REJECTED'));

-- 3. Safe Archiving for Warehouses & Transport Services (preserves completed booking history)
ALTER TABLE warehouses
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE transport_services
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Consultation Availability & Fee Payment Support
ALTER TABLE experts
  ADD COLUMN IF NOT EXISTS is_available BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS availability_schedule VARCHAR(200) NOT NULL DEFAULT 'Mon-Sat 08:00-17:00',
  ADD COLUMN IF NOT EXISTS consultation_fee_etb NUMERIC(12,2) NOT NULL DEFAULT 0;

ALTER TABLE consultations
  ADD COLUMN IF NOT EXISTS fee_etb NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS payment_ref VARCHAR(120),
  ADD COLUMN IF NOT EXISTS receipt_url VARCHAR(400);
