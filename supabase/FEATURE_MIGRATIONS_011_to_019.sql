-- Waitless Turn: FEATURE MIGRATIONS 011..019 (attendance, e-prescriptions, document reminders, invoices, billing profile, diagnostics, ABHA)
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

-- ===== 016_mediflow_diagnostics_abha.sql =====
-- =============================================================================
-- Waitless Turn — Migration 016: Diagnostic reports + ABHA link (ABDM-ready data layer)
-- Additive + idempotent. Reports are issued by staff and appear in the patient's profile.
-- FINAL reports are immutable (only FINAL -> RETRACTED with a reason). Aadhaar numbers are
-- never stored; only the ABHA number / address a patient chooses to link.
-- =============================================================================
begin;

create table if not exists public.diagnostic_reports (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  report_code text not null,
  test_name text not null check (char_length(test_name) between 2 and 120),
  category text not null default 'PATHOLOGY'
    check (category in ('PATHOLOGY', 'RADIOLOGY', 'CARDIOLOGY', 'OTHER')),
  status text not null default 'FINAL' check (status in ('FINAL', 'RETRACTED')),
  results jsonb not null default '[]'::jsonb check (jsonb_typeof(results) = 'array' and jsonb_array_length(results) <= 60),
  conclusion text check (conclusion is null or char_length(conclusion) <= 2000),
  supersedes_id uuid references public.diagnostic_reports(id) on delete set null,
  retract_reason text,
  issued_by_uid text not null,
  issued_by_name text not null,
  issued_by_role text not null,
  issued_at timestamptz not null default now(),
  constraint ck_report_retract check ((status = 'RETRACTED') = (retract_reason is not null)),
  constraint fk_report_hospital_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict,
  unique (hospital_id, report_code)
);

create index if not exists idx_diag_reports_patient on public.diagnostic_reports (patient_id, issued_at desc);
create index if not exists idx_diag_reports_branch on public.diagnostic_reports (hospital_id, branch_id, issued_at desc);

create or replace function public.guard_diagnostic_report_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Diagnostic reports cannot be deleted.' using errcode = '42501';
  end if;
  if old.status = 'RETRACTED' then
    raise exception 'A retracted report is frozen.' using errcode = '42501';
  end if;
  if new.status <> 'RETRACTED'
     or new.hospital_id is distinct from old.hospital_id or new.branch_id is distinct from old.branch_id
     or new.patient_id is distinct from old.patient_id or new.report_code is distinct from old.report_code
     or new.test_name is distinct from old.test_name or new.results is distinct from old.results
     or new.conclusion is distinct from old.conclusion or new.issued_at is distinct from old.issued_at
     or new.issued_by_uid is distinct from old.issued_by_uid then
    raise exception 'A final report can only be retracted with a reason; correct it by issuing a new report.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_diagnostic_report_update() from public;
drop trigger if exists trg_guard_diagnostic_report_update on public.diagnostic_reports;
create trigger trg_guard_diagnostic_report_update before update or delete on public.diagnostic_reports
  for each row execute function public.guard_diagnostic_report_update();

create table if not exists public.patient_abha_links (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  abha_number text check (abha_number is null or abha_number ~ '^[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}$'),
  abha_address text check (abha_address is null or abha_address ~ '^[a-z0-9][a-z0-9._-]{2,30}@(abdm|sbx)$'),
  verified boolean not null default false,
  verified_at timestamptz,
  linked_by_uid text,
  updated_at timestamptz not null default now(),
  constraint ck_abha_has_value check (abha_number is not null or abha_address is not null),
  constraint ck_abha_verified check (verified = (verified_at is not null))
);

alter table public.diagnostic_reports enable row level security;
alter table public.patient_abha_links enable row level security;

drop policy if exists diag_reports_select_scoped on public.diagnostic_reports;
create policy diag_reports_select_scoped on public.diagnostic_reports
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_patient_record(patient_id)
    or public.has_branch_access(hospital_id, branch_id, array['doctor'::public.platform_role, 'receptionist'::public.platform_role])
  );

drop policy if exists abha_links_select_own on public.patient_abha_links;
create policy abha_links_select_own on public.patient_abha_links
  for select to authenticated using (
    public.is_platform_super_admin() or public.is_own_patient_record(patient_id)
  );

do $$
begin
  revoke all on table public.diagnostic_reports from public;
  revoke all on table public.patient_abha_links from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.diagnostic_reports from anon;
    revoke all on table public.patient_abha_links from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.diagnostic_reports from service_role;
    revoke all on table public.patient_abha_links from service_role;
    grant select, insert, update on table public.diagnostic_reports to service_role;
    grant select, insert, update on table public.patient_abha_links to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.diagnostic_reports from authenticated;
    revoke all on table public.patient_abha_links from authenticated;
    grant select on table public.diagnostic_reports to authenticated;
    grant select on table public.patient_abha_links to authenticated;
  end if;
