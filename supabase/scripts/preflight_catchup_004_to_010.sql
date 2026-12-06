-- ============================================================================
-- MediFlow AI — Read-Only Preflight Script (Before MIGRATIONS_004_to_010_CATCHUP.sql)
-- ============================================================================
-- STRICTLY READ-ONLY: Executes SELECT queries only. Performs ZERO DDL/DML.
-- Run this in Supabase SQL Editor against the target database BEFORE executing
-- `supabase/MIGRATIONS_004_to_010_CATCHUP.sql`.
-- ============================================================================

-- 1. Environment, Role, Extension & Storage Ownership Context
select
  version() as postgres_version,
  current_user as executing_role,
  (select rolsuper from pg_roles where rolname = current_user) as is_superuser,
  (select n.nspname
   from pg_extension e
   join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'pgcrypto') as pgcrypto_schema,
  (select pg_get_userbyid(c.relowner)
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'storage' and c.relname = 'objects') as storage_objects_owner;

-- 2. Expected 42-Table Presence Matrix (34 expected pre-catchup, 8 added in Migration 005)
with expected(table_name, introduced_in) as (
  values
    ('user_profiles','001'),('hospitals','001'),('hospital_branches','001'),
    ('hospital_applications','001'),('hospital_documents','001'),('hospital_memberships','001'),
    ('hospital_admin_invitations','001'),('hospital_approval_history','001'),
    ('audit_logs','001'),('hospital_promotions','001'),
    ('departments','002'),('doctors','002'),('staff','002'),('patients','002'),
    ('patient_hospital_registrations','002'),('appointments','002'),('visits','002'),
    ('queue_sessions','002'),('queue_entries','002'),('queue_events','002'),('notifications','002'),
    ('pharmacy_stores','003'),('pharmacy_inventory_items','003'),('pharmacy_inventory_logs','003'),
    ('pharmacy_orders','003'),('pharmacy_order_items','003'),('pharmacy_bills','003'),
    ('pharmacy_payments','003'),('patient_medical_documents','003'),('document_access_requests','003'),
    ('document_access_approvals','003'),('document_auth_codes','003'),
    ('document_access_sessions','003'),('document_access_audit_events','003'),
    ('hospital_subscriptions','005'),('user_branch_memberships','005'),
    ('user_session_revocations','005'),('user_login_history','005'),
    ('indoor_floors','005'),('indoor_navigation_nodes','005'),
    ('indoor_navigation_edges','005'),('indoor_positioning_beacons','005')
)
select
  e.introduced_in,
  e.table_name,
  (c.oid is not null) as exists_now,
  coalesce(c.relrowsecurity, false) as rls_enabled
from expected e
left join pg_class c
  on c.relname = e.table_name
  and c.relnamespace = 'public'::regnamespace
  and c.relkind = 'r'
order by e.introduced_in, e.table_name;

-- 3. Live Row Counts Across Key Existing Tables (Baseline Snapshot Before Migration)
select 'user_profiles' as table_name, count(*)::bigint as row_count from public.user_profiles
union all select 'hospitals', count(*)::bigint from public.hospitals
union all select 'hospital_branches', count(*)::bigint from public.hospital_branches
union all select 'hospital_memberships', count(*)::bigint from public.hospital_memberships
union all select 'patients', count(*)::bigint from public.patients
union all select 'patient_hospital_registrations', count(*)::bigint from public.patient_hospital_registrations
union all select 'audit_logs', count(*)::bigint from public.audit_logs
union all select 'appointments', count(*)::bigint from public.appointments
union all select 'pharmacy_orders', count(*)::bigint from public.pharmacy_orders
union all select 'patient_medical_documents', count(*)::bigint from public.patient_medical_documents
order by table_name;

-- 4. Existing hospital_memberships & patient_hospital_registrations State Breakdown
--    Verify how Migrations 005 & 006 will preserve existing rows without loss.
select
  'hospital_memberships' as check_group,
  role::text as status_or_role,
  active,
  (revoked_at is not null) as is_revoked,
  (branch_id is null) as branch_is_null,
  count(*)::bigint as row_count
from public.hospital_memberships
group by 1, 2, 3, 4, 5
order by 2, 3, 4, 5;

select
  'patient_hospital_registrations' as check_group,
  registration_status,
  count(*)::bigint as row_count
from public.patient_hospital_registrations
group by 1, 2
order by 2;

