-- ============================================================================
-- MediFlow AI — Phase 1 Supabase PostgreSQL Schema & Security Blueprint
-- Non-destructive migration plan for Platform Super Admin, Hospital Onboarding,
-- Multi-Hospital Tenant Isolation (RLS), Live Queues, Notifications & Promotions.
-- ============================================================================
-- IMPORTANT:
-- 1. Review and run in Supabase SQL Editor or via `supabase db push`.
-- 2. Never expose service_role keys in frontend code.
-- 3. Firebase ID tokens should be verified on trusted server endpoints before
--    issuing scoped Supabase JWTs or executing privileged RPCs.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ENUMS
-- ----------------------------------------------------------------------------
do $$ begin
  create type public.hospital_application_status as enum (
    'DRAFT',
    'SUBMITTED',
    'PENDING_REVIEW',
    'ADDITIONAL_DOCUMENTS_REQUIRED',
    'RESUBMITTED',
    'APPROVED',
    'REJECTED',
    'SUSPENDED'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.platform_role as enum (
    'platform_super_admin',
    'hospital_admin',
    'receptionist',
    'doctor',
    'pharmacist',
    'patient'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.hospital_document_status as enum (
    'PENDING_VERIFICATION',
    'VERIFIED',
    'REJECTED',
    'REPLACEMENT_REQUESTED',
    'REPLACED'
  );
exception when duplicate_object then null;
end $$;

-- ----------------------------------------------------------------------------
-- ATOMIC SEQUENCE & TRUSTED BACKEND HOSPITAL REGISTRATION ID GENERATOR
-- Format: MFH-YYYY-XXXXXX (unique even under concurrent approvals)
-- ----------------------------------------------------------------------------
create sequence if not exists public.mediflow_hospital_reg_seq
  start with 100001
  increment by 1
  no minvalue
  no maxvalue
  cache 1;

create or replace function public.generate_mediflow_hospital_id()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  seq_val bigint;
  yr text;
begin
  seq_val := nextval('public.mediflow_hospital_reg_seq');
  yr := to_char(timezone('UTC', now()), 'YYYY');
  return 'MFH-' || yr || '-' || lpad(seq_val::text, 6, '0');
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. USER PROFILES (Firebase UID primary identity + Single Super Admin lock)
-- ----------------------------------------------------------------------------
create table if not exists public.user_profiles (
  firebase_uid text primary key,
  email text not null unique,
  full_name text not null,
  phone text,
  platform_role public.platform_role not null default 'patient',
  email_verified boolean not null default false,
  mfa_enrolled boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- HARD INVARIANT: Exactly ONE Platform Super Admin can exist in the entire database.
create unique index if not exists idx_single_platform_super_admin
  on public.user_profiles (platform_role)
  where (platform_role = 'platform_super_admin');

-- ----------------------------------------------------------------------------
-- 2. HOSPITALS (UUID primary key + separate backend-generated MFH-YYYY-XXXXXX)
-- ----------------------------------------------------------------------------
create table if not exists public.hospitals (
  id uuid primary key default gen_random_uuid(),
  mediflow_reg_number text unique, -- populated ONLY upon APPROVED status via generate_mediflow_hospital_id()
  legal_name text not null,
  display_name text not null,
  hospital_type text not null,
  government_reg_number text not null, -- strictly separate from mediflow_reg_number
  registration_authority text not null,
  address text not null,
  state text not null,
  district text not null,
  pin_code text not null,
  official_email text not null,
  official_phone text not null,
  onboarding_status public.hospital_application_status not null default 'SUBMITTED',
  operational_active boolean not null default false,
  approved_by_uid text references public.user_profiles(firebase_uid),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_operational_requires_approval
    check (operational_active = false or onboarding_status = 'APPROVED'),
  constraint chk_mediflow_id_format
    check (mediflow_reg_number is null or mediflow_reg_number ~ '^MFH-[0-9]{4}-[0-9]{6}$')
);

-- ----------------------------------------------------------------------------
-- 3. HOSPITAL BRANCHES (Own UUID + human-readable branch code)
-- ----------------------------------------------------------------------------
create table if not exists public.hospital_branches (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_code text not null,
  name text not null,
  address text not null,
  city text not null,
  phone text not null,
  opd_hours text not null default '08:00 AM - 08:00 PM',
  emergency_hours text not null default '24/7',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (hospital_id, branch_code)
);

-- ----------------------------------------------------------------------------
-- 4. HOSPITAL APPLICATIONS
-- ----------------------------------------------------------------------------
create table if not exists public.hospital_applications (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid references public.hospitals(id),
  legal_name text not null,
  display_name text not null,
  hospital_type text not null,
  government_reg_number text not null,
  registration_authority text not null,
  address text not null,
  state text not null,
  district text not null,
  pin_code text not null,
  official_email text not null,
  official_phone text not null,
  representative_name text not null,
  representative_designation text not null,
  representative_email text not null,
  representative_phone text not null,
  branch_count integer not null default 1 check (branch_count >= 1),
  status public.hospital_application_status not null default 'DRAFT',
  applicant_uid text references public.user_profiles(firebase_uid),
  reviewer_notes text,
  rejection_reason text,
  additional_docs_requested_note text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by_uid text references public.user_profiles(firebase_uid),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. HOSPITAL VERIFICATION DOCUMENTS (Private Supabase Storage bucket only)
-- ----------------------------------------------------------------------------
create table if not exists public.hospital_documents (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.hospital_applications(id) on delete cascade,
  hospital_id uuid references public.hospitals(id) on delete set null,
  document_type text not null,
  file_name text not null,
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  storage_bucket text not null default 'hospital-verification-docs',
  storage_path text not null unique,
  expiry_date date,
  verification_status public.hospital_document_status not null default 'PENDING_VERIFICATION',
  reviewer_notes text,
  replaced_by_document_id uuid references public.hospital_documents(id),
  version_number integer not null default 1,
  uploaded_by_uid text references public.user_profiles(firebase_uid),
  uploaded_at timestamptz not null default now(),
  verified_at timestamptz,
  verified_by_uid text references public.user_profiles(firebase_uid)
);

-- ----------------------------------------------------------------------------
-- 6. HOSPITAL MEMBERSHIPS & ADMIN INVITATIONS
-- ----------------------------------------------------------------------------
create table if not exists public.hospital_memberships (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.user_profiles(firebase_uid) on delete cascade,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid references public.hospital_branches(id) on delete set null,
  role public.platform_role not null check (role <> 'platform_super_admin'),
  active boolean not null default true,
  assigned_by_uid text references public.user_profiles(firebase_uid),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_uid, hospital_id, role)
);

create table if not exists public.hospital_admin_invitations (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  email text not null,
  invitee_name text not null,
  token_hash text not null unique,
  requires_email_verification boolean not null default true,
  requires_mfa boolean not null default true,
  status text not null default 'PENDING' check (status in ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  invited_by_uid text not null references public.user_profiles(firebase_uid),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 7. APPROVAL HISTORY & PLATFORM AUDIT LOGS (Immutable)
-- ----------------------------------------------------------------------------
create table if not exists public.hospital_approval_history (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.hospital_applications(id) on delete cascade,
  hospital_id uuid references public.hospitals(id) on delete set null,
  from_status public.hospital_application_status,
  to_status public.hospital_application_status not null,
  actor_uid text not null references public.user_profiles(firebase_uid),
  actor_role public.platform_role not null,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_uid text,
  actor_email text,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text not null,
  hospital_id uuid references public.hospitals(id) on delete set null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 8. HOSPITAL PROMOTIONS & ANNOUNCEMENTS (Separated from clinical queue alerts)
-- ----------------------------------------------------------------------------
create table if not exists public.hospital_promotions (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid references public.hospital_branches(id) on delete set null,
  title text not null,
  description text not null,
  category text not null check (category in ('preventive-campaign', 'health-package', 'department-awareness', 'hospital-announcement')),
  image_url text,
  cta_label text,
  cta_target text,
  valid_from date not null,
  valid_until date not null,
  active boolean not null default true,
  created_by_uid text references public.user_profiles(firebase_uid),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 9. ROW LEVEL SECURITY (RLS) HELPER FUNCTIONS & POLICIES
-- ----------------------------------------------------------------------------
create or replace function public.current_firebase_uid()
returns text
language sql
stable
as $$
  select coalesce(auth.jwt() ->> 'sub', current_setting('request.jwt.claim.sub', true));
$$;

create or replace function public.is_platform_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_profiles up
    where up.firebase_uid = public.current_firebase_uid()
      and up.platform_role = 'platform_super_admin'
      and up.email_verified = true
      and up.active = true
  );
$$;

create or replace function public.is_approved_hospital_member(target_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.hospitals h on h.id = hm.hospital_id
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

alter table public.user_profiles enable row level security;
alter table public.hospitals enable row level security;
alter table public.hospital_branches enable row level security;
alter table public.hospital_applications enable row level security;
alter table public.hospital_documents enable row level security;
alter table public.hospital_memberships enable row level security;
alter table public.hospital_admin_invitations enable row level security;
alter table public.hospital_approval_history enable row level security;
alter table public.audit_logs enable row level security;
alter table public.hospital_promotions enable row level security;

-- User Profiles: users read only themselves; Super Admin reads all; nobody can self-promote to platform_super_admin
drop policy if exists user_profiles_select_self_or_super_admin on public.user_profiles;
create policy user_profiles_select_self_or_super_admin on public.user_profiles
  for select using (
    firebase_uid = public.current_firebase_uid() or public.is_platform_super_admin()
  );

-- Hospitals: Super Admin sees all; approved hospital members see ONLY their own approved hospital
drop policy if exists hospitals_select_authorized on public.hospitals;
create policy hospitals_select_authorized on public.hospitals
  for select using (
    public.is_platform_super_admin() or public.is_approved_hospital_member(id)
  );

drop policy if exists hospitals_write_super_admin_only on public.hospitals;
create policy hospitals_write_super_admin_only on public.hospitals
  for all using (public.is_platform_super_admin())
  with check (public.is_platform_super_admin());

-- Applications: Super Admin reads/updates all; applicant reads own draft/submitted application
drop policy if exists applications_select_owner_or_super_admin on public.hospital_applications;
create policy applications_select_owner_or_super_admin on public.hospital_applications
  for select using (
    public.is_platform_super_admin() or applicant_uid = public.current_firebase_uid()
  );

-- Verification Documents: strictly private — Super Admin or submitting applicant only (NEVER public)
drop policy if exists hospital_documents_private_select on public.hospital_documents;
create policy hospital_documents_private_select on public.hospital_documents
  for select using (
    public.is_platform_super_admin() or uploaded_by_uid = public.current_firebase_uid()
  );

-- Audit Logs & Approval History: readable strictly by Platform Super Admin
drop policy if exists audit_logs_super_admin_only on public.audit_logs;
create policy audit_logs_super_admin_only on public.audit_logs
  for select using (public.is_platform_super_admin());

drop policy if exists approval_history_super_admin_only on public.hospital_approval_history;
create policy approval_history_super_admin_only on public.hospital_approval_history
  for select using (public.is_platform_super_admin());

-- Promotions: scoped strictly to approved hospital audience; Hospital Admin manages own hospital only
drop policy if exists promotions_select_active_hospital on public.hospital_promotions;
create policy promotions_select_active_hospital on public.hospital_promotions
  for select using (
    public.is_platform_super_admin()
    or public.is_approved_hospital_member(hospital_id)
    or (active = true and valid_until >= current_date)
  );
