-- AUTH-RBAC-001 Roles, Permissions, Role-Permissions, Organization & Departments Seed

INSERT INTO roles (name, description, is_system_role) VALUES
  ('INPUT_SUPPLIER', 'Commercial agricultural input supplier selling seeds, fertilizer, and tools', TRUE),
  ('WAREHOUSE_PROVIDER', 'Agricultural storage and warehouse service provider', TRUE),
  ('CONSULTANT', 'Appointed or formally engaged agricultural consultant', TRUE),
  ('AGRICULTURAL_COORDINATOR', 'Regional or sector agricultural operations coordinator', TRUE),
  ('USER_ADMIN', 'User account and verification administrator', TRUE),
  ('CONSULTANT_ADMIN', 'Consultant recruitment and credential administrator', TRUE),
  ('MARKETPLACE_ADMIN', 'Marketplace listings, categories, and complaints administrator', TRUE),
  ('CONTENT_ADMIN', 'Agricultural advisory and educational content administrator', TRUE),
  ('FINANCE_ADMIN', 'Financial records and reconciliation administrator', TRUE),
  ('SUPPORT_ADMIN', 'Customer support and escalation administrator', TRUE),
  ('SUPER_ADMIN', 'Highest platform-level governing administrator', TRUE)
ON CONFLICT (name) DO NOTHING;

INSERT INTO permissions (permission_key, description, module) VALUES
  ('farm.view_own', 'View own farms and crops', 'farms'),
  ('farm.create', 'Create farm records', 'farms'),
  ('farm.update_own', 'Update or archive own farms', 'farms'),
  ('crop.manage_own', 'Record crops and farm expenses', 'farms'),
  ('listing.create', 'Create and manage own produce listings', 'marketplace'),
  ('listing.view', 'View active produce listings', 'marketplace'),
  ('marketplace.search', 'Search and filter marketplace listings', 'marketplace'),
  ('offer.create', 'Submit buyer offers on active listings', 'marketplace'),
  ('offer.respond_own', 'Respond to offers on own listings', 'marketplace'),
  ('order.create', 'Create purchase orders', 'orders'),
  ('order.view_own', 'View own purchase or sale orders', 'orders'),
  ('consultation.request', 'Request agricultural expert consultations', 'consultations'),
  ('consultation.view_assigned', 'View assigned farmer consultations', 'consultations'),
  ('consultation.respond', 'Respond to assigned farmer consultations', 'consultations'),
  ('advice.create', 'Create agricultural advice and guidance', 'consultations'),
  ('input.manage_own', 'Publish and manage own agricultural input catalog', 'inputs'),
  ('vacancy.manage', 'Create, update, and publish recruitment vacancies', 'recruitment'),
  ('application.review', 'Review job applications, interviews, and offers', 'recruitment'),
  ('staff.appoint', 'Appoint selected candidates and link/create staff accounts', 'staff'),
  ('staff.manage', 'View, transfer, suspend, or terminate staff appointments', 'staff'),
  ('user.manage', 'Verify, suspend, and activate public user accounts', 'users'),
  ('listing.moderate', 'Moderate marketplace listings and resolve complaints', 'marketplace_admin'),
  ('admin.assign_role', 'Assign or revoke roles on user accounts', 'rbac'),
  ('admin.manage_permissions', 'Grant or revoke individual user permissions', 'rbac'),
  ('audit.view_all', 'View immutable platform audit and permission logs', 'audit'),
  ('platform.settings.manage', 'Publish announcements and manage platform settings', 'admin'),
  ('finance.view', 'View order payment records and reconciliation ledger', 'finance'),
  ('regional.coordinate', 'Coordinate regional agricultural hubs and verification', 'regional'),
  ('cms.manage', 'Manage homepage carousel slides, announcements, events, and featured sections', 'cms'),
  ('ads.manage', 'Review, approve, reject, and publish sponsored advertisements', 'ads'),
  ('reports.view', 'View and export department and platform reports', 'reports'),
  ('qa.answer', 'Publish expert answers to public agricultural questions', 'qa'),
  ('feedback.manage', 'Review and respond to stakeholder feedback entries', 'feedback'),
  ('refund.manage', 'Review, approve, and process payment refund requests', 'finance'),
  ('queue.view', 'Access unified Platform Officer operational work queue', 'staff')
ON CONFLICT (permission_key) DO NOTHING;

