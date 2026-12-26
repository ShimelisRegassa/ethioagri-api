-- Master Implementation Phase 2 Schema Extensions (010)
-- Covers: Profile avatars & business profile details, bank accounts, payment/refund workflows,
-- listing/input lifecycle states, homepage carousel CMS, content CMS, sponsored advertisements,
-- public Q&A threads, complaint internal notes & feedback/ratings, public application refs & files,
-- configurable Ethiopian administrative locations, and officer permissions.

-- 1. User Avatars & Profile Extensions
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE farmer_profiles ADD COLUMN IF NOT EXISTS farm_name TEXT NOT NULL DEFAULT '';
ALTER TABLE buyer_profiles ADD COLUMN IF NOT EXISTS phone_number TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS license_ref TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS service_regions TEXT NOT NULL DEFAULT '';

ALTER TABLE experts
  ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'AVAILABLE',
  ADD COLUMN IF NOT EXISTS service_regions TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS languages TEXT NOT NULL DEFAULT 'en,am,om',
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE cooperative_profiles
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE transport_provider_profiles
  ADD COLUMN IF NOT EXISTS business_location TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

ALTER TABLE warehouse_provider_profiles
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS license_ref TEXT NOT NULL DEFAULT '';

ALTER TABLE machinery_provider_profiles
  ADD COLUMN IF NOT EXISTS business_location TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

-- 2. Bank Accounts & Refund Requests
CREATE TABLE IF NOT EXISTS bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_holder_name TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  branch_name TEXT NOT NULL DEFAULT '',
  account_type TEXT NOT NULL DEFAULT 'SAVINGS' CHECK (account_type IN ('SAVINGS', 'CHECKING', 'BUSINESS', 'COOPERATIVE', 'MOBILE_WALLET')),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  verified_by UUID REFERENCES users(id),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_user ON bank_accounts (user_id, created_at DESC);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS rejection_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('PENDING', 'UNDER_REVIEW', 'MORE_INFO_REQUIRED', 'VERIFIED', 'FAILED', 'REJECTED', 'REFUNDED'));

CREATE TABLE IF NOT EXISTS refund_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PROCESSED')),
  decision_note TEXT NOT NULL DEFAULT '',
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refund_requests_order ON refund_requests (order_id, created_at DESC);

-- 3. Extended Produce & Input Product Lifecycles
ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_status_check;
ALTER TABLE listings ADD CONSTRAINT listings_status_check
  CHECK (status IN ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'PUBLISHED', 'PAUSED', 'SOLD', 'SOLD_OUT', 'UNAVAILABLE', 'REJECTED', 'ARCHIVED'));

ALTER TABLE input_products
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS image_urls_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE input_products DROP CONSTRAINT IF EXISTS input_products_status_check;
ALTER TABLE input_products ADD CONSTRAINT input_products_status_check
  CHECK (status IN ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'PUBLISHED', 'PAUSED', 'SOLD', 'UNAVAILABLE', 'REJECTED', 'ARCHIVED'));

-- 4. Extended Secure File Uploads (Supports Profile Avatars, CMS, Ads, Public Recruitment Docs)
ALTER TABLE file_attachments ALTER COLUMN uploaded_by DROP NOT NULL;

ALTER TABLE file_attachments DROP CONSTRAINT IF EXISTS file_attachments_purpose_check;
ALTER TABLE file_attachments ADD CONSTRAINT file_attachments_purpose_check
  CHECK (purpose IN (
    'VERIFICATION_DOC', 'DELIVERY_EVIDENCE', 'LISTING_PHOTO', 'CV_DOCUMENT',
    'CONSULTATION_ATTACHMENT', 'PAYMENT_RECEIPT', 'INPUT_IMAGE',
    'PROFILE_AVATAR', 'CAROUSEL_IMAGE', 'AD_BANNER', 'APPLICATION_DOC',
    'QA_ATTACHMENT', 'COMPLAINT_EVIDENCE', 'CONTENT_IMAGE'
  ));

ALTER TABLE file_attachments DROP CONSTRAINT IF EXISTS file_attachments_mime_type_check;
ALTER TABLE file_attachments ADD CONSTRAINT file_attachments_mime_type_check
  CHECK (mime_type IN (
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ));

ALTER TABLE file_attachments DROP CONSTRAINT IF EXISTS file_attachments_size_bytes_check;
ALTER TABLE file_attachments ADD CONSTRAINT file_attachments_size_bytes_check
  CHECK (size_bytes > 0 AND size_bytes <= 10485760);