end $$;

commit;

-- ===== 017_mediflow_invites_checkin.sql =====
-- 017: secure staff invitations, hospital join settings (hide from directory / join code), reception check-in verification.
-- All writes go through the server (service_role). Authenticated users get SELECT-scoped RLS; anon gets nothing.

-- ---------------------------------------------------------------------------
-- 1. staff_invitations (token stored hashed; shown to the inviter once)
-- ---------------------------------------------------------------------------
create table if not exists public.staff_invitations (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid references public.hospital_branches(id) on delete cascade,
  role public.platform_role not null check (role in ('hospital_admin','receptionist','doctor','pharmacist')),
  invitee_name text not null check (char_length(invitee_name) between 2 and 120),
  invitee_contact text check (invitee_contact is null or char_length(invitee_contact) between 5 and 120),
  token_hash text not null unique check (char_length(token_hash) = 64),
  status text not null default 'PENDING' check (status in ('PENDING','ACCEPTED','REVOKED','EXPIRED')),
  expires_at timestamptz not null,
  invited_by_uid text not null,
  accepted_by_uid text,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ck_invite_branch_role check (role = 'hospital_admin' or branch_id is not null),
  constraint ck_invite_accept check ((status = 'ACCEPTED') = (accepted_by_uid is not null))
);
create index if not exists idx_staff_invites_hospital on public.staff_invitations (hospital_id, created_at desc);

create or replace function public.guard_staff_invitation_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Invitations are never deleted.';
  end if;
  if old.status <> 'PENDING' then
    raise exception 'A closed invitation cannot change.';
  end if;
  if new.status = 'PENDING' then
    raise exception 'Invitation is still pending; only closing is allowed.';
  end if;
  if new.hospital_id <> old.hospital_id or new.branch_id is distinct from old.branch_id
     or new.role <> old.role or new.token_hash <> old.token_hash
     or new.invitee_name <> old.invitee_name or new.invitee_contact is distinct from old.invitee_contact
     or new.expires_at <> old.expires_at or new.invited_by_uid <> old.invited_by_uid then
    raise exception 'Invitation details are immutable.';
  end if;
  return new;
end $$;
revoke all on function public.guard_staff_invitation_update() from public;
drop trigger if exists trg_guard_staff_invitation_update on public.staff_invitations;
create trigger trg_guard_staff_invitation_update before update or delete on public.staff_invitations
  for each row execute function public.guard_staff_invitation_update();

-- ---------------------------------------------------------------------------
-- 2. hospital_join_settings (directory visibility + join code for QR)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_join_settings (
  hospital_id uuid primary key references public.hospitals(id) on delete cascade,
  directory_visible boolean not null default true,
  join_code text unique check (join_code is null or join_code ~ '^[A-Z0-9]{8}$'),
  updated_by_uid text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. checkin_verifications (append-only reception verification record)
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_verifications (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null,
  branch_id uuid not null,
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  patient_id uuid not null,
  verified_by_uid text not null,
  id_verified boolean not null,
  details_verified boolean not null,
  payment_status text not null default 'NOT_REQUIRED' check (payment_status in ('PAID','UNPAID','NOT_REQUIRED')),
  decision text not null check (decision in ('APPROVED','REJECTED')),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  constraint ck_checkin_approved check (decision <> 'APPROVED' or (id_verified and details_verified)),
  constraint fk_checkin_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict
);
create index if not exists idx_checkin_appt on public.checkin_verifications (appointment_id, created_at desc);

create or replace function public.guard_checkin_verification()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Check-in verifications are append-only.';
end $$;
revoke all on function public.guard_checkin_verification() from public;
drop trigger if exists trg_guard_checkin_verification on public.checkin_verifications;
create trigger trg_guard_checkin_verification before update or delete on public.checkin_verifications
  for each row execute function public.guard_checkin_verification();

-- ---------------------------------------------------------------------------
-- RLS + grants
-- ---------------------------------------------------------------------------
alter table public.staff_invitations enable row level security;
alter table public.hospital_join_settings enable row level security;
alter table public.checkin_verifications enable row level security;

drop policy if exists staff_invitations_select_admin on public.staff_invitations;
create policy staff_invitations_select_admin on public.staff_invitations
  for select to authenticated using (
    public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );
drop policy if exists join_settings_select_admin on public.hospital_join_settings;
create policy join_settings_select_admin on public.hospital_join_settings
  for select to authenticated using (
    public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );
drop policy if exists checkin_select_staff on public.checkin_verifications;
create policy checkin_select_staff on public.checkin_verifications
  for select to authenticated using (
    public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role, 'doctor'::public.platform_role])
  );

