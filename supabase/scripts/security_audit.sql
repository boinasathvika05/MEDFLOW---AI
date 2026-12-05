-- Read-only security audit. Run in the Supabase SQL editor. Queries 1-3 and 5-7 should return ZERO rows.

-- 1. Tables in public WITHOUT row level security
select c.relname as table_without_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

-- 2. Tables where anon or PUBLIC still hold privileges
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'PUBLIC');

-- 3. Policies that allow everything (using true / with check true)
select tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
  and (trim(qual) = 'true' or trim(with_check) = 'true');

-- 4. INFORMATIONAL: policies with no TO clause apply to PUBLIC (incl. anon). After migration 008 anon has no
--    table privileges, so these are moot; rows here are expected and not a failure.
select tablename, policyname, roles
from pg_policies
where schemaname = 'public' and (roles && array['anon'::name, 'public'::name]);

-- 5. SECURITY DEFINER functions without a fixed search_path
select p.proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');

-- 6. Functions executable by anon
select p.proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE');

-- 7. Storage buckets that are public
select id, public from storage.buckets where public;