-- 5. Public Vacancies & Reference Tracking
ALTER TABLE job_vacancies ADD COLUMN IF NOT EXISTS required_documents TEXT NOT NULL DEFAULT 'CV, Educational Certificates';
ALTER TABLE job_applications
  ADD COLUMN IF NOT EXISTS application_ref TEXT,
  ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS documents_json JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS idx_job_applications_ref ON job_applications (application_ref) WHERE application_ref IS NOT NULL;

-- 6. Homepage Carousel CMS & Content Lifecycle
CREATE TABLE IF NOT EXISTS homepage_slides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en TEXT NOT NULL,
  title_om TEXT NOT NULL DEFAULT '',
  title_am TEXT NOT NULL DEFAULT '',
  subtitle_en TEXT NOT NULL DEFAULT '',
  subtitle_om TEXT NOT NULL DEFAULT '',
  subtitle_am TEXT NOT NULL DEFAULT '',
  cta_text_en TEXT NOT NULL DEFAULT 'Explore',
  cta_text_om TEXT NOT NULL DEFAULT 'Sakatta''i',
  cta_text_am TEXT NOT NULL DEFAULT 'ያስሱ',
  cta_link TEXT NOT NULL DEFAULT '/marketplace',
  desktop_image_url TEXT NOT NULL,
  mobile_image_url TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'EXPIRED', 'ARCHIVED')),
  publish_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_homepage_slides_status_order ON homepage_slides (status, sort_order ASC);

-- Preserve default pilot homepage carousel without requiring code redeploy to change later
INSERT INTO homepage_slides (
  title_en, title_om, title_am,
  subtitle_en, subtitle_om, subtitle_am,
  cta_text_en, cta_text_om, cta_text_am,
  cta_link, desktop_image_url, sort_order, status
)
SELECT * FROM (VALUES
  (
    'National Agricultural Digital Trade & Advisory Portal',
    'Wiirtuu Daldalaa fi Gorsa Qonnaa Biyyaalessaa',
    'ብሔራዊ የግብርና ዲጂታል ግብይት እና የምክር መድረክ',
    'Connecting Ethiopian farmers directly with verified buyers, cooperatives, transport, storage, and certified agronomy experts.',
    'Qonnaan bultoota Itoophiyaa bittoota mirkaneeffaman, waldaalee, geejjiba, kuusaa fi ogeeyyii qonnaa waliin kallattiin walqunnamsiisa.',
    'የኢትዮጵያ ገበሬዎችን ከተረጋገጡ ገዢዎች፣ ህብረት ስራ ማህበራት፣ ትራንስፖርት፣ መጋዘን እና የግብርና ባለሙያዎች ጋር በቀጥታ ያገናኛል።',
    'Browse Marketplace', 'Gabaa Daawwadhu', 'ገበያውን ይጎብኙ',
    '/marketplace', '/images/hero-teff-highlands.jpg', 0, 'PUBLISHED'
  ),
  (
    'Smallholder Irrigation & Certified Inputs Supply',
    'Jallisii Qonnaan Bultootaa fi Dhiyeessii Sanyii Filatamaa',
    'የአነስተኛ ገበሬዎች መስኖ እና የተረጋገጡ የግብርና ግብዓቶች አቅርቦት',
    'Source fertilizers, improved seeds, crop protection, and rental machinery through verified regional suppliers.',
    'Xaa''oo, sanyii filatamaa, qoricha midhaanii fi kiraa maashinootaa dhiyeessitoota mirkaneeffaman irraa argadhaa.',
    'ማዳበሪያ፣ የተሻሻሉ ዘሮች፣ የሰብል መከላከያ እና የማሽነሪ ኪራይ ከተረጋገጡ አቅራቢዎች ያግኙ።',
    'Explore Services', 'Tajaajiloota Ilaali', 'አገልግሎቶችን ይመልከቱ',
    '/services', '/images/hero-irrigation-farmers.jpg', 1, 'PUBLISHED'
  ),
  (
    'Traceable Coffee, Pulses & Export-Grade Harvests',
    'Buna, Midhaan Dhedhii fi Oomisha Sadarkaa Al-Ergii',
    'ተከታታይነት ያለው ቡና፣ ጥራጥሬ እና ለውጭ ገበያ የሚሆኑ ምርቶች',
    'Transparent negotiations, proof-of-payment ledger, and coordinated agricultural logistics from farm to market.',
    'Marii gatii ifa ta''e, galmee mirkaneessa kaffaltii fi geejjiba qonnaa qindaa''aa qonnaa irraa gara gabaatti.',
    'ግልጽ የዋጋ ድርድር፣ የተረጋገጠ የክፍያ መዝገብ እና የተቀናጀ የግብርና ትራንስፖርት ከእርሻ እስከ ገበያ።',
    'Open Offers & Trade', 'Dhiyeessii Bani', 'ግብይት ይጀምሩ',
    '/marketplace', '/images/hero-coffee-harvest.jpg', 2, 'PUBLISHED'
  ),
  (
    'Regional Market Prices & Climate Advisories',
    'Gatii Gabaa Naannoo fi Akeekkachiisa Qilleensaa',
    'የክልል የገበያ ዋጋዎች እና የአየር ሁኔታ ማስጠንቀቂያዎች',
    'Compare regional grain prices in ETB per quintal and plan planting and harvest calendars with timely alerts.',
    'Gatii midhaanii naannoo ETB kuuntaalaan walbira qabaa, yeroo facaasaa fi haamaa karoorfadhaa.',
    'የክልል የእህል ዋጋዎችን በኩንታል በብር ያወዳድሩ፤ የዘርና የመከር ስራዎችን በወቅታዊ መረጃ ያቅዱ።',
    'View Market Intelligence', 'Gatii Gabaa Ilaali', 'የገበያ መረጃ ይመልከቱ',
    '/services?tab=prices', '/images/hero-market-grain.jpg', 3, 'PUBLISHED'
  )
) AS v(title_en, title_om, title_am, subtitle_en, subtitle_om, subtitle_am, cta_text_en, cta_text_om, cta_text_am, cta_link, desktop_image_url, sort_order, status)
WHERE NOT EXISTS (SELECT 1 FROM homepage_slides);

