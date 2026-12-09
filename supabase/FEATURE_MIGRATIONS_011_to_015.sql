-- Waitless Turn: FEATURE MIGRATIONS 011..015 (attendance, e-prescriptions, document reminders, invoices, billing profile)
-- Apply AFTER 001..010. Additive and idempotent. BACK UP FIRST.

-- ===== 011_mediflow_doctor_attendance.sql =====
-- =============================================================================
-- MediFlow AI — Migration 011: Doctor attendance (clock in / clock out)
--
-- Additive and idempotent. Never drops or rewrites existing rows.
--  * One table: public.doctor_attendance_logs
--  * At most one OPEN session (no clock_out) per doctor
--  * Closed sessions are immutable; rows cannot be deleted
--  * RLS on: hospital admins / super admin / the doctor themself can read;
--    writes happen only through the server (service_role)
-- =============================================================================
begin;

create table if not exists public.doctor_attendance_logs (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null,
  branch_id uuid not null,
  doctor_id uuid not null,
  clock_in_at timestamptz not null default now(),
  clock_out_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  constraint ck_attendance_out_after_in
    check (clock_out_at is null or clock_out_at > clock_in_at),
  constraint ck_attendance_note_len
    check (note is null or char_length(note) <= 300),
  constraint fk_attendance_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint fk_attendance_doctor
    foreign key (doctor_id)
    references public.doctors(id)
    on delete restrict
);

create unique index if not exists uq_attendance_one_open_session
  on public.doctor_attendance_logs (doctor_id)
  where clock_out_at is null;

create index if not exists idx_attendance_branch_time
  on public.doctor_attendance_logs (hospital_id, branch_id, clock_in_at desc);

-- Closed sessions are immutable; only clock_out_at / note may be set on an open one.
create or replace function public.guard_doctor_attendance_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.clock_out_at is not null then
    raise exception 'Closed attendance sessions are immutable';
  end if;
  if new.id <> old.id
     or new.hospital_id <> old.hospital_id
     or new.branch_id <> old.branch_id
     or new.doctor_id <> old.doctor_id
     or new.clock_in_at <> old.clock_in_at then
    raise exception 'Attendance identity and clock-in time are immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_doctor_attendance_update() from public;

drop trigger if exists trg_guard_doctor_attendance_update on public.doctor_attendance_logs;
create trigger trg_guard_doctor_attendance_update
  before update on public.doctor_attendance_logs
  for each row execute function public.guard_doctor_attendance_update();

alter table public.doctor_attendance_logs enable row level security;

drop policy if exists doctor_attendance_select_scoped on public.doctor_attendance_logs;
create policy doctor_attendance_select_scoped on public.doctor_attendance_logs
  for select to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_doctor_record(doctor_id)
  );

do $$
begin
  revoke all on table public.doctor_attendance_logs from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.doctor_attendance_logs from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.doctor_attendance_logs from service_role;
    grant select, insert, update on table public.doctor_attendance_logs to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.doctor_attendance_logs from authenticated;
    grant select on table public.doctor_attendance_logs to authenticated;
  end if;
end $$;

commit;

-- ===== 012_mediflow_e_prescriptions.sql =====
-- =============================================================================
-- MediFlow AI — Migration 012: Doctor e-prescriptions with tamper-evident signature
-- Additive + idempotent. The signature (HMAC-SHA256) is computed by the server
-- over the canonical prescription content; rows are immutable once issued
-- (only status ISSUED -> VOID with a reason is allowed).
-- =============================================================================
begin;