revoke all on public.staff_invitations, public.hospital_join_settings, public.checkin_verifications from anon, authenticated;
grant select on public.staff_invitations, public.hospital_join_settings, public.checkin_verifications to authenticated;
grant select, insert, update on public.staff_invitations to service_role;
grant select, insert, update on public.hospital_join_settings to service_role;
grant select, insert on public.checkin_verifications to service_role;

-- ===== 018_mediflow_gallery_features_whatsapp.sql =====
-- 018: hospital gallery images, per-hospital paid features (analytics add-on, WhatsApp reminders),
-- WhatsApp consent and the reminder queue. All writes go through the server (service_role).

-- ---------------------------------------------------------------------------
-- 1. hospital_gallery_images (files live in the private `hospital-assets` bucket)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_gallery_images (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  storage_bucket text not null default 'hospital-assets' check (storage_bucket = 'hospital-assets'),
  storage_path text not null unique,
  caption text check (caption is null or char_length(caption) <= 120),
  sort_order integer not null default 0 check (sort_order between 0 and 100),
  uploaded_by_uid text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_gallery_hospital on public.hospital_gallery_images (hospital_id, sort_order, created_at);

-- A hospital may show at most 8 images (keeps the cinematic loop short and pages light).
create or replace function public.guard_gallery_limit()
returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.hospital_gallery_images where hospital_id = new.hospital_id) >= 8 then
    raise exception 'A hospital can show at most 8 images.';
  end if;
  return new;
end $$;
revoke all on function public.guard_gallery_limit() from public;
drop trigger if exists trg_guard_gallery_limit on public.hospital_gallery_images;
create trigger trg_guard_gallery_limit before insert on public.hospital_gallery_images
  for each row execute function public.guard_gallery_limit();

-- ---------------------------------------------------------------------------
-- 2. hospital_features (switched on per hospital by the platform owner)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_features (
  hospital_id uuid primary key references public.hospitals(id) on delete cascade,
  analytics_addon boolean not null default false,
  whatsapp_reminders boolean not null default false,
  updated_by_uid text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. WhatsApp consent (patient opt-in) and the reminder queue
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_consents (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{9,14}$'),
  consented boolean not null,
  language text not null default 'en' check (language in ('en','te','hi')),
  consented_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint ck_wa_consent_time check (not consented or consented_at is not null)
);

create table if not exists public.reminder_queue (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  kind text not null check (kind in ('APPT_24H','APPT_2H')),
  channel text not null default 'whatsapp' check (channel = 'whatsapp'),
  send_after timestamptz not null,
  status text not null default 'PENDING' check (status in ('PENDING','SENT','FAILED','SKIPPED')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  last_error text check (last_error is null or char_length(last_error) <= 300),
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (appointment_id, kind),
  constraint ck_reminder_sent check ((status = 'SENT') = (sent_at is not null))
);
create index if not exists idx_reminder_due on public.reminder_queue (send_after) where status = 'PENDING';
create index if not exists idx_reminder_hospital on public.reminder_queue (hospital_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS + grants (anon: nothing; authenticated: scoped SELECT only; service_role writes)
-- ---------------------------------------------------------------------------
alter table public.hospital_gallery_images enable row level security;
alter table public.hospital_features enable row level security;
alter table public.whatsapp_consents enable row level security;
alter table public.reminder_queue enable row level security;

drop policy if exists gallery_select_admin on public.hospital_gallery_images;
create policy gallery_select_admin on public.hospital_gallery_images for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists features_select_admin on public.hospital_features;
create policy features_select_admin on public.hospital_features for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists reminder_select_staff on public.reminder_queue;
create policy reminder_select_staff on public.reminder_queue for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role]));
-- consents are read through the server only (no direct authenticated read)

revoke all on public.hospital_gallery_images, public.hospital_features, public.whatsapp_consents, public.reminder_queue from anon, authenticated;
grant select on public.hospital_gallery_images, public.hospital_features, public.reminder_queue to authenticated;
grant select, insert, update, delete on public.hospital_gallery_images to service_role;
grant select, insert, update on public.hospital_features to service_role;
grant select, insert, update on public.whatsapp_consents to service_role;
grant select, insert, update on public.reminder_queue to service_role;

-- ===== 019_mediflow_virtual_tour.sql =====
-- 019: 360 degree hospital virtual tour. Reuses indoor_floors (floors) and indoor_navigation_nodes
-- (destinations): a scene can point at a navigation node so "Pharmacy" in the tour and "Pharmacy" in
-- navigation are the same record. All writes go through the server (service_role); images live in the
-- private `hospital-tours` bucket and are served by short-lived signed URLs.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hospital-tours', 'hospital-tours', false, 26214400, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 26214400, allowed_mime_types = array['image/jpeg', 'image/webp'];

