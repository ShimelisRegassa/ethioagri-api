-- Governance Dual-Approvals, Complaint Appeals, and Detailed Recruitment Records
-- Reversible additive migration (005)

CREATE TABLE IF NOT EXISTS interview_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES job_applications(id) ON DELETE CASCADE,
  interviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  interview_mode TEXT NOT NULL DEFAULT 'IN_PERSON' CHECK (interview_mode IN ('IN_PERSON', 'VIDEO', 'PHONE', 'ASSESSMENT')),
  score NUMERIC(5, 2),
  outcome TEXT NOT NULL DEFAULT 'PENDING' CHECK (outcome IN ('PENDING', 'PASSED', 'FAILED', 'RESCHEDULED')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_records_app ON interview_records (application_id);

CREATE TABLE IF NOT EXISTS employment_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES job_applications(id) ON DELETE CASCADE,
  offered_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  position_title TEXT NOT NULL,
  employment_type TEXT NOT NULL DEFAULT 'FULL_TIME',
  salary_etb NUMERIC(12, 2),
  status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN')),
  notes TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employment_offers_app ON employment_offers (application_id);

CREATE TABLE IF NOT EXISTS admin_approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  action_type TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_admin_approval_status ON admin_approval_requests (status, created_at DESC);

ALTER TABLE complaints ADD COLUMN IF NOT EXISTS reference_code TEXT;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES users(id);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS appeal_status TEXT NOT NULL DEFAULT 'NONE' CHECK (appeal_status IN ('NONE', 'SUBMITTED', 'UPHELD', 'DENIED'));
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS appeal_note TEXT;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS appealed_at TIMESTAMPTZ;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS appeal_resolved_by UUID REFERENCES users(id);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS appeal_resolution_note TEXT;