create table if not exists public.e_prescriptions (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  doctor_id uuid not null references public.doctors(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  rx_code text not null,
  diagnosis text,
  advice text,
  status text not null default 'ISSUED' check (status in ('ISSUED', 'VOID')),
  signed_by_uid text not null,
  signer_name text not null,
  signer_license text not null,
  signed_at timestamptz not null default now(),
  signature_hash text not null check (char_length(signature_hash) = 64),
  void_reason text,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ck_rx_diag_len check (diagnosis is null or char_length(diagnosis) <= 500),
  constraint ck_rx_advice_len check (advice is null or char_length(advice) <= 1000),
  constraint fk_rx_hospital_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict,
  unique (hospital_id, rx_code)
);

create table if not exists public.e_prescription_items (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references public.e_prescriptions(id) on delete cascade,
  position integer not null check (position between 1 and 20),
  medicine_name text not null check (char_length(medicine_name) between 1 and 120),
  dosage text not null check (char_length(dosage) between 1 and 60),
  frequency text not null check (char_length(frequency) between 1 and 60),
  duration_days integer not null check (duration_days between 1 and 365),
  instructions text check (instructions is null or char_length(instructions) <= 200),
  unique (prescription_id, position)
);

create index if not exists idx_rx_patient on public.e_prescriptions (patient_id, created_at desc);
create index if not exists idx_rx_doctor on public.e_prescriptions (hospital_id, doctor_id, created_at desc);

create or replace function public.guard_e_prescription_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'VOID' then
    raise exception 'Voided prescriptions are immutable';
  end if;
  if new.status <> 'VOID'
     or new.id <> old.id or new.hospital_id <> old.hospital_id or new.branch_id <> old.branch_id
     or new.doctor_id <> old.doctor_id or new.patient_id <> old.patient_id
     or new.rx_code <> old.rx_code or new.signature_hash <> old.signature_hash
     or new.signed_at <> old.signed_at
     or coalesce(new.diagnosis, '') <> coalesce(old.diagnosis, '')
     or coalesce(new.advice, '') <> coalesce(old.advice, '') then
    raise exception 'Issued prescriptions can only be voided, never edited';
  end if;
  if new.void_reason is null or char_length(new.void_reason) = 0 then
    raise exception 'A void reason is required';
  end if;
  return new;
end; $$;
revoke all on function public.guard_e_prescription_update() from public;

drop trigger if exists trg_guard_e_prescription_update on public.e_prescriptions;
create trigger trg_guard_e_prescription_update before update on public.e_prescriptions
  for each row execute function public.guard_e_prescription_update();

create or replace function public.guard_e_prescription_item_mutation()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.e_prescriptions p where p.id = new.prescription_id
               and p.created_at < now() - interval '1 minute') then
      raise exception 'Items cannot be added to an issued prescription';
    end if;
    return new;
  end if;
  raise exception 'Prescription items are immutable';
end; $$;
revoke all on function public.guard_e_prescription_item_mutation() from public;
drop trigger if exists trg_guard_rx_item_mutation on public.e_prescription_items;
create trigger trg_guard_rx_item_mutation before insert or update or delete on public.e_prescription_items
  for each row execute function public.guard_e_prescription_item_mutation();

alter table public.e_prescriptions enable row level security;
alter table public.e_prescription_items enable row level security;

drop policy if exists e_prescriptions_select_scoped on public.e_prescriptions;
create policy e_prescriptions_select_scoped on public.e_prescriptions
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_doctor_record(doctor_id)
    or public.is_own_patient_record(patient_id)
    or public.can_manage_pharmacy_branch(hospital_id, branch_id)
  );

drop policy if exists e_prescription_items_select_scoped on public.e_prescription_items;
create policy e_prescription_items_select_scoped on public.e_prescription_items
  for select to authenticated using (
    exists (select 1 from public.e_prescriptions p where p.id = prescription_id)
  );

do $$
begin
  revoke all on table public.e_prescriptions from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.e_prescriptions from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.e_prescriptions from service_role;
    grant select, insert, update on table public.e_prescriptions to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.e_prescriptions from authenticated;
    grant select on table public.e_prescriptions to authenticated;
  end if;
end $$;

do $$
begin
  revoke all on table public.e_prescription_items from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.e_prescription_items from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.e_prescription_items from service_role;
    grant select, insert on table public.e_prescription_items to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.e_prescription_items from authenticated;
    grant select on table public.e_prescription_items to authenticated;
  end if;
end $$;

commit;

