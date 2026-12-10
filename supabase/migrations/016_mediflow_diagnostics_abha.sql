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
