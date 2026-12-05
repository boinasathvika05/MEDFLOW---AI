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

-- Preserve all pre-existing production registrations deterministically:
--   Legacy 'ACTIVE' -> 'APPROVED' (active = true)
--   Legacy 'INACTIVE' / 'MERGED' -> 'REVOKED' (active = false)
update public.patient_hospital_registrations
set
  registration_status = case
    when registration_status in ('ACTIVE', 'APPROVED') then 'APPROVED'
    when registration_status in ('PENDING', 'REJECTED', 'SUSPENDED', 'REVOKED') then registration_status
    else 'REVOKED'
  end,
  active = case
    when registration_status in ('ACTIVE', 'APPROVED') and revoked_at is null then true
    else false
  end,
  approved_at = case
    when registration_status in ('ACTIVE', 'APPROVED') and approved_at is null then registered_at
    else approved_at
  end;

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

revoke all on function public.is_approved_hospital_patient(uuid) from public, anon;
revoke all on function public.is_approved_patient_for_hospital(uuid, uuid) from public, anon;

grant execute on function public.is_approved_hospital_patient(uuid) to authenticated, service_role;
grant execute on function public.is_approved_patient_for_hospital(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Harden patient_hospital_registrations RLS (No patient self-approval!)
-- ---------------------------------------------------------------------------
drop policy if exists patient_registrations_write_scoped on public.patient_hospital_registrations;
drop policy if exists patient_registrations_insert_scoped on public.patient_hospital_registrations;
drop policy if exists patient_registrations_update_admin on public.patient_hospital_registrations;

-- Patients may ONLY submit a PENDING registration request for themselves (never APPROVED/active=true).
-- Hospital Admin (and existing Receptionist check-in flow) may insert registrations for their hospital/branch.
create policy patient_registrations_insert_scoped on public.patient_hospital_registrations
  for insert to authenticated
  with check (
    (
      public.is_own_patient_record(patient_id)
      and registration_status = 'PENDING'
      and active = false
      and approved_by_uid is null
      and approved_at is null
      and exists (
        select 1 from public.hospitals h
        where h.id = hospital_id
          and h.onboarding_status = 'APPROVED'
          and h.operational_active = true
      )
    )
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.has_branch_access(hospital_id, primary_branch_id, array['receptionist'::public.platform_role])
  );

-- Only Hospital Admin of that hospital (or Super Admin) may approve/reject/suspend/revoke registrations.
create policy patient_registrations_update_admin on public.patient_hospital_registrations
  for update to authenticated
  using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  )
  with check (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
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
    or public.is_own_doctor_record(doctor_id)
    or public.has_branch_access(hospital_id, branch_id, array['hospital_admin'::public.platform_role, 'receptionist'::public.platform_role])
    or (
      public.is_approved_hospital_patient(hospital_id)
      and exists (
        select 1 from public.queue_entries qe
        where qe.session_id = id and public.is_own_patient_record(qe.patient_id)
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
      public.is_approved_patient_for_hospital(hospital_id, patient_id)
      or (
        (
          (doctor_id is not null and public.is_own_doctor_record(doctor_id))
          or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
        )
        and exists (
          select 1 from public.patient_hospital_registrations phr
          where phr.hospital_id = hospital_id
            and phr.patient_id = patient_id
            and phr.registration_status = 'APPROVED'
            and phr.active = true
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
  or public.has_any_branch_access(hospital_id, branch_id)
  or (is_active = true and public.is_approved_hospital_patient(hospital_id))
);

drop policy if exists indoor_nodes_select_scoped on public.indoor_navigation_nodes;
create policy indoor_nodes_select_scoped on public.indoor_navigation_nodes
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(hospital_id, branch_id)
  or (is_public = true and public.is_approved_hospital_patient(hospital_id))
);

drop policy if exists indoor_edges_select_scoped on public.indoor_navigation_edges;
create policy indoor_edges_select_scoped on public.indoor_navigation_edges
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(hospital_id, branch_id)
  or public.is_approved_hospital_patient(hospital_id)
);

-- ---------------------------------------------------------------------------
-- 5. Add patient_hospital_registrations to Supabase Realtime publication
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.patient_hospital_registrations;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

commit;