-- ===== 013_mediflow_document_reminders.sql =====
-- =============================================================================
-- MediFlow AI — Migration 013: Missing-document requests and reminders
-- Staff request a document (e.g. previous reports, ID) from a patient, optionally
-- for an appointment. The patient sees reminders until it is submitted or waived.
-- =============================================================================
begin;

create table if not exists public.patient_document_requests (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  document_label text not null check (char_length(document_label) between 2 and 120),
  note text check (note is null or char_length(note) <= 300),
  due_date date,
  status text not null default 'OPEN' check (status in ('OPEN', 'SUBMITTED', 'WAIVED')),
  requested_by_uid text not null,
  requested_by_role text not null,
  resolved_by_uid text,
  resolved_at timestamptz,
  reminder_count integer not null default 0 check (reminder_count between 0 and 50),
  last_reminded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint fk_docreq_hospital_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict
);

create index if not exists idx_docreq_patient_open on public.patient_document_requests (patient_id, status);
create index if not exists idx_docreq_branch_open on public.patient_document_requests (hospital_id, branch_id, status, due_date);

create or replace function public.guard_document_request_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status <> 'OPEN' then
    raise exception 'Resolved document requests are immutable';
  end if;
  if new.id <> old.id or new.hospital_id <> old.hospital_id or new.branch_id <> old.branch_id
     or new.patient_id <> old.patient_id or new.document_label <> old.document_label then
    raise exception 'Document request identity is immutable';
  end if;
  return new;
end; $$;
revoke all on function public.guard_document_request_update() from public;
drop trigger if exists trg_guard_document_request_update on public.patient_document_requests;
create trigger trg_guard_document_request_update before update on public.patient_document_requests
  for each row execute function public.guard_document_request_update();

alter table public.patient_document_requests enable row level security;
drop policy if exists docreq_select_scoped on public.patient_document_requests;
create policy docreq_select_scoped on public.patient_document_requests
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_patient_record(patient_id)
    or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role, 'doctor'::public.platform_role])
  );

do $$
begin
  revoke all on table public.patient_document_requests from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.patient_document_requests from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.patient_document_requests from service_role;
    grant select, insert, update on table public.patient_document_requests to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.patient_document_requests from authenticated;
    grant select on table public.patient_document_requests to authenticated;
  end if;
end $$;

commit;

-- ===== 014_mediflow_invoices_billing.sql =====
-- =============================================================================
-- MediFlow AI — Migration 014: Consultation invoices and billing
-- Additive. Money is integer paise/cents. Totals are enforced by a check
-- constraint; issued invoices are immutable except UNPAID -> PAID / VOID.
-- =============================================================================
begin;

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  invoice_number text not null,
  status text not null default 'UNPAID' check (status in ('UNPAID', 'PAID', 'VOID')),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  subtotal_cents bigint not null check (subtotal_cents >= 0),
  tax_cents bigint not null default 0 check (tax_cents >= 0),
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  total_cents bigint not null check (total_cents >= 0),
  payment_method text check (payment_method is null or payment_method in ('CASH', 'CARD', 'UPI', 'INSURANCE', 'OTHER')),
  paid_at timestamptz,
  void_reason text,
  issued_by_uid text not null,
  issued_by_role text not null,
  created_at timestamptz not null default now(),
  constraint ck_invoice_total check (total_cents = subtotal_cents + tax_cents - discount_cents),
  constraint ck_invoice_paid check ((status = 'PAID') = (paid_at is not null and payment_method is not null)),
  constraint fk_invoice_hospital_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict,
  unique (hospital_id, invoice_number)
);

create table if not exists public.invoice_line_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  position integer not null check (position between 1 and 50),
  description text not null check (char_length(description) between 1 and 160),
  quantity integer not null check (quantity between 1 and 1000),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  line_total_cents bigint not null check (line_total_cents = quantity * unit_price_cents),
  unique (invoice_id, position)
);

create index if not exists idx_invoices_branch on public.invoices (hospital_id, branch_id, created_at desc);
create index if not exists idx_invoices_patient on public.invoices (patient_id, created_at desc);

