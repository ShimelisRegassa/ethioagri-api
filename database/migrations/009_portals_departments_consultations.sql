-- Restructured Stakeholder Portals, Department Scopes, Ongoing Consultations, Input Orders & Warehouse Inventory (009)

-- 1. Additional Departmental Admin Roles (expand roles_name_check safely)
ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_name_check;
ALTER TABLE roles
  ADD CONSTRAINT roles_name_check CHECK (name IN (
    'FARMER', 'BUYER', 'INPUT_SUPPLIER', 'SUPPLIER', 'COOPERATIVE_MANAGER',
    'TRANSPORT_PROVIDER', 'WAREHOUSE_PROVIDER', 'MACHINERY_PROVIDER',
    'CONSULTANT', 'EXPERT', 'AGRICULTURAL_COORDINATOR',
    'USER_ADMIN', 'CONSULTANT_ADMIN', 'MARKETPLACE_ADMIN', 'CONTENT_ADMIN',
    'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'HR_ADMIN', 'LOGISTICS_ADMIN', 'TECH_ADMIN',
    'ADMIN', 'SUPER_ADMIN'
  ));

INSERT INTO roles (name, description, is_system_role) VALUES
  ('HR_ADMIN', 'Human resources, recruitment vacancies, applications, and staff administration', TRUE),
  ('LOGISTICS_ADMIN', 'Agricultural logistics, transport coordination, and delivery dispute administration', TRUE),
  ('TECH_ADMIN', 'Technical operations, system health monitoring, and platform diagnostics', TRUE)
ON CONFLICT (name) DO NOTHING;

-- 2. Department Codes & Full Organizational Departments
ALTER TABLE departments ADD COLUMN IF NOT EXISTS code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_code ON departments (code);

UPDATE departments SET code = 'ADVISORY' WHERE name = 'Agricultural Advisory & Extension' AND code IS NULL;
UPDATE departments SET code = 'MARKETPLACE_OPS' WHERE name = 'Marketplace Operations' AND code IS NULL;
UPDATE departments SET code = 'TRUST_ADMIN' WHERE name = 'Platform Administration & Trust' AND code IS NULL;
UPDATE departments SET code = 'REGIONAL' WHERE name = 'Regional Coordination' AND code IS NULL;

INSERT INTO departments (organization_id, name, code, description)
SELECT o.id, d.name, d.code, d.description
FROM organizations o
CROSS JOIN (VALUES
  ('Human Resources & Recruitment', 'HR', 'Manages vacancies, candidate interviews, offers, appointments, transfers, and terminations'),
  ('Finance & Settlement', 'FINANCE', 'Manages payment proofs, invoices, refunds, and financial reconciliation'),
  ('Stakeholder Verification', 'VERIFICATION', 'Reviews identity and organizational verification requests across regions'),
  ('Logistics & Transport Coordination', 'LOGISTICS', 'Coordinates agricultural transport requests, bookings, and delivery evidence'),
  ('Complaints & Dispute Resolution', 'COMPLAINTS', 'Investigates platform complaints, appeals, and order delivery disputes'),
  ('Content & Marketplace Moderation', 'CONTENT_MODERATION', 'Moderates marketplace produce listings, images, knowledge guides, and market advisories'),
  ('Customer Support', 'SUPPORT', 'Handles user support tickets, helpdesk inquiries, and complaint triage'),
  ('Technical Operations', 'TECHNICAL', 'Monitors platform health, sessions, rate-limits, and technical operations'),
  ('Executive Governance', 'EXECUTIVE', 'Super administration, security oversight, RBAC governance, and dual approvals')
) AS d(name, code, description)
WHERE o.name = 'Ethiopian Digital Agriculture Operations'
ON CONFLICT DO NOTHING;

-- 3. Granular Role & Department Permissions
INSERT INTO permissions (permission_key, description, module) VALUES
  ('transport.manage_own', 'Manage own vehicles, offers, and delivery assignments', 'transport'),
  ('warehouse.manage_own', 'Manage own warehouse facilities, storage requests, and inventory lots', 'warehouse'),
  ('machinery.manage_own', 'Manage own machinery catalog and rental bookings', 'machinery'),
  ('cooperative.manage_own', 'Manage own cooperative members, bulk lots, and collective operations', 'cooperatives'),
  ('verification.review', 'Review stakeholder verification requests within assigned scope', 'verification'),
  ('consultant.verify', 'Review consultant qualifications and applications', 'consultants'),
  ('complaint.manage', 'Investigate and resolve platform complaints and appeals', 'complaints'),
  ('dispute.resolve', 'Resolve marketplace delivery and transaction disputes', 'disputes'),
  ('logistics.manage', 'Oversee agricultural transport requests and delivery coordination', 'logistics'),
  ('content.manage', 'Publish and moderate agricultural knowledge articles and announcements', 'content'),
  ('support.manage', 'Manage customer support inquiries and escalations', 'support'),
  ('technical.monitor', 'Monitor system telemetry, audit events, and platform diagnostics', 'technical'),
  ('regional.coordinate', 'Coordinate regional agricultural hubs and verification', 'regional')
