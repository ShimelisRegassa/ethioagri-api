-- EAP-MASTER-001-ADD-01: Order Fulfillment, Delivery Arrangements & Transportation Responsibility

CREATE TABLE IF NOT EXISTS delivery_arrangements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  arrangement_type TEXT NOT NULL CHECK (arrangement_type IN ('FARMER_ARRANGED', 'BUYER_ARRANGED', 'PLATFORM_ASSISTED')),
  arranged_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  accepted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  transportation_payer TEXT NOT NULL CHECK (transportation_payer IN ('BUYER_PAYS', 'FARMER_PAYS', 'SHARED', 'INCLUDED_IN_PRODUCT_PRICE')),
  cost_inclusion_type TEXT NOT NULL DEFAULT 'SEPARATE' CHECK (cost_inclusion_type IN ('SEPARATE', 'INCLUDED_IN_PRICE')),
  product_price_etb DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (product_price_etb >= 0),
  transport_cost_etb DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (transport_cost_etb >= 0),
  additional_charges_etb DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (additional_charges_etb >= 0),
  total_payable_etb DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (total_payable_etb >= 0),
  agreed_pickup_location TEXT NOT NULL,
  agreed_delivery_location TEXT NOT NULL,
  expected_pickup_at DATE,
  expected_delivery_at DATE,
  vehicle_info TEXT NOT NULL DEFAULT '',
  loading_responsibility TEXT NOT NULL DEFAULT 'FARMER_LOADS_BUYER_UNLOADS',
  responsibility_transfer_terms TEXT NOT NULL DEFAULT 'Responsibility transfers upon verified pickup/delivery confirmation. Platform is not liable as carrier.',
  agreement_status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (agreement_status IN ('PROPOSED', 'ACCEPTED', 'REJECTED', 'CANCELLED')),
  delivery_status TEXT NOT NULL DEFAULT 'NOT_ARRANGED' CHECK (delivery_status IN (
    'NOT_ARRANGED', 'REQUESTED', 'OFFERS_RECEIVED', 'PROVIDER_SELECTED', 'BOOKING_CONFIRMED',
    'AWAITING_PICKUP', 'PRODUCTS_COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED',
    'AWAITING_CONFIRMATION', 'COMPLETED', 'DISPUTED', 'CANCELLED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delivery_arrangements_order_id ON delivery_arrangements (order_id);

CREATE TABLE IF NOT EXISTS transport_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_arrangement_id UUID NOT NULL REFERENCES delivery_arrangements(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  requester_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  cargo_summary TEXT NOT NULL,
  cargo_quintals DECIMAL(10,2) NOT NULL CHECK (cargo_quintals > 0),
  pickup_location TEXT NOT NULL,
  delivery_location TEXT NOT NULL,
  requested_pickup_date DATE,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'OFFERS_RECEIVED', 'ASSIGNED', 'CANCELLED', 'COMPLETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transport_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transport_request_id UUID NOT NULL REFERENCES transport_requests(id) ON DELETE CASCADE,
  transport_provider_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  vehicle_description TEXT NOT NULL,
  offered_fee_etb DECIMAL(12,2) NOT NULL CHECK (offered_fee_etb > 0),
  currency TEXT NOT NULL DEFAULT 'ETB',
  estimated_delivery_hours INT NOT NULL DEFAULT 24 CHECK (estimated_delivery_hours > 0),
  terms_acknowledged BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SELECTED', 'REJECTED', 'WITHDRAWN')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_transport_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_arrangement_id UUID NOT NULL REFERENCES delivery_arrangements(id) ON DELETE CASCADE,
  transport_request_id UUID NOT NULL REFERENCES transport_requests(id) ON DELETE CASCADE,
  transport_offer_id UUID REFERENCES transport_offers(id) ON DELETE SET NULL,
  transport_provider_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  agreed_transport_fee DECIMAL(12,2) NOT NULL CHECK (agreed_transport_fee >= 0),
  currency TEXT NOT NULL DEFAULT 'ETB',
  provider_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  booking_status TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION' CHECK (
    booking_status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
  ),
  cancellation_reason TEXT,
  confirmed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delivery_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  delivery_arrangement_id UUID NOT NULL REFERENCES delivery_arrangements(id) ON DELETE CASCADE,
  transport_booking_id UUID REFERENCES order_transport_bookings(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'ARRANGEMENT_PROPOSED', 'ARRANGEMENT_ACCEPTED', 'TRANSPORT_REQUESTED', 'PROVIDER_SELECTED',
    'BOOKING_CONFIRMED', 'PICKUP_CONFIRMED', 'IN_TRANSIT', 'ARRIVED', 'DELIVERY_CONFIRMED',
    'EVIDENCE_UPLOADED', 'DISPUTE_OPENED', 'DISPUTE_RESOLVED', 'CANCELLED'
  )),
  event_description TEXT NOT NULL,
  recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  location TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  quantity_confirmed DECIMAL(12,2),
  condition_notes TEXT NOT NULL DEFAULT '',
  evidence_reference TEXT NOT NULL DEFAULT '',
  event_time TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delivery_disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  delivery_arrangement_id UUID NOT NULL REFERENCES delivery_arrangements(id) ON DELETE CASCADE,
  reported_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  issue_type TEXT NOT NULL CHECK (issue_type IN (
    'LATE_PICKUP', 'LATE_DELIVERY', 'MISSING_PRODUCTS', 'DAMAGED_PRODUCTS',
    'INCORRECT_QUANTITY', 'POOR_HANDLING', 'FAILED_DELIVERY', 'UNAUTHORIZED_COLLECTION', 'COST_DISAGREEMENT'
  )),
  description TEXT NOT NULL,
  evidence_reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'APPEALED', 'DISMISSED')),
  resolution_note TEXT,
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