create or replace function public.guard_invoice_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status <> 'UNPAID' then
    raise exception 'Paid or void invoices are immutable';
  end if;
  if new.status = 'UNPAID'
     or new.id <> old.id or new.hospital_id <> old.hospital_id or new.branch_id <> old.branch_id
     or new.patient_id <> old.patient_id or new.invoice_number <> old.invoice_number
     or new.subtotal_cents <> old.subtotal_cents or new.tax_cents <> old.tax_cents
     or new.discount_cents <> old.discount_cents or new.total_cents <> old.total_cents then
    raise exception 'Invoice amounts and identity are immutable; only mark paid or void';
  end if;
  return new;
end; $$;
revoke all on function public.guard_invoice_update() from public;
drop trigger if exists trg_guard_invoice_update on public.invoices;
create trigger trg_guard_invoice_update before update on public.invoices
  for each row execute function public.guard_invoice_update();

create or replace function public.guard_invoice_item_mutation()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.invoices i where i.id = new.invoice_id
               and i.created_at < now() - interval '1 minute') then
      raise exception 'Line items cannot be added to an issued invoice';
    end if;
    return new;
  end if;
  raise exception 'Invoice line items are immutable';
end; $$;
revoke all on function public.guard_invoice_item_mutation() from public;
drop trigger if exists trg_guard_invoice_item_mutation on public.invoice_line_items;
create trigger trg_guard_invoice_item_mutation before insert or update or delete on public.invoice_line_items
  for each row execute function public.guard_invoice_item_mutation();

alter table public.invoices enable row level security;
alter table public.invoice_line_items enable row level security;

drop policy if exists invoices_select_scoped on public.invoices;
create policy invoices_select_scoped on public.invoices
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_patient_record(patient_id)
    or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role])
  );
drop policy if exists invoice_items_select_scoped on public.invoice_line_items;
create policy invoice_items_select_scoped on public.invoice_line_items
  for select to authenticated using (exists (select 1 from public.invoices i where i.id = invoice_id));

do $$
begin
  revoke all on table public.invoices from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.invoices from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.invoices from service_role;
    grant select, insert, update on table public.invoices to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.invoices from authenticated;
    grant select on table public.invoices to authenticated;
  end if;
end $$;

do $$
begin
  revoke all on table public.invoice_line_items from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.invoice_line_items from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.invoice_line_items from service_role;
    grant select, insert on table public.invoice_line_items to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.invoice_line_items from authenticated;
    grant select on table public.invoice_line_items to authenticated;
  end if;
end $$;

commit;

-- ===== 015_mediflow_billing_profile.sql =====
-- =============================================================================
-- MediFlow AI — Migration 015: Hospital billing profile + invoice seller snapshot
-- Additive + idempotent. The profile holds the optional tax number (GSTIN) and an
-- invoice footer. Each invoice stores an immutable snapshot of the seller details
-- at issue time, so later profile edits never alter already-issued invoices.
-- =============================================================================
begin;

create table if not exists public.hospital_billing_profiles (
  hospital_id uuid primary key references public.hospitals(id) on delete cascade,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  invoice_footer text check (invoice_footer is null or char_length(invoice_footer) <= 300),
  updated_by_uid text,
  updated_at timestamptz not null default now()
);

alter table public.invoices add column if not exists seller_snapshot jsonb;

alter table public.hospital_billing_profiles enable row level security;
drop policy if exists billing_profile_select_scoped on public.hospital_billing_profiles;
create policy billing_profile_select_scoped on public.hospital_billing_profiles
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.is_active_hospital_member(hospital_id)
  );

do $$
begin
  revoke all on table public.hospital_billing_profiles from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.hospital_billing_profiles from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.hospital_billing_profiles from service_role;
    grant select, insert, update on table public.hospital_billing_profiles to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.hospital_billing_profiles from authenticated;
    grant select on table public.hospital_billing_profiles to authenticated;
  end if;
end $$;

commit;

