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
