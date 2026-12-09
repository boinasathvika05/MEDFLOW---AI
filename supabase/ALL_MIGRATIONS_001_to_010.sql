-- Waitless Turn: ALL MIGRATIONS 001..010 (generated; do not edit by hand)
-- Run `supabase/scripts/migration_status.sql` first to see which are already applied.
-- BACK UP FIRST. Safe to re-run: every migration is idempotent.

-- ===== 001_mediflow_phase1_schema.sql =====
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

-- ===== 002_mediflow_clinical_operations_schema.sql =====
-- ============================================================================
-- MediFlow AI — Phase A Migration 002: Clinical Operations, Multi-Hospital
-- Patients, Appointments, Dynamic Queues & Deduplicated Notifications
-- ============================================================================
-- Non-destructive, idempotent PostgreSQL migration.
-- Builds on 001_mediflow_phase1_schema.sql (without modifying 001).
--
-- Relational Integrity & Security Invariants:
-- 1. UUID primary keys, composite unique keys, composite foreign keys,
--    check constraints, indexes, and updated_at triggers.
-- 2. Every branch_id is guaranteed to belong to its specified hospital_id via
--    composite FK (hospital_id, branch_id) -> hospital_branches(hospital_id, id).
-- 3. Every department belongs to the same (hospital_id, branch_id) referenced
--    by its doctors, staff, appointments, visits, and queue sessions.
-- 4. Appointments enforce that hospital, branch, department, doctor, and
--    patient hospital registration all belong to the same tenant hierarchy.
-- 5. Queue entries enforce that queue session, doctor, department, branch,
--    and hospital all belong together (and optional appointment/visit links
--    belong to the same tenant, doctor, and patient).
-- 6. Visits and queue events enforce equivalent composite relational integrity.
-- 7. Global patient identity (`patients`) stays separated from hospital-scoped
--    registrations (`patient_hospital_registrations`) and clinical records.
-- 8. Row Level Security (RLS) is enabled on every table (default-deny;
--    role-specific policies are authored in Phase C migration 004).
-- ============================================================================

-- Shared updated_at trigger helper (fixed search_path)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 0. PREREQUISITE COMPOSITE UNIQUE KEY ON hospital_branches (without modifying 001)
-- Enables composite FK (hospital_id, branch_id) -> hospital_branches(hospital_id, id)
-- so a branch from Hospital A can NEVER be linked to Hospital B records.
-- ----------------------------------------------------------------------------
do $$ begin
  alter table public.hospital_branches
    add constraint uq_hospital_branches_hospital_id_id unique (hospital_id, id);
exception when duplicate_object or duplicate_table then null;
end $$;

-- ----------------------------------------------------------------------------
-- 1. DEPARTMENTS (Hospital + Branch Scoped)
-- ----------------------------------------------------------------------------
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  code text not null,
  name text not null,
  description text,
  floor text not null,
  wing text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_departments_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete cascade,
  constraint uq_departments_hospital_branch_id
    unique (hospital_id, branch_id, id),
  unique (hospital_id, branch_id, code),
  unique (hospital_id, branch_id, name)
);

create index if not exists idx_departments_hospital_branch
  on public.departments (hospital_id, branch_id);

drop trigger if exists trg_departments_updated_at on public.departments;
create trigger trg_departments_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. DOCTORS (Hospital + Branch + Department Scoped, linked to Firebase UID)
-- ----------------------------------------------------------------------------
create table if not exists public.doctors (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  department_id uuid not null,
  user_uid text references public.user_profiles(firebase_uid) on delete set null,
  full_name text not null,
  email text not null,
  phone text,
  specialization text not null,
  license_number text not null,
  room_number text not null,
  avatar_url text,
  consultation_fee_cents integer not null default 0 check (consultation_fee_cents >= 0),
  consultation_duration_minutes integer not null default 15 check (consultation_duration_minutes between 5 and 180),
  start_time time not null default '09:00',
  end_time time not null default '17:00',
  availability_status text not null default 'Available'
    check (availability_status in ('Available', 'In Consultation', 'On Break', 'Delayed', 'Off Duty')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_doctors_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete cascade,
  constraint fk_doctors_hospital_branch_department
    foreign key (hospital_id, branch_id, department_id)
    references public.departments(hospital_id, branch_id, id)
    on delete restrict,
  constraint uq_doctors_tenant_scope_id
    unique (hospital_id, branch_id, department_id, id),
  unique (hospital_id, email),
  unique (hospital_id, license_number)
);

create index if not exists idx_doctors_hospital_branch_dept
  on public.doctors (hospital_id, branch_id, department_id);
create index if not exists idx_doctors_user_uid
  on public.doctors (user_uid) where user_uid is not null;

drop trigger if exists trg_doctors_updated_at on public.doctors;
create trigger trg_doctors_updated_at
  before update on public.doctors
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. STAFF (Receptionists, Pharmacists, Nurses, Coordinators — Branch Scoped)
-- ----------------------------------------------------------------------------
create table if not exists public.staff (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  department_id uuid,
  user_uid text references public.user_profiles(firebase_uid) on delete set null,
  full_name text not null,
  email text not null,
  phone text,
  staff_role text not null
    check (staff_role in ('Receptionist', 'Pharmacist', 'Nurse', 'Lab Technician', 'Bed Coordinator', 'Ward Manager', 'Hospital Admin')),
  shift text not null default 'Morning'
    check (shift in ('Morning', 'Afternoon', 'Evening', 'Night', 'Rotational')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_staff_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete cascade,
  -- MATCH SIMPLE (PostgreSQL default): enforced whenever department_id IS NOT NULL
  constraint fk_staff_hospital_branch_department
    foreign key (hospital_id, branch_id, department_id)
    references public.departments(hospital_id, branch_id, id)
    on delete restrict,
  unique (hospital_id, email)
);

create index if not exists idx_staff_hospital_branch_role
  on public.staff (hospital_id, branch_id, staff_role);
create index if not exists idx_staff_user_uid
  on public.staff (user_uid) where user_uid is not null;

drop trigger if exists trg_staff_updated_at on public.staff;
create trigger trg_staff_updated_at
  before update on public.staff
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. PATIENTS (Global Patient Identity — Separate from Hospital Clinical Records)
-- ----------------------------------------------------------------------------
create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  user_uid text unique references public.user_profiles(firebase_uid) on delete set null,
  full_name text not null,
  date_of_birth date,
  gender text check (gender in ('Female', 'Male', 'Non-binary', 'Other', 'Prefer not to say')),
  phone text not null,
  email text,
  emergency_contact text,
  preferred_language text not null default 'English',
  consent_notifications boolean not null default true,
  consent_data_sharing boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_patients_phone on public.patients (phone);
create index if not exists idx_patients_email on public.patients (lower(email)) where email is not null;

drop trigger if exists trg_patients_updated_at on public.patients;
create trigger trg_patients_updated_at
  before update on public.patients
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. PATIENT HOSPITAL REGISTRATIONS (Multi-Hospital Tenant Link + Scoped MRN)
-- A single global patient can hold independent registrations at multiple hospitals.
-- ----------------------------------------------------------------------------
create table if not exists public.patient_hospital_registrations (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  primary_branch_id uuid not null,
  hospital_mrn text not null,
  registration_status text not null default 'ACTIVE'
    check (registration_status in ('ACTIVE', 'INACTIVE', 'MERGED')),
  registered_by_uid text references public.user_profiles(firebase_uid) on delete set null,
  registered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_patient_hosp_reg_hospital_branch
    foreign key (hospital_id, primary_branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint uq_patient_hosp_reg_hospital_patient
    unique (hospital_id, patient_id),
  constraint uq_patient_hosp_reg_hospital_patient_id
    unique (hospital_id, patient_id, id),
  unique (patient_id, hospital_id),
  unique (hospital_id, hospital_mrn)
);

create index if not exists idx_patient_hosp_reg_hospital_branch
  on public.patient_hospital_registrations (hospital_id, primary_branch_id);
create index if not exists idx_patient_hosp_reg_patient
  on public.patient_hospital_registrations (patient_id);

drop trigger if exists trg_patient_hosp_reg_updated_at on public.patient_hospital_registrations;
create trigger trg_patient_hosp_reg_updated_at
  before update on public.patient_hospital_registrations
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. APPOINTMENTS (Hospital + Branch + Department + Doctor + Patient Scoped)
-- Enforces that branch, department, doctor, and patient registration all belong
-- to the exact same hospital (and branch/department for doctor).
-- ----------------------------------------------------------------------------
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  department_id uuid not null,
  doctor_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  patient_registration_id uuid,
  booking_code text not null,
  appointment_date date not null,
  time_slot text not null,
  reason text not null default 'Outpatient consultation',
  status text not null default 'confirmed'
    check (status in ('confirmed', 'checked-in', 'in-consultation', 'completed', 'cancelled', 'no-show', 'rescheduled')),
  created_by_uid text references public.user_profiles(firebase_uid) on delete set null,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_appointments_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete cascade,
  constraint fk_appointments_hospital_branch_department
    foreign key (hospital_id, branch_id, department_id)
    references public.departments(hospital_id, branch_id, id)
    on delete restrict,
  constraint fk_appointments_doctor_scope
    foreign key (hospital_id, branch_id, department_id, doctor_id)
    references public.doctors(hospital_id, branch_id, department_id, id)
    on delete restrict,
  -- Guarantees patient is registered at this exact hospital
  constraint fk_appointments_patient_hospital_registration_pair
    foreign key (hospital_id, patient_id)
    references public.patient_hospital_registrations(hospital_id, patient_id)
    on delete restrict,
  -- When patient_registration_id is provided, guarantees it matches (hospital_id, patient_id)
  constraint fk_appointments_patient_registration_exact
    foreign key (hospital_id, patient_id, patient_registration_id)
    references public.patient_hospital_registrations(hospital_id, patient_id, id)
    on delete restrict,
  constraint uq_appointments_full_scope_id
    unique (hospital_id, branch_id, department_id, doctor_id, patient_id, id),
  unique (hospital_id, booking_code)
);

-- Prevent double-booking active slots for the same doctor on the same date/time
create unique index if not exists idx_appointments_unique_active_slot
  on public.appointments (hospital_id, doctor_id, appointment_date, time_slot)
  where status in ('confirmed', 'checked-in', 'in-consultation');

create index if not exists idx_appointments_hospital_branch_date
  on public.appointments (hospital_id, branch_id, appointment_date);
create index if not exists idx_appointments_doctor_date
  on public.appointments (doctor_id, appointment_date, status);
create index if not exists idx_appointments_patient_hospital
  on public.appointments (patient_id, hospital_id, appointment_date desc);

drop trigger if exists trg_appointments_updated_at on public.appointments;
create trigger trg_appointments_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. VISITS (Unified Clinical Encounter Record)
-- Enforces hospital/branch/department/doctor/patient registration consistency
-- and ensures optional appointment_id belongs to the exact same tenant & patient.
-- ----------------------------------------------------------------------------
create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  department_id uuid not null,
  doctor_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid,
  visit_code text not null,
  visit_type text not null check (visit_type in ('appointment', 'walk-in', 'emergency')),
  visit_status text not null default 'BOOKED'
    check (visit_status in ('BOOKED', 'CHECKED_IN', 'WAITING', 'CALLED', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'SKIPPED')),
  reason text,
  checked_in_at timestamptz,
  consultation_started_at timestamptz,
  completed_at timestamptz,
  total_duration_minutes integer check (total_duration_minutes is null or total_duration_minutes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_visits_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete cascade,
  constraint fk_visits_hospital_branch_department
    foreign key (hospital_id, branch_id, department_id)
    references public.departments(hospital_id, branch_id, id)
    on delete restrict,
  constraint fk_visits_doctor_scope
    foreign key (hospital_id, branch_id, department_id, doctor_id)
    references public.doctors(hospital_id, branch_id, department_id, id)
    on delete restrict,
  constraint fk_visits_patient_hospital_registration
    foreign key (hospital_id, patient_id)
    references public.patient_hospital_registrations(hospital_id, patient_id)
    on delete restrict,
  -- MATCH SIMPLE: enforced whenever appointment_id IS NOT NULL
  constraint fk_visits_appointment_exact
    foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id)
    references public.appointments(hospital_id, branch_id, department_id, doctor_id, patient_id, id)
    on delete restrict,
  constraint uq_visits_full_scope_id
    unique (hospital_id, branch_id, department_id, doctor_id, patient_id, id),
  unique (hospital_id, visit_code)
);

create index if not exists idx_visits_hospital_branch_status
  on public.visits (hospital_id, branch_id, visit_status);
create index if not exists idx_visits_patient_hospital
  on public.visits (patient_id, hospital_id, created_at desc);

drop trigger if exists trg_visits_updated_at on public.visits;
create trigger trg_visits_updated_at
  before update on public.visits
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. QUEUE SESSIONS (Doctor + Department + Branch + Hospital + Date Scoped)
-- ----------------------------------------------------------------------------
create table if not exists public.queue_sessions (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  department_id uuid not null,
  doctor_id uuid not null,
  session_date date not null,
  session_label text not null default 'OPD Session',
  is_paused boolean not null default false,
  pause_reason text,
  paused_at timestamptz,
  delay_minutes integer not null default 0 check (delay_minutes >= 0 and delay_minutes <= 480),
  delay_reason text,
  next_token_sequence integer not null default 0 check (next_token_sequence >= 0),
  revision bigint not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_queue_sessions_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete cascade,
  constraint fk_queue_sessions_hospital_branch_department
    foreign key (hospital_id, branch_id, department_id)
    references public.departments(hospital_id, branch_id, id)
    on delete restrict,
  constraint fk_queue_sessions_doctor_scope
    foreign key (hospital_id, branch_id, department_id, doctor_id)
    references public.doctors(hospital_id, branch_id, department_id, id)
    on delete restrict,
  constraint uq_queue_sessions_full_scope_id
    unique (hospital_id, branch_id, department_id, doctor_id, id),
  constraint uq_queue_sessions_hospital_branch_doctor_id
    unique (hospital_id, branch_id, doctor_id, id),
  unique (hospital_id, branch_id, department_id, doctor_id, session_date, session_label)
);

create index if not exists idx_queue_sessions_doctor_date
  on public.queue_sessions (hospital_id, branch_id, doctor_id, session_date);

drop trigger if exists trg_queue_sessions_updated_at on public.queue_sessions;
create trigger trg_queue_sessions_updated_at
  before update on public.queue_sessions
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. QUEUE ENTRIES (Authoritative Ordered Tokens per Queue Session)
-- Enforces that session, hospital, branch, department, doctor, patient
-- registration, and optional appointment/visit all belong together.
-- ----------------------------------------------------------------------------
create table if not exists public.queue_entries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  department_id uuid not null,
  doctor_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid,
  visit_id uuid,
  token_number text not null,
  token_sequence integer not null check (token_sequence > 0),
  entry_type text not null check (entry_type in ('appointment', 'walk-in')),
  priority text not null default 'normal' check (priority in ('normal', 'emergency')),
  status text not null default 'waiting'
    check (status in ('waiting', 'called', 'in-consultation', 'completed', 'skipped', 'no-show', 'cancelled')),
  extended_status text not null default 'waiting'
    check (extended_status in ('checked-in', 'waiting', 'approaching', 'called', 'in-consultation', 'completed', 'skipped', 'no-show', 'cancelled', 'paused')),
  reason text,
  checked_in_at timestamptz not null default now(),
  called_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  actual_wait_minutes integer check (actual_wait_minutes is null or actual_wait_minutes >= 0),
  actual_consultation_minutes integer check (actual_consultation_minutes is null or actual_consultation_minutes >= 0),
  last_notified_ahead integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_queue_entries_session_full_scope
    foreign key (hospital_id, branch_id, department_id, doctor_id, session_id)
    references public.queue_sessions(hospital_id, branch_id, department_id, doctor_id, id)
    on delete cascade,
  constraint fk_queue_entries_patient_hospital_registration
    foreign key (hospital_id, patient_id)
    references public.patient_hospital_registrations(hospital_id, patient_id)
    on delete restrict,
  constraint fk_queue_entries_appointment_exact
    foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id)
    references public.appointments(hospital_id, branch_id, department_id, doctor_id, patient_id, id)
    on delete restrict,
  constraint fk_queue_entries_visit_exact
    foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, visit_id)
    references public.visits(hospital_id, branch_id, department_id, doctor_id, patient_id, id)
    on delete restrict,
  constraint uq_queue_entries_session_scope_id
    unique (hospital_id, branch_id, doctor_id, session_id, id),
  unique (session_id, token_sequence),
  unique (session_id, token_number)
);

-- Concurrency invariant: at most ONE patient can be in-consultation per session
create unique index if not exists idx_queue_entries_single_in_consultation
  on public.queue_entries (session_id)
  where status = 'in-consultation';

create index if not exists idx_queue_entries_session_active
  on public.queue_entries (session_id, status, token_sequence);
create index if not exists idx_queue_entries_hospital_branch_doctor
  on public.queue_entries (hospital_id, branch_id, doctor_id, status);
create index if not exists idx_queue_entries_patient_active
  on public.queue_entries (patient_id, hospital_id, status);

drop trigger if exists trg_queue_entries_updated_at on public.queue_entries;
create trigger trg_queue_entries_updated_at
  before update on public.queue_entries
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. QUEUE EVENTS (Immutable Audit Trail of All Queue Transitions)
-- Enforces that session, optional queue_entry, hospital, branch, and doctor
-- all belong to the exact same queue session scope.
-- ----------------------------------------------------------------------------
create table if not exists public.queue_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  queue_entry_id uuid,
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  doctor_id uuid not null,
  event_type text not null
    check (event_type in (
      'CHECK_IN',
      'WALK_IN_REGISTERED',
      'CALLED_NEXT',
      'CONSULTATION_STARTED',
      'CONSULTATION_COMPLETED',
      'SKIPPED',
      'NO_SHOW',
      'CANCELLED',
      'QUEUE_PAUSED',
      'QUEUE_RESUMED',
      'DELAY_REPORTED',
      'REASSIGNED'
    )),
  from_status text,
  to_status text,
  actor_uid text references public.user_profiles(firebase_uid) on delete set null,
  actor_role public.platform_role not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint fk_queue_events_session_scope
    foreign key (hospital_id, branch_id, doctor_id, session_id)
    references public.queue_sessions(hospital_id, branch_id, doctor_id, id)
    on delete cascade,
  -- MATCH SIMPLE: enforced whenever queue_entry_id IS NOT NULL
  constraint fk_queue_events_entry_scope
    foreign key (hospital_id, branch_id, doctor_id, session_id, queue_entry_id)
    references public.queue_entries(hospital_id, branch_id, doctor_id, session_id, id)
    on delete restrict
);

create index if not exists idx_queue_events_session_created
  on public.queue_events (session_id, created_at desc);
create index if not exists idx_queue_events_hospital_branch
  on public.queue_events (hospital_id, branch_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 11. NOTIFICATIONS (Deduplicated, Hospital/Branch/Recipient Scoped)
-- Enforces branch ownership whenever branch_id is specified.
-- ----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid,
  patient_id uuid references public.patients(id) on delete cascade,
  doctor_id uuid references public.doctors(id) on delete set null,
  recipient_uid text references public.user_profiles(firebase_uid) on delete set null,
  recipient_role text not null
    check (recipient_role in ('patient', 'doctor', 'admin', 'receptionist', 'pharmacist', 'all')),
  category text not null
    check (category in (
      'appointment', 'checkin', 'queue', 'delay', 'consultation',
      'admission', 'discharge', 'laboratory', 'pharmacy', 'package',
      'medical-records', 'promotion', 'announcement'
    )),
  notification_type text not null,
  title text not null,
  message text not null,
  queue_entry_id uuid references public.queue_entries(id) on delete set null,
  appointment_id uuid references public.appointments(id) on delete set null,
  visit_id uuid references public.visits(id) on delete set null,
  token_number text,
  dedupe_key text,
  channel text not null default 'in-app'
    check (channel in ('in-app', 'push', 'sms', 'whatsapp', 'email')),
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  -- MATCH SIMPLE: enforced whenever branch_id IS NOT NULL
  constraint fk_notifications_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict
);

-- Enforce notification deduplication at the database level
create unique index if not exists idx_notifications_hospital_dedupe
  on public.notifications (hospital_id, dedupe_key)
  where dedupe_key is not null;

create index if not exists idx_notifications_patient_created
  on public.notifications (patient_id, created_at desc)
  where patient_id is not null;
create index if not exists idx_notifications_hospital_branch_role
  on public.notifications (hospital_id, branch_id, recipient_role, created_at desc);

-- ----------------------------------------------------------------------------
-- ENABLE RLS ON ALL NEW TABLES (Default-Deny until Phase C policies are applied)
-- ----------------------------------------------------------------------------
alter table public.departments enable row level security;
alter table public.doctors enable row level security;
alter table public.staff enable row level security;
alter table public.patients enable row level security;
alter table public.patient_hospital_registrations enable row level security;
alter table public.appointments enable row level security;
alter table public.visits enable row level security;
alter table public.queue_sessions enable row level security;
alter table public.queue_entries enable row level security;
alter table public.queue_events enable row level security;
alter table public.notifications enable row level security;

-- ===== 003_mediflow_pharmacy_and_medical_records_schema.sql =====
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

