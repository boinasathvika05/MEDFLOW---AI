-- ============================================================================
-- MediFlow AI — Comprehensive Post-Migration Verification (Migrations 001–010)
-- ============================================================================
-- STRICTLY READ-ONLY: Performs ZERO DDL/DML mutations.
-- Run as `postgres` (Supabase SQL Editor) or `service_role` after applying:
--   * `supabase/ALL_MIGRATIONS_001_to_010.sql` (fresh install), OR
--   * `supabase/MIGRATIONS_004_to_010_CATCHUP.sql` (catch-up from 001–003).
-- Uses pg_catalog (`pg_class.relacl`, `aclexplode`, `has_*_privilege`) rather
-- than `information_schema.role_table_grants` so privilege inspection works
-- identically for both `postgres` and `service_role`.
-- Every `FAIL` row MUST be investigated and resolved before opening traffic.
-- ============================================================================

with
expected_tables(tbl) as (
  values
    ('user_profiles'),('hospitals'),('hospital_branches'),('hospital_applications'),
    ('hospital_documents'),('hospital_memberships'),('hospital_admin_invitations'),
    ('hospital_approval_history'),('audit_logs'),('hospital_promotions'),
    ('departments'),('doctors'),('staff'),('patients'),('patient_hospital_registrations'),
    ('appointments'),('visits'),('queue_sessions'),('queue_entries'),('queue_events'),
    ('notifications'),('pharmacy_stores'),('pharmacy_inventory_items'),
    ('pharmacy_inventory_logs'),('pharmacy_orders'),('pharmacy_order_items'),
    ('pharmacy_bills'),('pharmacy_payments'),('patient_medical_documents'),
    ('document_access_requests'),('document_access_approvals'),('document_auth_codes'),
    ('document_access_sessions'),('document_access_audit_events'),
    ('hospital_subscriptions'),('user_branch_memberships'),('user_session_revocations'),
    ('user_login_history'),('indoor_floors'),('indoor_navigation_nodes'),
    ('indoor_navigation_edges'),('indoor_positioning_beacons')
),
append_only_tables(tbl) as (
  values
    ('audit_logs'),('hospital_approval_history'),('queue_events'),
    ('pharmacy_inventory_logs'),('pharmacy_payments'),
    ('document_access_audit_events'),('user_login_history')
),
auth_allowed_fns(fn) as (
  values
    ('current_firebase_uid'),('is_platform_super_admin'),('is_active_user'),
    ('is_active_hospital_member'),('is_approved_hospital_member'),('is_operational_hospital'),
    ('has_hospital_role'),('has_hospital_wide_role'),('has_branch_access'),
    ('has_any_branch_access'),('is_own_patient_record'),('is_own_doctor_record'),
    ('is_approved_hospital_patient'),('is_approved_patient_for_hospital'),
    ('can_access_assigned_patient'),('has_active_document_session'),
    ('can_manage_pharmacy_branch'),('can_patient_log_document_audit_event'),
    ('compute_audit_log_hash'),('verify_audit_log_chain')
),
svc_allowed_fns(fn) as (
  select fn from auth_allowed_fns
  union all values
    ('set_updated_at'),('generate_mediflow_hospital_id'),
    ('rpc_queue_enqueue'),('rpc_queue_call_next'),('rpc_pharmacy_adjust_inventory'),
    ('audit_logs_assign_hash_chain'),('prevent_audit_log_mutation')
),
table_acls as (
  select
    c.relname as table_name,
    case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
    a.privilege_type
  from pg_class c
  cross join lateral aclexplode(coalesce(c.relacl, array[]::aclitem[])) a
  where c.relnamespace = 'public'::regnamespace
    and c.relkind = 'r'
),
seq_acls as (
  select
    c.relname as seq_name,
    case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
    a.privilege_type
  from pg_class c
  cross join lateral aclexplode(coalesce(c.relacl, array[]::aclitem[])) a
  where c.relnamespace = 'public'::regnamespace
    and c.relkind = 'S'
),
checks as (
  -- 01. All 42 MediFlow tables exist
  select
    '01_tables_42' as check_id,
    'Schema' as category,
    case when count(*) = 42 then 'PASS' else 'FAIL' end as status,
    count(*)::text || '/42 tables present' as observed,
    '42/42 tables present' as expected
  from expected_tables e
  join pg_class c on c.relname = e.tbl and c.relnamespace = 'public'::regnamespace and c.relkind = 'r'

  union all

  -- 02. RLS enabled on all 42 tables
  select
    '02_rls_enabled_all_42',
    'RLS',
    case when count(*) = 42 then 'PASS' else 'FAIL' end,
    count(*)::text || '/42 tables with RLS enabled',
    '42/42 tables with RLS enabled'
  from expected_tables e
  join pg_class c on c.relname = e.tbl and c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  where c.relrowsecurity = true

  union all

  -- 03. Zero USING (true) / WITH CHECK (true) policies
  select
    '03_no_using_true_policies',
    'RLS',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    count(*)::text || ' permissive true policies',
    '0 permissive true policies'
  from pg_policies
  where schemaname = 'public'
    and (
      lower(btrim(coalesce(qual, ''))) in ('true', '(true)')
      or lower(btrim(coalesce(with_check, ''))) in ('true', '(true)')
    )

  union all

  -- 04. Zero anon or PUBLIC grants on public schema/tables/sequences/functions
  select
    '04_zero_anon_public_grants',
    'Privileges',
    case when (
      (select count(*) from table_acls where grantee in ('PUBLIC', 'anon'))
      + (select count(*) from seq_acls where grantee in ('PUBLIC', 'anon'))
      + (select count(*) from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and (
             (exists (select 1 from pg_roles where rolname = 'anon') and has_function_privilege('anon', p.oid, 'EXECUTE'))
             or exists (
               select 1 from unnest(coalesce(p.proacl::text[], array[]::text[])) a
               where a like '=%'
             )
           ))
      + (case when exists (select 1 from pg_roles where rolname = 'anon')
               and has_schema_privilege('anon', 'public', 'USAGE') then 1 else 0 end)
    ) = 0 then 'PASS' else 'FAIL' end,
    (
      'table_grants=' || (select count(*) from table_acls where grantee in ('PUBLIC', 'anon'))
      || ', seq_grants=' || (select count(*) from seq_acls where grantee in ('PUBLIC', 'anon'))
      || ', fn_grants=' || (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public'
                              and (
                                (exists (select 1 from pg_roles where rolname = 'anon') and has_function_privilege('anon', p.oid, 'EXECUTE'))
                                or exists (select 1 from unnest(coalesce(p.proacl::text[], array[]::text[])) a where a like '=%')
                              ))
      || ', anon_schema_usage=' || (case when exists (select 1 from pg_roles where rolname = 'anon') and has_schema_privilege('anon', 'public', 'USAGE') then 'true' else 'false' end)
    ),
    'All zero (table=0, seq=0, fn=0, anon_schema_usage=false)'

  union all

  -- 05. Exact public.audit_logs columns, sequence & triggers (Migrations 005/009/010)
  select
    '05_audit_logs_schema_and_triggers',
    'Audit',
    case when (
      (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'audit_logs'
         and column_name in (
           'branch_id','chain_seq','prev_hash','entry_hash','request_id',
           'ip_hash','user_agent','outcome'
         )) = 8
      and to_regclass('public.audit_logs_chain_seq') is not null
      and (select count(*) from pg_trigger t
           where t.tgrelid = 'public.audit_logs'::regclass and not t.tgisinternal
             and t.tgname in ('trg_audit_logs_hash_chain','trg_audit_logs_append_only','trg_audit_logs_no_truncate')) = 3
    ) then 'PASS' else 'FAIL' end,
    (
      'cols=' || (select count(*) from information_schema.columns
                  where table_schema = 'public' and table_name = 'audit_logs'
                    and column_name in (
                      'branch_id','chain_seq','prev_hash','entry_hash','request_id',
                      'ip_hash','user_agent','outcome'
                    ))::text || '/8'
      || ', seq=' || (to_regclass('public.audit_logs_chain_seq') is not null)::text
      || ', triggers=' || (select count(*) from pg_trigger t
                           where t.tgrelid = 'public.audit_logs'::regclass and not t.tgisinternal
                             and t.tgname in ('trg_audit_logs_hash_chain','trg_audit_logs_append_only','trg_audit_logs_no_truncate'))::text || '/3'
    ),
    'cols=8/8, seq=true, triggers=3/3'

  union all

  -- 06. Exact public.audit_logs privileges (service_role={INSERT,SELECT}, authenticated={SELECT}, anon={}, PUBLIC={})
  select
    '06_audit_logs_exact_privileges',
    'Audit',
    case when (
      coalesce((select string_agg(privilege_type, ',' order by privilege_type)
                from table_acls
                where table_name = 'audit_logs' and grantee = 'service_role'), '') = 'INSERT,SELECT'
      and coalesce((select string_agg(privilege_type, ',' order by privilege_type)
                    from table_acls
                    where table_name = 'audit_logs' and grantee = 'authenticated'), '') = 'SELECT'
      and not exists (select 1 from table_acls
                      where table_name = 'audit_logs' and grantee in ('anon','PUBLIC'))
      and not exists (select 1 from pg_policies
                      where schemaname = 'public' and tablename = 'audit_logs' and policyname = 'audit_logs_insert_authenticated')
    ) then 'PASS' else 'FAIL' end,
    (
      'service_role={' || coalesce((select string_agg(privilege_type, ',' order by privilege_type)
                                    from table_acls
                                    where table_name = 'audit_logs' and grantee = 'service_role'), '') || '}'
      || ', authenticated={' || coalesce((select string_agg(privilege_type, ',' order by privilege_type)
                                          from table_acls
                                          where table_name = 'audit_logs' and grantee = 'authenticated'), '') || '}'
      || ', anon={' || coalesce((select string_agg(privilege_type, ',' order by privilege_type)
                                 from table_acls
                                 where table_name = 'audit_logs' and grantee = 'anon'), '') || '}'
    ),
    'service_role={INSERT,SELECT}, authenticated={SELECT}, anon={}, PUBLIC={}'

  union all

  -- 07. Critical backend grants & append-only table protections for service_role
  select
    '07_service_role_profiles_and_append_only',
    'Privileges',
    case when (
      has_table_privilege('service_role', 'public.user_profiles', 'SELECT')
      and has_table_privilege('service_role', 'public.user_session_revocations', 'SELECT')
      and has_table_privilege('service_role', 'public.user_session_revocations', 'INSERT')
      and not exists (
        select 1 from table_acls ta
        join append_only_tables a on a.tbl = ta.table_name
        where ta.grantee in ('service_role', 'authenticated')
          and ta.privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
      )
    ) then 'PASS' else 'FAIL' end,
    (
      'user_profiles_select=' || has_table_privilege('service_role', 'public.user_profiles', 'SELECT')::text
      || ', append_only_violations=' || (
        select count(*) from table_acls ta
        join append_only_tables a on a.tbl = ta.table_name
        where ta.grantee in ('service_role', 'authenticated')
          and ta.privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
      )::text
    ),
    'user_profiles_select=true, append_only_violations=0'

  union all

  -- 08. Zero TRUNCATE privilege on any of the 42 tables for non-owner roles
  select
    '08_zero_truncate_privileges',
    'Privileges',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    count(*)::text || ' TRUNCATE grants found',
    '0 TRUNCATE grants'
  from table_acls ta
  join expected_tables e on e.tbl = ta.table_name
  where ta.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
    and ta.privilege_type = 'TRUNCATE'

  union all

  -- 09. Every SECURITY DEFINER function in public pins search_path
  select
    '09_security_definer_search_path',
    'Functions',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    count(*)::text || ' SECURITY DEFINER functions missing search_path',
    '0 missing search_path'
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef = true
    and not exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) cfg
      where cfg like 'search_path=%'
    )

  union all

  -- 10. Strict function EXECUTE allowlist for authenticated & service_role
  select
    '10_function_execute_allowlist',
    'Functions',
    case when (
      (select count(*) from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and has_function_privilege('authenticated', p.oid, 'EXECUTE')
         and p.proname not in (select fn from auth_allowed_fns))
      + (select count(*) from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and has_function_privilege('service_role', p.oid, 'EXECUTE')
           and p.proname not in (select fn from svc_allowed_fns))
    ) = 0 then 'PASS' else 'FAIL' end,
    (
      'auth_unallowlisted=' || (
        select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and has_function_privilege('authenticated', p.oid, 'EXECUTE')
          and p.proname not in (select fn from auth_allowed_fns)
      )::text
      || ', svc_unallowlisted=' || (
        select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and has_function_privilege('service_role', p.oid, 'EXECUTE')
          and p.proname not in (select fn from svc_allowed_fns)
      )::text
    ),
    'auth_unallowlisted=0, svc_unallowlisted=0'

  union all

  -- 11. Hardened WITH CHECK and branch-isolation policies (Migration 007)
  select
    '11_hardened_rls_policies',
    'RLS',
    case when (
      exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'patient_medical_documents'
          and policyname = 'patient_med_docs_update_owner'
          and with_check like '%is_own_patient_record%'
          and with_check like '%has_branch_access%'
      )
      and exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'staff'
          and policyname = 'staff_write_hospital_admin'
          and qual like '%has_branch_access%'
      )
      and exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'pharmacy_stores'
          and policyname = 'pharmacy_stores_select_scoped'
          and qual like '%is_approved_hospital_patient%'
      )
      and exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'user_branch_memberships'
          and policyname = 'user_branch_memberships_manage_admin'
          and qual like '%has_branch_access%'
      )
      and exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'patient_hospital_registrations'
          and policyname = 'patient_registrations_update_admin'
          and qual like '%has_branch_access%'
      )
      and exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'notifications'
          and policyname = 'notifications_select_scoped'
          and qual like '%has_hospital_wide_role%'
      )
    ) then 'PASS' else 'FAIL' end,
    'Checked 6 hardened tenant/branch policies',
    'All 6 hardened policies active'

  union all

  -- 12. Key composite tenant FKs & status CHECK constraints
  select
    '12_composite_fks_and_checks',
    'Integrity',
    case when count(*) = 9 then 'PASS' else 'FAIL' end,
    count(*)::text || '/9 key constraints present',
    '9/9 key constraints present'
  from pg_constraint
  where connamespace = 'public'::regnamespace
    and conname in (
      'fk_patient_med_docs_hospital_branch',
      'fk_doc_access_req_doctor_tenant',
      'fk_hospital_memberships_hospital_branch',
      'chk_patient_hosp_reg_status',
      'chk_patient_hosp_reg_active_requires_approved',
      'chk_hospital_memberships_status',
      'chk_hospital_memberships_active_requires_approved',
      'chk_hospitals_logo_storage_bucket',
      'chk_patients_avatar_storage_bucket'
    )

  union all

  -- 13. Migration 009 encryption, soft-delete & retention schema
  select
    '13_encryption_and_retention',
    'Governance',
    case when count(*) = 9 then 'PASS' else 'FAIL' end,
    count(*)::text || '/9 encryption/retention columns present',
    '9/9 encryption/retention columns present'
  from information_schema.columns
  where table_schema = 'public'
    and (table_name, column_name) in (
      ('patients','phone_encrypted'), ('visits','notes_encrypted'), ('patient_medical_documents','notes_encrypted'),
      ('hospitals','deleted_at'), ('hospitals','retention_until'),
      ('patients','deleted_at'), ('patients','retention_until'),
      ('patient_medical_documents','deleted_at'), ('patient_medical_documents','retention_until')
    )

  union all

  -- 14. Audit log hash-chain integrity
  --     Historical pre-009 rows remain strictly immutable (chain_seq IS NULL, entry_hash IS NULL);
  --     all post-009 rows must have complete chain metadata and pass verify_audit_log_chain(500).
  select
    '14_audit_hash_chain_integrity',
    'Audit',
    case when (
      (select count(*) from public.audit_logs
       where (chain_seq is null) <> (entry_hash is null)
          or (chain_seq is not null and prev_hash is null)) = 0
      and coalesce((select chain_valid from public.verify_audit_log_chain(500)), true) = true
    ) then 'PASS' else 'FAIL' end,
    (
      'partial_rows=' || (select count(*) from public.audit_logs
                          where (chain_seq is null) <> (entry_hash is null)
                             or (chain_seq is not null and prev_hash is null))::text
      || ', legacy_pre009=' || (select count(*) from public.audit_logs where chain_seq is null and entry_hash is null)::text
      || ', hashed_checked=' || coalesce((select checked_rows::text from public.verify_audit_log_chain(500)), '0')
      || ', chain_valid=' || coalesce((select chain_valid::text from public.verify_audit_log_chain(500)), 'true')
      || ', broken_id=' || coalesce((select broken_id::text from public.verify_audit_log_chain(500)), 'none')
    ),
    'partial_rows=0, chain_valid=true, broken_id=none'

  union all

  -- 15. Default privileges (zero wildcard auto-grants in public schema)
  select
    '15_default_privileges_locked',
    'Privileges',
    case when not exists (
      select 1
      from pg_default_acl d
      join pg_namespace n on n.oid = d.defaclnamespace
      cross join lateral unnest(d.defaclacl::text[]) acl_item
      where n.nspname = 'public'
        and (
          acl_item like 'anon=%'
          or acl_item like '=%'
          or acl_item like 'authenticated=%'
          or acl_item like 'service_role=%'
        )
    ) then 'PASS' else 'FAIL' end,
    (
      select count(*)::text || ' active public default ACL grant entries for app roles'
      from pg_default_acl d
      join pg_namespace n on n.oid = d.defaclnamespace
      cross join lateral unnest(d.defaclacl::text[]) acl_item
      where n.nspname = 'public'
        and (
          acl_item like 'anon=%'
          or acl_item like '=%'
          or acl_item like 'authenticated=%'
          or acl_item like 'service_role=%'
        )
    ),
    '0 wildcard default ACL grant entries for anon/PUBLIC/authenticated/service_role'

  union all

  -- 16. Private Storage Buckets & storage.objects restrictive policies
  select
    '16_private_storage_buckets',
    'Storage',
    case
      when not exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets')
        then 'WARN'
      when (select count(*) from storage.buckets
            where id in ('hospital-verification-docs','private-medical-records','private-prescriptions','hospital-assets','patient-avatars')
              and public = false) < 5
        then 'FAIL'
      when (select count(*) from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and policyname in ('mediflow_private_buckets_deny_anon','mediflow_private_buckets_deny_direct_client')) < 2
        then 'WARN'
      else 'PASS'
    end,
    case
      when not exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets')
        then 'storage schema not present (standalone Postgres)'
      else
        'private_buckets=' || (select count(*) from storage.buckets
                               where id in ('hospital-verification-docs','private-medical-records','private-prescriptions','hospital-assets','patient-avatars')
                                 and public = false)::text || '/5'
        || ', restrictive_policies=' || (select count(*) from pg_policies
                                        where schemaname = 'storage' and tablename = 'objects'
                                          and policyname in ('mediflow_private_buckets_deny_anon','mediflow_private_buckets_deny_direct_client'))::text || '/2'
    end,
    'private_buckets=5/5, restrictive_policies=2/2 (or Dashboard-confirmed default-deny)'

  union all

  -- 17. Realtime publication tables (Migration 004)
  select
    '17_realtime_publication',
    'Realtime',
    case
      when not exists (select 1 from pg_publication where pubname = 'supabase_realtime')
        then 'WARN'
      when exists (select 1 from pg_publication where pubname = 'supabase_realtime' and puballtables = true)
        then 'PASS'
      when (select count(*) from pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public'
              and tablename in (
                'appointments','queue_sessions','queue_entries','notifications',
                'pharmacy_orders','document_access_requests','document_access_sessions','hospital_promotions'
              )) = 8
        then 'PASS'
      else 'FAIL'
    end,
    case
      when not exists (select 1 from pg_publication where pubname = 'supabase_realtime')
        then 'supabase_realtime publication not present (standalone Postgres)'
      when exists (select 1 from pg_publication where pubname = 'supabase_realtime' and puballtables = true)
        then 'puballtables=true'
      else
        (select count(*) from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public'
           and tablename in (
             'appointments','queue_sessions','queue_entries','notifications',
             'pharmacy_orders','document_access_requests','document_access_sessions','hospital_promotions'
           ))::text || '/8 tables in supabase_realtime'
    end,
    '8/8 tables in supabase_realtime (or puballtables=true)'
)
select check_id, category, status, observed, expected
from checks
order by check_id;