ALTER TABLE system_announcements
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'ANNOUNCEMENT',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS publish_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS event_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS cta_link TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE system_announcements DROP CONSTRAINT IF EXISTS system_announcements_category_check;
ALTER TABLE system_announcements ADD CONSTRAINT system_announcements_category_check
  CHECK (category IN ('ANNOUNCEMENT', 'NEWS', 'EVENT', 'TRAINING', 'NOTICE'));
ALTER TABLE system_announcements DROP CONSTRAINT IF EXISTS system_announcements_status_check;
ALTER TABLE system_announcements ADD CONSTRAINT system_announcements_status_check
  CHECK (status IN ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'EXPIRED', 'ARCHIVED'));

-- 7. Sponsored Advertisements & Analytics
CREATE TABLE IF NOT EXISTS advertisements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submitted_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'INPUTS', 'SEEDS_FERTILIZERS', 'MACHINERY', 'PRODUCTS', 'TRANSPORT', 'WAREHOUSE', 'FINANCIAL', 'TRAINING_EVENTS'
  )),
  advertiser_name TEXT NOT NULL,
  advertiser_contact TEXT NOT NULL DEFAULT '',
  destination_url TEXT NOT NULL DEFAULT '/marketplace',
  banner_image_url TEXT,
  placement TEXT NOT NULL DEFAULT 'HOMEPAGE_BANNER' CHECK (placement IN ('HOMEPAGE_BANNER', 'HOMEPAGE_SIDEBAR', 'MARKETPLACE_TOP')),
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (
    status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PUBLISHED', 'REJECTED', 'EXPIRED', 'ARCHIVED')
  ),
  rejection_reason TEXT NOT NULL DEFAULT '',
  start_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  is_paid BOOLEAN NOT NULL DEFAULT FALSE,
  payment_reference TEXT NOT NULL DEFAULT '',
  view_count INT NOT NULL DEFAULT 0,
  click_count INT NOT NULL DEFAULT 0,
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_advertisements_status_dates ON advertisements (status, start_at, expires_at);

-- 8. Public Agricultural Questions & Answers (Distinct from Private Consultations)
CREATE TABLE IF NOT EXISTS public_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('CROPS', 'LIVESTOCK', 'PESTS_DISEASES', 'SOIL', 'IRRIGATION', 'FERTILIZERS', 'TECHNIQUES')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_url TEXT,
  region TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ANSWERED', 'CLOSED')),
  accepted_answer_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_public_questions_cat_status ON public_questions (category, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES public_questions(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_consultant BOOLEAN NOT NULL DEFAULT FALSE,
  body TEXT NOT NULL,
  attachment_url TEXT,
  is_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_public_answers_question ON public_answers (question_id, created_at ASC);

-- 9. Complaints Internal Notes, Feedback & Service Reviews
ALTER TABLE complaints
  ADD COLUMN IF NOT EXISTS internal_notes TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS evidence_url TEXT;

CREATE TABLE IF NOT EXISTS feedback_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'PLATFORM' CHECK (category IN ('PLATFORM', 'MARKETPLACE', 'CONSULTATION', 'LOGISTICS', 'OTHER')),
  rating INT NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'REVIEWED', 'ARCHIVED')),
  staff_response TEXT NOT NULL DEFAULT '',
  responded_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feedback_entries_status ON feedback_entries (status, created_at DESC);