create table if not exists public.indoor_tour_assets (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  storage_bucket text not null default 'hospital-tours' check (storage_bucket = 'hospital-tours'),
  storage_path text not null unique,
  content_type text not null check (content_type in ('image/jpeg', 'image/webp')),
  width_px integer not null check (width_px between 2000 and 16384),
  height_px integer not null check (height_px between 1000 and 8192),
  size_bytes bigint check (size_bytes is null or size_bytes between 1 and 26214400),
  uploaded_by_uid text not null,
  created_at timestamptz not null default now(),
  -- equirectangular panoramas are 2:1 (small tolerance for rounding)
  constraint ck_tour_asset_equirect check (abs(width_px - 2 * height_px) <= 4),
  unique (id, hospital_id)
);

create table if not exists public.indoor_tour_scenes (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  floor_id uuid not null references public.indoor_floors(id) on delete cascade,
  node_id uuid references public.indoor_navigation_nodes(id) on delete set null,
  asset_id uuid not null,
  title text not null check (char_length(title) between 1 and 80),
  description text check (description is null or char_length(description) <= 300),
  initial_yaw numeric not null default 0 check (initial_yaw between -360 and 360),
  sort_order integer not null default 0 check (sort_order between 0 and 1000),
  published boolean not null default false,
  created_by_uid text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (asset_id, hospital_id) references public.indoor_tour_assets (id, hospital_id),
  unique (id, hospital_id)
);
create index if not exists idx_tour_scene_branch on public.indoor_tour_scenes (hospital_id, branch_id, floor_id, sort_order);

create table if not exists public.indoor_tour_hotspots (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  from_scene_id uuid not null,
  to_scene_id uuid not null,
  yaw numeric not null check (yaw between -360 and 360),
  pitch numeric not null default 0 check (pitch between -90 and 90),
  label text check (label is null or char_length(label) <= 60),
  created_at timestamptz not null default now(),
  foreign key (from_scene_id, hospital_id) references public.indoor_tour_scenes (id, hospital_id) on delete cascade,
  foreign key (to_scene_id, hospital_id) references public.indoor_tour_scenes (id, hospital_id) on delete cascade,
  constraint ck_hotspot_not_self check (from_scene_id <> to_scene_id)
);
create index if not exists idx_tour_hotspot_from on public.indoor_tour_hotspots (from_scene_id);

-- At most 12 hotspots per scene, and a scene's node must belong to the same hospital/branch/floor.
create or replace function public.guard_tour_hotspot_limit()
returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.indoor_tour_hotspots where from_scene_id = new.from_scene_id) >= 12 then
    raise exception 'A scene can have at most 12 hotspots.';
  end if;
  return new;
end $$;
revoke all on function public.guard_tour_hotspot_limit() from public;
drop trigger if exists trg_guard_tour_hotspot_limit on public.indoor_tour_hotspots;
create trigger trg_guard_tour_hotspot_limit before insert on public.indoor_tour_hotspots
  for each row execute function public.guard_tour_hotspot_limit();

create or replace function public.guard_tour_scene_refs()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.indoor_floors f where f.id = new.floor_id
                 and f.hospital_id = new.hospital_id and f.branch_id = new.branch_id) then
    raise exception 'Floor does not belong to this hospital branch.';
  end if;
  if new.node_id is not null and not exists (select 1 from public.indoor_navigation_nodes n where n.id = new.node_id
                 and n.hospital_id = new.hospital_id and n.branch_id = new.branch_id) then
    raise exception 'Destination does not belong to this hospital branch.';
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.guard_tour_scene_refs() from public;
drop trigger if exists trg_guard_tour_scene_refs on public.indoor_tour_scenes;
create trigger trg_guard_tour_scene_refs before insert or update on public.indoor_tour_scenes
  for each row execute function public.guard_tour_scene_refs();

alter table public.indoor_tour_assets enable row level security;
alter table public.indoor_tour_scenes enable row level security;
alter table public.indoor_tour_hotspots enable row level security;

drop policy if exists tour_assets_select_admin on public.indoor_tour_assets;
create policy tour_assets_select_admin on public.indoor_tour_assets for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists tour_scenes_select_admin on public.indoor_tour_scenes;
create policy tour_scenes_select_admin on public.indoor_tour_scenes for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists tour_hotspots_select_admin on public.indoor_tour_hotspots;
create policy tour_hotspots_select_admin on public.indoor_tour_hotspots for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
-- Patients read published scenes through the server (which checks approved hospital registration).

revoke all on public.indoor_tour_assets, public.indoor_tour_scenes, public.indoor_tour_hotspots from anon, authenticated;
grant select on public.indoor_tour_assets, public.indoor_tour_scenes, public.indoor_tour_hotspots to authenticated;
grant select, insert, update, delete on public.indoor_tour_assets, public.indoor_tour_scenes, public.indoor_tour_hotspots to service_role;

