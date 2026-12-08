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
