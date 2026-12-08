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
