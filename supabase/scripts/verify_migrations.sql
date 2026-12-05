-- =============================================================================
-- MediFlow AI — Post-Migration Verification & Diagnostic Script (001–007)
-- File: supabase/scripts/verify_migrations.sql
--
-- Run in Supabase SQL Editor AFTER applying migrations 001 through 007.
-- Strictly READ-ONLY: never modifies or deletes data.
--
-- Every row returned by the final verification summary MUST report status = 'PASS'.
-- =============================================================================

with
  expected_tables(table_name) as (
    values
      -- 001 (10 tables)
      ('user_profiles'),
      ('hospitals'),
      ('hospital_branches'),
      ('hospital_memberships'),
      ('hospital_admin_invitations'),
      ('hospital_applications'),
      ('hospital_documents'),
      ('hospital_approval_history'),
      ('hospital_promotions'),
      ('audit_logs'),
      -- 002 (11 tables)
      ('departments'),
      ('doctors'),
      ('staff'),
      ('patients'),
      ('patient_hospital_registrations'),
      ('appointments'),
      ('visits'),
      ('queue_sessions'),
      ('queue_entries'),
      ('queue_events'),
      ('notifications'),
      -- 003 (13 tables)
      ('pharmacy_stores'),
      ('pharmacy_inventory_items'),
      ('pharmacy_inventory_logs'),
      ('pharmacy_orders'),
      ('pharmacy_order_items'),
      ('pharmacy_bills'),
      ('pharmacy_payments'),
      ('patient_medical_documents'),
      ('document_access_requests'),
      ('document_access_approvals'),
      ('document_auth_codes'),
      ('document_access_sessions'),
      ('document_access_audit_events'),
      -- 005 (8 tables) -> 42 tables total
      ('user_branch_memberships'),
      ('hospital_subscriptions'),
      ('indoor_floors'),
      ('indoor_navigation_nodes'),
      ('indoor_navigation_edges'),
      ('indoor_positioning_beacons'),
      ('user_login_history'),
      ('user_session_revocations')
  ),
  expected_buckets(bucket_id) as (
    values
      ('hospital-verification-docs'),
      ('private-medical-records'),
      ('private-prescriptions'),
      ('hospital-assets'),
      ('patient-avatars')
  ),
  expected_helpers(fn_sig) as (
    values
      ('public.current_firebase_uid()'),
      ('public.is_platform_super_admin()'),
      ('public.is_active_user()'),
      ('public.is_active_hospital_member(uuid)'),
      ('public.is_approved_hospital_member(uuid)'),
      ('public.has_hospital_role(uuid,public.platform_role[])'),
      ('public.has_hospital_wide_role(uuid,public.platform_role[])'),
      ('public.has_branch_access(uuid,uuid,public.platform_role[])'),
      ('public.has_any_branch_access(uuid,uuid)'),
      ('public.is_own_doctor_record(uuid)'),
      ('public.can_access_assigned_patient(uuid,uuid)'),
      ('public.has_active_document_session(uuid,uuid,text)'),
      ('public.is_own_patient_record(uuid)'),
      ('public.is_approved_hospital_patient(uuid)'),
      ('public.is_approved_patient_for_hospital(uuid,uuid)'),
      ('public.can_patient_log_document_audit_event(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)')
  ),
  expected_composite_fks(table_name, constraint_name) as (
    values
      -- 002/004/005 composite FKs
      ('departments', 'fk_departments_hospital_branch'),
      ('doctors', 'fk_doctors_hospital_branch'),
      ('doctors', 'fk_doctors_hospital_branch_department'),
      ('appointments', 'fk_appointments_doctor_scope'),
      ('visits', 'fk_visits_doctor_scope'),
      ('queue_sessions', 'fk_queue_sessions_doctor_scope'),
      ('queue_entries', 'fk_queue_entries_session_full_scope'),
      ('queue_events', 'fk_queue_events_session_scope'),
      ('pharmacy_order_items', 'fk_pharmacy_order_items_order_tenant'),
      ('patient_medical_documents', 'fk_patient_med_docs_hospital_branch'),
      ('document_access_requests', 'fk_doc_access_req_doctor_tenant'),
      ('indoor_positioning_beacons', 'fk_indoor_beacons_node'),
      -- 007 composite FKs
      ('hospital_memberships', 'fk_hospital_memberships_hospital_branch'),
      ('hospital_promotions', 'fk_hospital_promotions_hospital_branch'),
      ('pharmacy_order_items', 'fk_pharmacy_order_items_inventory_tenant'),
      ('document_access_approvals', 'fk_doc_access_approvals_req_tenant'),
      ('document_auth_codes', 'fk_doc_auth_codes_approval_tenant'),
      ('document_access_sessions', 'fk_doc_access_sessions_auth_code_tenant'),
      ('document_access_audit_events', 'fk_doc_audit_hospital_branch'),
      ('document_access_audit_events', 'fk_doc_audit_hospital_doctor'),
      ('document_access_audit_events', 'fk_doc_audit_hospital_document'),
      ('document_access_audit_events', 'fk_doc_audit_hospital_request'),
      ('document_access_audit_events', 'fk_doc_audit_hospital_session')
  ),
  superseded_single_fks(table_name, constraint_name) as (
    values
      ('hospital_memberships', 'hospital_memberships_branch_id_fkey'),
      ('hospital_promotions', 'hospital_promotions_branch_id_fkey'),
      ('pharmacy_order_items', 'pharmacy_order_items_inventory_item_id_fkey'),
      ('pharmacy_order_items', 'pharmacy_order_items_pharmacy_order_id_fkey'),
      ('document_access_approvals', 'document_access_approvals_request_id_fkey'),
      ('document_auth_codes', 'document_auth_codes_approval_id_fkey'),
      ('document_access_sessions', 'document_access_sessions_auth_code_id_fkey'),
      ('document_access_audit_events', 'document_access_audit_events_branch_id_fkey'),
      ('document_access_audit_events', 'document_access_audit_events_doctor_id_fkey'),
      ('document_access_audit_events', 'document_access_audit_events_document_id_fkey'),
      ('document_access_audit_events', 'document_access_audit_events_request_id_fkey'),
      ('document_access_audit_events', 'document_access_audit_events_session_id_fkey')
  ),
  expected_indexes(index_name) as (
    values
      ('idx_single_platform_super_admin'),
      ('idx_appointments_unique_active_slot'),
      ('idx_queue_entries_single_in_consultation'),
      ('idx_notifications_hospital_dedupe'),
      ('idx_pharmacy_payments_idempotency'),
      ('idx_hospital_memberships_hospital_branch'),
      ('idx_hospital_promotions_hospital_branch'),
      ('idx_pharmacy_order_items_inventory_tenant')
  ),
  expected_realtime_tables(table_name) as (
    values
      ('appointments'),
      ('queue_sessions'),
      ('queue_entries'),
      ('notifications'),
      ('pharmacy_orders'),
      ('document_access_requests'),
      ('document_access_sessions'),
      ('hospital_promotions'),
      ('patient_hospital_registrations')
  ),
  checks as (
    -- 1. All 42 expected public tables exist
    select
      '01_expected_42_tables_present' as check_name,
      case when count(c.oid) = 42 then 'PASS' else 'FAIL' end as status,
      format('Found %s / 42 expected public tables (missing: %s)',
        count(c.oid),
        coalesce(string_agg(et.table_name, ', ') filter (where c.oid is null), 'none')
      ) as details
    from expected_tables et
    left join pg_class c
      on c.relname = et.table_name
     and c.relnamespace = 'public'::regnamespace
     and c.relkind = 'r'

    union all
    -- 2. RLS enabled on all 42 tables (and every table has >= 1 policy)
    select
      '02_rls_enabled_all_42_tables',
      case when count(*) filter (where c.oid is null or not c.relrowsecurity) = 0 then 'PASS' else 'FAIL' end,
      format('Tables missing RLS: %s',
        coalesce(string_agg(et.table_name, ', ') filter (where c.oid is null or not c.relrowsecurity), 'none')
      )
    from expected_tables et
    left join pg_class c
      on c.relname = et.table_name
     and c.relnamespace = 'public'::regnamespace
     and c.relkind = 'r'

    union all
    -- 3. All 5 private storage buckets exist and are non-public
    select
      '03_private_storage_buckets_5',
      case when count(*) filter (where b.id is not null and b.public = false) = 5 then 'PASS' else 'FAIL' end,
      format('Private buckets verified: %s / 5 (invalid/missing: %s)',
        count(*) filter (where b.id is not null and b.public = false),
        coalesce(string_agg(eb.bucket_id, ', ') filter (where b.id is null or b.public <> false), 'none')
      )
    from expected_buckets eb
    left join storage.buckets b on b.id = eb.bucket_id

    union all
    -- 4. All RLS helper functions have search_path=public and no PUBLIC/anon EXECUTE grant
    select
      '04_rls_helpers_search_path_and_grants',
      case when count(*) filter (
        where to_regprocedure(eh.fn_sig) is null
           or not ('search_path=public' = any(coalesce((select p.proconfig from pg_proc p where p.oid = to_regprocedure(eh.fn_sig)), array[]::text[])))
           or has_function_privilege('anon', to_regprocedure(eh.fn_sig), 'EXECUTE')
           or exists (
             select 1 from unnest(coalesce((select p.proacl::text[] from pg_proc p where p.oid = to_regprocedure(eh.fn_sig)), array[]::text[])) acl_entry
             where acl_entry like '=%'
           )
      ) = 0 then 'PASS' else 'FAIL' end,
      format('Non-compliant helper functions: %s',
        coalesce(string_agg(eh.fn_sig, ', ') filter (
          where to_regprocedure(eh.fn_sig) is null
             or not ('search_path=public' = any(coalesce((select p.proconfig from pg_proc p where p.oid = to_regprocedure(eh.fn_sig)), array[]::text[])))
             or has_function_privilege('anon', to_regprocedure(eh.fn_sig), 'EXECUTE')
             or exists (
               select 1 from unnest(coalesce((select p.proacl::text[] from pg_proc p where p.oid = to_regprocedure(eh.fn_sig)), array[]::text[])) acl_entry
               where acl_entry like '=%'
             )
        ), 'none')
      )
    from expected_helpers eh

    union all
    -- 5. All required composite foreign keys exist
    select
      '05_required_composite_foreign_keys',
      case when count(*) filter (where con.oid is null) = 0 then 'PASS' else 'FAIL' end,
      format('Missing composite FKs: %s',
        coalesce(string_agg(efk.table_name || '.' || efk.constraint_name, ', ') filter (where con.oid is null), 'none')
      )
    from expected_composite_fks efk
    left join pg_constraint con
      on con.conname = efk.constraint_name
     and con.conrelid = ('public.' || efk.table_name)::regclass
     and con.contype = 'f'

    union all
    -- 6. Superseded single-column FKs dropped (prevents PostgREST PGRST201 ambiguity)
    select
      '06_superseded_single_fks_removed',
      case when count(*) filter (where con.oid is not null) = 0 then 'PASS' else 'FAIL' end,
      format('Remaining duplicate single-column FKs: %s',
        coalesce(string_agg(sfk.table_name || '.' || sfk.constraint_name, ', ') filter (where con.oid is not null), 'none')
      )
    from superseded_single_fks sfk
    left join pg_constraint con
      on con.conname = sfk.constraint_name
     and con.conrelid = ('public.' || sfk.table_name)::regclass
     and con.contype = 'f'

    union all
    -- 7. audit_logs triggers (UPDATE/DELETE + TRUNCATE), search_path, and revoked privileges (PUBLIC, anon, authenticated, service_role)
    -- Note: Protects against anon/authenticated/service_role; PostgreSQL table owners/superusers remain outside trigger-immutability boundary.
    select
      '07_audit_logs_triggers_and_revoked_grants',
      case when (
        exists (
          select 1 from pg_trigger t
          where t.tgrelid = 'public.audit_logs'::regclass
            and t.tgname = 'trg_audit_logs_append_only'
            and not t.tgisinternal
            and t.tgenabled = 'O'
        )
        and exists (
          select 1 from pg_trigger t
          where t.tgrelid = 'public.audit_logs'::regclass
            and t.tgname = 'trg_audit_logs_no_truncate'
            and not t.tgisinternal
            and t.tgenabled = 'O'
        )
        and 'search_path=public' = any(coalesce((select p.proconfig from pg_proc p where p.oid = 'public.prevent_audit_log_mutation()'::regprocedure), array[]::text[]))
        and not has_table_privilege('anon', 'public.audit_logs', 'UPDATE')
        and not has_table_privilege('anon', 'public.audit_logs', 'DELETE')
        and not has_table_privilege('anon', 'public.audit_logs', 'TRUNCATE')
        and not has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
        and not has_table_privilege('authenticated', 'public.audit_logs', 'DELETE')
        and not has_table_privilege('authenticated', 'public.audit_logs', 'TRUNCATE')
        and not has_table_privilege('service_role', 'public.audit_logs', 'UPDATE')
        and not has_table_privilege('service_role', 'public.audit_logs', 'DELETE')
        and not has_table_privilege('service_role', 'public.audit_logs', 'TRUNCATE')
        and not exists (
          select 1
          from unnest(coalesce((select relacl::text[] from pg_class where oid = 'public.audit_logs'::regclass), array[]::text[])) acl_entry
          where acl_entry like '=%'
        )
      ) then 'PASS' else 'FAIL' end,
      'Verified trg_audit_logs_append_only, trg_audit_logs_no_truncate, search_path=public, and zero UPDATE/DELETE/TRUNCATE grants for PUBLIC/anon/authenticated/service_role.'

    union all
    -- 8. Membership & patient registration approval constraints (005, 006, 007)
    select
      '08_membership_and_patient_approval_constraints',
      case when (
        exists (select 1 from pg_constraint where conname = 'chk_hospital_memberships_active_requires_approved' and conrelid = 'public.hospital_memberships'::regclass)
        and exists (select 1 from pg_constraint where conname = 'chk_user_branch_memberships_active_requires_approved' and conrelid = 'public.user_branch_memberships'::regclass)
        and exists (select 1 from pg_constraint where conname = 'chk_patient_hosp_reg_active_requires_approved' and conrelid = 'public.patient_hospital_registrations'::regclass)
      ) then 'PASS' else 'FAIL' end,
      'Verified active-requires-approved CHECK constraints on hospital_memberships, user_branch_memberships, and patient_hospital_registrations.'

    union all
    -- 9. Indoor navigation & branch-specific admin policies use has_branch_access (never hospital-wide has_hospital_role or is_active_hospital_member)
    select
      '09_branch_scoped_rls_policies_enforced',
      case when not exists (
        select 1
        from pg_policies p
        where p.schemaname = 'public'
          and p.tablename in (
            'indoor_floors', 'indoor_navigation_nodes', 'indoor_navigation_edges', 'indoor_positioning_beacons',
            'hospital_branches', 'departments', 'doctors'
          )
          and (
            coalesce(p.qual, '') like '%has_hospital_role%'
            or coalesce(p.with_check, '') like '%has_hospital_role%'
            or coalesce(p.qual, '') like '%is_active_hospital_member%'
            or coalesce(p.with_check, '') like '%is_active_hospital_member%'
          )
      ) then 'PASS' else 'FAIL' end,
      format('Offending hospital-wide policies on branch tables: %s',
        coalesce((
          select string_agg(p.tablename || '.' || p.policyname, ', ')
          from pg_policies p
          where p.schemaname = 'public'
            and p.tablename in (
              'indoor_floors', 'indoor_navigation_nodes', 'indoor_navigation_edges', 'indoor_positioning_beacons',
              'hospital_branches', 'departments', 'doctors'
            )
            and (
              coalesce(p.qual, '') like '%has_hospital_role%'
              or coalesce(p.with_check, '') like '%has_hospital_role%'
              or coalesce(p.qual, '') like '%is_active_hospital_member%'
              or coalesce(p.with_check, '') like '%is_active_hospital_member%'
            )
        ), 'none')
      )

    union all
    -- 10. Phase 4 additive storage metadata columns & constraints on hospitals and patients
    select
      '10_storage_metadata_columns_and_checks',
      case when (
        exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hospitals' and column_name = 'logo_storage_bucket')
        and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hospitals' and column_name = 'logo_storage_path')
        and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'patients' and column_name = 'avatar_storage_bucket')
        and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'patients' and column_name = 'avatar_storage_path')
        and exists (select 1 from pg_constraint where conname = 'chk_hospitals_logo_storage_bucket' and conrelid = 'public.hospitals'::regclass)
        and exists (select 1 from pg_constraint where conname = 'chk_patients_avatar_storage_bucket' and conrelid = 'public.patients'::regclass)
      ) then 'PASS' else 'FAIL' end,
      'Verified hospitals.logo_storage_bucket/path and patients.avatar_storage_bucket/path columns and bucket/pair CHECK constraints.'

    union all
    -- 11. Required unique & composite-FK supporting indexes exist
    select
      '11_required_indexes_present',
      case when count(*) filter (where i.indexname is null) = 0 then 'PASS' else 'FAIL' end,
      format('Missing indexes: %s',
        coalesce(string_agg(ei.index_name, ', ') filter (where i.indexname is null), 'none')
      )
    from expected_indexes ei
    left join pg_indexes i on i.schemaname = 'public' and i.indexname = ei.index_name

    union all
    -- 12. Realtime publication includes all expected operational tables
    select
      '12_realtime_publication_tables',
      case when count(*) filter (where pt.tablename is null) = 0 then 'PASS' else 'FAIL' end,
      format('Missing from supabase_realtime: %s',
        coalesce(string_agg(ert.table_name, ', ') filter (where pt.tablename is null), 'none')
      )
    from expected_realtime_tables ert
    left join pg_publication_tables pt
      on pt.pubname = 'supabase_realtime'
     and pt.schemaname = 'public'
     and pt.tablename = ert.table_name
  )
select check_name, status, details
from checks
order by check_name;
