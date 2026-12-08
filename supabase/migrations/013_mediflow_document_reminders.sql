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