-- Map permissions to roles
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE (r.name = 'FARMER' AND p.permission_key IN ('farm.view_own','farm.create','farm.update_own','crop.manage_own','listing.create','listing.view','marketplace.search','offer.respond_own','order.view_own','consultation.request'))
   OR (r.name = 'BUYER' AND p.permission_key IN ('marketplace.search','listing.view','offer.create','order.create','order.view_own'))
   OR (r.name IN ('INPUT_SUPPLIER','SUPPLIER') AND p.permission_key IN ('input.manage_own','listing.view','marketplace.search'))
   OR (r.name = 'COOPERATIVE_MANAGER' AND p.permission_key IN ('farm.view_own','cooperative.manage_own','listing.create','listing.view','marketplace.search','offer.create','order.create','order.view_own'))
   OR (r.name = 'TRANSPORT_PROVIDER' AND p.permission_key IN ('transport.manage_own','listing.view'))
   OR (r.name = 'WAREHOUSE_PROVIDER' AND p.permission_key IN ('warehouse.manage_own','listing.view'))
   OR (r.name = 'MACHINERY_PROVIDER' AND p.permission_key IN ('machinery.manage_own','listing.view'))
   OR (r.name IN ('CONSULTANT','EXPERT') AND p.permission_key IN ('consultation.view_assigned','consultation.respond','advice.create','qa.answer','listing.view'))
   OR (r.name = 'USER_ADMIN' AND p.permission_key IN ('user.manage','verification.review','audit.view_all','reports.view','queue.view'))
   OR (r.name = 'CONSULTANT_ADMIN' AND p.permission_key IN ('vacancy.manage','application.review','staff.appoint','staff.manage','consultant.verify','verification.review','reports.view','queue.view'))
   OR (r.name = 'HR_ADMIN' AND p.permission_key IN ('vacancy.manage','application.review','staff.appoint','staff.manage','reports.view','queue.view'))
   OR (r.name = 'MARKETPLACE_ADMIN' AND p.permission_key IN ('listing.moderate','listing.view','marketplace.search','complaint.manage','ads.manage','reports.view','queue.view'))
   OR (r.name = 'CONTENT_ADMIN' AND p.permission_key IN ('content.manage','advice.create','listing.view','cms.manage','ads.manage','reports.view','queue.view'))
   OR (r.name = 'SUPPORT_ADMIN' AND p.permission_key IN ('support.manage','complaint.manage','dispute.resolve','feedback.manage','reports.view','queue.view'))
   OR (r.name = 'LOGISTICS_ADMIN' AND p.permission_key IN ('logistics.manage','dispute.resolve','reports.view','queue.view'))
   OR (r.name = 'TECH_ADMIN' AND p.permission_key IN ('technical.monitor','audit.view_all','platform.settings.manage','reports.view','queue.view'))
   OR (r.name = 'AGRICULTURAL_COORDINATOR' AND p.permission_key IN ('regional.coordinate','verification.review','advice.create','listing.view','reports.view','queue.view'))
   OR (r.name = 'FINANCE_ADMIN' AND p.permission_key IN ('finance.view','finance.reconcile','refund.manage','order.view_own','reports.view','queue.view'))
   OR (r.name IN ('SUPER_ADMIN','ADMIN'))
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Default Platform Organization & Departments
INSERT INTO organizations (name, organization_type, registration_number, address, contact_information)
VALUES ('Ethiopian Digital Agriculture Operations', 'GOVERNING_PLATFORM', 'ETH-AGRI-ORG-001', 'Addis Ababa, Ethiopia', 'support@ethioagri.example.et')
ON CONFLICT (name) DO NOTHING;

INSERT INTO departments (organization_id, name, description)
SELECT o.id, d.name, d.description
FROM organizations o
CROSS JOIN (VALUES
  ('Agricultural Advisory & Extension', 'Manages agricultural consultants, agronomy guidance, and disease escalation'),
  ('Marketplace Operations', 'Oversees produce listings, quality compliance, and market transparency'),
  ('Platform Administration & Trust', 'Manages user verification, recruitment, staff appointments, and audit compliance'),
  ('Regional Coordination', 'Coordinates regional agricultural hubs across Ethiopia')
) AS d(name, description)
WHERE o.name = 'Ethiopian Digital Agriculture Operations'
ON CONFLICT (organization_id, name) DO NOTHING;
