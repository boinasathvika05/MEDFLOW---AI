-- ============================================================================
-- MediFlow AI — Post-Migration Verification & Diagnostic Script
-- Run in Supabase SQL Editor AFTER applying migrations 001, 002, 003, 004.
-- Read-only: never modifies or deletes data.
-- ============================================================================

-- 1. Verify all 34 tables exist and have Row Level Security enabled
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
order by c.relname;

-- 2. Verify single Platform Super Admin unique partial index exists
select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and indexname in (
    'idx_single_platform_super_admin',
    'idx_appointments_unique_active_slot',
    'idx_queue_entries_single_in_consultation',
    'idx_notifications_hospital_dedupe',
    'idx_pharmacy_payments_idempotency'
  )
order by indexname;

-- 3. Verify composite foreign keys preventing cross-hospital/cross-branch references
select
  tc.table_name,
  tc.constraint_name,
  string_agg(kcu.column_name, ', ' order by kcu.ordinal_position) as referencing_columns
from information_schema.table_constraints tc
join information_schema.key_column_usage kcu
  on tc.constraint_name = kcu.constraint_name
  and tc.table_schema = kcu.table_schema
where tc.table_schema = 'public'
  and tc.constraint_type = 'FOREIGN KEY'
  and tc.constraint_name like 'fk_%'
group by tc.table_name, tc.constraint_name
order by tc.table_name, tc.constraint_name;

-- 4. Verify private storage buckets are strictly non-public
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('hospital-verification-docs', 'private-medical-records');
