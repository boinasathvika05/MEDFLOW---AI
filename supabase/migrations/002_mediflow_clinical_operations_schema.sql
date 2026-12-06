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