CREATE TABLE IF NOT EXISTS service_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('ORDER', 'LISTING', 'SUPPLIER', 'TRANSPORT', 'CONSULTANT', 'WAREHOUSE', 'MACHINERY')),
  target_id TEXT NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_reviews_target ON service_reviews (target_type, target_id, created_at DESC);

-- 10. Configurable Ethiopian Administrative Locations
CREATE TABLE IF NOT EXISTS administrative_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level TEXT NOT NULL CHECK (level IN ('REGION', 'ZONE', 'WOREDA', 'KEBELE')),
  parent_id UUID REFERENCES administrative_locations(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_om TEXT NOT NULL DEFAULT '',
  name_am TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (level, code)
);
CREATE INDEX IF NOT EXISTS idx_admin_locations_parent ON administrative_locations (level, parent_id);

INSERT INTO administrative_locations (level, code, name_en, name_om, name_am) VALUES
  ('REGION', 'ET-AA', 'Addis Ababa', 'Finfinnee', 'አዲስ አበባ'),
  ('REGION', 'ET-AF', 'Afar', 'Afaar', 'አፋር'),
  ('REGION', 'ET-AM', 'Amhara', 'Amaaraa', 'አማራ'),
  ('REGION', 'ET-BG', 'Benishangul-Gumuz', 'Beenishaangul Gumuz', 'ቤኒሻንጉል ጉሙዝ'),
  ('REGION', 'ET-CE', 'Central Ethiopia', 'Itoophiyaa Giddugaleessaa', 'ማዕከላዊ ኢትዮጵያ'),
  ('REGION', 'ET-DD', 'Dire Dawa', 'Dirree Dhawaa', 'ድሬዳዋ'),
  ('REGION', 'ET-GA', 'Gambela', 'Gaambeellaa', 'ጋምቤላ'),
  ('REGION', 'ET-HA', 'Harari', 'Hararii', 'ሐረሪ'),
  ('REGION', 'ET-OR', 'Oromia', 'Oromiyaa', 'ኦሮሚያ'),
  ('REGION', 'ET-SI', 'Sidama', 'Sidaamaa', 'ሲዳማ'),
  ('REGION', 'ET-SO', 'Somali', 'Somaalee', 'ሶማሌ'),
  ('REGION', 'ET-SE', 'South Ethiopia', 'Itoophiyaa Kibbaa', 'ደቡብ ኢትዮጵያ'),
  ('REGION', 'ET-SW', 'South West Ethiopia', 'Itoophiyaa Kibba Lixaa', 'ደቡብ ምዕራብ ኢትዮጵያ'),
  ('REGION', 'ET-TI', 'Tigray', 'Tigraay', 'ትግራይ')
ON CONFLICT (level, code) DO NOTHING;

-- 11. New Officer, CMS, Ads, Reports, Refund, Feedback & Q&A Permissions
INSERT INTO permissions (permission_key, description, module) VALUES
  ('cms.manage', 'Manage homepage carousel slides, announcements, events, and featured sections', 'cms'),
  ('ads.manage', 'Review, approve, reject, and publish sponsored advertisements', 'ads'),
  ('reports.view', 'View and export department and platform reports', 'reports'),
  ('qa.answer', 'Publish expert answers to public agricultural questions', 'qa'),
  ('feedback.manage', 'Review and respond to stakeholder feedback entries', 'feedback'),
  ('refund.manage', 'Review, approve, and process payment refund requests', 'finance'),
  ('queue.view', 'Access unified Platform Officer operational work queue', 'staff')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE (r.name IN ('CONSULTANT', 'EXPERT') AND p.permission_key = 'qa.answer')
   OR (r.name = 'CONTENT_ADMIN' AND p.permission_key IN ('cms.manage', 'ads.manage', 'reports.view', 'queue.view'))
   OR (r.name = 'MARKETPLACE_ADMIN' AND p.permission_key IN ('ads.manage', 'reports.view', 'queue.view'))
   OR (r.name = 'FINANCE_ADMIN' AND p.permission_key IN ('refund.manage', 'reports.view', 'queue.view'))
   OR (r.name = 'SUPPORT_ADMIN' AND p.permission_key IN ('feedback.manage', 'reports.view', 'queue.view'))
   OR (r.name IN ('HR_ADMIN', 'USER_ADMIN', 'CONSULTANT_ADMIN', 'LOGISTICS_ADMIN', 'TECH_ADMIN', 'AGRICULTURAL_COORDINATOR') AND p.permission_key IN ('reports.view', 'queue.view'))
   OR (r.name IN ('SUPER_ADMIN', 'ADMIN'))
ON CONFLICT (role_id, permission_id) DO NOTHING;
