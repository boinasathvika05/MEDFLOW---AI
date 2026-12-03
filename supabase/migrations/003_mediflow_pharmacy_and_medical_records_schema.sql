-- ============================================================================
-- MediFlow AI — Phase A Migration 003: Branch-Isolated Pharmacy Operations &
-- Private Patient-Controlled Medical Records Metadata
-- ============================================================================
-- Non-destructive, idempotent PostgreSQL migration.
-- Builds on 001_mediflow_phase1_schema.sql and 002_mediflow_clinical_operations_schema.sql.
--
-- Design invariants:
-- 1. Pharmacy tables are strictly scoped by hospital_id AND branch_id so
--    pharmacists never cross branch boundaries.
-- 2. Medical records metadata references private Supabase Storage buckets only
--    (is_private = true constraint; zero public URLs).
-- 3. Authorization codes store salted SHA-256 hashes only (never raw codes).
-- 4. Row Level Security (RLS) is enabled on every table (default-deny until
--    Phase C role policies are deployed and tested).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PHARMACY STORES (Branch-Isolated)
-- ----------------------------------------------------------------------------
create table if not exists public.pharmacy_stores (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  store_code text not null,
  name text not null,
  license_number text not null,
  lead_pharmacist_uid text references public.user_profiles(firebase_uid) on delete set null,
  phone text,
  delivery_supported boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (hospital_id, branch_id, store_code)
);

create index if not exists idx_pharmacy_stores_hospital_branch
  on public.pharmacy_stores (hospital_id, branch_id);

drop trigger if exists trg_pharmacy_stores_updated_at on public.pharmacy_stores;
create trigger trg_pharmacy_stores_updated_at
  before update on public.pharmacy_stores
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. PHARMACY INVENTORY ITEMS (Branch-Isolated Stock)
-- ----------------------------------------------------------------------------
create table if not exists public.pharmacy_inventory_items (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  pharmacy_store_id uuid not null references public.pharmacy_stores(id) on delete cascade,
  sku text not null,
  medicine_name text not null,
  generic_name text,
  dosage_form text not null,
  strength text,
  batch_number text not null,
  expiry_date date not null,
  quantity_on_hand integer not null default 0 check (quantity_on_hand >= 0),
  reorder_level integer not null default 20 check (reorder_level >= 0),
  unit_price_cents integer not null default 0 check (unit_price_cents >= 0),
  requires_prescription boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pharmacy_store_id, sku, batch_number)
);

create index if not exists idx_pharmacy_inventory_branch_store
  on public.pharmacy_inventory_items (hospital_id, branch_id, pharmacy_store_id);
create index if not exists idx_pharmacy_inventory_expiry
  on public.pharmacy_inventory_items (pharmacy_store_id, expiry_date);

