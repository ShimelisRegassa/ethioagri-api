-- AUTH-RBAC-001: Account Lifecycle, Recruitment, Role Assignment & Access Control Schema

-- 1. Extend users & user_roles & roles
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mfa_code_hash TEXT,
  ADD COLUMN IF NOT EXISTS active_role TEXT;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_status_check;
ALTER TABLE users
  ADD CONSTRAINT users_account_status_check
  CHECK (account_status IN ('PENDING', 'PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'LOCKED', 'CLOSED'));

ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_name_check;
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS is_system_role BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE roles
  ADD CONSTRAINT roles_name_check CHECK (name IN (
    'FARMER', 'BUYER', 'INPUT_SUPPLIER', 'SUPPLIER', 'COOPERATIVE_MANAGER',
    'TRANSPORT_PROVIDER', 'WAREHOUSE_PROVIDER', 'MACHINERY_PROVIDER',
    'CONSULTANT', 'EXPERT', 'AGRICULTURAL_COORDINATOR',
    'USER_ADMIN', 'CONSULTANT_ADMIN', 'MARKETPLACE_ADMIN', 'CONTENT_ADMIN',
    'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'ADMIN', 'SUPER_ADMIN'
  ));

ALTER TABLE user_roles
  ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revocation_reason TEXT;

-- 2. Granular Permissions (Section 15.1)
CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  permission_key TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  module TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  UNIQUE (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  granted_by UUID REFERENCES users(id),
  expires_at TIMESTAMPTZ,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, permission_id)
);

-- 3. Public Profile Extensions (Section 15.2)
CREATE TABLE IF NOT EXISTS buyer_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  buyer_category TEXT NOT NULL DEFAULT 'INDIVIDUAL' CHECK (buyer_category IN (
    'INDIVIDUAL', 'RETAILER', 'WHOLESALER', 'PROCESSOR', 'GRAIN_TRADER', 'EXPORTER', 'INSTITUTIONAL', 'COOPERATIVE'
  )),
  business_name TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cooperative_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  cooperative_name TEXT NOT NULL,
  registration_number TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  representative_name TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transport_provider_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  vehicle_types TEXT NOT NULL DEFAULT '',
  service_regions TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warehouse_provider_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  facility_name TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  capacity_tons DECIMAL(10,2) NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS machinery_provider_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  equipment_types TEXT NOT NULL DEFAULT '',
  service_regions TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Organizational Structure & Staff Management (Section 15.3)
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  organization_type TEXT NOT NULL DEFAULT 'PLATFORM_OPERATOR',
  registration_number TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  contact_information TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE'
);

CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  parent_department_id UUID REFERENCES departments(id),
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS staff_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  employee_number TEXT NOT NULL UNIQUE,
  department_id UUID REFERENCES departments(id),
  supervisor_id UUID REFERENCES users(id),
  assigned_region TEXT,
  employment_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (employment_status IN (
    'OFFERED', 'ACCEPTED', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'EXPIRED', 'TERMINATED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_profile_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE CASCADE,
  position_title TEXT NOT NULL,
  employment_type TEXT NOT NULL DEFAULT 'FULL_TIME' CHECK (employment_type IN (
    'FULL_TIME', 'PART_TIME', 'CONTRACT', 'EXTERNAL_PARTNER'
  )),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE,
  appointment_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (appointment_status IN (
    'PENDING', 'OFFERED', 'ACCEPTED', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'EXPIRED', 'TERMINATED'
  )),
  appointed_by UUID REFERENCES users(id),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Recruitment & Vacancy Management (Section 15.4)
CREATE TABLE IF NOT EXISTS job_vacancies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  department_id UUID REFERENCES departments(id),
  target_role TEXT NOT NULL,
  description TEXT NOT NULL,
  responsibilities TEXT NOT NULL DEFAULT '',
  required_qualifications TEXT NOT NULL DEFAULT '',
  required_experience_years INT NOT NULL DEFAULT 0,
  required_skills TEXT NOT NULL DEFAULT '',
  work_location TEXT NOT NULL DEFAULT 'Addis Ababa / Regional',
  employment_type TEXT NOT NULL DEFAULT 'FULL_TIME',
  open_date DATE NOT NULL DEFAULT CURRENT_DATE,
  deadline DATE NOT NULL,
  positions_count INT NOT NULL DEFAULT 1 CHECK (positions_count > 0),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED', 'CANCELLED', 'ARCHIVED')),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id UUID NOT NULL REFERENCES job_vacancies(id) ON DELETE CASCADE,
  applicant_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  email TEXT,
  education TEXT NOT NULL DEFAULT '',
  experience_years INT NOT NULL DEFAULT 0,
  qualifications TEXT NOT NULL DEFAULT '',
  skills TEXT NOT NULL DEFAULT '',
  cv_summary TEXT NOT NULL DEFAULT '',
  cover_letter TEXT NOT NULL DEFAULT '',
  references_info TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN (
    'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW_SCHEDULED',
    'ASSESSMENT_PENDING', 'REFERENCE_CHECK', 'SELECTED', 'OFFER_ISSUED',
    'OFFER_ACCEPTED', 'OFFER_DECLINED', 'REJECTED', 'WITHDRAWN'
  )),
  reviewer_id UUID REFERENCES users(id),
  review_notes TEXT NOT NULL DEFAULT '',
  interview_notes TEXT NOT NULL DEFAULT '',
  offer_details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS application_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES job_applications(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by UUID REFERENCES users(id),
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Verification & Security Audit Extensions (Section 15.5 & 15.6)
CREATE TABLE IF NOT EXISTS verification_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL,
  evidence_summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'NOT_REQUIRED', 'PENDING', 'UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'MORE_INFORMATION_REQUIRED', 'EXPIRED'
  )),
  reviewer_id UUID REFERENCES users(id),
  review_notes TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS login_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  identifier TEXT NOT NULL,
  success BOOLEAN NOT NULL,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permission_change_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id),
  target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL,
  role_or_permission TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS phone_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone_number TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