-- ===== 004_mediflow_rls_and_transactional_ops.sql =====
-- ============================================================================
-- MediFlow AI — Migration 004: Complete Row Level Security (Phase C),
-- Pharmacy/Records Composite FK Hardening, Transactional Queue/Pharmacy/Consent
-- RPCs (Phase E/D), Private Storage Bucket Policies & Realtime Publication
-- ============================================================================
-- Non-destructive, idempotent PostgreSQL migration.
-- Builds on 001, 002, and 003 without altering 001.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. SELF-HEAL: databases whose 002 was applied from an older variant lack the tenant-scope
--    composite UNIQUE/FK constraints that this migration depends on. No-op on healthy databases.
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select * from (values
      (1,  'hospital_branches', 'uq_hospital_branches_hospital_id_id', 'unique (hospital_id, id)'),
      (2,  'departments', 'fk_departments_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (3,  'departments', 'uq_departments_hospital_branch_id', 'unique (hospital_id, branch_id, id)'),
      (4,  'doctors', 'fk_doctors_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (5,  'doctors', 'fk_doctors_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (6,  'doctors', 'uq_doctors_tenant_scope_id', 'unique (hospital_id, branch_id, department_id, id)'),
      (7,  'staff', 'fk_staff_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (8,  'staff', 'fk_staff_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (9,  'patient_hospital_registrations', 'fk_patient_hosp_reg_hospital_branch', 'foreign key (hospital_id, primary_branch_id) references public.hospital_branches(hospital_id, id) on delete restrict'),
      (10, 'patient_hospital_registrations', 'uq_patient_hosp_reg_hospital_patient', 'unique (hospital_id, patient_id)'),
      (11, 'patient_hospital_registrations', 'uq_patient_hosp_reg_hospital_patient_id', 'unique (hospital_id, patient_id, id)'),
      (12, 'appointments', 'fk_appointments_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (13, 'appointments', 'fk_appointments_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (14, 'appointments', 'fk_appointments_doctor_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id) references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict'),
      (15, 'appointments', 'fk_appointments_patient_hospital_registration_pair', 'foreign key (hospital_id, patient_id) references public.patient_hospital_registrations(hospital_id, patient_id) on delete restrict'),
      (16, 'appointments', 'fk_appointments_patient_registration_exact', 'foreign key (hospital_id, patient_id, patient_registration_id) references public.patient_hospital_registrations(hospital_id, patient_id, id) on delete restrict'),
      (17, 'appointments', 'uq_appointments_full_scope_id', 'unique (hospital_id, branch_id, department_id, doctor_id, patient_id, id)'),
      (18, 'visits', 'fk_visits_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (19, 'visits', 'fk_visits_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (20, 'visits', 'fk_visits_doctor_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id) references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict'),
      (21, 'visits', 'fk_visits_patient_hospital_registration', 'foreign key (hospital_id, patient_id) references public.patient_hospital_registrations(hospital_id, patient_id) on delete restrict'),
      (22, 'visits', 'fk_visits_appointment_exact', 'foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id) references public.appointments(hospital_id, branch_id, department_id, doctor_id, patient_id, id) on delete restrict'),
      (23, 'visits', 'uq_visits_full_scope_id', 'unique (hospital_id, branch_id, department_id, doctor_id, patient_id, id)'),
      (24, 'queue_sessions', 'fk_queue_sessions_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (25, 'queue_sessions', 'fk_queue_sessions_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (26, 'queue_sessions', 'fk_queue_sessions_doctor_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id) references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict'),
      (27, 'queue_sessions', 'uq_queue_sessions_full_scope_id', 'unique (hospital_id, branch_id, department_id, doctor_id, id)'),
      (28, 'queue_sessions', 'uq_queue_sessions_hospital_branch_doctor_id', 'unique (hospital_id, branch_id, doctor_id, id)'),
      (29, 'queue_entries', 'fk_queue_entries_session_full_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id, session_id) references public.queue_sessions(hospital_id, branch_id, department_id, doctor_id, id) on delete cascade'),
      (30, 'queue_entries', 'fk_queue_entries_patient_hospital_registration', 'foreign key (hospital_id, patient_id) references public.patient_hospital_registrations(hospital_id, patient_id) on delete restrict'),
      (31, 'queue_entries', 'fk_queue_entries_appointment_exact', 'foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id) references public.appointments(hospital_id, branch_id, department_id, doctor_id, patient_id, id) on delete restrict'),
      (32, 'queue_entries', 'fk_queue_entries_visit_exact', 'foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, visit_id) references public.visits(hospital_id, branch_id, department_id, doctor_id, patient_id, id) on delete restrict'),
      (33, 'queue_entries', 'uq_queue_entries_session_scope_id', 'unique (hospital_id, branch_id, doctor_id, session_id, id)'),
      (34, 'queue_events', 'fk_queue_events_session_scope', 'foreign key (hospital_id, branch_id, doctor_id, session_id) references public.queue_sessions(hospital_id, branch_id, doctor_id, id) on delete cascade'),
      (35, 'queue_events', 'fk_queue_events_entry_scope', 'foreign key (hospital_id, branch_id, doctor_id, session_id, queue_entry_id) references public.queue_entries(hospital_id, branch_id, doctor_id, session_id, id) on delete restrict'),
      (36, 'notifications', 'fk_notifications_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete restrict')
    ) as t(ord, tbl, cname, def)
    order by ord
  loop
    if not exists (select 1 from pg_constraint where conname = r.cname and connamespace = 'public'::regnamespace) then
      begin
        execute format('alter table public.%I add constraint %I %s', r.tbl, r.cname, r.def);
      exception when duplicate_object or duplicate_table then null;
      end;
    end if;
  end loop;
end $$;


-- ----------------------------------------------------------------------------
-- 0. MINIMUM-PRIVILEGE SCHEMA, TABLE & SEQUENCE GRANTS (Fixes 42501 safely)
-- - Every role is explicitly revoked first so prior broad grants (TRUNCATE,
--   REFERENCES, TRIGGER, UPDATE/DELETE on append-only tables) cannot survive.
-- - service_role receives DML on operational tables and SELECT, INSERT ONLY
--   on append-only audit/log/event/payment tables — never TRUNCATE/TRIGGER and
--   no wildcard ALTER DEFAULT PRIVILEGES.
-- - authenticated receives ONLY the minimum DML required per table (audit_logs
--   is SELECT-only; append-only tables NEVER get UPDATE or DELETE; global tables
--   NEVER get DELETE). Every authenticated operation remains gated by RLS.
-- - anon and PUBLIC are revoked from all public table & sequence access.
-- ----------------------------------------------------------------------------
do $$ begin
  revoke all on all tables in schema public from public;
  revoke all on all sequences in schema public from public;

  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on all tables in schema public from service_role;
    revoke all on all sequences in schema public from service_role;
    grant usage on schema public to service_role;
    grant select, insert, update, delete on all tables in schema public to service_role;
    -- Enforce append-only restrictions for service_role immediately in 004
    revoke update, delete, truncate on table
      public.audit_logs,
      public.hospital_approval_history,
      public.queue_events,
      public.pharmacy_inventory_logs,
      public.pharmacy_payments,
      public.document_access_audit_events
    from service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant usage on schema public to authenticated;
    revoke all on all tables in schema public from authenticated;
    revoke truncate on all tables in schema public from authenticated;
    grant usage, select on all sequences in schema public to authenticated;

    -- Read-mostly / Super-Admin-managed platform tables (NO DELETE for authenticated)
    grant select, update on public.user_profiles to authenticated;
    grant select, insert, update on public.hospitals to authenticated;
    grant select, insert, update, delete on public.hospital_branches to authenticated;
    grant select, insert, update on public.hospital_applications to authenticated;
    grant select, insert, update on public.hospital_documents to authenticated;
    grant select, insert, update on public.hospital_memberships to authenticated;
    grant select, insert, update on public.hospital_admin_invitations to authenticated;
    grant select, insert, update, delete on public.hospital_promotions to authenticated;

    -- Append-only governance & audit tables (audit_logs is SELECT-only for authenticated)
    grant select, insert on public.hospital_approval_history to authenticated;
    grant select on public.audit_logs to authenticated;
    grant select, insert on public.queue_events to authenticated;
    grant select, insert on public.pharmacy_inventory_logs to authenticated;
    grant select, insert on public.pharmacy_payments to authenticated;
    grant select, insert on public.document_access_audit_events to authenticated;

    -- Clinical & operational tables (RLS enforces tenant/branch/role isolation)
    grant select, insert, update, delete on public.departments to authenticated;
    grant select, insert, update on public.doctors to authenticated;
    grant select, insert, update on public.staff to authenticated;
    grant select, insert, update on public.patients to authenticated;
    grant select, insert, update on public.patient_hospital_registrations to authenticated;
    grant select, insert, update on public.appointments to authenticated;
    grant select, insert, update on public.visits to authenticated;
    grant select, insert, update on public.queue_sessions to authenticated;
    grant select, insert, update on public.queue_entries to authenticated;
    grant select, update on public.notifications to authenticated;

    -- Pharmacy & medical records tables (NO DELETE on medical records/consents)
    grant select, insert, update on public.pharmacy_stores to authenticated;
    grant select, insert, update on public.pharmacy_inventory_items to authenticated;
    grant select, insert, update on public.pharmacy_orders to authenticated;
    grant select, insert, update, delete on public.pharmacy_order_items to authenticated;
    grant select, insert, update on public.pharmacy_bills to authenticated;
    grant select, insert, update on public.patient_medical_documents to authenticated;
    grant select, insert, update on public.document_access_requests to authenticated;
    grant select, insert, update on public.document_access_approvals to authenticated;
    grant select, insert on public.document_auth_codes to authenticated;
    grant select, update on public.document_access_sessions to authenticated;
  end if;

  revoke truncate on all tables in schema public from public;
end $$;

-- ----------------------------------------------------------------------------
-- 1. COMPOSITE RELATIONAL INTEGRITY HARDENING FOR 003 PHARMACY & MEDICAL TABLES
-- Step 1.0: Preflight validation of existing rows BEFORE adding composite FKs.
-- Aborts early with exact table names and offending counts if any cross-tenant
-- or orphaned rows exist, preventing partial migration states.
-- ----------------------------------------------------------------------------
do $$
declare
  v_cnt bigint;
  v_violations text := '';
begin
  select count(*) into v_cnt
  from public.pharmacy_stores ps
  where not exists (
    select 1 from public.hospital_branches hb
    where hb.hospital_id = ps.hospital_id and hb.id = ps.branch_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_stores->hospital_branches(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.pharmacy_inventory_items pii
  where not exists (
    select 1 from public.pharmacy_stores ps
    where ps.hospital_id = pii.hospital_id
      and ps.branch_id = pii.branch_id
      and ps.id = pii.pharmacy_store_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_inventory_items->pharmacy_stores(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.pharmacy_orders po
  where not exists (
    select 1 from public.pharmacy_stores ps
    where ps.hospital_id = po.hospital_id
      and ps.branch_id = po.branch_id
      and ps.id = po.pharmacy_store_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_orders->pharmacy_stores(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.pharmacy_order_items poi
  where not exists (
    select 1 from public.pharmacy_orders po
    where po.hospital_id = poi.hospital_id
      and po.branch_id = poi.branch_id
      and po.id = poi.pharmacy_order_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_order_items->pharmacy_orders(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.pharmacy_inventory_logs pil
  where not exists (
    select 1 from public.pharmacy_inventory_items pii
    where pii.hospital_id = pil.hospital_id
      and pii.branch_id = pil.branch_id
      and pii.id = pil.inventory_item_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_inventory_logs->pharmacy_inventory_items(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.pharmacy_bills pb
  where not exists (
    select 1 from public.pharmacy_orders po
    where po.hospital_id = pb.hospital_id
      and po.branch_id = pb.branch_id
      and po.id = pb.pharmacy_order_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_bills->pharmacy_orders(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.pharmacy_payments pp
  where not exists (
    select 1 from public.pharmacy_bills pb
    where pb.hospital_id = pp.hospital_id
      and pb.branch_id = pp.branch_id
      and pb.id = pp.pharmacy_bill_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' pharmacy_payments->pharmacy_bills(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.patient_medical_documents pmd
  where not exists (
    select 1 from public.hospital_branches hb
    where hb.hospital_id = pmd.hospital_id and hb.id = pmd.branch_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' patient_medical_documents->hospital_branches(%s);', v_cnt);
  end if;

  select count(*) into v_cnt
  from public.document_access_requests dar
  where not exists (
    select 1 from public.doctors d
    where d.hospital_id = dar.hospital_id
      and d.branch_id = dar.branch_id
      and d.department_id = dar.department_id
      and d.id = dar.doctor_id
  );
  if v_cnt > 0 then
    v_violations := v_violations || format(' document_access_requests->doctors(%s);', v_cnt);
  end if;

  if v_violations <> '' then
    raise exception 'Migration 004 preflight failed: cross-tenant or orphaned rows must be remediated before adding composite FKs:%', v_violations
      using errcode = '23503';
  end if;
end $$;

do $$ begin
  alter table public.pharmacy_stores
    add constraint uq_pharmacy_stores_tenant_id unique (hospital_id, branch_id, id);
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_stores
    add constraint fk_pharmacy_stores_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_inventory_items
    add constraint uq_pharmacy_inv_tenant_id unique (hospital_id, branch_id, id);
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_inventory_items
    add constraint fk_pharmacy_inv_store_tenant
    foreign key (hospital_id, branch_id, pharmacy_store_id)
    references public.pharmacy_stores(hospital_id, branch_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_orders
    add constraint uq_pharmacy_orders_tenant_id unique (hospital_id, branch_id, id);
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_orders
    add constraint fk_pharmacy_orders_store_tenant
    foreign key (hospital_id, branch_id, pharmacy_store_id)
    references public.pharmacy_stores(hospital_id, branch_id, id) on delete restrict;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_order_items
    add constraint fk_pharmacy_order_items_order_tenant
    foreign key (hospital_id, branch_id, pharmacy_order_id)
    references public.pharmacy_orders(hospital_id, branch_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_inventory_logs
    add constraint fk_pharmacy_inv_logs_item_tenant
    foreign key (hospital_id, branch_id, inventory_item_id)
    references public.pharmacy_inventory_items(hospital_id, branch_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_bills
    add constraint uq_pharmacy_bills_tenant_id unique (hospital_id, branch_id, id);
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_bills
    add constraint fk_pharmacy_bills_order_tenant
    foreign key (hospital_id, branch_id, pharmacy_order_id)
    references public.pharmacy_orders(hospital_id, branch_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.pharmacy_payments
    add constraint fk_pharmacy_payments_bill_tenant
    foreign key (hospital_id, branch_id, pharmacy_bill_id)
    references public.pharmacy_bills(hospital_id, branch_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

-- Idempotency key on pharmacy_payments to prevent duplicate payment processing
alter table public.pharmacy_payments
  add column if not exists idempotency_key text;

create unique index if not exists idx_pharmacy_payments_idempotency
  on public.pharmacy_payments (hospital_id, idempotency_key)
  where idempotency_key is not null;

-- Attempt counter on document_auth_codes for brute-force protection
alter table public.document_auth_codes
  add column if not exists attempt_count integer not null default 0 check (attempt_count >= 0),
  add column if not exists max_attempts integer not null default 5 check (max_attempts between 1 and 10);

do $$ begin
  alter table public.patient_medical_documents
    add constraint fk_patient_med_docs_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete cascade;
exception when duplicate_object or duplicate_table then null; end $$;

do $$ begin
  alter table public.document_access_requests
    add constraint fk_doc_access_req_doctor_tenant
    foreign key (hospital_id, branch_id, department_id, doctor_id)
    references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict;
exception when duplicate_object or duplicate_table then null; end $$;

-- ----------------------------------------------------------------------------
-- 2. AUTHORIZATION HELPER FUNCTIONS (Fixed search_path, non-recursive)
-- ----------------------------------------------------------------------------
create or replace function public.is_active_user()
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
      and up.active = true
  );
$$;

create or replace function public.is_active_hospital_member(target_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    join public.hospitals h on h.id = hm.hospital_id
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.active = true
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_hospital_role(
  target_hospital_id uuid,
  allowed_roles public.platform_role[]
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    join public.hospitals h on h.id = hm.hospital_id
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_branch_access(
  target_hospital_id uuid,
  target_branch_id uuid,
  allowed_roles public.platform_role[]
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    join public.hospitals h on h.id = hm.hospital_id
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.role = 'hospital_admin'
        or hm.branch_id = target_branch_id
      )
  );
$$;

create or replace function public.is_own_patient_record(target_patient_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.patients p
    join public.user_profiles up on up.firebase_uid = p.user_uid
    where p.id = target_patient_id
      and p.user_uid = public.current_firebase_uid()
      and p.active = true
      and up.active = true
  );
$$;

create or replace function public.is_own_doctor_record(target_doctor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.doctors d
    join public.hospitals h on h.id = d.hospital_id
    join public.hospital_memberships hm
      on hm.user_uid = d.user_uid and hm.hospital_id = d.hospital_id and hm.role = 'doctor'
    join public.user_profiles up on up.firebase_uid = d.user_uid
    where d.id = target_doctor_id
      and d.user_uid = public.current_firebase_uid()
      and d.active = true
      and hm.active = true
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.can_access_assigned_patient(
  target_hospital_id uuid,
  target_patient_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.doctors d
    join public.hospitals h on h.id = d.hospital_id
    join public.hospital_memberships hm
      on hm.user_uid = d.user_uid and hm.hospital_id = d.hospital_id and hm.role = 'doctor'
    where d.user_uid = public.current_firebase_uid()
      and d.hospital_id = target_hospital_id
      and d.active = true
      and hm.active = true
      and hm.revoked_at is null
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        exists (
          select 1 from public.appointments a
          where a.hospital_id = target_hospital_id
            and a.doctor_id = d.id
            and a.patient_id = target_patient_id
        )
        or exists (
          select 1 from public.visits v
          where v.hospital_id = target_hospital_id
            and v.doctor_id = d.id
            and v.patient_id = target_patient_id
        )
      )
  );
$$;

create or replace function public.has_active_document_session(
  target_hospital_id uuid,
  target_patient_id uuid,
  doc_category text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.document_access_sessions das
    join public.doctors d on d.id = das.doctor_id
    join public.user_profiles up on up.firebase_uid = d.user_uid
    join public.hospital_memberships hm
      on hm.user_uid = d.user_uid
     and hm.hospital_id = das.hospital_id
     and hm.role = 'doctor'
    join public.hospitals h on h.id = das.hospital_id
    where d.user_uid = public.current_firebase_uid()
      and d.active = true
      and up.active = true
      and hm.active = true
      and hm.revoked_at is null
      and das.hospital_id = target_hospital_id
      and das.patient_id = target_patient_id
      and das.status = 'ACTIVE'
      and das.expires_at > now()
      and das.revoked_at is null
      and doc_category = any(das.approved_categories)
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

-- Tighten 001 helper so revoked memberships or deactivated users cannot pass is_approved_hospital_member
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
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    join public.hospitals h on h.id = hm.hospital_id
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.active = true
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.can_manage_pharmacy_branch(
  target_hospital_id uuid,
  target_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_branch_access(
    target_hospital_id,
    target_branch_id,
    array['hospital_admin'::public.platform_role, 'pharmacist'::public.platform_role]
  );
$$;

-- Tighten function execution privileges on ALL SECURITY DEFINER helpers (001 + 004)
revoke all on function public.generate_mediflow_hospital_id() from public;
grant execute on function public.generate_mediflow_hospital_id() to service_role;

alter function public.current_firebase_uid() set search_path = public;
revoke all on function public.current_firebase_uid() from public;
grant execute on function public.current_firebase_uid() to authenticated, service_role;

alter function public.is_platform_super_admin() set search_path = public;
revoke all on function public.is_platform_super_admin() from public;
grant execute on function public.is_platform_super_admin() to authenticated, service_role;

alter function public.is_approved_hospital_member(uuid) set search_path = public;
revoke all on function public.is_approved_hospital_member(uuid) from public;
grant execute on function public.is_approved_hospital_member(uuid) to authenticated, service_role;

revoke all on function public.is_active_user() from public;
grant execute on function public.is_active_user() to authenticated, service_role;

revoke all on function public.is_active_hospital_member(uuid) from public;
grant execute on function public.is_active_hospital_member(uuid) to authenticated, service_role;

revoke all on function public.has_hospital_role(uuid, public.platform_role[]) from public;
grant execute on function public.has_hospital_role(uuid, public.platform_role[]) to authenticated, service_role;

revoke all on function public.has_branch_access(uuid, uuid, public.platform_role[]) from public;
grant execute on function public.has_branch_access(uuid, uuid, public.platform_role[]) to authenticated, service_role;

revoke all on function public.is_own_patient_record(uuid) from public;
grant execute on function public.is_own_patient_record(uuid) to authenticated, service_role;

revoke all on function public.is_own_doctor_record(uuid) from public;
grant execute on function public.is_own_doctor_record(uuid) to authenticated, service_role;

revoke all on function public.can_access_assigned_patient(uuid, uuid) from public;
grant execute on function public.can_access_assigned_patient(uuid, uuid) to authenticated, service_role;

revoke all on function public.has_active_document_session(uuid, uuid, text) from public;
grant execute on function public.has_active_document_session(uuid, uuid, text) to authenticated, service_role;

revoke all on function public.can_manage_pharmacy_branch(uuid, uuid) from public;
grant execute on function public.can_manage_pharmacy_branch(uuid, uuid) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. COMPLETE ROW LEVEL SECURITY POLICIES (ALL 34 TABLES)
-- ----------------------------------------------------------------------------

-- 3.1 Harden 001 platform tables
drop policy if exists user_profiles_update_self_no_escalation on public.user_profiles;
create policy user_profiles_update_self_no_escalation on public.user_profiles
  for update using (firebase_uid = public.current_firebase_uid() and active = true)
  with check (
    firebase_uid = public.current_firebase_uid()
    and platform_role <> 'platform_super_admin'
    and active = true
    and platform_role = (
      select up.platform_role from public.user_profiles up
      where up.firebase_uid = public.current_firebase_uid()
    )
    and email_verified = (
      select up.email_verified from public.user_profiles up
      where up.firebase_uid = public.current_firebase_uid()
    )
    and mfa_enrolled = (
      select up.mfa_enrolled from public.user_profiles up
      where up.firebase_uid = public.current_firebase_uid()
    )
  );

drop policy if exists hospital_branches_select_authorized on public.hospital_branches;
create policy hospital_branches_select_authorized on public.hospital_branches
  for select using (
    public.is_platform_super_admin()
    or public.is_active_hospital_member(hospital_branches.hospital_id)
    or exists (
      select 1 from public.hospitals h
      where h.id = hospital_branches.hospital_id
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
        and hospital_branches.active = true
    )
  );

drop policy if exists hospital_branches_write_admin on public.hospital_branches;
create policy hospital_branches_write_admin on public.hospital_branches
  for all using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists hospital_memberships_select_authorized on public.hospital_memberships;
create policy hospital_memberships_select_authorized on public.hospital_memberships
  for select using (
    public.is_platform_super_admin()
    or user_uid = public.current_firebase_uid()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists hospital_memberships_write_authorized on public.hospital_memberships;
create policy hospital_memberships_write_authorized on public.hospital_memberships
  for all using (
    public.is_platform_super_admin()
    or (
      public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
      and role in ('receptionist', 'doctor', 'pharmacist')
    )
  )
  with check (
    role <> 'platform_super_admin'
    and (
      public.is_platform_super_admin()
      or (
        public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
        and role in ('receptionist', 'doctor', 'pharmacist')
      )
    )
  );

drop policy if exists hospital_admin_invitations_super_admin on public.hospital_admin_invitations;
create policy hospital_admin_invitations_super_admin on public.hospital_admin_invitations
  for all using (public.is_platform_super_admin())
  with check (public.is_platform_super_admin());

drop policy if exists applications_insert_authenticated on public.hospital_applications;
create policy applications_insert_authenticated on public.hospital_applications
  for insert with check (
    public.is_platform_super_admin()
    or (
      applicant_uid = public.current_firebase_uid()
      and status in ('DRAFT', 'SUBMITTED')
      and hospital_id is null
    )
  );

drop policy if exists applications_update_super_admin_or_draft_owner on public.hospital_applications;
create policy applications_update_super_admin_or_draft_owner on public.hospital_applications
  for update using (
    public.is_platform_super_admin()
    or (
      applicant_uid = public.current_firebase_uid()
      and status in ('DRAFT', 'ADDITIONAL_DOCUMENTS_REQUIRED')
    )
  )
  with check (
    public.is_platform_super_admin()
    or (
      applicant_uid = public.current_firebase_uid()
      and status in ('DRAFT', 'SUBMITTED', 'RESUBMITTED')
    )
  );

drop policy if exists hospital_documents_insert_owner_or_super on public.hospital_documents;
create policy hospital_documents_insert_owner_or_super on public.hospital_documents
  for insert with check (
    public.is_platform_super_admin()
    or (
      uploaded_by_uid = public.current_firebase_uid()
      and verification_status = 'PENDING_VERIFICATION'
      and exists (
        select 1 from public.hospital_applications ha
        where ha.id = application_id
          and ha.applicant_uid = public.current_firebase_uid()
      )
    )
  );

drop policy if exists hospital_documents_update_super_only on public.hospital_documents;
create policy hospital_documents_update_super_only on public.hospital_documents
  for update using (public.is_platform_super_admin())
  with check (public.is_platform_super_admin());

-- Tighten 001 promotions policy to require APPROVED + operational_active hospital
drop policy if exists promotions_select_active_hospital on public.hospital_promotions;
create policy promotions_select_active_hospital on public.hospital_promotions
  for select using (
    public.is_platform_super_admin()
    or public.is_active_hospital_member(hospital_id)
    or (
      active = true
      and valid_until >= current_date
      and exists (
        select 1 from public.hospitals h
        where h.id = hospital_id
          and h.onboarding_status = 'APPROVED'
          and h.operational_active = true
      )
    )
  );

drop policy if exists promotions_write_hospital_admin on public.hospital_promotions;
create policy promotions_write_hospital_admin on public.hospital_promotions
  for all using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

-- Hospital approval history: append-only (replaces 001 approval_history_super_admin_only cleanly without duplicates)
drop policy if exists approval_history_super_admin_only on public.hospital_approval_history;
drop policy if exists hospital_approval_history_select_scoped on public.hospital_approval_history;
create policy hospital_approval_history_select_scoped on public.hospital_approval_history
  for select using (
    public.is_platform_super_admin()
    or exists (
      select 1 from public.hospital_applications ha
      where ha.id = application_id
        and ha.applicant_uid = public.current_firebase_uid()
    )
  );

drop policy if exists hospital_approval_history_insert_super_only on public.hospital_approval_history;
create policy hospital_approval_history_insert_super_only on public.hospital_approval_history
  for insert with check (public.is_platform_super_admin());

-- Audit logs: append-only, written exclusively by trusted backend service_role
-- (authenticated retains SELECT-only access via audit_logs_super_admin_only)
drop policy if exists audit_logs_insert_authenticated on public.audit_logs;

-- 3.2 Clinical Operations Tables (002)
drop policy if exists departments_select_scoped on public.departments;
create policy departments_select_scoped on public.departments
  for select using (
    public.is_platform_super_admin()
    or public.is_active_hospital_member(hospital_id)
    or (
      active = true
      and exists (
        select 1 from public.hospitals h
        where h.id = hospital_id and h.onboarding_status = 'APPROVED' and h.operational_active = true
      )
    )
  );

drop policy if exists departments_write_hospital_admin on public.departments;
create policy departments_write_hospital_admin on public.departments
  for all using (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists doctors_select_scoped on public.doctors;
create policy doctors_select_scoped on public.doctors
  for select using (
    public.is_platform_super_admin()
    or public.is_active_hospital_member(hospital_id)
    or (
      active = true
      and exists (
        select 1 from public.hospitals h
        where h.id = hospital_id and h.onboarding_status = 'APPROVED' and h.operational_active = true
      )
    )
  );

drop policy if exists doctors_write_admin_or_self_status on public.doctors;
drop policy if exists doctors_insert_hospital_admin on public.doctors;
create policy doctors_insert_hospital_admin on public.doctors
  for insert with check (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists doctors_update_admin_or_self_status on public.doctors;
create policy doctors_update_admin_or_self_status on public.doctors
  for update using (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_doctor_record(id)
  )
  with check (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_doctor_record(id)
  );

drop policy if exists staff_select_scoped on public.staff;
create policy staff_select_scoped on public.staff
  for select using (
    public.is_platform_super_admin()
    or user_uid = public.current_firebase_uid()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists staff_write_hospital_admin on public.staff;
create policy staff_write_hospital_admin on public.staff
  for all using (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists patients_select_scoped on public.patients;
create policy patients_select_scoped on public.patients
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patients.id)
    or exists (
      select 1 from public.patient_hospital_registrations phr
      where phr.patient_id = patients.id
        and (
          public.has_hospital_role(phr.hospital_id, array['hospital_admin'::public.platform_role])
          or public.has_branch_access(phr.hospital_id, phr.primary_branch_id, array['receptionist'::public.platform_role])
          or public.can_access_assigned_patient(phr.hospital_id, patients.id)
        )
    )
  );

drop policy if exists patients_write_scoped on public.patients;
drop policy if exists patients_insert_scoped on public.patients;
create policy patients_insert_scoped on public.patients
  for insert with check (
    user_uid = public.current_firebase_uid()
    or public.is_platform_super_admin()
    or exists (
      select 1 from public.hospital_memberships hm
      join public.hospitals h on h.id = hm.hospital_id
      where hm.user_uid = public.current_firebase_uid()
        and hm.role in ('hospital_admin', 'receptionist')
        and hm.active = true
        and hm.revoked_at is null
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
  );

drop policy if exists patients_update_scoped on public.patients;
create policy patients_update_scoped on public.patients
  for update using (
    public.is_own_patient_record(patients.id)
    or exists (
      select 1 from public.patient_hospital_registrations phr
      where phr.patient_id = patients.id
        and (
          public.has_hospital_role(phr.hospital_id, array['hospital_admin'::public.platform_role])
          or public.has_branch_access(phr.hospital_id, phr.primary_branch_id, array['receptionist'::public.platform_role])
        )
    )
  )
  with check (
    public.is_own_patient_record(patients.id)
    or exists (
      select 1 from public.patient_hospital_registrations phr
      where phr.patient_id = patients.id
        and (
          public.has_hospital_role(phr.hospital_id, array['hospital_admin'::public.platform_role])
          or public.has_branch_access(phr.hospital_id, phr.primary_branch_id, array['receptionist'::public.platform_role])
        )
    )
  );

drop policy if exists patient_registrations_select_scoped on public.patient_hospital_registrations;
create policy patient_registrations_select_scoped on public.patient_hospital_registrations
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.has_branch_access(hospital_id, primary_branch_id, array['receptionist'::public.platform_role])
    or public.can_access_assigned_patient(hospital_id, patient_id)
  );

drop policy if exists patient_registrations_write_scoped on public.patient_hospital_registrations;
create policy patient_registrations_write_scoped on public.patient_hospital_registrations
  for all using (
    public.has_branch_access(hospital_id, primary_branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  )
  with check (
    public.has_branch_access(hospital_id, primary_branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
    or public.is_own_patient_record(patient_id)
  );

drop policy if exists appointments_select_scoped on public.appointments;
create policy appointments_select_scoped on public.appointments
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists appointments_write_scoped on public.appointments;
create policy appointments_write_scoped on public.appointments
  for all using (
    public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  )
  with check (
    public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists visits_select_scoped on public.visits;
create policy visits_select_scoped on public.visits
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists visits_write_scoped on public.visits;
create policy visits_write_scoped on public.visits
  for all using (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  )
  with check (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists queue_sessions_select_scoped on public.queue_sessions;
create policy queue_sessions_select_scoped on public.queue_sessions
  for select using (
    public.is_platform_super_admin()
    or public.is_own_doctor_record(queue_sessions.doctor_id)
    or public.has_branch_access(queue_sessions.hospital_id, queue_sessions.branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
    or exists (
      select 1 from public.queue_entries qe
      where qe.session_id = queue_sessions.id
        and public.is_own_patient_record(qe.patient_id)
    )
  );

drop policy if exists queue_sessions_write_scoped on public.queue_sessions;
create policy queue_sessions_write_scoped on public.queue_sessions
  for all using (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  )
  with check (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists queue_entries_select_scoped on public.queue_entries;
create policy queue_entries_select_scoped on public.queue_entries
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists queue_entries_write_scoped on public.queue_entries;
create policy queue_entries_write_scoped on public.queue_entries
  for all using (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  )
  with check (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

-- Queue events: immutable (SELECT + INSERT only; no UPDATE/DELETE)
drop policy if exists queue_events_select_scoped on public.queue_events;
create policy queue_events_select_scoped on public.queue_events
  for select using (
    public.is_platform_super_admin()
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists queue_events_insert_scoped on public.queue_events;
create policy queue_events_insert_scoped on public.queue_events
  for insert with check (
    public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists notifications_select_scoped on public.notifications;
create policy notifications_select_scoped on public.notifications
  for select using (
    public.is_platform_super_admin()
    or recipient_uid = public.current_firebase_uid()
    or (patient_id is not null and public.is_own_patient_record(patient_id))
    or (doctor_id is not null and public.is_own_doctor_record(doctor_id))
    or (
      branch_id is not null
      and public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'pharmacist'::public.platform_role])
    )
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists notifications_update_read_own on public.notifications;
create policy notifications_update_read_own on public.notifications
  for update using (
    recipient_uid = public.current_firebase_uid()
    or (patient_id is not null and public.is_own_patient_record(patient_id))
    or (doctor_id is not null and public.is_own_doctor_record(doctor_id))
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    recipient_uid = public.current_firebase_uid()
    or (patient_id is not null and public.is_own_patient_record(patient_id))
    or (doctor_id is not null and public.is_own_doctor_record(doctor_id))
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

-- 3.3 Branch-Isolated Pharmacy Tables (003)
drop policy if exists pharmacy_stores_select_scoped on public.pharmacy_stores;
create policy pharmacy_stores_select_scoped on public.pharmacy_stores
  for select using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (
      active = true
      and exists (
        select 1 from public.hospitals h
        where h.id = hospital_id and h.onboarding_status = 'APPROVED' and h.operational_active = true
      )
    )
  );

drop policy if exists pharmacy_stores_write_scoped on public.pharmacy_stores;
create policy pharmacy_stores_write_scoped on public.pharmacy_stores
  for all using (public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]))
  with check (public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));

drop policy if exists pharmacy_inventory_select_scoped on public.pharmacy_inventory_items;
create policy pharmacy_inventory_select_scoped on public.pharmacy_inventory_items
  for select using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (
      active = true
      and quantity_on_hand > 0
      and expiry_date > current_date
      and exists (
        select 1 from public.hospitals h
        where h.id = hospital_id and h.onboarding_status = 'APPROVED' and h.operational_active = true
      )
    )
  );

drop policy if exists pharmacy_inventory_write_scoped on public.pharmacy_inventory_items;
create policy pharmacy_inventory_write_scoped on public.pharmacy_inventory_items
  for all using (public.can_manage_pharmacy_branch(hospital_id, branch_id))
  with check (public.can_manage_pharmacy_branch(hospital_id, branch_id));

drop policy if exists pharmacy_inv_logs_select_scoped on public.pharmacy_inventory_logs;
create policy pharmacy_inv_logs_select_scoped on public.pharmacy_inventory_logs
  for select using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_inv_logs_insert_scoped on public.pharmacy_inventory_logs;
create policy pharmacy_inv_logs_insert_scoped on public.pharmacy_inventory_logs
  for insert with check (public.can_manage_pharmacy_branch(hospital_id, branch_id));

drop policy if exists pharmacy_orders_select_scoped on public.pharmacy_orders;
create policy pharmacy_orders_select_scoped on public.pharmacy_orders
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_orders_insert_patient on public.pharmacy_orders;
create policy pharmacy_orders_insert_patient on public.pharmacy_orders
  for insert with check (
    public.is_own_patient_record(patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_orders_update_scoped on public.pharmacy_orders;
create policy pharmacy_orders_update_scoped on public.pharmacy_orders
  for update using (
    public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (public.is_own_patient_record(patient_id) and status in ('REQUESTED', 'AWAITING_PAYMENT'))
  )
  with check (
    public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (public.is_own_patient_record(patient_id) and status = 'CANCELLED')
  );

drop policy if exists pharmacy_order_items_select_scoped on public.pharmacy_order_items;
create policy pharmacy_order_items_select_scoped on public.pharmacy_order_items
  for select using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or exists (
      select 1 from public.pharmacy_orders po
      where po.id = pharmacy_order_id and public.is_own_patient_record(po.patient_id)
    )
  );

drop policy if exists pharmacy_order_items_write_scoped on public.pharmacy_order_items;
create policy pharmacy_order_items_write_scoped on public.pharmacy_order_items
  for all using (public.can_manage_pharmacy_branch(hospital_id, branch_id))
  with check (
    public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or exists (
      select 1 from public.pharmacy_orders po
      where po.id = pharmacy_order_id and public.is_own_patient_record(po.patient_id)
    )
  );

drop policy if exists pharmacy_bills_select_scoped on public.pharmacy_bills;
create policy pharmacy_bills_select_scoped on public.pharmacy_bills
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_bills_write_scoped on public.pharmacy_bills;
create policy pharmacy_bills_write_scoped on public.pharmacy_bills
  for all using (public.can_manage_pharmacy_branch(hospital_id, branch_id))
  with check (public.can_manage_pharmacy_branch(hospital_id, branch_id));

drop policy if exists pharmacy_payments_select_scoped on public.pharmacy_payments;
create policy pharmacy_payments_select_scoped on public.pharmacy_payments
  for select using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_payments_insert_scoped on public.pharmacy_payments;
create policy pharmacy_payments_insert_scoped on public.pharmacy_payments
  for insert with check (public.can_manage_pharmacy_branch(hospital_id, branch_id));

-- 3.4 Private Patient-Controlled Medical Records & Consent Workflow (003)
-- Receptionists and Pharmacists are STRICTLY EXCLUDED.
drop policy if exists patient_med_docs_select_scoped on public.patient_medical_documents;
create policy patient_med_docs_select_scoped on public.patient_medical_documents
  for select using (
    revoked_at is null
    and (
      public.is_own_patient_record(patient_id)
      or public.has_active_document_session(hospital_id, patient_id, category)
    )
  );

drop policy if exists patient_med_docs_insert_scoped on public.patient_medical_documents;
create policy patient_med_docs_insert_scoped on public.patient_medical_documents
  for insert with check (
    is_private = true
    and storage_bucket = 'private-medical-records'
    and uploaded_by_uid = public.current_firebase_uid()
    and (
      public.is_own_patient_record(patient_medical_documents.patient_id)
      or (
        (
          (
            patient_medical_documents.doctor_id is not null
            and public.is_own_doctor_record(patient_medical_documents.doctor_id)
            and public.has_branch_access(
              patient_medical_documents.hospital_id,
              patient_medical_documents.branch_id,
              array['doctor'::public.platform_role]
            )
          )
          or public.has_hospital_role(
            patient_medical_documents.hospital_id,
            array['hospital_admin'::public.platform_role]
          )
        )
        and exists (
          select 1 from public.patient_hospital_registrations phr
          where phr.hospital_id = patient_medical_documents.hospital_id
            and phr.patient_id = patient_medical_documents.patient_id
        )
      )
    )
  );

drop policy if exists patient_med_docs_update_owner on public.patient_medical_documents;
create policy patient_med_docs_update_owner on public.patient_medical_documents
  for update using (
    public.is_own_patient_record(patient_id)
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    is_private = true
    and storage_bucket = 'private-medical-records'
    and (
      public.is_own_patient_record(patient_id)
      or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    )
  );

drop policy if exists doc_access_req_select_scoped on public.document_access_requests;
create policy doc_access_req_select_scoped on public.document_access_requests
  for select using (
    public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
  );

drop policy if exists doc_access_req_insert_doctor on public.document_access_requests;
create policy doc_access_req_insert_doctor on public.document_access_requests
  for insert with check (public.is_own_doctor_record(doctor_id));

drop policy if exists doc_access_req_update_patient_or_doctor on public.document_access_requests;
drop policy if exists doc_access_req_update_patient on public.document_access_requests;
create policy doc_access_req_update_patient on public.document_access_requests
  for update using (public.is_own_patient_record(patient_id))
  with check (
    public.is_own_patient_record(patient_id)
    and status in ('APPROVED', 'CODE_GENERATED', 'REJECTED', 'CANCELLED', 'REVOKED')
  );

drop policy if exists doc_access_req_cancel_doctor on public.document_access_requests;
create policy doc_access_req_cancel_doctor on public.document_access_requests
  for update using (public.is_own_doctor_record(doctor_id) and status = 'PENDING_PATIENT_APPROVAL')
  with check (public.is_own_doctor_record(doctor_id) and status = 'CANCELLED');

drop policy if exists doc_access_approvals_scoped on public.document_access_approvals;
drop policy if exists doc_access_approvals_select_scoped on public.document_access_approvals;
create policy doc_access_approvals_select_scoped on public.document_access_approvals
  for select using (
    public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
  );

drop policy if exists doc_access_approvals_insert_patient on public.document_access_approvals;
create policy doc_access_approvals_insert_patient on public.document_access_approvals
  for insert with check (public.is_own_patient_record(patient_id));

drop policy if exists doc_access_approvals_update_patient on public.document_access_approvals;
create policy doc_access_approvals_update_patient on public.document_access_approvals
  for update using (public.is_own_patient_record(patient_id))
  with check (public.is_own_patient_record(patient_id));

-- Auth code hashes: patients see own metadata; doctors CANNOT read code_hash directly
drop policy if exists doc_auth_codes_patient_only on public.document_auth_codes;
create policy doc_auth_codes_patient_only on public.document_auth_codes
  for select using (public.is_own_patient_record(patient_id));

drop policy if exists doc_auth_codes_insert_patient on public.document_auth_codes;
create policy doc_auth_codes_insert_patient on public.document_auth_codes
  for insert with check (public.is_own_patient_record(patient_id));

drop policy if exists doc_access_sessions_scoped on public.document_access_sessions;
create policy doc_access_sessions_scoped on public.document_access_sessions
  for select using (
    public.is_own_patient_record(patient_id)
    or public.is_own_doctor_record(doctor_id)
  );

drop policy if exists doc_access_sessions_revoke_patient on public.document_access_sessions;
create policy doc_access_sessions_revoke_patient on public.document_access_sessions
  for update using (public.is_own_patient_record(patient_id))
  with check (public.is_own_patient_record(patient_id) and status = 'REVOKED');

-- Document access audit events: immutable (SELECT + strictly actor/tenant-scoped INSERT only)
drop policy if exists doc_access_audit_select_scoped on public.document_access_audit_events;
create policy doc_access_audit_select_scoped on public.document_access_audit_events
  for select using (
    public.is_platform_super_admin()
    or (patient_id is not null and public.is_own_patient_record(patient_id))
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );

drop policy if exists doc_access_audit_insert_auth on public.document_access_audit_events;
create policy doc_access_audit_insert_auth on public.document_access_audit_events
  for insert with check (
    public.is_active_user()
    and actor_uid = public.current_firebase_uid()
    and (
      public.is_platform_super_admin()
      or (patient_id is not null and public.is_own_patient_record(patient_id))
      or public.is_active_hospital_member(hospital_id)
    )
  );

-- ----------------------------------------------------------------------------
-- 4. TRANSACTIONAL ROW-LOCKED QUEUE & PHARMACY RPCs (Phase E & Pharmacy)
-- Authoritative server-side actor identity & role validation:
--   - Derives actor_uid from verified JWT claims when present, falling back to
--     server-verified p_actor_uid for service_role backend calls; rejects blank UIDs.
--   - Validates actor exists, is active, hospital is operational, and actor holds
--     an authorized role for the exact target hospital/branch/doctor session.
--   - Derives effective actor_role from authoritative DB memberships (never trusts
--     caller-supplied p_actor_role).
-- ----------------------------------------------------------------------------

-- 4.1 Atomic Queue Check-In / Walk-In with SELECT ... FOR UPDATE on queue_sessions
create or replace function public.rpc_queue_enqueue(
  p_session_id uuid,
  p_patient_id uuid,
  p_entry_type text,
  p_priority text default 'normal',
  p_appointment_id uuid default null,
  p_visit_id uuid default null,
  p_reason text default null,
  p_actor_uid text default null,
  p_actor_role public.platform_role default 'receptionist'
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.queue_sessions%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_effective_role public.platform_role;
  v_hospital_ok boolean;
  v_next_seq integer;
  v_token text;
  v_entry public.queue_entries%rowtype;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_queue_enqueue'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  -- Lock session row to prevent concurrent duplicate token numbers
  select * into v_session
  from public.queue_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Queue session not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_session.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_effective_role := 'platform_super_admin';
  else
    if not coalesce(v_hospital_ok, false) then
      raise exception 'Forbidden: hospital is not approved and operationally active'
        using errcode = '42501';
    end if;

    if exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'hospital_admin'
        and hm.active = true
        and hm.revoked_at is null
    ) then
      v_effective_role := 'hospital_admin';
    elsif exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.branch_id = v_session.branch_id
        and hm.role = 'receptionist'
        and hm.active = true
        and hm.revoked_at is null
    ) then
      v_effective_role := 'receptionist';
    elsif exists (
      select 1
      from public.doctors d
      join public.hospital_memberships hm
        on hm.user_uid = d.user_uid
       and hm.hospital_id = d.hospital_id
       and hm.role = 'doctor'
      where d.id = v_session.doctor_id
        and d.hospital_id = v_session.hospital_id
        and d.branch_id = v_session.branch_id
        and d.user_uid = v_actor_uid
        and d.active = true
        and hm.active = true
        and hm.revoked_at is null
    ) then
      v_effective_role := 'doctor';
    else
      raise exception 'Forbidden: actor % does not hold an authorized role for this queue session', v_actor_uid
        using errcode = '42501';
    end if;
  end if;

  -- Idempotency: return existing active entry for same appointment
  if p_appointment_id is not null then
    select * into v_entry
    from public.queue_entries
    where session_id = p_session_id
      and appointment_id = p_appointment_id
      and status in ('waiting', 'called', 'in-consultation')
    limit 1;
    if found then
      return v_entry;
    end if;
  end if;

  v_next_seq := v_session.next_token_sequence + 1;
  v_token := lpad(v_next_seq::text, 3, '0');

  update public.queue_sessions
  set next_token_sequence = v_next_seq,
      revision = revision + 1,
      updated_at = now()
  where id = p_session_id;

  insert into public.queue_entries (
    session_id, hospital_id, branch_id, department_id, doctor_id,
    patient_id, appointment_id, visit_id,
    token_number, token_sequence, entry_type, priority,
    status, extended_status, reason, checked_in_at
  )
  values (
    v_session.id, v_session.hospital_id, v_session.branch_id, v_session.department_id, v_session.doctor_id,
    p_patient_id, p_appointment_id, p_visit_id,
    v_token, v_next_seq, p_entry_type, coalesce(p_priority, 'normal'),
    'waiting', 'waiting', p_reason, now()
  )
  returning * into v_entry;

  insert into public.queue_events (
    session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  )
  values (
    v_session.id, v_entry.id, v_session.hospital_id, v_session.branch_id, v_session.doctor_id,
    case when p_entry_type = 'walk-in' then 'WALK_IN_REGISTERED' else 'CHECK_IN' end,
    null, 'waiting', v_actor_uid, v_effective_role,
    jsonb_build_object('token_number', v_token, 'priority', v_entry.priority)
  );

  return v_entry;
end;
$$;

-- 4.2 Atomic Doctor Call Next Patient (Explicit Call + Ahead Milestone Notifications)
create or replace function public.rpc_queue_call_next(
  p_session_id uuid,
  p_entry_id uuid default null,
  p_actor_uid text default null,
  p_actor_role public.platform_role default 'doctor'
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.queue_sessions%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_effective_role public.platform_role;
  v_hospital_ok boolean;
  v_active_count integer;
  v_target public.queue_entries%rowtype;
  v_waiting record;
  v_pos integer := 0;
  v_milestone text;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_queue_call_next'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_session
  from public.queue_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Queue session not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_session.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_effective_role := 'platform_super_admin';
  else
    if not coalesce(v_hospital_ok, false) then
      raise exception 'Forbidden: hospital is not approved and operationally active'
        using errcode = '42501';
    end if;

    if exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'hospital_admin'
        and hm.active = true
        and hm.revoked_at is null
    ) then
      v_effective_role := 'hospital_admin';
    elsif exists (
      select 1
      from public.doctors d
      join public.hospital_memberships hm
        on hm.user_uid = d.user_uid
       and hm.hospital_id = d.hospital_id
       and hm.role = 'doctor'
      where d.id = v_session.doctor_id
        and d.hospital_id = v_session.hospital_id
        and d.branch_id = v_session.branch_id
        and d.user_uid = v_actor_uid
        and d.active = true
        and hm.active = true
        and hm.revoked_at is null
    ) then
      v_effective_role := 'doctor';
    else
      raise exception 'Forbidden: only the assigned doctor or hospital admin may call the next patient'
        using errcode = '42501';
    end if;
  end if;

  if v_session.is_paused then
    raise exception 'Queue is paused; resume before calling the next patient';
  end if;

  select count(*) into v_active_count
  from public.queue_entries
  where session_id = p_session_id
    and status in ('called', 'in-consultation');

  if v_active_count > 0 then
    raise exception 'Another patient is already called or in consultation for this session';
  end if;

  if p_entry_id is not null then
    select * into v_target
    from public.queue_entries
    where id = p_entry_id
      and session_id = p_session_id
      and status in ('waiting', 'skipped')
    for update;
  else
    select * into v_target
    from public.queue_entries
    where session_id = p_session_id
      and status = 'waiting'
    order by
      case when priority = 'emergency' then 0 else 1 end asc,
      token_sequence asc
    limit 1
    for update;
  end if;

  if not found then
    raise exception 'No waiting patient available to call';
  end if;

  update public.queue_entries
  set status = 'called',
      extended_status = 'called',
      called_at = now(),
      updated_at = now()
  where id = v_target.id
  returning * into v_target;

  update public.queue_sessions
  set revision = revision + 1,
      updated_at = now()
  where id = p_session_id
  returning * into v_session;

  insert into public.queue_events (
    session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  )
  values (
    v_session.id, v_target.id, v_session.hospital_id, v_session.branch_id, v_session.doctor_id,
    'CALLED_NEXT', 'waiting', 'called', v_actor_uid, v_effective_role,
    jsonb_build_object('token_number', v_target.token_number, 'revision', v_session.revision)
  );

  -- Explicit doctor call -> "Your Turn" deduplicated notification
  insert into public.notifications (
    hospital_id, branch_id, patient_id, doctor_id, recipient_role,
    category, notification_type, title, message,
    queue_entry_id, appointment_id, visit_id, token_number, dedupe_key
  )
  values (
    v_session.hospital_id, v_session.branch_id, v_target.patient_id, v_session.doctor_id, 'patient',
    'queue', 'your-turn',
    'Your Turn — Queue #' || v_target.token_number,
    'Your doctor is ready to see you now. Please proceed to the consultation room.',
    v_target.id, v_target.appointment_id, v_target.visit_id, v_target.token_number,
    v_target.id::text || '-your-turn-rev-' || v_session.revision::text
  )
  on conflict (hospital_id, dedupe_key) where dedupe_key is not null do nothing;

  -- Ahead-count milestone notifications (1, 2, 3, 5 patients ahead) with DB deduplication
  for v_waiting in
    select id, patient_id, appointment_id, visit_id, token_number
    from public.queue_entries
    where session_id = p_session_id
      and status = 'waiting'
    order by
      case when priority = 'emergency' then 0 else 1 end asc,
      token_sequence asc
  loop
    v_pos := v_pos + 1; -- 1 means 1 patient ahead (the currently called patient)
    if v_pos in (1, 2, 3, 5) then
      v_milestone := case v_pos
        when 1 then 'one-ahead'
        when 2 then 'two-ahead'
        when 3 then 'three-ahead'
        else 'five-ahead'
      end;
      insert into public.notifications (
        hospital_id, branch_id, patient_id, doctor_id, recipient_role,
        category, notification_type, title, message,
        queue_entry_id, appointment_id, visit_id, token_number, dedupe_key
      )
      values (
        v_session.hospital_id, v_session.branch_id, v_waiting.patient_id, v_session.doctor_id, 'patient',
        'queue', v_milestone,
        v_pos::text || ' Patient' || case when v_pos > 1 then 's' else '' end || ' Ahead — Queue #' || v_waiting.token_number,
        'There ' || case when v_pos = 1 then 'is 1 patient' else 'are ' || v_pos::text || ' patients' end || ' ahead of you. Please stay near the waiting area.',
        v_waiting.id, v_waiting.appointment_id, v_waiting.visit_id, v_waiting.token_number,
        v_waiting.id::text || '-' || v_milestone
      )
      on conflict (hospital_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end loop;

  return v_target;
end;
$$;

-- 4.3 Atomic Pharmacy Inventory Adjustment (Prevents Negative Stock + Authoritative Role Validation)
create or replace function public.rpc_pharmacy_adjust_inventory(
  p_inventory_item_id uuid,
  p_quantity_delta integer,
  p_change_type text,
  p_actor_uid text,
  p_reference_order_id uuid default null,
  p_notes text default null
)
returns public.pharmacy_inventory_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.pharmacy_inventory_items%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_hospital_ok boolean;
  v_authorized boolean := false;
  v_new_balance integer;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_pharmacy_adjust_inventory'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_item
  from public.pharmacy_inventory_items
  where id = p_inventory_item_id
  for update;

  if not found then
    raise exception 'Pharmacy inventory item not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_item.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_authorized := true;
  elsif coalesce(v_hospital_ok, false) then
    select exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_item.hospital_id
        and hm.active = true
        and hm.revoked_at is null
        and (
          hm.role = 'hospital_admin'
          or (hm.role = 'pharmacist' and hm.branch_id = v_item.branch_id)
        )
    ) into v_authorized;
  end if;

  if not v_authorized then
    raise exception 'Forbidden: actor % is not authorized to adjust pharmacy inventory for this branch', v_actor_uid
      using errcode = '42501';
  end if;

  v_new_balance := v_item.quantity_on_hand + p_quantity_delta;
  if v_new_balance < 0 then
    raise exception 'Insufficient stock: requested adjustment would result in negative inventory (%)', v_new_balance;
  end if;

  update public.pharmacy_inventory_items
  set quantity_on_hand = v_new_balance,
      updated_at = now()
  where id = p_inventory_item_id
  returning * into v_item;

  insert into public.pharmacy_inventory_logs (
    hospital_id, branch_id, inventory_item_id, reference_order_id,
    change_type, quantity_delta, balance_after, actor_uid, notes
  )
  values (
    v_item.hospital_id, v_item.branch_id, v_item.id, p_reference_order_id,
    p_change_type, p_quantity_delta, v_new_balance, v_actor_uid, p_notes
  );

  return v_item;
end;
$$;

revoke all on function public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role) from public;
grant execute on function public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role) to service_role;

revoke all on function public.rpc_queue_call_next(uuid, uuid, text, public.platform_role) from public;
grant execute on function public.rpc_queue_call_next(uuid, uuid, text, public.platform_role) to service_role;

revoke all on function public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text) from public;
grant execute on function public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text) to service_role;

-- ----------------------------------------------------------------------------
-- 5. SUPABASE REALTIME PUBLICATION (Only Authorized Operational Tables)
-- Safely checks puballtables and pg_publication_tables before adding each table
-- to prevent duplicate_object or FOR ALL TABLES publication conflicts.
-- ----------------------------------------------------------------------------
do $$
declare
  v_pub_all boolean;
  v_tbl text;
begin
  select puballtables into v_pub_all
  from pg_publication
  where pubname = 'supabase_realtime';

  if found and not coalesce(v_pub_all, false) then
    foreach v_tbl in array array[
      'appointments',
      'queue_sessions',
      'queue_entries',
      'notifications',
      'pharmacy_orders',
      'document_access_requests',
      'document_access_sessions',
      'hospital_promotions'
    ]
    loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_tbl);
      end if;
    end loop;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 6. PRIVATE SUPABASE STORAGE BUCKETS & POLICIES (Zero Public Access)
-- Backend signed upload/download workflow verification:
--   * server/services/storageService.ts uses Supabase service_role (BYPASSRLS)
--     for uploads, revocations, and createSignedUrl() issuance.
--   * Signed download URLs (/storage/v1/object/sign/...) are validated by
--     Supabase Storage HMAC tokens and do not execute as anon/authenticated RLS.
--   * Restrictive policies below apply STRICTLY to `anon` and `authenticated`
--     direct client access, preserving all server-side signed workflows and
--     never altering existing bucket definitions or stored objects.
-- Safe no-op if storage schema is unavailable in plain PostgreSQL test runners.
-- ----------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('hospital-verification-docs', 'hospital-verification-docs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png']),
      ('private-medical-records', 'private-medical-records', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png']),
      ('private-prescriptions', 'private-prescriptions', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png']),
      ('hospital-assets', 'hospital-assets', false, 5242880, array['image/jpeg', 'image/png']),
      ('patient-avatars', 'patient-avatars', false, 5242880, array['image/jpeg', 'image/png'])
    on conflict (id) do nothing;
  end if;

  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') then
    begin
      execute 'drop policy if exists mediflow_private_buckets_deny_anon on storage.objects';
      execute 'create policy mediflow_private_buckets_deny_anon on storage.objects
        as restrictive
        for all
        to anon
        using (bucket_id not in (''hospital-verification-docs'', ''private-medical-records'', ''private-prescriptions'', ''hospital-assets'', ''patient-avatars''))
        with check (bucket_id not in (''hospital-verification-docs'', ''private-medical-records'', ''private-prescriptions'', ''hospital-assets'', ''patient-avatars''))';

      execute 'drop policy if exists mediflow_private_buckets_deny_direct_client on storage.objects';
      execute 'create policy mediflow_private_buckets_deny_direct_client on storage.objects
        as restrictive
        for all
        to authenticated
        using (bucket_id not in (''hospital-verification-docs'', ''private-medical-records'', ''private-prescriptions'', ''hospital-assets'', ''patient-avatars''))
        with check (bucket_id not in (''hospital-verification-docs'', ''private-medical-records'', ''private-prescriptions'', ''hospital-assets'', ''patient-avatars''))';
    exception
      when insufficient_privilege then
        raise notice 'Skipping storage.objects RLS policy DDL (current role is not owner of storage.objects; private buckets remain non-public and backend uses signed URLs).';
    end;
  end if;
end $$;

commit;

-- ===== 005_mediflow_enterprise_expansion.sql =====
-- =============================================================================
-- MediFlow AI — Migration 005: Enterprise Security, Multi-Hospital/Branch RBAC,
-- Immutable Audit Hardening, Control Center Subscriptions & Indoor Navigation
-- =============================================================================
-- STRICTLY ADDITIVE & IDEMPOTENT:
--   * Never drops or truncates existing tables.
--   * Preserves all 34 existing tables, columns, rows, and 5 Storage buckets.
--   * Extends hospital_memberships with explicit lifecycle states and branch scope.
--   * Adds user_branch_memberships for granular multi-hospital, multi-branch roles.
--   * Adds user_login_history and user_session_revocations for Identity Security.
--   * Hardens audit_logs with append-only trigger (blocks UPDATE & DELETE).
--   * Adds hospital_subscriptions for Platform Control Center billing governance.
--   * Adds indoor_floors, indoor_navigation_nodes, indoor_navigation_edges, and
--     indoor_positioning_beacons for MediFlow Indoor Navigation (Module 6).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Ensure composite uniqueness on hospital_branches(hospital_id, id)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'uq_hospital_branches_hospital_id_id'
      and conrelid = 'public.hospital_branches'::regclass
  ) then
    alter table public.hospital_branches
      add constraint uq_hospital_branches_hospital_id_id unique (hospital_id, id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Extend hospital_memberships for Module 2 & Module 10
-- ---------------------------------------------------------------------------
alter table public.hospital_memberships
  add column if not exists membership_status text not null default 'APPROVED';

alter table public.hospital_memberships
  add column if not exists all_branches_access boolean not null default false;

alter table public.hospital_memberships
  add column if not exists permissions jsonb not null default '{}'::jsonb;

alter table public.hospital_memberships
  add column if not exists approved_by_uid text;

alter table public.hospital_memberships
  add column if not exists approved_at timestamptz;

alter table public.hospital_memberships
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_hospital_memberships_status'
      and conrelid = 'public.hospital_memberships'::regclass
  ) then
    alter table public.hospital_memberships
      add constraint chk_hospital_memberships_status
      check (membership_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED'));
  end if;
end $$;

-- Backfill existing revoked/inactive rows deterministically without losing data:
--   * Any row with revoked_at IS NOT NULL is normalized to REVOKED + active = false
--     (satisfies Migration 007 active/revoked invariant without deleting rows).
--   * Inactive non-revoked rows with default APPROVED become SUSPENDED.
update public.hospital_memberships
set
  membership_status = case
    when revoked_at is not null then 'REVOKED'
    when active = false and membership_status = 'APPROVED' then 'SUSPENDED'
    else membership_status
  end,
  active = case
    when revoked_at is not null then false
    else active
  end
where (revoked_at is not null and (membership_status <> 'REVOKED' or active = true))
   or (active = false and membership_status = 'APPROVED');

-- Existing active, approved hospital_admin memberships without a specific branch
-- retain hospital-wide access (never promotes revoked/suspended/pending rows).
update public.hospital_memberships
set all_branches_access = true
where role = 'hospital_admin'
  and branch_id is null
  and active = true
  and revoked_at is null
  and membership_status = 'APPROVED'
  and all_branches_access = false;

create index if not exists idx_hospital_memberships_uid_status
  on public.hospital_memberships (user_uid, membership_status, active);

create index if not exists idx_hospital_memberships_hospital_status
  on public.hospital_memberships (hospital_id, membership_status, active);

-- ---------------------------------------------------------------------------
-- 3. Granular Multi-Hospital, Multi-Branch Memberships (Module 10)
-- ---------------------------------------------------------------------------
create table if not exists public.user_branch_memberships (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.user_profiles(firebase_uid) on delete restrict,
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  role text not null check (role in ('hospital_admin', 'doctor', 'receptionist', 'pharmacist')),
  membership_status text not null default 'PENDING'
    check (membership_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED')),
  permissions jsonb not null default '{}'::jsonb,
  active boolean not null default false,
  approved_by_uid text,
  approved_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_user_branch_memberships_active_requires_approved
    check (active = false or (membership_status = 'APPROVED' and revoked_at is null)),
  constraint fk_user_branch_memberships_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint uq_user_branch_memberships_user_hospital_branch
    unique (user_uid, hospital_id, branch_id)
);

do $$
begin
  -- Ensure existing installs also receive the invariant safely
  update public.user_branch_memberships
  set active = false
  where active = true and (membership_status <> 'APPROVED' or revoked_at is not null);

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_user_branch_memberships_active_requires_approved'
      and conrelid = 'public.user_branch_memberships'::regclass
  ) then
    alter table public.user_branch_memberships
      add constraint chk_user_branch_memberships_active_requires_approved
      check (active = false or (membership_status = 'APPROVED' and revoked_at is null));
  end if;
end $$;

create index if not exists idx_user_branch_memberships_uid
  on public.user_branch_memberships (user_uid, membership_status, active);

create index if not exists idx_user_branch_memberships_hospital_branch
  on public.user_branch_memberships (hospital_id, branch_id, membership_status);

-- ---------------------------------------------------------------------------
-- 4. Authentication Security: Login History & Server-Side Session Revocation
-- ---------------------------------------------------------------------------
create table if not exists public.user_login_history (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.user_profiles(firebase_uid) on delete restrict,
  email text,
  auth_provider text not null default 'firebase',
  surface text not null default 'hospital-app'
    check (surface in ('hospital-app', 'control-center')),
  mfa_verified boolean not null default false,
  ip_hash text,
  user_agent text,
  outcome text not null check (outcome in ('SUCCESS', 'DENIED', 'MFA_REQUIRED', 'SESSION_REVOKED')),
  failure_reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_login_history_uid_created
  on public.user_login_history (user_uid, created_at desc);

create index if not exists idx_user_login_history_surface_created
  on public.user_login_history (surface, created_at desc);

create table if not exists public.user_session_revocations (
  user_uid text primary key references public.user_profiles(firebase_uid) on delete restrict,
  revoked_before timestamptz not null default now(),
  reason text not null default 'USER_OR_ADMIN_REVOCATION',
  revoked_by_uid text not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. Immutable Append-Only Audit Log Hardening (Module 3)
-- ---------------------------------------------------------------------------
alter table public.audit_logs
  add column if not exists branch_id uuid;

alter table public.audit_logs
  add column if not exists outcome text not null default 'SUCCESS';

alter table public.audit_logs
  add column if not exists request_id text;

alter table public.audit_logs
  add column if not exists ip_hash text;

alter table public.audit_logs
  add column if not exists user_agent text;

create index if not exists idx_audit_logs_hospital_created
  on public.audit_logs (hospital_id, created_at desc);

create index if not exists idx_audit_logs_actor_created
  on public.audit_logs (actor_uid, created_at desc);

create index if not exists idx_audit_logs_action_created
  on public.audit_logs (action, created_at desc);

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'audit_logs is append-only; % operations are prohibited', tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_audit_logs_append_only on public.audit_logs;
create trigger trg_audit_logs_append_only
before update or delete on public.audit_logs
for each row execute function public.prevent_audit_log_mutation();

drop trigger if exists trg_audit_logs_no_truncate on public.audit_logs;
create trigger trg_audit_logs_no_truncate
before truncate on public.audit_logs
for each statement execute function public.prevent_audit_log_mutation();

do $$ begin
  revoke truncate on public.audit_logs from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke truncate on public.audit_logs from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke truncate on public.audit_logs from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke truncate on public.audit_logs from service_role;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Platform Control Center Subscriptions (Module 5)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_subscriptions (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null unique references public.hospitals(id) on delete restrict,
  plan_tier text not null default 'STANDARD'
    check (plan_tier in ('STARTER', 'STANDARD', 'ENTERPRISE', 'CUSTOM')),
  status text not null default 'ACTIVE'
    check (status in ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED')),
  seat_limit integer not null default 50 check (seat_limit > 0),
  branch_limit integer not null default 5 check (branch_limit > 0),
  monthly_price_cents integer not null default 0 check (monthly_price_cents >= 0),
  currency text not null default 'INR',
  renews_at timestamptz,
  notes text,
  updated_by_uid text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 7. MediFlow Indoor Navigation Schema (Module 6)
-- ---------------------------------------------------------------------------
create table if not exists public.indoor_floors (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  floor_number integer not null,
  floor_name text not null,
  floor_plan_storage_bucket text,
  floor_plan_storage_path text,
  map_width_meters numeric(8, 2) not null default 100.00 check (map_width_meters > 0),
  map_height_meters numeric(8, 2) not null default 60.00 check (map_height_meters > 0),
  is_active boolean not null default true,
  created_by_uid text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_indoor_floors_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint uq_indoor_floors_branch_number unique (hospital_id, branch_id, floor_number),
  constraint uq_indoor_floors_hospital_branch_id unique (hospital_id, branch_id, id)
);

create table if not exists public.indoor_navigation_nodes (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  floor_id uuid not null,
  x numeric(8, 3) not null check (x >= 0 and x <= 100),
  y numeric(8, 3) not null check (y >= 0 and y <= 100),
  location_name text not null,
  location_type text not null check (location_type in (
    'ENTRANCE', 'EXIT', 'RECEPTION', 'DEPARTMENT', 'ROOM',
    'PHARMACY', 'LABORATORY', 'ELEVATOR', 'STAIRS', 'CORRIDOR',
    'WAITING_AREA', 'RESTROOM', 'EMERGENCY', 'BILLING', 'RADIOLOGY'
  )),
  description text,
  is_wheelchair_accessible boolean not null default true,
  is_public boolean not null default true,
  landmark_storage_bucket text,
  landmark_storage_path text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_indoor_nodes_floor
    foreign key (hospital_id, branch_id, floor_id)
    references public.indoor_floors(hospital_id, branch_id, id)
    on delete cascade,
  constraint uq_indoor_nodes_hospital_branch_id unique (hospital_id, branch_id, id)
);

create table if not exists public.indoor_navigation_edges (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  from_node_id uuid not null,
  to_node_id uuid not null,
  distance_meters numeric(8, 2) not null check (distance_meters > 0),
  is_wheelchair_accessible boolean not null default true,
  is_floor_transition boolean not null default false,
  transition_type text check (transition_type in ('WALKWAY', 'ELEVATOR', 'STAIRS', 'RAMP')),
  bidirectional boolean not null default true,
  created_at timestamptz not null default now(),
  constraint chk_indoor_edges_distinct_nodes check (from_node_id <> to_node_id),
  constraint fk_indoor_edges_from_node
    foreign key (hospital_id, branch_id, from_node_id)
    references public.indoor_navigation_nodes(hospital_id, branch_id, id)
    on delete cascade,
  constraint fk_indoor_edges_to_node
    foreign key (hospital_id, branch_id, to_node_id)
    references public.indoor_navigation_nodes(hospital_id, branch_id, id)
    on delete cascade
);

-- Future Bluetooth BLE / Wi-Fi / UWB Beacon Positioning Anchor Table
create table if not exists public.indoor_positioning_beacons (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  floor_id uuid not null,
  node_id uuid,
  protocol text not null check (protocol in ('BLE_IBEACON', 'BLE_EDDYSTONE', 'WIFI_RTT', 'UWB')),
  hardware_identifier text not null,
  x numeric(8, 3) not null check (x >= 0 and x <= 100),
  y numeric(8, 3) not null check (y >= 0 and y <= 100),
  tx_power_dbm integer,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint fk_indoor_beacons_floor
    foreign key (hospital_id, branch_id, floor_id)
    references public.indoor_floors(hospital_id, branch_id, id)
    on delete cascade,
  constraint fk_indoor_beacons_node
    foreign key (hospital_id, branch_id, node_id)
    references public.indoor_navigation_nodes(hospital_id, branch_id, id)
    on delete set null (node_id),
  constraint uq_indoor_beacons_hw unique (hospital_id, branch_id, hardware_identifier)
);

-- Ensure composite FK on indoor_positioning_beacons(hospital_id, branch_id, node_id)
-- is present on existing installs after validating no cross-tenant/orphan node_id rows exist.
do $$
declare
  v_orphans bigint;
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_indoor_beacons_node'
      and conrelid = 'public.indoor_positioning_beacons'::regclass
  ) then
    select count(*) into v_orphans
    from public.indoor_positioning_beacons b
    where b.node_id is not null
      and not exists (
        select 1 from public.indoor_navigation_nodes n
        where n.hospital_id = b.hospital_id
          and n.branch_id = b.branch_id
          and n.id = b.node_id
      );

    if v_orphans > 0 then
      raise exception 'Migration 005 preflight failed: % indoor_positioning_beacons rows reference missing or cross-branch navigation nodes', v_orphans
        using errcode = '23503';
    end if;

    alter table public.indoor_positioning_beacons
      add constraint fk_indoor_beacons_node
      foreign key (hospital_id, branch_id, node_id)
      references public.indoor_navigation_nodes(hospital_id, branch_id, id)
      on delete set null (node_id);
  end if;
end $$;

create index if not exists idx_indoor_floors_branch
  on public.indoor_floors (hospital_id, branch_id, floor_number);
create index if not exists idx_indoor_nodes_floor
  on public.indoor_navigation_nodes (hospital_id, branch_id, floor_id);
create index if not exists idx_indoor_edges_branch
  on public.indoor_navigation_edges (hospital_id, branch_id);

-- ---------------------------------------------------------------------------
-- 8. Upgrade Authorization Helper Functions to Enforce APPROVED + Multi-Branch
-- ---------------------------------------------------------------------------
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
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  ) or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = target_hospital_id
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_hospital_role(
  target_hospital_id uuid,
  allowed_roles public.platform_role[]
)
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
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  ) or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = target_hospital_id
      and ubm.role = any(allowed_roles::text[])
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_branch_access(
  target_hospital_id uuid,
  target_branch_id uuid,
  allowed_roles public.platform_role[]
)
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
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.all_branches_access = true
        or (hm.role = 'hospital_admin' and hm.branch_id is null)
        or hm.branch_id = target_branch_id
      )
  )
  or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = target_hospital_id
      and ubm.branch_id = target_branch_id
      and ubm.role = any(allowed_roles::text[])
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_any_branch_access(p_hospital_id uuid, p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_platform_super_admin()
  or exists (
    select 1
    from public.hospital_memberships hm
    join public.hospitals h on h.id = hm.hospital_id
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = p_hospital_id
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.all_branches_access = true
        or (hm.role = 'hospital_admin' and hm.branch_id is null)
        or hm.branch_id = p_branch_id
      )
  )
  or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = p_hospital_id
      and ubm.branch_id = p_branch_id
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

-- ---------------------------------------------------------------------------
-- 8.1 Upgrade Transactional Queue & Pharmacy RPCs for Multi-Branch RBAC
-- Honors membership_status = 'APPROVED', all_branches_access, and user_branch_memberships.
-- ---------------------------------------------------------------------------
create or replace function public.rpc_queue_enqueue(
  p_session_id uuid,
  p_patient_id uuid,
  p_entry_type text,
  p_priority text default 'normal',
  p_appointment_id uuid default null,
  p_visit_id uuid default null,
  p_reason text default null,
  p_actor_uid text default null,
  p_actor_role public.platform_role default 'receptionist'
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.queue_sessions%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_effective_role public.platform_role;
  v_hospital_ok boolean;
  v_next_seq integer;
  v_token text;
  v_entry public.queue_entries%rowtype;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_queue_enqueue'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_session
  from public.queue_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Queue session not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_session.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_effective_role := 'platform_super_admin';
  else
    if not coalesce(v_hospital_ok, false) then
      raise exception 'Forbidden: hospital is not approved and operationally active'
        using errcode = '42501';
    end if;

    if exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'hospital_admin'
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and (hm.all_branches_access = true or hm.branch_id is null or hm.branch_id = v_session.branch_id)
    ) or exists (
      select 1 from public.user_branch_memberships ubm
      where ubm.user_uid = v_actor_uid
        and ubm.hospital_id = v_session.hospital_id
        and ubm.branch_id = v_session.branch_id
        and ubm.role = 'hospital_admin'
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
    ) then
      v_effective_role := 'hospital_admin';
    elsif exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'receptionist'
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and (hm.all_branches_access = true or hm.branch_id = v_session.branch_id)
    ) or exists (
      select 1 from public.user_branch_memberships ubm
      where ubm.user_uid = v_actor_uid
        and ubm.hospital_id = v_session.hospital_id
        and ubm.branch_id = v_session.branch_id
        and ubm.role = 'receptionist'
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
    ) then
      v_effective_role := 'receptionist';
    elsif exists (
      select 1 from public.doctors d
      where d.id = v_session.doctor_id
        and d.hospital_id = v_session.hospital_id
        and d.branch_id = v_session.branch_id
        and d.user_uid = v_actor_uid
        and d.active = true
        and (
          exists (
            select 1 from public.hospital_memberships hm
            where hm.user_uid = v_actor_uid
              and hm.hospital_id = v_session.hospital_id
              and hm.role = 'doctor'
              and hm.active = true
              and hm.membership_status = 'APPROVED'
              and hm.revoked_at is null
              and (hm.all_branches_access = true or hm.branch_id = v_session.branch_id)
          )
          or exists (
            select 1 from public.user_branch_memberships ubm
            where ubm.user_uid = v_actor_uid
              and ubm.hospital_id = v_session.hospital_id
              and ubm.branch_id = v_session.branch_id
              and ubm.role = 'doctor'
              and ubm.active = true
              and ubm.membership_status = 'APPROVED'
              and ubm.revoked_at is null
          )
        )
    ) then
      v_effective_role := 'doctor';
    else
      raise exception 'Forbidden: actor % does not hold an authorized role for this queue session', v_actor_uid
        using errcode = '42501';
    end if;
  end if;

  if p_appointment_id is not null then
    select * into v_entry
    from public.queue_entries
    where session_id = p_session_id
      and appointment_id = p_appointment_id
      and status in ('waiting', 'called', 'in-consultation')
    limit 1;
    if found then
      return v_entry;
    end if;
  end if;

  v_next_seq := v_session.next_token_sequence + 1;
  v_token := lpad(v_next_seq::text, 3, '0');

  update public.queue_sessions
  set next_token_sequence = v_next_seq,
      revision = revision + 1,
      updated_at = now()
  where id = p_session_id;

  insert into public.queue_entries (
    session_id, hospital_id, branch_id, department_id, doctor_id,
    patient_id, appointment_id, visit_id,
    token_number, token_sequence, entry_type, priority,
    status, extended_status, reason, checked_in_at
  )
  values (
    v_session.id, v_session.hospital_id, v_session.branch_id, v_session.department_id, v_session.doctor_id,
    p_patient_id, p_appointment_id, p_visit_id,
    v_token, v_next_seq, p_entry_type, coalesce(p_priority, 'normal'),
    'waiting', 'waiting', p_reason, now()
  )
  returning * into v_entry;

  insert into public.queue_events (
    session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  )
  values (
    v_session.id, v_entry.id, v_session.hospital_id, v_session.branch_id, v_session.doctor_id,
    case when p_entry_type = 'walk-in' then 'WALK_IN_REGISTERED' else 'CHECK_IN' end,
    null, 'waiting', v_actor_uid, v_effective_role,
    jsonb_build_object('token_number', v_token, 'priority', v_entry.priority)
  );

  return v_entry;
end;
$$;

create or replace function public.rpc_queue_call_next(
  p_session_id uuid,
  p_entry_id uuid default null,
  p_actor_uid text default null,
  p_actor_role public.platform_role default 'doctor'
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.queue_sessions%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_effective_role public.platform_role;
  v_hospital_ok boolean;
  v_active_count integer;
  v_target public.queue_entries%rowtype;
  v_waiting record;
  v_pos integer := 0;
  v_milestone text;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_queue_call_next'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_session
  from public.queue_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Queue session not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_session.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_effective_role := 'platform_super_admin';
  else
    if not coalesce(v_hospital_ok, false) then
      raise exception 'Forbidden: hospital is not approved and operationally active'
        using errcode = '42501';
    end if;

    if exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'hospital_admin'
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and (hm.all_branches_access = true or hm.branch_id is null or hm.branch_id = v_session.branch_id)
    ) or exists (
      select 1 from public.user_branch_memberships ubm
      where ubm.user_uid = v_actor_uid
        and ubm.hospital_id = v_session.hospital_id
        and ubm.branch_id = v_session.branch_id
        and ubm.role = 'hospital_admin'
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
    ) then
      v_effective_role := 'hospital_admin';
    elsif exists (
      select 1 from public.doctors d
      where d.id = v_session.doctor_id
        and d.hospital_id = v_session.hospital_id
        and d.branch_id = v_session.branch_id
        and d.user_uid = v_actor_uid
        and d.active = true
        and (
          exists (
            select 1 from public.hospital_memberships hm
            where hm.user_uid = v_actor_uid
              and hm.hospital_id = v_session.hospital_id
              and hm.role = 'doctor'
              and hm.active = true
              and hm.membership_status = 'APPROVED'
              and hm.revoked_at is null
              and (hm.all_branches_access = true or hm.branch_id = v_session.branch_id)
          )
          or exists (
            select 1 from public.user_branch_memberships ubm
            where ubm.user_uid = v_actor_uid
              and ubm.hospital_id = v_session.hospital_id
              and ubm.branch_id = v_session.branch_id
              and ubm.role = 'doctor'
              and ubm.active = true
              and ubm.membership_status = 'APPROVED'
              and ubm.revoked_at is null
          )
        )
    ) then
      v_effective_role := 'doctor';
    else
      raise exception 'Forbidden: only the assigned doctor or hospital admin may call the next patient'
        using errcode = '42501';
    end if;
  end if;

  if v_session.is_paused then
    raise exception 'Queue is paused; resume before calling the next patient';
  end if;

  select count(*) into v_active_count
  from public.queue_entries
  where session_id = p_session_id
    and status in ('called', 'in-consultation');

  if v_active_count > 0 then
    raise exception 'Another patient is already called or in consultation for this session';
  end if;

  if p_entry_id is not null then
    select * into v_target
    from public.queue_entries
    where id = p_entry_id
      and session_id = p_session_id
      and status in ('waiting', 'skipped')
    for update;
  else
    select * into v_target
    from public.queue_entries
    where session_id = p_session_id
      and status = 'waiting'
    order by
      case when priority = 'emergency' then 0 else 1 end asc,
      token_sequence asc
    limit 1
    for update;
  end if;

  if not found then
    raise exception 'No waiting patient available to call';
  end if;

  update public.queue_entries
  set status = 'called',
      extended_status = 'called',
      called_at = now(),
      updated_at = now()
  where id = v_target.id
  returning * into v_target;

  update public.queue_sessions
  set revision = revision + 1,
      updated_at = now()
  where id = p_session_id
  returning * into v_session;

  insert into public.queue_events (
    session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  )
  values (
    v_session.id, v_target.id, v_session.hospital_id, v_session.branch_id, v_session.doctor_id,
    'CALLED_NEXT', 'waiting', 'called', v_actor_uid, v_effective_role,
    jsonb_build_object('token_number', v_target.token_number, 'revision', v_session.revision)
  );

  insert into public.notifications (
    hospital_id, branch_id, patient_id, doctor_id, recipient_role,
    category, notification_type, title, message,
    queue_entry_id, appointment_id, visit_id, token_number, dedupe_key
  )
  values (
    v_session.hospital_id, v_session.branch_id, v_target.patient_id, v_session.doctor_id, 'patient',
    'queue', 'your-turn',
    'Your Turn — Queue #' || v_target.token_number,
    'Your doctor is ready to see you now. Please proceed to the consultation room.',
    v_target.id, v_target.appointment_id, v_target.visit_id, v_target.token_number,
    v_target.id::text || '-your-turn-rev-' || v_session.revision::text
  )
  on conflict (hospital_id, dedupe_key) where dedupe_key is not null do nothing;

  for v_waiting in
    select id, patient_id, appointment_id, visit_id, token_number
    from public.queue_entries
    where session_id = p_session_id
      and status = 'waiting'
    order by
      case when priority = 'emergency' then 0 else 1 end asc,
      token_sequence asc
  loop
    v_pos := v_pos + 1;
    if v_pos in (1, 2, 3, 5) then
      v_milestone := case v_pos
        when 1 then 'one-ahead'
        when 2 then 'two-ahead'
        when 3 then 'three-ahead'
        else 'five-ahead'
      end;
      insert into public.notifications (
        hospital_id, branch_id, patient_id, doctor_id, recipient_role,
        category, notification_type, title, message,
        queue_entry_id, appointment_id, visit_id, token_number, dedupe_key
      )
      values (
        v_session.hospital_id, v_session.branch_id, v_waiting.patient_id, v_session.doctor_id, 'patient',
        'queue', v_milestone,
        v_pos::text || ' Patient' || case when v_pos > 1 then 's' else '' end || ' Ahead — Queue #' || v_waiting.token_number,
        'There ' || case when v_pos = 1 then 'is 1 patient' else 'are ' || v_pos::text || ' patients' end || ' ahead of you. Please stay near the waiting area.',
        v_waiting.id, v_waiting.appointment_id, v_waiting.visit_id, v_waiting.token_number,
        v_waiting.id::text || '-' || v_milestone
      )
      on conflict (hospital_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end loop;

  return v_target;
end;
$$;

create or replace function public.rpc_pharmacy_adjust_inventory(
  p_inventory_item_id uuid,
  p_quantity_delta integer,
  p_change_type text,
  p_actor_uid text,
  p_reference_order_id uuid default null,
  p_notes text default null
)
returns public.pharmacy_inventory_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.pharmacy_inventory_items%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_hospital_ok boolean;
  v_authorized boolean := false;
  v_new_balance integer;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_pharmacy_adjust_inventory'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_item
  from public.pharmacy_inventory_items
  where id = p_inventory_item_id
  for update;

  if not found then
    raise exception 'Pharmacy inventory item not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_item.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_authorized := true;
  elsif coalesce(v_hospital_ok, false) then
    select (
      exists (
        select 1 from public.hospital_memberships hm
        where hm.user_uid = v_actor_uid
          and hm.hospital_id = v_item.hospital_id
          and hm.active = true
          and hm.membership_status = 'APPROVED'
          and hm.revoked_at is null
          and (
            (hm.role = 'hospital_admin' and (hm.all_branches_access = true or hm.branch_id is null or hm.branch_id = v_item.branch_id))
            or (hm.role = 'pharmacist' and (hm.all_branches_access = true or hm.branch_id = v_item.branch_id))
          )
      )
      or exists (
        select 1 from public.user_branch_memberships ubm
        where ubm.user_uid = v_actor_uid
          and ubm.hospital_id = v_item.hospital_id
          and ubm.branch_id = v_item.branch_id
          and ubm.role in ('hospital_admin', 'pharmacist')
          and ubm.active = true
          and ubm.membership_status = 'APPROVED'
          and ubm.revoked_at is null
      )
    ) into v_authorized;
  end if;

  if not v_authorized then
    raise exception 'Forbidden: actor % is not authorized to adjust pharmacy inventory for this branch', v_actor_uid
      using errcode = '42501';
  end if;

  v_new_balance := v_item.quantity_on_hand + p_quantity_delta;
  if v_new_balance < 0 then
    raise exception 'Insufficient stock: requested adjustment would result in negative inventory (%)', v_new_balance;
  end if;

  update public.pharmacy_inventory_items
  set quantity_on_hand = v_new_balance,
      updated_at = now()
  where id = p_inventory_item_id
  returning * into v_item;

  insert into public.pharmacy_inventory_logs (
    hospital_id, branch_id, inventory_item_id, reference_order_id,
    change_type, quantity_delta, balance_after, actor_uid, notes
  )
  values (
    v_item.hospital_id, v_item.branch_id, v_item.id, p_reference_order_id,
    p_change_type, p_quantity_delta, v_new_balance, v_actor_uid, p_notes
  );

  return v_item;
end;
$$;

revoke all on function public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role) from public;
grant execute on function public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role) to service_role;

revoke all on function public.rpc_queue_call_next(uuid, uuid, text, public.platform_role) from public;
grant execute on function public.rpc_queue_call_next(uuid, uuid, text, public.platform_role) to service_role;

revoke all on function public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text) from public;
grant execute on function public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Enable RLS & Least-Privilege Grants on New Tables
-- ---------------------------------------------------------------------------
alter table public.user_branch_memberships enable row level security;
alter table public.user_login_history enable row level security;
alter table public.user_session_revocations enable row level security;
alter table public.hospital_subscriptions enable row level security;
alter table public.indoor_floors enable row level security;
alter table public.indoor_navigation_nodes enable row level security;
alter table public.indoor_navigation_edges enable row level security;
alter table public.indoor_positioning_beacons enable row level security;

revoke all on table
  public.user_branch_memberships,
  public.user_login_history,
  public.user_session_revocations,
  public.hospital_subscriptions,
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
from anon, public, authenticated, service_role;

grant select, insert, update, delete on table
  public.user_branch_memberships,
  public.user_session_revocations,
  public.hospital_subscriptions,
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
to service_role;

-- user_login_history is append-only security telemetry (SELECT, INSERT only)
grant select, insert on table public.user_login_history to service_role;

grant select, insert, update on table public.user_branch_memberships to authenticated;
grant select, insert on table public.user_login_history to authenticated;
grant select, insert, update on table public.user_session_revocations to authenticated;
grant select on table public.hospital_subscriptions to authenticated;
grant select, insert, update, delete on table
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
to authenticated;

-- Anti-privilege-escalation hardening for hospital_memberships:
-- Hospital Admins may manage ONLY non-admin staff roles (doctor, receptionist, pharmacist)
-- with all_branches_access = false. Only Platform Super Admin may grant hospital_admin
-- or hospital-wide all_branches_access.
drop policy if exists hospital_memberships_write_authorized on public.hospital_memberships;
create policy hospital_memberships_write_authorized on public.hospital_memberships
for all to authenticated
using (
  public.is_platform_super_admin()
  or (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    and role in ('receptionist', 'doctor', 'pharmacist')
  )
)
with check (
  role <> 'platform_super_admin'
  and (
    public.is_platform_super_admin()
    or (
      public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
      and role in ('receptionist', 'doctor', 'pharmacist')
      and all_branches_access = false
    )
  )
);

-- RLS Policies for new tables
drop policy if exists user_branch_memberships_select_scoped on public.user_branch_memberships;
create policy user_branch_memberships_select_scoped on public.user_branch_memberships
for select to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

-- Anti-privilege-escalation: Hospital Admin may ONLY manage branch staff roles
-- (doctor, receptionist, pharmacist) inside their own hospital.
-- Only Platform Super Admin may create, modify, or revoke hospital_admin rows.
drop policy if exists user_branch_memberships_manage_admin on public.user_branch_memberships;
create policy user_branch_memberships_manage_admin on public.user_branch_memberships
for all to authenticated
using (
  public.is_platform_super_admin()
  or (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    and role in ('doctor', 'receptionist', 'pharmacist')
  )
)
with check (
  role in ('hospital_admin', 'doctor', 'receptionist', 'pharmacist')
  and (
    public.is_platform_super_admin()
    or (
      public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
      and role in ('doctor', 'receptionist', 'pharmacist')
    )
  )
);

drop policy if exists user_login_history_select_self_or_super on public.user_login_history;
create policy user_login_history_select_self_or_super on public.user_login_history
for select to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
);

drop policy if exists user_login_history_insert_self_or_super on public.user_login_history;
create policy user_login_history_insert_self_or_super on public.user_login_history
for insert to authenticated
with check (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
);

drop policy if exists user_session_revocations_self_or_super on public.user_session_revocations;
create policy user_session_revocations_self_or_super on public.user_session_revocations
for all to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
)
with check (
  public.is_platform_super_admin()
  or (
    user_uid = public.current_firebase_uid()
    and revoked_by_uid = public.current_firebase_uid()
  )
);

drop policy if exists hospital_subscriptions_select_scoped on public.hospital_subscriptions;
create policy hospital_subscriptions_select_scoped on public.hospital_subscriptions
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_floors_select_scoped on public.indoor_floors;
create policy indoor_floors_select_scoped on public.indoor_floors
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(indoor_floors.hospital_id, indoor_floors.branch_id)
  or (
    indoor_floors.is_active = true
    and exists (
      select 1 from public.hospitals h
      where h.id = indoor_floors.hospital_id
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
  )
);

drop policy if exists indoor_floors_write_admin on public.indoor_floors;
create policy indoor_floors_write_admin on public.indoor_floors
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_nodes_select_scoped on public.indoor_navigation_nodes;
create policy indoor_nodes_select_scoped on public.indoor_navigation_nodes
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(indoor_navigation_nodes.hospital_id, indoor_navigation_nodes.branch_id)
  or (
    indoor_navigation_nodes.is_public = true
    and exists (
      select 1 from public.hospitals h
      where h.id = indoor_navigation_nodes.hospital_id
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
  )
);

drop policy if exists indoor_nodes_write_admin on public.indoor_navigation_nodes;
create policy indoor_nodes_write_admin on public.indoor_navigation_nodes
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_edges_select_scoped on public.indoor_navigation_edges;
create policy indoor_edges_select_scoped on public.indoor_navigation_edges
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(indoor_navigation_edges.hospital_id, indoor_navigation_edges.branch_id)
  or exists (
    select 1 from public.hospitals h
    where h.id = indoor_navigation_edges.hospital_id
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  )
);

drop policy if exists indoor_edges_write_admin on public.indoor_navigation_edges;
create policy indoor_edges_write_admin on public.indoor_navigation_edges
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_beacons_admin_only on public.indoor_positioning_beacons;
create policy indoor_beacons_admin_only on public.indoor_positioning_beacons
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

-- Restrict SECURITY DEFINER helper EXECUTE grants (zero anon/PUBLIC execution)
revoke all on function public.prevent_audit_log_mutation() from public, anon;
revoke all on function public.is_approved_hospital_member(uuid) from public, anon;
revoke all on function public.has_hospital_role(uuid, public.platform_role[]) from public, anon;
revoke all on function public.has_branch_access(uuid, uuid, public.platform_role[]) from public, anon;
revoke all on function public.has_any_branch_access(uuid, uuid) from public, anon;

grant execute on function public.is_approved_hospital_member(uuid) to authenticated, service_role;
grant execute on function public.has_hospital_role(uuid, public.platform_role[]) to authenticated, service_role;
grant execute on function public.has_branch_access(uuid, uuid, public.platform_role[]) to authenticated, service_role;
grant execute on function public.has_any_branch_access(uuid, uuid) to authenticated, service_role;

commit;

-- ===== 006_mediflow_patient_registration_approval.sql =====
-- =============================================================================
-- MediFlow AI — Migration 006: Patient Hospital Registration Approval Workflow
-- & Strict Per-Hospital Patient Access Isolation
-- =============================================================================
-- STRICTLY ADDITIVE & IDEMPOTENT:
--   * Never drops tables or deletes existing production records.
--   * Keeps patient registration approval strictly separate from staff membership
--     (hospital_memberships / user_branch_memberships).
--   * Extends patient_hospital_registrations with explicit lifecycle states:
--     PENDING -> APPROVED | REJECTED | SUSPENDED | REVOKED.
--   * Hospital Admin approval is mandatory before a patient gains hospital access.
--   * PENDING, REJECTED, SUSPENDED, and REVOKED registrations grant ZERO access.
--   * Approval at Hospital A never grants patient access to Hospital B.
--   * Restricts SECURITY DEFINER execute grants strictly away from anon/PUBLIC.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Extend patient_hospital_registrations with explicit approval lifecycle
-- ---------------------------------------------------------------------------
alter table public.patient_hospital_registrations
  add column if not exists active boolean not null default false;

alter table public.patient_hospital_registrations
  add column if not exists requested_at timestamptz not null default now();

alter table public.patient_hospital_registrations
  add column if not exists approved_by_uid text references public.user_profiles(firebase_uid) on delete set null;

alter table public.patient_hospital_registrations
  add column if not exists approved_at timestamptz;

alter table public.patient_hospital_registrations
  add column if not exists revoked_at timestamptz;

alter table public.patient_hospital_registrations
  add column if not exists decision_reason text;

-- Preserve original pre-006 registration_status value for full auditability (zero row deletion)
alter table public.patient_hospital_registrations
  add column if not exists legacy_registration_status text;

-- Preflight status-count audit notice prior to deterministic legacy status normalization
do $$
declare
  v_rec record;
begin
  for v_rec in
    select coalesce(registration_status, '<NULL>') as status_label, count(*) as row_count
    from public.patient_hospital_registrations
    group by 1
    order by 1
  loop
    raise notice 'Migration 006 preflight patient_hospital_registrations: status=% count=%',
      v_rec.status_label, v_rec.row_count;
  end loop;
end $$;

-- Drop legacy 002 CHECK constraint on registration_status if present so we can migrate values cleanly
do $$
declare
  v_conname text;
begin
  for v_conname in
    select conname
    from pg_constraint
    where conrelid = 'public.patient_hospital_registrations'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%registration_status%'
  loop
    execute format('alter table public.patient_hospital_registrations drop constraint if exists %I', v_conname);
  end loop;
end $$;

-- Preserve every existing production row deterministically (zero deletes):
--   * Snapshots original value into legacy_registration_status if not yet captured.
--   * Legacy 'ACTIVE' -> 'APPROVED' (active = true, approved_at = coalesce(approved_at, registered_at)).
--   * Legacy 'INACTIVE' / 'MERGED' -> 'REVOKED' (active = false, revoked_at = coalesce(revoked_at, now())).
--   * Rows already in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED') retain their exact
--     status and valid active flag (e.g., APPROVED + active=false is preserved on reruns).
update public.patient_hospital_registrations
set
  legacy_registration_status = coalesce(legacy_registration_status, registration_status),
  registration_status = case
    when registration_status = 'ACTIVE' then 'APPROVED'
    when registration_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED') then registration_status
    else 'REVOKED'
  end,
  active = case
    when registration_status = 'ACTIVE' and revoked_at is null then true
    when registration_status = 'APPROVED' and revoked_at is null then active
    else false
  end,
  approved_at = case
    when registration_status in ('ACTIVE', 'APPROVED') and approved_at is null then registered_at
    else approved_at
  end,
  revoked_at = case
    when registration_status not in ('ACTIVE', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED') and revoked_at is null then now()
    else revoked_at
  end
where legacy_registration_status is null
   or registration_status not in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED')
   or (active = true and (registration_status <> 'APPROVED' or revoked_at is not null));

alter table public.patient_hospital_registrations
  alter column registration_status set default 'PENDING';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_patient_hosp_reg_status'
      and conrelid = 'public.patient_hospital_registrations'::regclass
  ) then
    alter table public.patient_hospital_registrations
      add constraint chk_patient_hosp_reg_status
      check (registration_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_patient_hosp_reg_active_requires_approved'
      and conrelid = 'public.patient_hospital_registrations'::regclass
  ) then
    alter table public.patient_hospital_registrations
      add constraint chk_patient_hosp_reg_active_requires_approved
      check (active = false or (registration_status = 'APPROVED' and revoked_at is null));
  end if;
end $$;

create index if not exists idx_patient_hosp_reg_hospital_status
  on public.patient_hospital_registrations (hospital_id, registration_status, active);

create index if not exists idx_patient_hosp_reg_patient_hospital_status
  on public.patient_hospital_registrations (patient_id, hospital_id, registration_status, active);

-- ---------------------------------------------------------------------------
-- 2. SECURITY DEFINER Helpers for Approved Patient Hospital Isolation
-- ---------------------------------------------------------------------------
create or replace function public.is_approved_hospital_patient(p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.patient_hospital_registrations phr
    join public.patients p on p.id = phr.patient_id
    join public.user_profiles up on up.firebase_uid = p.user_uid
    join public.hospitals h on h.id = phr.hospital_id
    where p.user_uid = public.current_firebase_uid()
      and p.active = true
      and up.active = true
      and phr.hospital_id = p_hospital_id
      and phr.registration_status = 'APPROVED'
      and phr.active = true
      and phr.revoked_at is null
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.is_approved_patient_for_hospital(
  p_hospital_id uuid,
  p_patient_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.patient_hospital_registrations phr
    join public.patients p on p.id = phr.patient_id
    join public.user_profiles up on up.firebase_uid = p.user_uid
    join public.hospitals h on h.id = phr.hospital_id
    where p.id = p_patient_id
      and p.user_uid = public.current_firebase_uid()
      and p.active = true
      and up.active = true
      and phr.hospital_id = p_hospital_id
      and phr.registration_status = 'APPROVED'
      and phr.active = true
      and phr.revoked_at is null
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.is_operational_hospital(p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospitals h
    where h.id = p_hospital_id
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

revoke all on function public.is_approved_hospital_patient(uuid) from public, anon;
revoke all on function public.is_approved_patient_for_hospital(uuid, uuid) from public, anon;
revoke all on function public.is_operational_hospital(uuid) from public, anon;

grant execute on function public.is_approved_hospital_patient(uuid) to authenticated, service_role;
grant execute on function public.is_approved_patient_for_hospital(uuid, uuid) to authenticated, service_role;
grant execute on function public.is_operational_hospital(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Harden patient_hospital_registrations RLS (Zero self-approval & zero receptionist approval!)
--   * Patient: may ONLY insert own PENDING registration with active = false.
--   * Receptionist: may ONLY insert a PENDING registration with active = false.
--     Receptionist can NEVER insert an APPROVED registration or UPDATE any registration.
--   * Hospital Admin / Platform Super Admin: ONLY roles allowed to approve, reject,
--     suspend, or revoke registrations.
-- ---------------------------------------------------------------------------
drop policy if exists patient_registrations_write_scoped on public.patient_hospital_registrations;
drop policy if exists patient_registrations_insert_scoped on public.patient_hospital_registrations;
drop policy if exists patient_registrations_update_admin on public.patient_hospital_registrations;

create policy patient_registrations_insert_scoped on public.patient_hospital_registrations
  for insert to authenticated
  with check (
    (
      public.is_own_patient_record(patient_hospital_registrations.patient_id)
      and patient_hospital_registrations.registration_status = 'PENDING'
      and patient_hospital_registrations.active = false
      and patient_hospital_registrations.approved_by_uid is null
      and patient_hospital_registrations.approved_at is null
      and patient_hospital_registrations.revoked_at is null
      and public.is_operational_hospital(patient_hospital_registrations.hospital_id)
    )
    or (
      public.has_branch_access(
        patient_hospital_registrations.hospital_id,
        patient_hospital_registrations.primary_branch_id,
        array['receptionist'::public.platform_role]
      )
      and patient_hospital_registrations.registration_status = 'PENDING'
      and patient_hospital_registrations.active = false
      and patient_hospital_registrations.approved_by_uid is null
      and patient_hospital_registrations.approved_at is null
      and patient_hospital_registrations.revoked_at is null
    )
    or public.is_platform_super_admin()
    or public.has_hospital_role(
      patient_hospital_registrations.hospital_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- Only Hospital Admin of that hospital (or Platform Super Admin) may approve/reject/suspend/revoke.
create policy patient_registrations_update_admin on public.patient_hospital_registrations
  for update to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_hospital_role(
      patient_hospital_registrations.hospital_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_hospital_role(
      patient_hospital_registrations.hospital_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Enforce Approved Hospital Registration on Hospital-Scoped Clinical,
--    Pharmacy, Medical Records & Indoor Navigation Policies
-- ---------------------------------------------------------------------------
drop policy if exists appointments_select_scoped on public.appointments;
create policy appointments_select_scoped on public.appointments
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists appointments_write_scoped on public.appointments;
drop policy if exists appointments_insert_scoped on public.appointments;
drop policy if exists appointments_update_scoped on public.appointments;

create policy appointments_insert_scoped on public.appointments
  for insert to authenticated
  with check (
    public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

create policy appointments_update_scoped on public.appointments
  for update to authenticated
  using (
    public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  )
  with check (
    public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists visits_select_scoped on public.visits;
create policy visits_select_scoped on public.visits
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists queue_sessions_select_scoped on public.queue_sessions;
create policy queue_sessions_select_scoped on public.queue_sessions
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_own_doctor_record(queue_sessions.doctor_id)
    or public.has_branch_access(queue_sessions.hospital_id, queue_sessions.branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
    or (
      public.is_approved_hospital_patient(queue_sessions.hospital_id)
      and exists (
        select 1 from public.queue_entries qe
        where qe.session_id = queue_sessions.id
          and public.is_own_patient_record(qe.patient_id)
      )
    )
  );

drop policy if exists queue_entries_select_scoped on public.queue_entries;
create policy queue_entries_select_scoped on public.queue_entries
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists pharmacy_inventory_select_scoped on public.pharmacy_inventory_items;
create policy pharmacy_inventory_select_scoped on public.pharmacy_inventory_items
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (
      active = true
      and quantity_on_hand > 0
      and expiry_date > current_date
      and public.is_approved_hospital_patient(hospital_id)
    )
  );

drop policy if exists pharmacy_orders_select_scoped on public.pharmacy_orders;
create policy pharmacy_orders_select_scoped on public.pharmacy_orders
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_orders_insert_patient on public.pharmacy_orders;
create policy pharmacy_orders_insert_patient on public.pharmacy_orders
  for insert to authenticated
  with check (
    public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_orders_update_scoped on public.pharmacy_orders;
create policy pharmacy_orders_update_scoped on public.pharmacy_orders
  for update to authenticated
  using (
    public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (public.is_approved_patient_for_hospital(hospital_id, patient_id) and status in ('REQUESTED', 'AWAITING_PAYMENT'))
  )
  with check (
    public.can_manage_pharmacy_branch(hospital_id, branch_id)
    or (public.is_approved_patient_for_hospital(hospital_id, patient_id) and status = 'CANCELLED')
  );

drop policy if exists pharmacy_bills_select_scoped on public.pharmacy_bills;
create policy pharmacy_bills_select_scoped on public.pharmacy_bills
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists pharmacy_payments_select_scoped on public.pharmacy_payments;
create policy pharmacy_payments_select_scoped on public.pharmacy_payments
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_approved_patient_for_hospital(hospital_id, patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists patient_med_docs_insert_scoped on public.patient_medical_documents;
create policy patient_med_docs_insert_scoped on public.patient_medical_documents
  for insert to authenticated
  with check (
    is_private = true
    and storage_bucket = 'private-medical-records'
    and uploaded_by_uid = public.current_firebase_uid()
    and (
      public.is_approved_patient_for_hospital(
        patient_medical_documents.hospital_id,
        patient_medical_documents.patient_id
      )
      or (
        (
          (
            patient_medical_documents.doctor_id is not null
            and public.is_own_doctor_record(patient_medical_documents.doctor_id)
            and public.has_branch_access(
              patient_medical_documents.hospital_id,
              patient_medical_documents.branch_id,
              array['doctor'::public.platform_role]
            )
          )
          or public.has_hospital_role(
            patient_medical_documents.hospital_id,
            array['hospital_admin'::public.platform_role]
          )
        )
        and exists (
          select 1 from public.patient_hospital_registrations phr
          where phr.hospital_id = patient_medical_documents.hospital_id
            and phr.patient_id = patient_medical_documents.patient_id
            and phr.registration_status = 'APPROVED'
            and phr.active = true
            and phr.revoked_at is null
        )
      )
    )
  );

-- Restrict indoor navigation SELECT strictly to authorized staff OR approved hospital patients
drop policy if exists indoor_floors_select_scoped on public.indoor_floors;
create policy indoor_floors_select_scoped on public.indoor_floors
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(indoor_floors.hospital_id, indoor_floors.branch_id)
  or (indoor_floors.is_active = true and public.is_approved_hospital_patient(indoor_floors.hospital_id))
);

drop policy if exists indoor_nodes_select_scoped on public.indoor_navigation_nodes;
create policy indoor_nodes_select_scoped on public.indoor_navigation_nodes
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(indoor_navigation_nodes.hospital_id, indoor_navigation_nodes.branch_id)
  or (indoor_navigation_nodes.is_public = true and public.is_approved_hospital_patient(indoor_navigation_nodes.hospital_id))
);

drop policy if exists indoor_edges_select_scoped on public.indoor_navigation_edges;
create policy indoor_edges_select_scoped on public.indoor_navigation_edges
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(indoor_navigation_edges.hospital_id, indoor_navigation_edges.branch_id)
  or public.is_approved_hospital_patient(indoor_navigation_edges.hospital_id)
);

-- ---------------------------------------------------------------------------
-- 5. Add patient_hospital_registrations to Supabase Realtime publication
-- Safely checks puballtables and pg_publication_tables before adding.
-- ---------------------------------------------------------------------------
do $$
declare
  v_pub_all boolean;
begin
  select puballtables into v_pub_all
  from pg_publication
  where pubname = 'supabase_realtime';

  if found and not coalesce(v_pub_all, false) then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'patient_hospital_registrations'
    ) then
      alter publication supabase_realtime add table public.patient_hospital_registrations;
    end if;
  end if;
end $$;

commit;

-- ===== 007_mediflow_rls_fk_and_schema_hardening.sql =====
-- =============================================================================
-- MediFlow AI — Migration 007: RLS Branch-Isolation, Helper Alignment,
-- Composite Foreign Keys, Audit-Log Privilege Hardening & Storage Metadata
--
-- Strictly additive migration preserving migrations 001–006 and all existing
-- data. NEVER deletes or silently mutates existing records: raises an explicit
-- preflight error if inconsistent rows exist.
--
-- Scope:
--   1. In-migration preflight validation (read-only assertions, zero deletes).
--   2. Phase 1: Tighten RLS helpers to enforce Migration 005 membership_status
--      = 'APPROVED', user_branch_memberships, and strict branch isolation:
--        - public.is_active_hospital_member(uuid) -> hospital-wide approved only
--        - public.has_hospital_wide_role(uuid, platform_role[]) -> new helper
--        - public.is_own_doctor_record(uuid) -> branch-scoped + APPROVED
--        - public.can_access_assigned_patient(uuid, uuid) -> branch-scoped + APPROVED
--        - public.has_active_document_session(uuid, uuid, text) -> branch-scoped + APPROVED
--        - public.can_patient_log_document_audit_event(...) -> patient event & branch consistency
--      Plus hospital_memberships active/status CHECK invariant.
--   3. Replace every branch-specific policy using is_active_hospital_member()
--      or hospital-wide has_hospital_role() with branch-scoped policies
--      (hospital_branches, departments, doctors, hospital_promotions,
--      document_access_audit_events, indoor_floors, indoor_navigation_nodes,
--      indoor_navigation_edges, indoor_positioning_beacons, hospital_memberships,
--      patient_medical_documents, patients).
--   4. Phase 2: Add composite tenant foreign keys across hospital_memberships,
--      hospital_promotions, pharmacy_order_items, document_access_approvals,
--      document_auth_codes, document_access_sessions, document_access_audit_events,
--      and drop superseded single-column FKs to prevent PostgREST PGRST201 ambiguity.
--   5. Audit-log privilege hardening: REVOKE UPDATE, DELETE, TRUNCATE on
--      public.audit_logs from PUBLIC, anon, authenticated, and service_role;
--      harden prevent_audit_log_mutation() search_path.
--      (Trust boundary: triggers and revoked grants block anon, authenticated,
--      and service_role; PostgreSQL table owners and superusers remain outside
--      RLS/trigger absolute immutability guarantees because they can disable
--      or drop triggers via DDL.)
--   6. Phase 4: Additive private storage metadata columns on hospitals
--      (logo_storage_bucket, logo_storage_path) and patients
--      (avatar_storage_bucket, avatar_storage_path).
--      Note: Future clinical tables (consultation_bills, consultation_payments,
--      doctor_followups, prescriptions, prescription_items, patient_caregivers)
--      are intentionally deferred to Migration 008.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. PREFLIGHT DATA-INTEGRITY GUARD (READ-ONLY — ZERO DELETES OR MUTATIONS)
-- -----------------------------------------------------------------------------
do $$
declare
  v_count bigint;
begin
  if current_setting('server_version_num')::int < 150000 then
    raise exception 'Migration 007 requires PostgreSQL 15+ for column-scoped ON DELETE SET NULL (column).';
  end if;

  select count(*) into v_count
  from public.hospital_memberships
  where active = true
    and (membership_status is distinct from 'APPROVED' or revoked_at is not null);
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % hospital_memberships rows have active=true with non-APPROVED status or non-null revoked_at. Resolve manually before retrying.', v_count;
  end if;

  select count(*) into v_count
  from public.hospital_memberships hm
  left join public.hospital_branches hb on hb.id = hm.branch_id and hb.hospital_id = hm.hospital_id
  where hm.branch_id is not null and hb.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % hospital_memberships rows reference a branch_id outside their hospital_id.', v_count;
  end if;

  select count(*) into v_count
  from public.hospital_promotions hp
  left join public.hospital_branches hb on hb.id = hp.branch_id and hb.hospital_id = hp.hospital_id
  where hp.branch_id is not null and hb.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % hospital_promotions rows reference a branch_id outside their hospital_id.', v_count;
  end if;

  select count(*) into v_count
  from public.pharmacy_order_items poi
  left join public.pharmacy_inventory_items pii
    on pii.id = poi.inventory_item_id
   and pii.hospital_id = poi.hospital_id
   and pii.branch_id = poi.branch_id
  where poi.inventory_item_id is not null and pii.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % pharmacy_order_items rows reference an inventory_item_id outside their (hospital_id, branch_id).', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_approvals a
  left join public.document_access_requests r
    on r.id = a.request_id
   and r.hospital_id = a.hospital_id
   and r.branch_id = a.branch_id
   and r.patient_id = a.patient_id
   and r.doctor_id = a.doctor_id
  where r.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_approvals rows have tenant mismatch against document_access_requests.', v_count;
  end if;

  select count(*) into v_count
  from public.document_auth_codes c
  left join public.document_access_approvals a
    on a.id = c.approval_id
   and a.request_id = c.request_id
   and a.hospital_id = c.hospital_id
   and a.branch_id = c.branch_id
   and a.patient_id = c.patient_id
   and a.doctor_id = c.doctor_id
  where a.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_auth_codes rows have tenant mismatch against document_access_approvals.', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_sessions s
  left join public.document_auth_codes c
    on c.id = s.auth_code_id
   and c.approval_id = s.approval_id
   and c.request_id = s.request_id
   and c.hospital_id = s.hospital_id
   and c.branch_id = s.branch_id
   and c.patient_id = s.patient_id
   and c.doctor_id = s.doctor_id
  where c.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_sessions rows have tenant mismatch against document_auth_codes.', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_audit_events e
  left join public.hospital_branches hb on hb.id = e.branch_id and hb.hospital_id = e.hospital_id
  where e.branch_id is not null and hb.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_audit_events rows have branch_id mismatch.', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_audit_events e
  left join public.doctors d on d.id = e.doctor_id and d.hospital_id = e.hospital_id
  where e.doctor_id is not null and d.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_audit_events rows have doctor_id mismatch.', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_audit_events e
  left join public.patient_medical_documents pmd on pmd.id = e.document_id and pmd.hospital_id = e.hospital_id
  where e.document_id is not null and pmd.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_audit_events rows have document_id mismatch.', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_audit_events e
  left join public.document_access_requests r on r.id = e.request_id and r.hospital_id = e.hospital_id
  where e.request_id is not null and r.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_audit_events rows have request_id mismatch.', v_count;
  end if;

  select count(*) into v_count
  from public.document_access_audit_events e
  left join public.document_access_sessions s on s.id = e.session_id and s.hospital_id = e.hospital_id
  where e.session_id is not null and s.id is null;
  if v_count > 0 then
    raise exception 'Migration 007 preflight failed: % document_access_audit_events rows have session_id mismatch.', v_count;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. PHASE 1 — MEMBERSHIP STATE INVARIANT & HARDENED RLS HELPER FUNCTIONS
-- -----------------------------------------------------------------------------

-- Enforce identical active/status invariant on hospital_memberships as user_branch_memberships
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_hospital_memberships_active_requires_approved'
      and conrelid = 'public.hospital_memberships'::regclass
  ) then
    alter table public.hospital_memberships
      add constraint chk_hospital_memberships_active_requires_approved
      check (active = false or (membership_status = 'APPROVED' and revoked_at is null));
  end if;
end $$;

-- Strictly HOSPITAL-WIDE approved membership helper.
-- A user approved ONLY for a specific branch (via user_branch_memberships OR via
-- hospital_memberships with branch_id IS NOT NULL and all_branches_access = false)
-- receives FALSE from this function and cannot bypass branch isolation.
create or replace function public.is_active_hospital_member(target_hospital_id uuid)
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
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.all_branches_access = true
        or (hm.role = 'hospital_admin' and hm.branch_id is null)
      )
  );
$$;

-- Strictly HOSPITAL-WIDE approved role helper (for genuinely hospital-wide rows
-- such as branch_id IS NULL promotions, memberships, or audit events).
create or replace function public.has_hospital_wide_role(
  target_hospital_id uuid,
  allowed_roles public.platform_role[]
)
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
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.all_branches_access = true
        or (hm.role = 'hospital_admin' and hm.branch_id is null)
      )
  );
$$;

-- Doctor ownership helper aligned with Migration 005 membership_status = 'APPROVED',
-- active user profile, approved operational hospital, and exact branch permission
-- (hospital_memberships OR user_branch_memberships).
create or replace function public.is_own_doctor_record(target_doctor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.doctors d
    join public.user_profiles up on up.firebase_uid = d.user_uid
    where d.id = target_doctor_id
      and d.user_uid = public.current_firebase_uid()
      and d.active = true
      and up.active = true
      and public.has_branch_access(
        d.hospital_id,
        d.branch_id,
        array['doctor'::public.platform_role]
      )
  );
$$;

-- Assigned-patient visibility helper aligned with APPROVED branch-scoped doctor membership.
create or replace function public.can_access_assigned_patient(
  target_hospital_id uuid,
  target_patient_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.doctors d
    where d.hospital_id = target_hospital_id
      and d.user_uid = public.current_firebase_uid()
      and public.is_own_doctor_record(d.id)
      and (
        exists (
          select 1
          from public.appointments a
          where a.hospital_id = target_hospital_id
            and a.branch_id = d.branch_id
            and a.patient_id = target_patient_id
            and a.doctor_id = d.id
        )
        or exists (
          select 1
          from public.visits v
          where v.hospital_id = target_hospital_id
            and v.branch_id = d.branch_id
            and v.patient_id = target_patient_id
            and v.doctor_id = d.id
        )
        or exists (
          select 1
          from public.queue_entries qe
          where qe.hospital_id = target_hospital_id
            and qe.branch_id = d.branch_id
            and qe.patient_id = target_patient_id
            and qe.doctor_id = d.id
        )
      )
  );
$$;

-- Active document-access session helper aligned with APPROVED branch-scoped doctor
-- membership and strict category + hospital + branch + expiration checks.
create or replace function public.has_active_document_session(
  target_hospital_id uuid,
  target_patient_id uuid,
  doc_category text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.document_access_sessions das
    join public.doctors d on d.id = das.doctor_id
    where das.hospital_id = target_hospital_id
      and das.patient_id = target_patient_id
      and das.status = 'ACTIVE'
      and das.expires_at > now()
      and doc_category = any(das.approved_categories)
      and d.hospital_id = das.hospital_id
      and d.branch_id = das.branch_id
      and public.is_own_doctor_record(das.doctor_id)
      and public.has_branch_access(
        das.hospital_id,
        das.branch_id,
        array['doctor'::public.platform_role]
      )
  );
$$;

-- Dedicated patient document-audit INSERT validator:
-- Enforces approved patient registration at target hospital, actor_role = 'patient',
-- hospital/branch consistency, target object ownership (document/request/session),
-- and branch alignment so a patient cannot forge audit events for unauthorized or
-- inconsistent branches or for another patient's records.
create or replace function public.can_patient_log_document_audit_event(
  p_hospital_id uuid,
  p_branch_id uuid,
  p_patient_id uuid,
  p_doctor_id uuid,
  p_document_id uuid,
  p_request_id uuid,
  p_session_id uuid,
  p_actor_role text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_patient_id is not null
    and p_actor_role = 'patient'
    and public.is_approved_patient_for_hospital(p_hospital_id, p_patient_id)
    -- If branch_id is tagged, it must be an active branch belonging to p_hospital_id
    and (
      p_branch_id is null
      or exists (
        select 1
        from public.hospital_branches hb
        where hb.id = p_branch_id
          and hb.hospital_id = p_hospital_id
          and hb.active = true
      )
    )
    -- If doctor_id is tagged, it must belong to p_hospital_id (and p_branch_id if provided)
    and (
      p_doctor_id is null
      or exists (
        select 1
        from public.doctors d
        where d.id = p_doctor_id
          and d.hospital_id = p_hospital_id
          and (p_branch_id is null or d.branch_id = p_branch_id)
      )
    )
    -- If document_id is tagged, it must belong to (p_hospital_id, p_patient_id) and match p_branch_id
    and (
      p_document_id is null
      or exists (
        select 1
        from public.patient_medical_documents pmd
        where pmd.id = p_document_id
          and pmd.hospital_id = p_hospital_id
          and pmd.patient_id = p_patient_id
          and (p_branch_id is null or pmd.branch_id = p_branch_id)
      )
    )
    -- If request_id is tagged, it must belong to (p_hospital_id, p_patient_id) and match p_branch_id
    and (
      p_request_id is null
      or exists (
        select 1
        from public.document_access_requests dar
        where dar.id = p_request_id
          and dar.hospital_id = p_hospital_id
          and dar.patient_id = p_patient_id
          and (p_branch_id is null or dar.branch_id = p_branch_id)
      )
    )
    -- If session_id is tagged, it must belong to (p_hospital_id, p_patient_id) and match p_branch_id
    and (
      p_session_id is null
      or exists (
        select 1
        from public.document_access_sessions das
        where das.id = p_session_id
          and das.hospital_id = p_hospital_id
          and das.patient_id = p_patient_id
          and (p_branch_id is null or das.branch_id = p_branch_id)
      )
    )
    -- When tagging a specific branch without an already-verified document/request/session,
    -- the patient must have an actual approved relationship with that exact branch.
    and (
      p_branch_id is null
      or p_document_id is not null
      or p_request_id is not null
      or p_session_id is not null
      or exists (
        select 1
        from public.patient_hospital_registrations phr
        where phr.hospital_id = p_hospital_id
          and phr.patient_id = p_patient_id
          and phr.primary_branch_id = p_branch_id
          and phr.registration_status = 'APPROVED'
          and phr.active = true
          and phr.revoked_at is null
      )
      or exists (
        select 1
        from public.appointments a
        where a.hospital_id = p_hospital_id
          and a.branch_id = p_branch_id
          and a.patient_id = p_patient_id
      )
      or exists (
        select 1
        from public.visits v
        where v.hospital_id = p_hospital_id
          and v.branch_id = p_branch_id
          and v.patient_id = p_patient_id
      )
    );
$$;

-- Least-privilege EXECUTE grants on all new/updated helper functions
revoke all on function public.is_active_hospital_member(uuid) from public, anon;
revoke all on function public.has_hospital_wide_role(uuid, public.platform_role[]) from public, anon;
revoke all on function public.is_own_doctor_record(uuid) from public, anon;
revoke all on function public.can_access_assigned_patient(uuid, uuid) from public, anon;
revoke all on function public.has_active_document_session(uuid, uuid, text) from public, anon;
revoke all on function public.can_patient_log_document_audit_event(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text) from public, anon;

grant execute on function public.is_active_hospital_member(uuid) to authenticated, service_role;
grant execute on function public.has_hospital_wide_role(uuid, public.platform_role[]) to authenticated, service_role;
grant execute on function public.is_own_doctor_record(uuid) to authenticated, service_role;
grant execute on function public.can_access_assigned_patient(uuid, uuid) to authenticated, service_role;
grant execute on function public.has_active_document_session(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.can_patient_log_document_audit_event(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. RLS POLICIES — COMPLETE BRANCH-ISOLATION REMEDIATION
--    Every permissive policy on affected tables is aligned so no remaining
--    permissive OR branch can defeat branch isolation.
-- -----------------------------------------------------------------------------

-- 3.1 hospital_branches (branch-specific: id IS the branch_id)
drop policy if exists hospital_branches_select_authorized on public.hospital_branches;
create policy hospital_branches_select_authorized on public.hospital_branches
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      hospital_branches.hospital_id,
      hospital_branches.id,
      array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role]
    )
    or (
      hospital_branches.active = true
      and public.is_approved_hospital_patient(hospital_branches.hospital_id)
    )
  );

drop policy if exists hospital_branches_write_admin on public.hospital_branches;
create policy hospital_branches_write_admin on public.hospital_branches
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      hospital_branches.hospital_id,
      hospital_branches.id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      hospital_branches.hospital_id,
      hospital_branches.id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- 3.2 departments (branch-specific: branch_id NOT NULL)
drop policy if exists departments_select_scoped on public.departments;
create policy departments_select_scoped on public.departments
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      departments.hospital_id,
      departments.branch_id,
      array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role]
    )
    or (
      departments.active = true
      and public.is_approved_hospital_patient(departments.hospital_id)
    )
  );

drop policy if exists departments_write_hospital_admin on public.departments;
create policy departments_write_hospital_admin on public.departments
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      departments.hospital_id,
      departments.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      departments.hospital_id,
      departments.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- 3.3 doctors (branch-specific: branch_id NOT NULL)
drop policy if exists doctors_select_scoped on public.doctors;
create policy doctors_select_scoped on public.doctors
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      doctors.hospital_id,
      doctors.branch_id,
      array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role]
    )
    or (
      doctors.active = true
      and public.is_approved_hospital_patient(doctors.hospital_id)
    )
  );

drop policy if exists doctors_insert_hospital_admin on public.doctors;
create policy doctors_insert_hospital_admin on public.doctors
  for insert to authenticated
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      doctors.hospital_id,
      doctors.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

drop policy if exists doctors_update_admin_or_self_status on public.doctors;
create policy doctors_update_admin_or_self_status on public.doctors
  for update to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      doctors.hospital_id,
      doctors.branch_id,
      array['hospital_admin'::public.platform_role]
    )
    or public.is_own_doctor_record(doctors.id)
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      doctors.hospital_id,
      doctors.branch_id,
      array['hospital_admin'::public.platform_role]
    )
    or public.is_own_doctor_record(doctors.id)
  );

-- 3.4 hospital_promotions (mixed: hospital-wide when branch_id IS NULL, branch-specific when NOT NULL)
drop policy if exists promotions_select_active_hospital on public.hospital_promotions;
create policy promotions_select_active_hospital on public.hospital_promotions
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or (
      hospital_promotions.branch_id is null
      and public.is_approved_hospital_member(hospital_promotions.hospital_id)
    )
    or (
      hospital_promotions.branch_id is not null
      and public.has_branch_access(
        hospital_promotions.hospital_id,
        hospital_promotions.branch_id,
        array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role]
      )
    )
    or (
      hospital_promotions.active = true
      and hospital_promotions.valid_until >= current_date
      and public.is_approved_hospital_patient(hospital_promotions.hospital_id)
    )
  );

drop policy if exists promotions_write_hospital_admin on public.hospital_promotions;
create policy promotions_write_hospital_admin on public.hospital_promotions
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or (
      hospital_promotions.branch_id is null
      and public.has_hospital_wide_role(
        hospital_promotions.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      hospital_promotions.branch_id is not null
      and public.has_branch_access(
        hospital_promotions.hospital_id,
        hospital_promotions.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  )
  with check (
    public.is_platform_super_admin()
    or (
      hospital_promotions.branch_id is null
      and public.has_hospital_wide_role(
        hospital_promotions.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      hospital_promotions.branch_id is not null
      and public.has_branch_access(
        hospital_promotions.hospital_id,
        hospital_promotions.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  );

-- 3.5 document_access_audit_events (mixed: hospital-wide when branch_id IS NULL, branch-specific when NOT NULL)
drop policy if exists doc_access_audit_select_scoped on public.document_access_audit_events;
create policy doc_access_audit_select_scoped on public.document_access_audit_events
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or (
      document_access_audit_events.patient_id is not null
      and public.is_own_patient_record(document_access_audit_events.patient_id)
    )
    or (
      document_access_audit_events.branch_id is null
      and public.has_hospital_wide_role(
        document_access_audit_events.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      document_access_audit_events.branch_id is not null
      and public.has_branch_access(
        document_access_audit_events.hospital_id,
        document_access_audit_events.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  );

drop policy if exists doc_access_audit_insert_auth on public.document_access_audit_events;
create policy doc_access_audit_insert_auth on public.document_access_audit_events
  for insert to authenticated
  with check (
    public.is_active_user()
    and document_access_audit_events.actor_uid = public.current_firebase_uid()
    and (
      public.is_platform_super_admin()
      or public.can_patient_log_document_audit_event(
        document_access_audit_events.hospital_id,
        document_access_audit_events.branch_id,
        document_access_audit_events.patient_id,
        document_access_audit_events.doctor_id,
        document_access_audit_events.document_id,
        document_access_audit_events.request_id,
        document_access_audit_events.session_id,
        document_access_audit_events.actor_role
      )
      or (
        document_access_audit_events.branch_id is null
        and public.is_active_hospital_member(document_access_audit_events.hospital_id)
      )
      or (
        document_access_audit_events.branch_id is not null
        and public.has_branch_access(
          document_access_audit_events.hospital_id,
          document_access_audit_events.branch_id,
          array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role]
        )
      )
    )
  );

-- 3.6 Phase 3 — Indoor Navigation RLS (branch-scoped write/admin policies)
drop policy if exists indoor_floors_write_admin on public.indoor_floors;
create policy indoor_floors_write_admin on public.indoor_floors
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_floors.hospital_id,
      indoor_floors.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_floors.hospital_id,
      indoor_floors.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

drop policy if exists indoor_nodes_write_admin on public.indoor_navigation_nodes;
create policy indoor_nodes_write_admin on public.indoor_navigation_nodes
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_navigation_nodes.hospital_id,
      indoor_navigation_nodes.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_navigation_nodes.hospital_id,
      indoor_navigation_nodes.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

drop policy if exists indoor_edges_write_admin on public.indoor_navigation_edges;
create policy indoor_edges_write_admin on public.indoor_navigation_edges
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_navigation_edges.hospital_id,
      indoor_navigation_edges.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_navigation_edges.hospital_id,
      indoor_navigation_edges.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

drop policy if exists indoor_beacons_admin_only on public.indoor_positioning_beacons;
create policy indoor_beacons_admin_only on public.indoor_positioning_beacons
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_positioning_beacons.hospital_id,
      indoor_positioning_beacons.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      indoor_positioning_beacons.hospital_id,
      indoor_positioning_beacons.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- 3.7 hospital_memberships (branch-scoped admin management; preserves 005 anti-escalation)
drop policy if exists hospital_memberships_select_authorized on public.hospital_memberships;
create policy hospital_memberships_select_authorized on public.hospital_memberships
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or hospital_memberships.user_uid = public.current_firebase_uid()
    or (
      hospital_memberships.branch_id is null
      and public.has_hospital_wide_role(
        hospital_memberships.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      hospital_memberships.branch_id is not null
      and public.has_branch_access(
        hospital_memberships.hospital_id,
        hospital_memberships.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  );

drop policy if exists hospital_memberships_write_authorized on public.hospital_memberships;
create policy hospital_memberships_write_authorized on public.hospital_memberships
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or (
      hospital_memberships.role in ('receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role)
      and (
        (
          hospital_memberships.branch_id is null
          and public.has_hospital_wide_role(
            hospital_memberships.hospital_id,
            array['hospital_admin'::public.platform_role]
          )
        )
        or (
          hospital_memberships.branch_id is not null
          and public.has_branch_access(
            hospital_memberships.hospital_id,
            hospital_memberships.branch_id,
            array['hospital_admin'::public.platform_role]
          )
        )
      )
    )
  )
  with check (
    hospital_memberships.role <> 'platform_super_admin'::public.platform_role
    and (
      public.is_platform_super_admin()
      or (
        hospital_memberships.role in ('receptionist'::public.platform_role, 'doctor'::public.platform_role, 'pharmacist'::public.platform_role)
        and hospital_memberships.all_branches_access = false
        and (
          (
            hospital_memberships.branch_id is null
            and public.has_hospital_wide_role(
              hospital_memberships.hospital_id,
              array['hospital_admin'::public.platform_role]
            )
          )
          or (
            hospital_memberships.branch_id is not null
            and public.has_branch_access(
              hospital_memberships.hospital_id,
              hospital_memberships.branch_id,
              array['hospital_admin'::public.platform_role]
            )
          )
        )
      )
    )
  );

-- 3.8 patient_medical_documents (branch-scoped hospital_admin INSERT/UPDATE; preserves 006 patient approval checks)
drop policy if exists patient_med_docs_insert_scoped on public.patient_medical_documents;
create policy patient_med_docs_insert_scoped on public.patient_medical_documents
  for insert to authenticated
  with check (
    patient_medical_documents.is_private = true
    and patient_medical_documents.storage_bucket = 'private-medical-records'
    and patient_medical_documents.uploaded_by_uid = public.current_firebase_uid()
    and (
      public.is_approved_patient_for_hospital(
        patient_medical_documents.hospital_id,
        patient_medical_documents.patient_id
      )
      or (
        (
          (
            patient_medical_documents.doctor_id is not null
            and public.is_own_doctor_record(patient_medical_documents.doctor_id)
            and public.has_branch_access(
              patient_medical_documents.hospital_id,
              patient_medical_documents.branch_id,
              array['doctor'::public.platform_role]
            )
          )
          or public.has_branch_access(
            patient_medical_documents.hospital_id,
            patient_medical_documents.branch_id,
            array['hospital_admin'::public.platform_role]
          )
        )
        and exists (
          select 1
          from public.patient_hospital_registrations phr
          where phr.hospital_id = patient_medical_documents.hospital_id
            and phr.patient_id = patient_medical_documents.patient_id
            and phr.registration_status = 'APPROVED'
            and phr.active = true
            and phr.revoked_at is null
        )
      )
    )
  );

drop policy if exists patient_med_docs_update_owner on public.patient_medical_documents;
create policy patient_med_docs_update_owner on public.patient_medical_documents
  for update to authenticated
  using (
    public.is_own_patient_record(patient_medical_documents.patient_id)
    or public.has_branch_access(
      patient_medical_documents.hospital_id,
      patient_medical_documents.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    patient_medical_documents.is_private = true
    and patient_medical_documents.storage_bucket = 'private-medical-records'
    and (
      (
        public.is_own_patient_record(patient_medical_documents.patient_id)
        and public.is_approved_patient_for_hospital(
          patient_medical_documents.hospital_id,
          patient_medical_documents.patient_id
        )
      )
      or public.has_branch_access(
        patient_medical_documents.hospital_id,
        patient_medical_documents.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  );

-- 3.9 patients (enforce APPROVED membership_status & branch-scoped hospital_admin)
drop policy if exists patients_insert_scoped on public.patients;
create policy patients_insert_scoped on public.patients
  for insert to authenticated
  with check (
    patients.user_uid = public.current_firebase_uid()
    or public.is_platform_super_admin()
    or exists (
      select 1
      from public.hospital_memberships hm
      join public.hospitals h on h.id = hm.hospital_id
      join public.user_profiles up on up.firebase_uid = hm.user_uid
      where hm.user_uid = public.current_firebase_uid()
        and hm.role in ('hospital_admin'::public.platform_role, 'receptionist'::public.platform_role)
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and up.active = true
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
    or exists (
      select 1
      from public.user_branch_memberships ubm
      join public.hospitals h on h.id = ubm.hospital_id
      join public.user_profiles up on up.firebase_uid = ubm.user_uid
      where ubm.user_uid = public.current_firebase_uid()
        and ubm.role in ('hospital_admin', 'receptionist')
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
        and up.active = true
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
  );

drop policy if exists patients_select_scoped on public.patients;
create policy patients_select_scoped on public.patients
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patients.id)
    or exists (
      select 1
      from public.patient_hospital_registrations phr
      where phr.patient_id = patients.id
        and (
          (
            phr.primary_branch_id is null
            and public.has_hospital_wide_role(phr.hospital_id, array['hospital_admin'::public.platform_role])
          )
          or (
            phr.primary_branch_id is not null
            and public.has_branch_access(
              phr.hospital_id,
              phr.primary_branch_id,
              array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role]
            )
          )
          or public.can_access_assigned_patient(phr.hospital_id, patients.id)
        )
    )
  );

drop policy if exists patients_update_scoped on public.patients;
create policy patients_update_scoped on public.patients
  for update to authenticated
  using (
    public.is_own_patient_record(patients.id)
    or exists (
      select 1
      from public.patient_hospital_registrations phr
      where phr.patient_id = patients.id
        and (
          (
            phr.primary_branch_id is null
            and public.has_hospital_wide_role(phr.hospital_id, array['hospital_admin'::public.platform_role])
          )
          or (
            phr.primary_branch_id is not null
            and public.has_branch_access(
              phr.hospital_id,
              phr.primary_branch_id,
              array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role]
            )
          )
        )
    )
  )
  with check (
    public.is_own_patient_record(patients.id)
    or exists (
      select 1
      from public.patient_hospital_registrations phr
      where phr.patient_id = patients.id
        and (
          (
            phr.primary_branch_id is null
            and public.has_hospital_wide_role(phr.hospital_id, array['hospital_admin'::public.platform_role])
          )
          or (
            phr.primary_branch_id is not null
            and public.has_branch_access(
              phr.hospital_id,
              phr.primary_branch_id,
              array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role]
            )
          )
        )
    )
  );

-- 3.10 Remaining branch-scoped & approved-patient RLS hardening
-- Closes cross-branch hospital_admin leaks on staff, pharmacy_stores, notifications,
-- user_branch_memberships, and patient_hospital_registrations, and enforces approved
-- patient isolation on pharmacy_stores & pharmacy_order_items.

-- 3.10a staff (branch-scoped hospital_admin)
drop policy if exists staff_select_scoped on public.staff;
create policy staff_select_scoped on public.staff
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or staff.user_uid = public.current_firebase_uid()
    or public.has_branch_access(
      staff.hospital_id,
      staff.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

drop policy if exists staff_write_hospital_admin on public.staff;
create policy staff_write_hospital_admin on public.staff
  for all to authenticated
  using (
    public.has_branch_access(
      staff.hospital_id,
      staff.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.has_branch_access(
      staff.hospital_id,
      staff.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- 3.10b pharmacy_stores (branch-scoped admin write + approved-patient read)
drop policy if exists pharmacy_stores_select_scoped on public.pharmacy_stores;
create policy pharmacy_stores_select_scoped on public.pharmacy_stores
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(pharmacy_stores.hospital_id, pharmacy_stores.branch_id)
    or (
      pharmacy_stores.active = true
      and public.is_approved_hospital_patient(pharmacy_stores.hospital_id)
    )
  );

drop policy if exists pharmacy_stores_write_scoped on public.pharmacy_stores;
create policy pharmacy_stores_write_scoped on public.pharmacy_stores
  for all to authenticated
  using (
    public.has_branch_access(
      pharmacy_stores.hospital_id,
      pharmacy_stores.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.has_branch_access(
      pharmacy_stores.hospital_id,
      pharmacy_stores.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- 3.10c pharmacy_order_items (enforce matching hospital/branch + approved patient)
drop policy if exists pharmacy_order_items_select_scoped on public.pharmacy_order_items;
create policy pharmacy_order_items_select_scoped on public.pharmacy_order_items
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.can_manage_pharmacy_branch(pharmacy_order_items.hospital_id, pharmacy_order_items.branch_id)
    or exists (
      select 1
      from public.pharmacy_orders po
      where po.id = pharmacy_order_items.pharmacy_order_id
        and po.hospital_id = pharmacy_order_items.hospital_id
        and po.branch_id = pharmacy_order_items.branch_id
        and public.is_own_patient_record(po.patient_id)
        and public.is_approved_patient_for_hospital(pharmacy_order_items.hospital_id, po.patient_id)
    )
  );

drop policy if exists pharmacy_order_items_write_scoped on public.pharmacy_order_items;
create policy pharmacy_order_items_write_scoped on public.pharmacy_order_items
  for all to authenticated
  using (
    public.can_manage_pharmacy_branch(pharmacy_order_items.hospital_id, pharmacy_order_items.branch_id)
  )
  with check (
    public.can_manage_pharmacy_branch(pharmacy_order_items.hospital_id, pharmacy_order_items.branch_id)
    or exists (
      select 1
      from public.pharmacy_orders po
      where po.id = pharmacy_order_items.pharmacy_order_id
        and po.hospital_id = pharmacy_order_items.hospital_id
        and po.branch_id = pharmacy_order_items.branch_id
        and public.is_own_patient_record(po.patient_id)
        and public.is_approved_patient_for_hospital(pharmacy_order_items.hospital_id, po.patient_id)
    )
  );

-- 3.10d notifications (split branch_id IS NULL vs branch-scoped admin access)
drop policy if exists notifications_select_scoped on public.notifications;
create policy notifications_select_scoped on public.notifications
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or notifications.recipient_uid = public.current_firebase_uid()
    or (notifications.patient_id is not null and public.is_own_patient_record(notifications.patient_id))
    or (notifications.doctor_id is not null and public.is_own_doctor_record(notifications.doctor_id))
    or (
      notifications.branch_id is null
      and public.has_hospital_wide_role(
        notifications.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      notifications.branch_id is not null
      and public.has_branch_access(
        notifications.hospital_id,
        notifications.branch_id,
        array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role, 'pharmacist'::public.platform_role]
      )
    )
  );

drop policy if exists notifications_update_read_own on public.notifications;
create policy notifications_update_read_own on public.notifications
  for update to authenticated
  using (
    notifications.recipient_uid = public.current_firebase_uid()
    or (notifications.patient_id is not null and public.is_own_patient_record(notifications.patient_id))
    or (notifications.doctor_id is not null and public.is_own_doctor_record(notifications.doctor_id))
    or (
      notifications.branch_id is null
      and public.has_hospital_wide_role(
        notifications.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      notifications.branch_id is not null
      and public.has_branch_access(
        notifications.hospital_id,
        notifications.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  )
  with check (
    notifications.recipient_uid = public.current_firebase_uid()
    or (notifications.patient_id is not null and public.is_own_patient_record(notifications.patient_id))
    or (notifications.doctor_id is not null and public.is_own_doctor_record(notifications.doctor_id))
    or (
      notifications.branch_id is null
      and public.has_hospital_wide_role(
        notifications.hospital_id,
        array['hospital_admin'::public.platform_role]
      )
    )
    or (
      notifications.branch_id is not null
      and public.has_branch_access(
        notifications.hospital_id,
        notifications.branch_id,
        array['hospital_admin'::public.platform_role]
      )
    )
  );

-- 3.10e user_branch_memberships (branch-scoped hospital_admin + anti-escalation)
drop policy if exists user_branch_memberships_select_scoped on public.user_branch_memberships;
create policy user_branch_memberships_select_scoped on public.user_branch_memberships
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or user_branch_memberships.user_uid = public.current_firebase_uid()
    or public.has_branch_access(
      user_branch_memberships.hospital_id,
      user_branch_memberships.branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

drop policy if exists user_branch_memberships_manage_admin on public.user_branch_memberships;
create policy user_branch_memberships_manage_admin on public.user_branch_memberships
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or (
      public.has_branch_access(
        user_branch_memberships.hospital_id,
        user_branch_memberships.branch_id,
        array['hospital_admin'::public.platform_role]
      )
      and user_branch_memberships.role in ('doctor', 'receptionist', 'pharmacist')
    )
  )
  with check (
    user_branch_memberships.role in ('hospital_admin', 'doctor', 'receptionist', 'pharmacist')
    and (
      public.is_platform_super_admin()
      or (
        public.has_branch_access(
          user_branch_memberships.hospital_id,
          user_branch_memberships.branch_id,
          array['hospital_admin'::public.platform_role]
        )
        and user_branch_memberships.role in ('doctor', 'receptionist', 'pharmacist')
      )
    )
  );

-- 3.10f patient_hospital_registrations (branch-scoped hospital_admin select/insert/update)
drop policy if exists patient_registrations_select_scoped on public.patient_hospital_registrations;
create policy patient_registrations_select_scoped on public.patient_hospital_registrations
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.is_own_patient_record(patient_hospital_registrations.patient_id)
    or public.has_branch_access(
      patient_hospital_registrations.hospital_id,
      patient_hospital_registrations.primary_branch_id,
      array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role]
    )
    or public.can_access_assigned_patient(
      patient_hospital_registrations.hospital_id,
      patient_hospital_registrations.patient_id
    )
  );

drop policy if exists patient_registrations_insert_scoped on public.patient_hospital_registrations;
create policy patient_registrations_insert_scoped on public.patient_hospital_registrations
  for insert to authenticated
  with check (
    (
      public.is_own_patient_record(patient_hospital_registrations.patient_id)
      and public.is_operational_hospital(patient_hospital_registrations.hospital_id)
      and patient_hospital_registrations.registration_status = 'PENDING'
      and patient_hospital_registrations.active = false
      and patient_hospital_registrations.approved_by_uid is null
      and patient_hospital_registrations.approved_at is null
      and patient_hospital_registrations.revoked_at is null
    )
    or (
      public.has_branch_access(
        patient_hospital_registrations.hospital_id,
        patient_hospital_registrations.primary_branch_id,
        array['receptionist'::public.platform_role]
      )
      and patient_hospital_registrations.registration_status = 'PENDING'
      and patient_hospital_registrations.active = false
      and patient_hospital_registrations.approved_by_uid is null
      and patient_hospital_registrations.approved_at is null
      and patient_hospital_registrations.revoked_at is null
    )
    or public.has_branch_access(
      patient_hospital_registrations.hospital_id,
      patient_hospital_registrations.primary_branch_id,
      array['hospital_admin'::public.platform_role]
    )
    or public.is_platform_super_admin()
  );

drop policy if exists patient_registrations_update_admin on public.patient_hospital_registrations;
create policy patient_registrations_update_admin on public.patient_hospital_registrations
  for update to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_branch_access(
      patient_hospital_registrations.hospital_id,
      patient_hospital_registrations.primary_branch_id,
      array['hospital_admin'::public.platform_role]
    )
  )
  with check (
    public.is_platform_super_admin()
    or public.has_branch_access(
      patient_hospital_registrations.hospital_id,
      patient_hospital_registrations.primary_branch_id,
      array['hospital_admin'::public.platform_role]
    )
  );

-- -----------------------------------------------------------------------------
-- 4. PHASE 2 — SUPPORTING UNIQUE CONSTRAINTS, COMPOSITE FOREIGN KEYS,
--    POSTGREST RELATIONSHIP DISAMBIGUATION & INDEXES
-- -----------------------------------------------------------------------------

-- 4.1 Supporting parent unique constraints (idempotent)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_doctors_hospital_id'
      and conrelid = 'public.doctors'::regclass
  ) then
    alter table public.doctors
      add constraint uq_doctors_hospital_id unique (hospital_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_patient_med_docs_hospital_id'
      and conrelid = 'public.patient_medical_documents'::regclass
  ) then
    alter table public.patient_medical_documents
      add constraint uq_patient_med_docs_hospital_id unique (hospital_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_doc_access_req_hospital_id'
      and conrelid = 'public.document_access_requests'::regclass
  ) then
    alter table public.document_access_requests
      add constraint uq_doc_access_req_hospital_id unique (hospital_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_doc_access_req_tenant_scope'
      and conrelid = 'public.document_access_requests'::regclass
  ) then
    alter table public.document_access_requests
      add constraint uq_doc_access_req_tenant_scope
      unique (hospital_id, branch_id, patient_id, doctor_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_doc_access_approvals_tenant_scope'
      and conrelid = 'public.document_access_approvals'::regclass
  ) then
    alter table public.document_access_approvals
      add constraint uq_doc_access_approvals_tenant_scope
      unique (hospital_id, branch_id, patient_id, doctor_id, request_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_doc_auth_codes_tenant_scope'
      and conrelid = 'public.document_auth_codes'::regclass
  ) then
    alter table public.document_auth_codes
      add constraint uq_doc_auth_codes_tenant_scope
      unique (hospital_id, branch_id, patient_id, doctor_id, request_id, approval_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'uq_doc_access_sessions_hospital_id'
      and conrelid = 'public.document_access_sessions'::regclass
  ) then
    alter table public.document_access_sessions
      add constraint uq_doc_access_sessions_hospital_id unique (hospital_id, id);
  end if;
end $$;

-- 4.2 Add composite FKs FIRST, then drop superseded single-column FKs to the same
--     parent table inside the same transaction (zero referential gap, zero PostgREST PGRST201 ambiguity).
do $$
begin
  -- hospital_memberships -> hospital_branches(hospital_id, id)
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_hospital_memberships_hospital_branch'
      and conrelid = 'public.hospital_memberships'::regclass
  ) then
    alter table public.hospital_memberships
      add constraint fk_hospital_memberships_hospital_branch
      foreign key (hospital_id, branch_id)
      references public.hospital_branches(hospital_id, id)
      on delete set null (branch_id);
  end if;
  alter table public.hospital_memberships
    drop constraint if exists hospital_memberships_branch_id_fkey;

  -- hospital_promotions -> hospital_branches(hospital_id, id)
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_hospital_promotions_hospital_branch'
      and conrelid = 'public.hospital_promotions'::regclass
  ) then
    alter table public.hospital_promotions
      add constraint fk_hospital_promotions_hospital_branch
      foreign key (hospital_id, branch_id)
      references public.hospital_branches(hospital_id, id)
      on delete set null (branch_id);
  end if;
  alter table public.hospital_promotions
    drop constraint if exists hospital_promotions_branch_id_fkey;

  -- pharmacy_order_items -> pharmacy_inventory_items(hospital_id, branch_id, id)
  -- and drop duplicate single-column FK to pharmacy_orders (already enforced by fk_pharmacy_order_items_order_tenant)
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_pharmacy_order_items_inventory_tenant'
      and conrelid = 'public.pharmacy_order_items'::regclass
  ) then
    alter table public.pharmacy_order_items
      add constraint fk_pharmacy_order_items_inventory_tenant
      foreign key (hospital_id, branch_id, inventory_item_id)
      references public.pharmacy_inventory_items(hospital_id, branch_id, id)
      on delete set null (inventory_item_id);
  end if;
  alter table public.pharmacy_order_items
    drop constraint if exists pharmacy_order_items_inventory_item_id_fkey;
  alter table public.pharmacy_order_items
    drop constraint if exists pharmacy_order_items_pharmacy_order_id_fkey;

  -- document_access_approvals -> document_access_requests(hospital_id, branch_id, patient_id, doctor_id, id)
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_access_approvals_req_tenant'
      and conrelid = 'public.document_access_approvals'::regclass
  ) then
    alter table public.document_access_approvals
      add constraint fk_doc_access_approvals_req_tenant
      foreign key (hospital_id, branch_id, patient_id, doctor_id, request_id)
      references public.document_access_requests(hospital_id, branch_id, patient_id, doctor_id, id)
      on delete cascade;
  end if;
  alter table public.document_access_approvals
    drop constraint if exists document_access_approvals_request_id_fkey;

  -- document_auth_codes -> document_access_approvals(hospital_id, branch_id, patient_id, doctor_id, request_id, id)
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_auth_codes_approval_tenant'
      and conrelid = 'public.document_auth_codes'::regclass
  ) then
    alter table public.document_auth_codes
      add constraint fk_doc_auth_codes_approval_tenant
      foreign key (hospital_id, branch_id, patient_id, doctor_id, request_id, approval_id)
      references public.document_access_approvals(hospital_id, branch_id, patient_id, doctor_id, request_id, id)
      on delete cascade;
  end if;
  alter table public.document_auth_codes
    drop constraint if exists document_auth_codes_approval_id_fkey;

  -- document_access_sessions -> document_auth_codes(hospital_id, branch_id, patient_id, doctor_id, request_id, approval_id, id)
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_access_sessions_auth_code_tenant'
      and conrelid = 'public.document_access_sessions'::regclass
  ) then
    alter table public.document_access_sessions
      add constraint fk_doc_access_sessions_auth_code_tenant
      foreign key (hospital_id, branch_id, patient_id, doctor_id, request_id, approval_id, auth_code_id)
      references public.document_auth_codes(hospital_id, branch_id, patient_id, doctor_id, request_id, approval_id, id)
      on delete restrict;
  end if;
  alter table public.document_access_sessions
    drop constraint if exists document_access_sessions_auth_code_id_fkey;

  -- document_access_audit_events -> 5 composite FKs replacing single-column FKs
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_audit_hospital_branch'
      and conrelid = 'public.document_access_audit_events'::regclass
  ) then
    alter table public.document_access_audit_events
      add constraint fk_doc_audit_hospital_branch
      foreign key (hospital_id, branch_id)
      references public.hospital_branches(hospital_id, id)
      on delete set null (branch_id);
  end if;
  alter table public.document_access_audit_events
    drop constraint if exists document_access_audit_events_branch_id_fkey;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_audit_hospital_doctor'
      and conrelid = 'public.document_access_audit_events'::regclass
  ) then
    alter table public.document_access_audit_events
      add constraint fk_doc_audit_hospital_doctor
      foreign key (hospital_id, doctor_id)
      references public.doctors(hospital_id, id)
      on delete set null (doctor_id);
  end if;
  alter table public.document_access_audit_events
    drop constraint if exists document_access_audit_events_doctor_id_fkey;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_audit_hospital_document'
      and conrelid = 'public.document_access_audit_events'::regclass
  ) then
    alter table public.document_access_audit_events
      add constraint fk_doc_audit_hospital_document
      foreign key (hospital_id, document_id)
      references public.patient_medical_documents(hospital_id, id)
      on delete set null (document_id);
  end if;
  alter table public.document_access_audit_events
    drop constraint if exists document_access_audit_events_document_id_fkey;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_audit_hospital_request'
      and conrelid = 'public.document_access_audit_events'::regclass
  ) then
    alter table public.document_access_audit_events
      add constraint fk_doc_audit_hospital_request
      foreign key (hospital_id, request_id)
      references public.document_access_requests(hospital_id, id)
      on delete set null (request_id);
  end if;
  alter table public.document_access_audit_events
    drop constraint if exists document_access_audit_events_request_id_fkey;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_doc_audit_hospital_session'
      and conrelid = 'public.document_access_audit_events'::regclass
  ) then
    alter table public.document_access_audit_events
      add constraint fk_doc_audit_hospital_session
      foreign key (hospital_id, session_id)
      references public.document_access_sessions(hospital_id, id)
      on delete set null (session_id);
  end if;
  alter table public.document_access_audit_events
    drop constraint if exists document_access_audit_events_session_id_fkey;
end $$;

-- 4.3 Supporting partial/composite indexes for new composite FKs
create index if not exists idx_hospital_memberships_hospital_branch
  on public.hospital_memberships(hospital_id, branch_id)
  where branch_id is not null;

create index if not exists idx_hospital_promotions_hospital_branch
  on public.hospital_promotions(hospital_id, branch_id)
  where branch_id is not null;

create index if not exists idx_pharmacy_order_items_inventory_tenant
  on public.pharmacy_order_items(hospital_id, branch_id, inventory_item_id)
  where inventory_item_id is not null;

create index if not exists idx_doc_audit_events_hospital_branch
  on public.document_access_audit_events(hospital_id, branch_id)
  where branch_id is not null;

create index if not exists idx_doc_audit_events_hospital_doctor
  on public.document_access_audit_events(hospital_id, doctor_id)
  where doctor_id is not null;

create index if not exists idx_doc_audit_events_hospital_document
  on public.document_access_audit_events(hospital_id, document_id)
  where document_id is not null;

create index if not exists idx_doc_audit_events_hospital_request
  on public.document_access_audit_events(hospital_id, request_id)
  where request_id is not null;

create index if not exists idx_doc_audit_events_hospital_session
  on public.document_access_audit_events(hospital_id, session_id)
  where session_id is not null;

-- -----------------------------------------------------------------------------
-- 5. AUDIT-LOG PRIVILEGE & TRIGGER HARDENING
--    Revokes UPDATE, DELETE, TRUNCATE from PUBLIC, anon, authenticated, and
--    service_role. Hardens prevent_audit_log_mutation() search_path while
--    preserving existing triggers trg_audit_logs_append_only and
--    trg_audit_logs_no_truncate.
--    Trust boundary: protects against anon, authenticated, and service_role;
--    does NOT claim absolute immutability against PostgreSQL table owners or
--    superusers who retain DDL capability to disable or drop triggers.
-- -----------------------------------------------------------------------------
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'audit_logs is append-only; % operations are prohibited', tg_op
    using errcode = '42501';
end;
$$;

revoke update, delete, truncate on table public.audit_logs from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. PHASE 4 — ADDITIVE STORAGE METADATA COLUMNS (hospitals & patients)
-- -----------------------------------------------------------------------------
alter table public.hospitals
  add column if not exists logo_storage_bucket text,
  add column if not exists logo_storage_path text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_hospitals_logo_storage_bucket'
      and conrelid = 'public.hospitals'::regclass
  ) then
    alter table public.hospitals
      add constraint chk_hospitals_logo_storage_bucket
      check (logo_storage_bucket is null or logo_storage_bucket = 'hospital-assets');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_hospitals_logo_storage_pair'
      and conrelid = 'public.hospitals'::regclass
  ) then
    alter table public.hospitals
      add constraint chk_hospitals_logo_storage_pair
      check ((logo_storage_bucket is null) = (logo_storage_path is null));
  end if;
end $$;

alter table public.patients
  add column if not exists avatar_storage_bucket text,
  add column if not exists avatar_storage_path text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_patients_avatar_storage_bucket'
      and conrelid = 'public.patients'::regclass
  ) then
    alter table public.patients
      add constraint chk_patients_avatar_storage_bucket
      check (avatar_storage_bucket is null or avatar_storage_bucket = 'patient-avatars');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_patients_avatar_storage_pair'
      and conrelid = 'public.patients'::regclass
  ) then
    alter table public.patients
      add constraint chk_patients_avatar_storage_pair
      check ((avatar_storage_bucket is null) = (avatar_storage_path is null));
  end if;
end $$;

commit;

-- ===== 008_mediflow_anon_lockdown.sql =====
-- 008: Lock out the anonymous/PUBLIC roles from every application object (defence in depth).
-- Numbered 008 because 007_mediflow_rls_fk_and_schema_hardening.sql already exists in this repo.
-- Supabase grants broad default privileges to `anon` on objects in `public`. RLS already blocks
-- those rows, but a single missing policy would expose data. This migration removes the grants.
-- Behaviour-preserving for the app: the API uses `service_role` (server) and `authenticated`
-- (signed-in users / realtime bridge token). Idempotent: safe to run more than once.
--
-- NOTE: FORCE ROW LEVEL SECURITY is intentionally NOT used. On Supabase the table owner
-- (`postgres`) has BYPASSRLS, so FORCE is a no-op there, and on other hosts it could break the
-- SECURITY DEFINER functions defined in 004/005/006/007.

begin;

do $$
declare
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');
  rec record;
begin
  -- 1. Schema, tables, views, sequences, and functions: revoke ALL from PUBLIC and anon first.
  --    Revoking USAGE on schema public from PUBLIC ensures `anon` cannot inherit schema USAGE.
  revoke all on all tables in schema public from public;
  revoke all on all sequences in schema public from public;
  revoke all on all functions in schema public from public;
  revoke usage, create on schema public from public;
  if has_anon then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
    revoke all on all functions in schema public from anon;
    revoke usage, create on schema public from anon;
  end if;

  -- 2. Functions: revoke ALL from authenticated and service_role BEFORE applying an
  --    explicit allowlist (never use wildcard GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public).
  if has_auth then
    revoke create on schema public from authenticated;
    grant usage on schema public to authenticated;
    revoke all on all functions in schema public from authenticated;
  end if;
  if has_service then
    revoke create on schema public from service_role;
    grant usage on schema public to service_role;
    revoke all on all functions in schema public from service_role;
    grant select, insert on table public.audit_logs to service_role;
    revoke update, delete, truncate on table public.audit_logs from service_role;
  end if;

  -- 2b. Grant EXECUTE ONLY on the approved MediFlow function allowlist
  for rec in
    select
      p.oid::regprocedure as fn_sig,
      p.proname as fn_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        -- RLS helpers callable by authenticated + service_role
        'current_firebase_uid',
        'is_platform_super_admin',
        'is_active_user',
        'is_active_hospital_member',
        'is_approved_hospital_member',
        'is_operational_hospital',
        'has_hospital_role',
        'has_hospital_wide_role',
        'has_branch_access',
        'has_any_branch_access',
        'is_own_patient_record',
        'is_own_doctor_record',
        'is_approved_hospital_patient',
        'is_approved_patient_for_hospital',
        'can_access_assigned_patient',
        'has_active_document_session',
        'can_manage_pharmacy_branch',
        'can_patient_log_document_audit_event',
        -- Server-only RPCs & trigger functions (service_role ONLY)
        'set_updated_at',
        'generate_mediflow_hospital_id',
        'rpc_queue_enqueue',
        'rpc_queue_call_next',
        'rpc_pharmacy_adjust_inventory',
        'prevent_audit_log_mutation'
      ])
  loop
    if has_service then
      execute format('grant execute on function %s to service_role', rec.fn_sig);
    end if;
    if has_auth and not (rec.fn_name = any (array[
      'set_updated_at',
      'generate_mediflow_hospital_id',
      'rpc_queue_enqueue',
      'rpc_queue_call_next',
      'rpc_pharmacy_adjust_inventory',
      'prevent_audit_log_mutation'
    ])) then
      execute format('grant execute on function %s to authenticated', rec.fn_sig);
    end if;
  end loop;

  -- 3. Default privileges: future objects must NEVER auto-grant to anon, PUBLIC,
  --    authenticated, or service_role without explicit migration grants.
  if has_anon then
    alter default privileges in schema public revoke all on tables from anon;
    alter default privileges in schema public revoke all on sequences from anon;
    alter default privileges in schema public revoke all on functions from anon;
  end if;
  if has_auth then
    alter default privileges in schema public revoke all on tables from authenticated;
    alter default privileges in schema public revoke all on sequences from authenticated;
    alter default privileges in schema public revoke all on functions from authenticated;
  end if;
  if has_service then
    alter default privileges in schema public revoke all on tables from service_role;
    alter default privileges in schema public revoke all on sequences from service_role;
    alter default privileges in schema public revoke all on functions from service_role;
  end if;
  alter default privileges in schema public revoke all on tables from public;
  alter default privileges in schema public revoke all on sequences from public;
  alter default privileges in schema public revoke all on functions from public;
end
$$;

commit;

-- ===== 009_mediflow_audit_hash_chain_encryption_and_retention.sql =====
-- =============================================================================
-- MediFlow AI — Migration 009: Tamper-Evident Audit Hash Chain, Envelope-
-- Encrypted Sensitive Columns, Soft-Delete & Retention Metadata
--
-- Strictly additive migration preserving Migrations 001–008 and all existing
-- data. Idempotent and safe to run multiple times in Supabase SQL Editor.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. TAMPER-EVIDENT HASH CHAIN ON public.audit_logs
--    Uses a serialized BEFORE INSERT trigger (never mutating existing rows)
--    so every new audit entry records `chain_seq`, `prev_hash`, and `entry_hash`
--    linking sequentially back to GENESIS.
-- -----------------------------------------------------------------------------
create sequence if not exists public.audit_logs_chain_seq;

alter table public.audit_logs
  add column if not exists chain_seq bigint,
  add column if not exists prev_hash text,
  add column if not exists entry_hash text;

create unique index if not exists idx_audit_logs_chain_seq
  on public.audit_logs(chain_seq)
  where chain_seq is not null;

create or replace function public.compute_audit_log_hash(
  p_prev_hash text,
  p_actor_uid text,
  p_actor_role text,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_hospital_id uuid,
  p_outcome text,
  p_details jsonb,
  p_created_at timestamptz
)
returns text
language plpgsql
immutable
security definer
set search_path = public, extensions
as $$
begin
  return encode(
    digest(
      convert_to(
        concat_ws(
          '|',
          coalesce(p_prev_hash, 'GENESIS'),
          coalesce(p_actor_uid, ''),
          coalesce(p_actor_role, ''),
          coalesce(p_action, ''),
          coalesce(p_target_type, ''),
          coalesce(p_target_id, ''),
          coalesce(p_hospital_id::text, ''),
          coalesce(p_outcome, 'SUCCESS'),
          coalesce(p_details::text, '{}'),
          coalesce(extract(epoch from p_created_at)::text, '0')
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
end;
$$;

create or replace function public.audit_logs_assign_hash_chain()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prev_hash text;
begin
  -- Serialize hash-chain link computation across concurrent audit writes
  perform pg_advisory_xact_lock(728391045);

  if new.created_at is null then
    new.created_at := now();
  end if;

  if new.chain_seq is null then
    new.chain_seq := nextval('public.audit_logs_chain_seq');
  end if;

  select al.entry_hash
    into v_prev_hash
  from public.audit_logs al
  where al.chain_seq is not null
  order by al.chain_seq desc
  limit 1;

  new.prev_hash := coalesce(v_prev_hash, 'GENESIS');
  new.entry_hash := public.compute_audit_log_hash(
    new.prev_hash,
    new.actor_uid,
    new.actor_role,
    new.action,
    new.target_type,
    new.target_id,
    new.hospital_id,
    new.outcome,
    new.details,
    new.created_at
  );

  return new;
end;
$$;

drop trigger if exists trg_audit_logs_hash_chain on public.audit_logs;
create trigger trg_audit_logs_hash_chain
before insert on public.audit_logs
for each row
execute function public.audit_logs_assign_hash_chain();

-- Verifier RPC: runs as SECURITY INVOKER so current_user is the true caller
create or replace function public.verify_audit_log_chain(max_rows integer default 500)
returns table(
  chain_valid boolean,
  checked_rows integer,
  broken_id uuid,
  reason text
)
language plpgsql
stable
set search_path = public, extensions
as $$
declare
  v_limit integer := greatest(1, least(coalesce(max_rows, 500), 5000));
  v_is_privileged boolean;
  v_prev text := null;
  v_expected text;
  v_count integer := 0;
  rec record;
begin
  select
    public.is_platform_super_admin()
    or exists (
      select 1
      from pg_roles r
      where r.rolname = current_user
        and (r.rolsuper or r.rolbypassrls or r.rolname = 'service_role')
    )
  into v_is_privileged;

  if not coalesce(v_is_privileged, false) then
    raise exception 'Forbidden: only Platform Super Admin or service_role may verify audit chain.'
      using errcode = '42501';
  end if;

  for rec in
    select
      al.id,
      al.chain_seq,
      al.prev_hash,
      al.entry_hash,
      al.actor_uid,
      al.actor_role,
      al.action,
      al.target_type,
      al.target_id,
      al.hospital_id,
      al.outcome,
      al.details,
      al.created_at
    from public.audit_logs al
    where al.chain_seq is not null
    order by al.chain_seq asc
    limit v_limit
  loop
    v_count := v_count + 1;

    if v_count = 1 then
      if rec.prev_hash is distinct from 'GENESIS' then
        return query select false, v_count, rec.id, 'First hashed audit row must reference GENESIS.';
        return;
      end if;
    else
      if rec.prev_hash is distinct from v_prev then
        return query select false, v_count, rec.id, 'prev_hash link mismatch in audit_logs chain.';
        return;
      end if;
    end if;

    v_expected := public.compute_audit_log_hash(
      rec.prev_hash,
      rec.actor_uid,
      rec.actor_role,
      rec.action,
      rec.target_type,
      rec.target_id,
      rec.hospital_id,
      rec.outcome,
      rec.details,
      rec.created_at
    );

    if rec.entry_hash is distinct from v_expected then
      return query select false, v_count, rec.id, 'SHA-256 entry_hash digest mismatch in audit_logs.';
      return;
    end if;

    v_prev := rec.entry_hash;
  end loop;

  return query select true, v_count, null::uuid, 'All checked audit log entries match valid SHA-256 chain.';
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. APP-LEVEL ENVELOPE ENCRYPTION COLUMNS (KEYS NEVER STORED IN POSTGRESQL)
--    Ciphertext format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64> (AES-256-GCM)
-- -----------------------------------------------------------------------------
alter table public.patients
  add column if not exists phone_encrypted text,
  add column if not exists national_id_encrypted text,
  add column if not exists encryption_key_version text;

alter table public.visits
  add column if not exists notes_encrypted text,
  add column if not exists encryption_key_version text;

alter table public.patient_medical_documents
  add column if not exists notes_encrypted text,
  add column if not exists encryption_key_version text;

-- -----------------------------------------------------------------------------
-- 3. SOFT-DELETE & RETENTION POLICY METADATA COLUMNS + INVARIANTS
-- -----------------------------------------------------------------------------
alter table public.hospitals
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.hospital_branches
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.departments
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.doctors
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.patients
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.patient_medical_documents
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.pharmacy_inventory_items
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

do $$
declare
  t text;
  cname text;
begin
  foreach t in array array[
    'hospitals',
    'hospital_branches',
    'departments',
    'doctors',
    'patients',
    'patient_medical_documents',
    'pharmacy_inventory_items'
  ] loop
    cname := format('chk_%s_retention_after_delete', t);
    if not exists (
      select 1 from pg_constraint
      where conname = cname
        and conrelid = ('public.' || t)::regclass
    ) then
      execute format(
        'alter table public.%I add constraint %I check (retention_until is null or deleted_at is null or retention_until >= deleted_at)',
        t,
        cname
      );
    end if;
  end loop;
end $$;

create index if not exists idx_hospitals_deleted_at on public.hospitals(deleted_at) where deleted_at is not null;
create index if not exists idx_patients_deleted_at on public.patients(deleted_at) where deleted_at is not null;
create index if not exists idx_patient_med_docs_deleted_at on public.patient_medical_documents(deleted_at) where deleted_at is not null;

-- -----------------------------------------------------------------------------
-- 4. RE-ASSERT ANON / PUBLIC PRIVILEGE LOCKDOWN ON NEW OBJECTS
-- -----------------------------------------------------------------------------
revoke all on sequence public.audit_logs_chain_seq from public, anon, authenticated;
revoke all on function public.compute_audit_log_hash(text, text, text, text, text, text, uuid, text, jsonb, timestamptz) from public, anon;
revoke all on function public.audit_logs_assign_hash_chain() from public, anon, authenticated;
revoke all on function public.verify_audit_log_chain(integer) from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.compute_audit_log_hash(text, text, text, text, text, text, uuid, text, jsonb, timestamptz) to authenticated;
    grant execute on function public.verify_audit_log_chain(integer) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant select, insert on table public.audit_logs to service_role;
    revoke update, delete, truncate on table public.audit_logs from public, anon, authenticated, service_role;
    grant usage, select on sequence public.audit_logs_chain_seq to service_role;
    grant execute on function public.compute_audit_log_hash(text, text, text, text, text, text, uuid, text, jsonb, timestamptz) to service_role;
    grant execute on function public.audit_logs_assign_hash_chain() to service_role;
    grant execute on function public.verify_audit_log_chain(integer) to service_role;
  end if;
end $$;

commit;

-- ===== 010_mediflow_deployed_db_grants_and_audit_fix.sql =====
-- =============================================================================
-- MediFlow AI — Migration 010: Deployment-Ready Explicit Role Grants,
-- Durable Session Revocation & Append-Only Audit Hardening
--
-- Purpose:
--   Safely remediates deployed Supabase databases (including instances where
--   only Migrations 001–003 were executed) using EXPLICIT per-table, least-
--   privilege grants instead of broad wildcard table grants.
--
-- Safety & Security Invariants:
--   1. Strictly additive and idempotent (safe to execute multiple times).
--   2. Zero destructive DDL/DML: never drops, truncates, or overwrites rows.
--   3. Preserves Row Level Security (RLS) on every public table and never adds
--      permissive `USING (true)` policies.
--   4. Locks out `anon` and `PUBLIC` from all public tables, sequences, and
--      functions (defense-in-depth aligned with Migration 008 & security_audit.sql).
--   5. Preserves strict append-only immutability on `public.audit_logs` and all
--      governance/clinical/financial audit tables (SELECT + INSERT only;
--      UPDATE, DELETE, and TRUNCATE explicitly revoked for PUBLIC, anon,
--      authenticated, and service_role, backed by BEFORE triggers & SHA-256 chain).
--   6. Idempotently ensures `public.user_session_revocations` (with RLS) and
--      `public.audit_logs` extended columns + SHA-256 hash chain exist so live
--      authentication, session revocation, and audit persistence work immediately.
-- =============================================================================

begin;

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. ENSURE DURABLE SESSION REVOCATION TABLE EXISTS WITH TENANT/SELF RLS
--    (Idempotent subset of Migration 005 so /api/auth/me and revoke-sessions
--    work even before full Migration 005 is applied.)
-- -----------------------------------------------------------------------------
create table if not exists public.user_session_revocations (
  user_uid text primary key references public.user_profiles(firebase_uid) on delete restrict,
  revoked_before timestamptz not null default now(),
  reason text not null default 'USER_OR_ADMIN_REVOCATION',
  revoked_by_uid text not null,
  updated_at timestamptz not null default now()
);

alter table public.user_session_revocations enable row level security;

drop policy if exists user_session_revocations_self_or_super on public.user_session_revocations;
create policy user_session_revocations_self_or_super on public.user_session_revocations
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or user_uid = public.current_firebase_uid()
  )
  with check (
    public.is_platform_super_admin()
    or (
      user_uid = public.current_firebase_uid()
      and revoked_by_uid = public.current_firebase_uid()
    )
  );

-- -----------------------------------------------------------------------------
-- 2. ENSURE EXTENDED AUDIT COLUMNS, TAMPER-EVIDENT SHA-256 HASH CHAIN &
--    APPEND-ONLY TRIGGERS EXIST ON public.audit_logs
-- -----------------------------------------------------------------------------
alter table public.audit_logs
  add column if not exists branch_id uuid references public.hospital_branches(id) on delete set null,
  add column if not exists outcome text not null default 'SUCCESS',
  add column if not exists request_id text,
  add column if not exists ip_hash text,
  add column if not exists user_agent text,
  add column if not exists chain_seq bigint,
  add column if not exists prev_hash text,
  add column if not exists entry_hash text;

create sequence if not exists public.audit_logs_chain_seq;

create unique index if not exists idx_audit_logs_chain_seq
  on public.audit_logs(chain_seq)
  where chain_seq is not null;

create index if not exists idx_audit_logs_hospital_created
  on public.audit_logs (hospital_id, created_at desc);

create index if not exists idx_audit_logs_actor_created
  on public.audit_logs (actor_uid, created_at desc);

create index if not exists idx_audit_logs_action_created
  on public.audit_logs (action, created_at desc);

create or replace function public.compute_audit_log_hash(
  p_prev_hash text,
  p_actor_uid text,
  p_actor_role text,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_hospital_id uuid,
  p_outcome text,
  p_details jsonb,
  p_created_at timestamptz
)
returns text
language plpgsql
immutable
security definer
set search_path = public, extensions
as $$
begin
  return encode(
    digest(
      convert_to(
        concat_ws(
          '|',
          coalesce(p_prev_hash, 'GENESIS'),
          coalesce(p_actor_uid, ''),
          coalesce(p_actor_role, ''),
          coalesce(p_action, ''),
          coalesce(p_target_type, ''),
          coalesce(p_target_id, ''),
          coalesce(p_hospital_id::text, ''),
          coalesce(p_outcome, 'SUCCESS'),
          coalesce(p_details::text, '{}'),
          coalesce(extract(epoch from p_created_at)::text, '0')
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
end;
$$;

create or replace function public.audit_logs_assign_hash_chain()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prev_hash text;
begin
  perform pg_advisory_xact_lock(728391045);

  if new.created_at is null then
    new.created_at := now();
  end if;

  if new.chain_seq is null then
    new.chain_seq := nextval('public.audit_logs_chain_seq');
  end if;

  select al.entry_hash
    into v_prev_hash
  from public.audit_logs al
  where al.chain_seq is not null
  order by al.chain_seq desc
  limit 1;

  new.prev_hash := coalesce(v_prev_hash, 'GENESIS');
  new.entry_hash := public.compute_audit_log_hash(
    new.prev_hash,
    new.actor_uid,
    new.actor_role,
    new.action,
    new.target_type,
    new.target_id,
    new.hospital_id,
    new.outcome,
    new.details,
    new.created_at
  );

  return new;
end;
$$;

drop trigger if exists trg_audit_logs_hash_chain on public.audit_logs;
create trigger trg_audit_logs_hash_chain
before insert on public.audit_logs
for each row
execute function public.audit_logs_assign_hash_chain();

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'audit_logs is append-only; % operations are prohibited', tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_audit_logs_append_only on public.audit_logs;
create trigger trg_audit_logs_append_only
before update or delete on public.audit_logs
for each row
execute function public.prevent_audit_log_mutation();

drop trigger if exists trg_audit_logs_no_truncate on public.audit_logs;
create trigger trg_audit_logs_no_truncate
before truncate on public.audit_logs
for each statement
execute function public.prevent_audit_log_mutation();

-- Ensure authenticated role has no write RLS policy on public.audit_logs
drop policy if exists audit_logs_insert_authenticated on public.audit_logs;

create or replace function public.verify_audit_log_chain(max_rows integer default 500)
returns table(
  chain_valid boolean,
  checked_rows integer,
  broken_id uuid,
  reason text
)
language plpgsql
stable
set search_path = public, extensions
as $$
declare
  v_limit integer := greatest(1, least(coalesce(max_rows, 500), 5000));
  v_is_privileged boolean;
  v_prev text := null;
  v_expected text;
  v_count integer := 0;
  rec record;
begin
  select
    public.is_platform_super_admin()
    or exists (
      select 1
      from pg_roles r
      where r.rolname = current_user
        and (r.rolsuper or r.rolbypassrls or r.rolname = 'service_role')
    )
  into v_is_privileged;

  if not coalesce(v_is_privileged, false) then
    raise exception 'Forbidden: only Platform Super Admin or service_role may verify audit chain.'
      using errcode = '42501';
  end if;

  for rec in
    select
      al.id,
      al.chain_seq,
      al.prev_hash,
      al.entry_hash,
      al.actor_uid,
      al.actor_role,
      al.action,
      al.target_type,
      al.target_id,
      al.hospital_id,
      al.outcome,
      al.details,
      al.created_at
    from public.audit_logs al
    where al.chain_seq is not null
    order by al.chain_seq asc
    limit v_limit
  loop
    v_count := v_count + 1;

    if v_count = 1 then
      if rec.prev_hash is distinct from 'GENESIS' then
        return query select false, v_count, rec.id, 'First hashed audit row must reference GENESIS.';
        return;
      end if;
    else
      if rec.prev_hash is distinct from v_prev then
        return query select false, v_count, rec.id, 'prev_hash link mismatch in audit_logs chain.';
        return;
      end if;
    end if;

    v_expected := public.compute_audit_log_hash(
      rec.prev_hash,
      rec.actor_uid,
      rec.actor_role,
      rec.action,
      rec.target_type,
      rec.target_id,
      rec.hospital_id,
      rec.outcome,
      rec.details,
      rec.created_at
    );

    if rec.entry_hash is distinct from v_expected then
      return query select false, v_count, rec.id, 'SHA-256 entry_hash digest mismatch in audit_logs.';
      return;
    end if;

    v_prev := rec.entry_hash;
  end loop;

  return query select true, v_count, null::uuid, 'All checked audit log entries match valid SHA-256 chain.';
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. EXPLICIT LEAST-PRIVILEGE GRANTS PER TABLE, SEQUENCE & FUNCTION
--    - Zero wildcard `GRANT ... ON ALL TABLES` for service_role or authenticated.
--    - Zero privileges for PUBLIC and anon (schema, tables, sequences, functions).
--    - Append-only audit/log tables strictly receive SELECT + INSERT only.
--    - RLS remains enabled on every single public table.
-- -----------------------------------------------------------------------------
do $$
declare
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');

  -- Explicit per-table grant matrix (all 42 MediFlow tables)
  rec record;
  v_reg regclass;
begin
  -- 3.1 Baseline lockdown: revoke PUBLIC & anon from schema/tables/sequences/functions
  --     Revoking USAGE on schema public from PUBLIC prevents anon from inheriting schema USAGE.
  revoke all on all tables in schema public from public;
  revoke all on all sequences in schema public from public;
  revoke all on all functions in schema public from public;
  revoke usage, create on schema public from public;

  if has_anon then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
    revoke all on all functions in schema public from anon;
    revoke usage, create on schema public from anon;
  end if;

  if has_service then
    revoke all on all tables in schema public from service_role;
    revoke all on all sequences in schema public from service_role;
    revoke all on all functions in schema public from service_role;
    revoke create on schema public from service_role;
    grant usage on schema public to service_role;
  end if;

  if has_auth then
    revoke all on all tables in schema public from authenticated;
    revoke all on all sequences in schema public from authenticated;
    revoke all on all functions in schema public from authenticated;
    revoke create on schema public from authenticated;
    grant usage on schema public to authenticated;
  end if;

  -- 3.2 Apply explicit grants table-by-table (safely skips tables from unapplied migrations)
  for rec in
    select *
    from (
      values
        -- [Identity, Sessions & Access Governance]
        ('user_profiles',                 'select, insert, update',         'select, update'),
        ('user_session_revocations',      'select, insert, update, delete', 'select, insert, update'),
        ('hospital_memberships',          'select, insert, update, delete', 'select, insert, update'),
        ('user_branch_memberships',       'select, insert, update, delete', 'select, insert, update'),
        ('hospital_admin_invitations',    'select, insert, update, delete', 'select, insert, update'),

        -- [Immutable Append-Only Audit, History & Event Tables — NO UPDATE/DELETE/TRUNCATE]
        -- audit_logs: service_role = SELECT, INSERT only; authenticated = SELECT only (no writes); anon = none
        ('audit_logs',                    'select, insert',                 'select'),
        ('hospital_approval_history',     'select, insert',                 'select, insert'),
        ('queue_events',                  'select, insert',                 'select, insert'),
        ('pharmacy_inventory_logs',       'select, insert',                 'select, insert'),
        ('pharmacy_payments',             'select, insert',                 'select, insert'),
        ('document_access_audit_events',  'select, insert',                 'select, insert'),
        ('user_login_history',            'select, insert',                 'select, insert'),

        -- [Hospital Onboarding & Tenant Configuration]
        ('hospitals',                     'select, insert, update',         'select, insert, update'),
        ('hospital_branches',             'select, insert, update, delete', 'select, insert, update, delete'),
        ('hospital_applications',         'select, insert, update',         'select, insert, update'),
        ('hospital_documents',            'select, insert, update',         'select, insert, update'),
        ('hospital_promotions',           'select, insert, update, delete', 'select, insert, update, delete'),
        ('hospital_subscriptions',        'select, insert, update',         'select'),

        -- [Clinical Operations, Queues & Patients — NO DELETE on clinical/patient records]
        ('departments',                   'select, insert, update, delete', 'select, insert, update, delete'),
        ('doctors',                       'select, insert, update',         'select, insert, update'),
        ('staff',                         'select, insert, update',         'select, insert, update'),
        ('patients',                      'select, insert, update',         'select, insert, update'),
        ('patient_hospital_registrations','select, insert, update',         'select, insert, update'),
        ('appointments',                  'select, insert, update',         'select, insert, update'),
        ('visits',                        'select, insert, update',         'select, insert, update'),
        ('queue_sessions',                'select, insert, update',         'select, insert, update'),
        ('queue_entries',                 'select, insert, update',         'select, insert, update'),
        ('notifications',                 'select, insert, update',         'select, update'),

        -- [Pharmacy Operations]
        ('pharmacy_stores',               'select, insert, update',         'select, insert, update'),
        ('pharmacy_inventory_items',      'select, insert, update',         'select, insert, update'),
        ('pharmacy_orders',               'select, insert, update',         'select, insert, update'),
        ('pharmacy_order_items',          'select, insert, update, delete', 'select, insert, update, delete'),
        ('pharmacy_bills',                'select, insert, update',         'select, insert, update'),

        -- [Private Medical Records & Consent Workflow — NO DELETE]
        ('patient_medical_documents',     'select, insert, update',         'select, insert, update'),
        ('document_access_requests',      'select, insert, update',         'select, insert, update'),
        ('document_access_approvals',     'select, insert, update',         'select, insert, update'),
        ('document_auth_codes',           'select, insert, update',         'select, insert'),
        ('document_access_sessions',      'select, insert, update',         'select, update'),

        -- [Indoor Navigation]
        ('indoor_floors',                 'select, insert, update, delete', 'select, insert, update, delete'),
        ('indoor_navigation_nodes',       'select, insert, update, delete', 'select, insert, update, delete'),
        ('indoor_navigation_edges',       'select, insert, update, delete', 'select, insert, update, delete'),
        ('indoor_positioning_beacons',    'select, insert, update, delete', 'select, insert, update, delete')
    ) as t(tbl_name, svc_privs, auth_privs)
  loop
    v_reg := to_regclass('public.' || rec.tbl_name);
    if v_reg is not null then
      -- Preserve/enforce RLS on every table
      execute format('alter table public.%I enable row level security', rec.tbl_name);

      if has_service then
        execute format('grant %s on table public.%I to service_role', rec.svc_privs, rec.tbl_name);
        execute format('revoke truncate on table public.%I from service_role', rec.tbl_name);
      end if;

      if has_auth then
        execute format('grant %s on table public.%I to authenticated', rec.auth_privs, rec.tbl_name);
        execute format('revoke truncate on table public.%I from authenticated', rec.tbl_name);
      end if;
    end if;
  end loop;

  -- 3.3 Explicit hard reset & least-privilege grants on public.audit_logs
  --     Clears REFERENCES, TRIGGER, TRUNCATE, UPDATE, DELETE, INSERT, SELECT from all roles first.
  revoke all privileges on table public.audit_logs from public, anon, authenticated, service_role;
  if has_service then
    grant select, insert on table public.audit_logs to service_role;
  end if;
  if has_auth then
    -- Read-only via RLS (audit_logs_super_admin_only); zero write privileges for authenticated
    grant select on table public.audit_logs to authenticated;
  end if;

  -- 3.4 Explicit sequence grants (service_role ONLY — never anon/PUBLIC/authenticated)
  if to_regclass('public.audit_logs_chain_seq') is not null then
    revoke all on sequence public.audit_logs_chain_seq from public, anon, authenticated;
    if has_service then
      grant usage, select on sequence public.audit_logs_chain_seq to service_role;
    end if;
  end if;

  if to_regclass('public.mediflow_hospital_reg_seq') is not null then
    revoke all on sequence public.mediflow_hospital_reg_seq from public, anon, authenticated;
    if has_service then
      grant usage, select on sequence public.mediflow_hospital_reg_seq to service_role;
    end if;
  end if;

  -- 3.5 Explicit per-function EXECUTE grants (zero wildcard GRANT EXECUTE ON ALL FUNCTIONS)
  for rec in
    select
      p.oid::regprocedure as fn_sig,
      p.proname as fn_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        -- RLS helper & read-only verification functions (service_role + authenticated)
        'current_firebase_uid',
        'is_platform_super_admin',
        'is_active_user',
        'is_active_hospital_member',
        'is_approved_hospital_member',
        'is_operational_hospital',
        'has_hospital_role',
        'has_hospital_wide_role',
        'has_branch_access',
        'has_any_branch_access',
        'is_own_patient_record',
        'is_own_doctor_record',
        'is_approved_hospital_patient',
        'is_approved_patient_for_hospital',
        'can_access_assigned_patient',
        'has_active_document_session',
        'can_manage_pharmacy_branch',
        'can_patient_log_document_audit_event',
        'compute_audit_log_hash',
        'verify_audit_log_chain',
        -- Server-only RPCs & trigger functions (service_role ONLY)
        'set_updated_at',
        'generate_mediflow_hospital_id',
        'rpc_queue_enqueue',
        'rpc_queue_call_next',
        'rpc_pharmacy_adjust_inventory',
        'audit_logs_assign_hash_chain',
        'prevent_audit_log_mutation'
      ])
  loop
    execute format('revoke all on function %s from public', rec.fn_sig);
    if has_anon then
      execute format('revoke all on function %s from anon', rec.fn_sig);
    end if;
    if has_service then
      execute format('grant execute on function %s to service_role', rec.fn_sig);
    end if;
    if has_auth then
      if rec.fn_name = any (array[
        'set_updated_at',
        'generate_mediflow_hospital_id',
        'rpc_queue_enqueue',
        'rpc_queue_call_next',
        'rpc_pharmacy_adjust_inventory',
        'audit_logs_assign_hash_chain',
        'prevent_audit_log_mutation'
      ]) then
        execute format('revoke all on function %s from authenticated', rec.fn_sig);
      else
        execute format('grant execute on function %s to authenticated', rec.fn_sig);
      end if;
    end if;
  end loop;

  -- 3.6 Default privileges: ensure future objects never inherit wildcard privileges
  if has_anon then
    alter default privileges in schema public revoke all on tables from anon;
    alter default privileges in schema public revoke all on sequences from anon;
    alter default privileges in schema public revoke all on functions from anon;
  end if;
  if has_auth then
    alter default privileges in schema public revoke all on tables from authenticated;
    alter default privileges in schema public revoke all on sequences from authenticated;
    alter default privileges in schema public revoke all on functions from authenticated;
  end if;
  if has_service then
    alter default privileges in schema public revoke all on tables from service_role;
    alter default privileges in schema public revoke all on sequences from service_role;
    alter default privileges in schema public revoke all on functions from service_role;
  end if;
  alter default privileges in schema public revoke all on tables from public;
  alter default privileges in schema public revoke all on sequences from public;
  alter default privileges in schema public revoke all on functions from public;
end $$;

-- Reload PostgREST schema cache so all grants, columns, and functions apply immediately
notify pgrst, 'reload schema';

commit;