drop trigger if exists trg_pharmacy_inventory_updated_at on public.pharmacy_inventory_items;
create trigger trg_pharmacy_inventory_updated_at
  before update on public.pharmacy_inventory_items
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. PHARMACY ORDERS & LINE ITEMS
-- ----------------------------------------------------------------------------
create table if not exists public.pharmacy_orders (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  pharmacy_store_id uuid not null references public.pharmacy_stores(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid references public.doctors(id) on delete set null,
  visit_id uuid references public.visits(id) on delete set null,
  order_code text not null,
  fulfilment_mode text not null default 'BRANCH_PICKUP'
    check (fulfilment_mode in ('BRANCH_PICKUP', 'HOME_DELIVERY')),
  status text not null default 'REQUESTED'
    check (status in (
      'REQUESTED',
      'UNDER_REVIEW',
      'CLARIFICATION_REQUIRED',
      'APPROVED',
      'PARTIALLY_APPROVED',
      'AWAITING_PAYMENT',
      'PAID',
      'PREPARING',
      'READY_FOR_PICKUP',
      'OUT_FOR_DELIVERY',
      'COMPLETED',
      'REJECTED',
      'CANCELLED'
    )),
  prescription_storage_path text,
  delivery_address text,
  reviewed_by_uid text references public.user_profiles(firebase_uid) on delete set null,
  rejection_reason text,
  clarification_note text,
  subtotal_cents integer not null default 0 check (subtotal_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  total_cents integer not null default 0 check (total_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (hospital_id, order_code)
);

create index if not exists idx_pharmacy_orders_branch_status
  on public.pharmacy_orders (hospital_id, branch_id, status, created_at desc);
create index if not exists idx_pharmacy_orders_patient
  on public.pharmacy_orders (patient_id, hospital_id, created_at desc);

drop trigger if exists trg_pharmacy_orders_updated_at on public.pharmacy_orders;
create trigger trg_pharmacy_orders_updated_at
  before update on public.pharmacy_orders
  for each row execute function public.set_updated_at();

create table if not exists public.pharmacy_order_items (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  pharmacy_order_id uuid not null references public.pharmacy_orders(id) on delete cascade,
  inventory_item_id uuid references public.pharmacy_inventory_items(id) on delete set null,
  medicine_name text not null,
  dosage_instructions text,
  requested_qty integer not null check (requested_qty > 0),
  approved_qty integer not null default 0 check (approved_qty >= 0),
  unit_price_cents integer not null default 0 check (unit_price_cents >= 0),
  line_total_cents integer not null default 0 check (line_total_cents >= 0),
  item_status text not null default 'PENDING'
    check (item_status in ('PENDING', 'APPROVED', 'PARTIAL', 'OUT_OF_STOCK', 'REJECTED')),
  created_at timestamptz not null default now()
);

create index if not exists idx_pharmacy_order_items_order
  on public.pharmacy_order_items (pharmacy_order_id);

-- ----------------------------------------------------------------------------
-- 4. PHARMACY INVENTORY AUDIT LOGS, BILLS & PAYMENTS
-- ----------------------------------------------------------------------------
create table if not exists public.pharmacy_inventory_logs (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  inventory_item_id uuid not null references public.pharmacy_inventory_items(id) on delete cascade,
  reference_order_id uuid references public.pharmacy_orders(id) on delete set null,
  change_type text not null
    check (change_type in ('RESTOCK', 'DISPENSED', 'RETURNED', 'EXPIRED_WRITEOFF', 'MANUAL_ADJUSTMENT')),
  quantity_delta integer not null,
  balance_after integer not null check (balance_after >= 0),
  actor_uid text references public.user_profiles(firebase_uid) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_pharmacy_inv_logs_item_created
  on public.pharmacy_inventory_logs (inventory_item_id, created_at desc);

create table if not exists public.pharmacy_bills (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  pharmacy_order_id uuid not null unique references public.pharmacy_orders(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  invoice_number text not null,
  subtotal_cents integer not null check (subtotal_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  discount_cents integer not null default 0 check (discount_cents >= 0),
  total_cents integer not null check (total_cents >= 0),
  billing_status text not null default 'UNPAID'
    check (billing_status in ('UNPAID', 'PAID', 'REFUNDED', 'VOID')),
  issued_by_uid text references public.user_profiles(firebase_uid) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (hospital_id, invoice_number)
);

create index if not exists idx_pharmacy_bills_hospital_branch
  on public.pharmacy_bills (hospital_id, branch_id, billing_status);

drop trigger if exists trg_pharmacy_bills_updated_at on public.pharmacy_bills;
create trigger trg_pharmacy_bills_updated_at
  before update on public.pharmacy_bills
  for each row execute function public.set_updated_at();

create table if not exists public.pharmacy_payments (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  pharmacy_bill_id uuid not null references public.pharmacy_bills(id) on delete cascade,
  pharmacy_order_id uuid not null references public.pharmacy_orders(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  amount_cents integer not null check (amount_cents > 0),
  payment_method text not null check (payment_method in ('CARD', 'UPI', 'INSURANCE', 'CASH', 'NETBANKING')),
  payment_status text not null default 'SUCCEEDED'
    check (payment_status in ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  transaction_reference text not null,
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_pharmacy_payments_bill
  on public.pharmacy_payments (pharmacy_bill_id, paid_at desc);

-- ----------------------------------------------------------------------------
-- 5. PRIVATE MEDICAL RECORDS METADATA (Private Supabase Storage Bucket Only)
-- ----------------------------------------------------------------------------
create table if not exists public.patient_medical_documents (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  visit_id uuid references public.visits(id) on delete set null,
  doctor_id uuid references public.doctors(id) on delete set null,
  category text not null
    check (category in (
      'Prescription',
      'Lab Report',
      'Radiology / Imaging',
      'Discharge Summary',
      'Vaccination Record',
      'Insurance / Referral',
      'Previous Clinical Summary',
      'Other'
    )),
  title text not null,
  summary text,
  file_name text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  storage_bucket text not null default 'private-medical-records'
    check (storage_bucket = 'private-medical-records'),
  storage_path text not null unique,
  is_private boolean not null default true check (is_private = true),
  version_number integer not null default 1 check (version_number >= 1),
  replaced_by_document_id uuid references public.patient_medical_documents(id) on delete set null,
  uploaded_by_uid text references public.user_profiles(firebase_uid) on delete set null,
  uploaded_by_role public.platform_role not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_patient_med_docs_patient_hospital
  on public.patient_medical_documents (patient_id, hospital_id, created_at desc);
create index if not exists idx_patient_med_docs_hospital_branch
  on public.patient_medical_documents (hospital_id, branch_id, category);

drop trigger if exists trg_patient_med_docs_updated_at on public.patient_medical_documents;
create trigger trg_patient_med_docs_updated_at
  before update on public.patient_medical_documents
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. PATIENT-CONTROLLED MEDICAL DOCUMENT ACCESS & CONSENT WORKFLOW
-- ----------------------------------------------------------------------------
create table if not exists public.document_access_requests (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  requested_categories text[] not null check (cardinality(requested_categories) > 0),
  approved_categories text[] not null default '{}',
  reason text not null,
  status text not null default 'PENDING_PATIENT_APPROVAL'
    check (status in (
      'PENDING_PATIENT_APPROVAL',
      'APPROVED',
      'REJECTED',
      'CODE_GENERATED',
      'VERIFIED',
      'ACTIVE',
      'EXPIRED',
      'REVOKED',
      'CANCELLED'
    )),
  patient_responded_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_doc_access_req_patient_status
  on public.document_access_requests (patient_id, status, created_at desc);
create index if not exists idx_doc_access_req_doctor_hospital
  on public.document_access_requests (doctor_id, hospital_id, status);

drop trigger if exists trg_doc_access_req_updated_at on public.document_access_requests;
create trigger trg_doc_access_req_updated_at
  before update on public.document_access_requests
  for each row execute function public.set_updated_at();

create table if not exists public.document_access_approvals (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.document_access_requests(id) on delete cascade,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id) on delete restrict,
  approved_categories text[] not null check (cardinality(approved_categories) > 0),
  status text not null default 'APPROVED'
    check (status in ('APPROVED', 'CANCELLED', 'REVOKED', 'CONSUMED', 'EXPIRED')),
  approved_at timestamptz not null default now(),
  revoked_at timestamptz,
  cancelled_at timestamptz
);

create index if not exists idx_doc_access_approvals_request
  on public.document_access_approvals (request_id, status);

create table if not exists public.document_auth_codes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.document_access_requests(id) on delete cascade,
  approval_id uuid not null references public.document_access_approvals(id) on delete cascade,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id) on delete restrict,
  code_hash text not null,
  code_salt text not null,
  code_hint text not null,
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'USED', 'EXPIRED', 'CANCELLED', 'REVOKED')),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_doc_auth_codes_request_status
  on public.document_auth_codes (request_id, status, expires_at);

create table if not exists public.document_access_sessions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.document_access_requests(id) on delete cascade,
  approval_id uuid not null references public.document_access_approvals(id) on delete cascade,
  auth_code_id uuid not null references public.document_auth_codes(id) on delete restrict,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id) on delete restrict,
  approved_categories text[] not null check (cardinality(approved_categories) > 0),
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'EXPIRED', 'REVOKED')),
  verified_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists idx_doc_access_sessions_doctor_patient
  on public.document_access_sessions (doctor_id, patient_id, hospital_id, status, expires_at);

create table if not exists public.document_access_audit_events (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid references public.hospital_branches(id) on delete set null,
  patient_id uuid references public.patients(id) on delete set null,
  doctor_id uuid references public.doctors(id) on delete set null,
  document_id uuid references public.patient_medical_documents(id) on delete set null,
  request_id uuid references public.document_access_requests(id) on delete set null,
  session_id uuid references public.document_access_sessions(id) on delete set null,
  event_type text not null,
  actor_uid text references public.user_profiles(firebase_uid) on delete set null,
  actor_role text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_doc_access_audit_hospital_created
  on public.document_access_audit_events (hospital_id, created_at desc);
create index if not exists idx_doc_access_audit_patient
  on public.document_access_audit_events (patient_id, created_at desc)
  where patient_id is not null;

-- ----------------------------------------------------------------------------
-- ENABLE RLS ON ALL NEW TABLES (Default-Deny until Phase C policies are applied)
-- ----------------------------------------------------------------------------
alter table public.pharmacy_stores enable row level security;
alter table public.pharmacy_inventory_items enable row level security;
alter table public.pharmacy_inventory_logs enable row level security;
alter table public.pharmacy_orders enable row level security;
alter table public.pharmacy_order_items enable row level security;
alter table public.pharmacy_bills enable row level security;
alter table public.pharmacy_payments enable row level security;
alter table public.patient_medical_documents enable row level security;
alter table public.document_access_requests enable row level security;
alter table public.document_access_approvals enable row level security;
alter table public.document_auth_codes enable row level security;
alter table public.document_access_sessions enable row level security;
alter table public.document_access_audit_events enable row level security;