ON CONFLICT (permission_key) DO NOTHING;

-- Tighten over-broad grants from earlier seeds on existing databases
DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE name = 'CONSULTANT_ADMIN')
  AND permission_id = (SELECT id FROM permissions WHERE permission_key = 'user.manage');

DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE name = 'SUPPORT_ADMIN')
  AND permission_id IN (SELECT id FROM permissions WHERE permission_key IN ('listing.moderate', 'user.manage'));

-- 4. Expand Upload Purposes & Complaint Target Types
ALTER TABLE file_attachments DROP CONSTRAINT IF EXISTS file_attachments_purpose_check;
ALTER TABLE file_attachments ADD CONSTRAINT file_attachments_purpose_check
  CHECK (purpose IN ('VERIFICATION_DOC', 'DELIVERY_EVIDENCE', 'LISTING_PHOTO', 'CV_DOCUMENT', 'CONSULTATION_ATTACHMENT', 'PAYMENT_RECEIPT', 'INPUT_IMAGE'));

ALTER TABLE complaints DROP CONSTRAINT IF EXISTS complaints_target_type_check;
ALTER TABLE complaints ADD CONSTRAINT complaints_target_type_check
  CHECK (target_type IN ('LISTING', 'USER', 'ORDER', 'PRICE', 'TRANSPORT', 'SUPPORT', 'TECHNICAL'));

-- 5. Ongoing Two-Way Consultations & Structured Recommendations
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS follow_up_date DATE;
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS consultation_channel TEXT NOT NULL DEFAULT 'PLATFORM_CHAT';
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS crop_or_livestock TEXT NOT NULL DEFAULT '';
ALTER TABLE consultations DROP CONSTRAINT IF EXISTS consultations_status_check;
ALTER TABLE consultations ADD CONSTRAINT consultations_status_check
  CHECK (status IN ('PENDING', 'SCHEDULED', 'IN_PROGRESS', 'RESPONDED', 'FOLLOW_UP', 'CLOSED'));

CREATE TABLE IF NOT EXISTS consultation_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_id UUID NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL DEFAULT 'FARMER',
  message_type TEXT NOT NULL DEFAULT 'MESSAGE' CHECK (message_type IN ('MESSAGE', 'RECOMMENDATION', 'FOLLOW_UP', 'EVIDENCE')),
  body TEXT NOT NULL,
  attachment_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_consultation_messages_consult ON consultation_messages (consultation_id, created_at ASC);

-- 6. Input Supplier Images & Direct Customer Input Orders
ALTER TABLE input_products ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE TABLE IF NOT EXISTS input_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  input_product_id UUID NOT NULL REFERENCES input_products(id) ON DELETE RESTRICT,
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  buyer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  quantity DECIMAL(12,2) NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(12,2) NOT NULL CHECK (unit_price > 0),
  total_amount DECIMAL(14,2) NOT NULL CHECK (total_amount > 0),
  delivery_location TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'CONFIRMED', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REJECTED')),
  payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (payment_status IN ('PENDING', 'SUBMITTED', 'PAID')),
  payment_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_input_orders_supplier ON input_orders (supplier_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_input_orders_buyer ON input_orders (buyer_user_id, created_at DESC);

-- 7. Warehouse Stored Inventory Lot Ledger
CREATE TABLE IF NOT EXISTS warehouse_inventory_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES storage_bookings(id) ON DELETE SET NULL,
  depositor_name TEXT NOT NULL,
  batch_code TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity_tons DECIMAL(10,2) NOT NULL CHECK (quantity_tons > 0),
  condition_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'STORED' CHECK (status IN ('STORED', 'INSPECTED', 'RELEASED')),
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_warehouse_lots_wh ON warehouse_inventory_lots (warehouse_id, checked_in_at DESC);