-- 5. Cross-Tenant / Composite Foreign Key Preflight (MUST ALL BE 0 BEFORE RUNNING 004 & 007)
--    If any count is > 0, remediate the offending rows manually before applying migrations.
select check_name, offending_rows from (
  select 'pharmacy_stores_branch_mismatch' as check_name, count(*)::bigint as offending_rows
  from public.pharmacy_stores ps
  where not exists (
    select 1 from public.hospital_branches hb
    where hb.hospital_id = ps.hospital_id and hb.id = ps.branch_id
  )
  union all
  select 'pharmacy_inventory_store_mismatch', count(*)::bigint
  from public.pharmacy_inventory_items pii
  where not exists (
    select 1 from public.pharmacy_stores ps
    where ps.hospital_id = pii.hospital_id and ps.branch_id = pii.branch_id and ps.id = pii.pharmacy_store_id
  )
  union all
  select 'pharmacy_orders_store_mismatch', count(*)::bigint
  from public.pharmacy_orders po
  where not exists (
    select 1 from public.pharmacy_stores ps
    where ps.hospital_id = po.hospital_id and ps.branch_id = po.branch_id and ps.id = po.pharmacy_store_id
  )
  union all
  select 'pharmacy_order_items_order_mismatch', count(*)::bigint
  from public.pharmacy_order_items poi
  where not exists (
    select 1 from public.pharmacy_orders po
    where po.hospital_id = poi.hospital_id and po.branch_id = poi.branch_id and po.id = poi.pharmacy_order_id
  )
  union all
  select 'pharmacy_bills_order_mismatch', count(*)::bigint
  from public.pharmacy_bills pb
  where not exists (
    select 1 from public.pharmacy_orders po
    where po.hospital_id = pb.hospital_id and po.branch_id = pb.branch_id and po.id = pb.pharmacy_order_id
  )
  union all
  select 'pharmacy_payments_bill_mismatch', count(*)::bigint
  from public.pharmacy_payments pp
  where not exists (
    select 1 from public.pharmacy_bills pb
    where pb.hospital_id = pp.hospital_id and pb.branch_id = pp.branch_id and pb.id = pp.pharmacy_bill_id
  )
  union all
  select 'patient_medical_documents_branch_mismatch', count(*)::bigint
  from public.patient_medical_documents d
  where not exists (
    select 1 from public.hospital_branches hb
    where hb.hospital_id = d.hospital_id and hb.id = d.branch_id
  )
  union all
  select 'doc_access_requests_branch_mismatch', count(*)::bigint
  from public.document_access_requests r
  where not exists (
    select 1 from public.hospital_branches hb
    where hb.hospital_id = r.hospital_id and hb.id = r.branch_id
  )
  union all
  select 'doc_access_requests_doctor_mismatch', count(*)::bigint
  from public.document_access_requests r
  where not exists (
    select 1 from public.doctors d
    where d.hospital_id = r.hospital_id and d.id = r.doctor_id
  )
  union all
  select 'doc_access_approvals_request_mismatch', count(*)::bigint
  from public.document_access_approvals a
  where not exists (
    select 1 from public.document_access_requests r
    where r.hospital_id = a.hospital_id and r.branch_id = a.branch_id
      and r.patient_id = a.patient_id and r.doctor_id = a.doctor_id and r.id = a.request_id
  )
  union all
  select 'doc_auth_codes_request_mismatch', count(*)::bigint
  from public.document_auth_codes c
  where not exists (
    select 1 from public.document_access_requests r
    where r.hospital_id = c.hospital_id and r.branch_id = c.branch_id
      and r.patient_id = c.patient_id and r.doctor_id = c.doctor_id and r.id = c.request_id
  )
  union all
  select 'doc_access_sessions_request_mismatch', count(*)::bigint
  from public.document_access_sessions s
  where not exists (
    select 1 from public.document_access_requests r
    where r.hospital_id = s.hospital_id and r.branch_id = s.branch_id
      and r.patient_id = s.patient_id and r.doctor_id = s.doctor_id and r.id = s.request_id
  )
  union all
  select 'doc_access_audit_events_branch_mismatch', count(*)::bigint
  from public.document_access_audit_events e
  where not exists (
    select 1 from public.hospital_branches hb
    where hb.hospital_id = e.hospital_id and hb.id = e.branch_id
  )
  union all
  select 'hospital_memberships_branch_mismatch', count(*)::bigint
  from public.hospital_memberships hm
  where hm.branch_id is not null
    and not exists (
      select 1 from public.hospital_branches hb
      where hb.hospital_id = hm.hospital_id and hb.id = hm.branch_id
    )
  union all
  select 'hospital_promotions_branch_mismatch', count(*)::bigint
  from public.hospital_promotions hp
  where hp.branch_id is not null
    and not exists (
      select 1 from public.hospital_branches hb
      where hb.hospital_id = hp.hospital_id and hb.id = hp.branch_id
    )
) fk_checks
order by offending_rows desc, check_name;

-- 6. Current audit_logs Columns & Role Privileges (Before Hardening)
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'audit_logs'
order by ordinal_position;

select grantee, table_name, string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('audit_logs', 'user_profiles', 'patients')
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
group by grantee, table_name
order by table_name, grantee;

-- 7. Non-MediFlow Functions in `public` (Visibility Check Before 008/010 Allowlist Lockdown)
--    Any custom/extension function listed here will lose EXECUTE for anon/authenticated/service_role.
select
  p.oid::regprocedure as function_signature,
  p.prosecdef as is_security_definer,
  pg_get_userbyid(p.proowner) as owner
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname <> all (array[
    'generate_mediflow_hospital_id','current_firebase_uid','is_platform_super_admin',
    'is_approved_hospital_member','set_updated_at','is_active_user','is_active_hospital_member',
    'is_operational_hospital','has_hospital_role','has_hospital_wide_role','has_branch_access',
    'has_any_branch_access','is_own_patient_record','is_own_doctor_record',
    'is_approved_hospital_patient','is_approved_patient_for_hospital',
    'can_access_assigned_patient','has_active_document_session','can_manage_pharmacy_branch',
    'can_patient_log_document_audit_event','rpc_queue_enqueue','rpc_queue_call_next',
    'rpc_pharmacy_adjust_inventory','prevent_audit_log_mutation','compute_audit_log_hash',
    'audit_logs_assign_hash_chain','verify_audit_log_chain'
  ])
order by 1;

-- 8. Storage Buckets & Existing storage.objects Policies (Safe if storage schema exists)
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in (
  'hospital-verification-docs',
  'private-medical-records',
  'private-prescriptions',
  'hospital-assets',
  'patient-avatars'
)
order by id;

select policyname, roles, cmd, permissive, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
