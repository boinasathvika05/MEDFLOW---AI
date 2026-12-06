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
