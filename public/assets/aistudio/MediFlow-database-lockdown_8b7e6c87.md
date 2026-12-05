# MediFlow AI: Database lockdown (copy and paste)

**Where to run:** Supabase Dashboard -> SQL Editor. Run **Part 1 first, then Part 2**. Both are safe to run more than once. Take a Supabase backup first.

**What Part 1 does:** removes every table, sequence and function privilege from the anonymous (`anon`) and `PUBLIC` roles, and stops new objects from inheriting them. Signed-in users (`authenticated`) and your server (`service_role`) keep working exactly as before. Even if a Row Level Security policy is ever missed, an anonymous visitor can no longer touch your data.

**Also add the file to your repo** as `supabase/migrations/007_mediflow_anon_lockdown.sql` (and Part 2 as `supabase/scripts/security_audit.sql`).

## Part 1: Migration 007 (run this)

```sql
-- 007: Lock out the anonymous/PUBLIC roles from every application object (defence in depth).
-- Supabase grants broad default privileges to `anon` on objects in `public`. RLS already blocks
-- those rows, but a single missing policy would expose data. This migration removes the grants.
-- Behaviour-preserving for the app: the API uses `service_role` (server) and `authenticated`
-- (signed-in users / realtime bridge token). Idempotent: safe to run more than once.
--
-- NOTE: FORCE ROW LEVEL SECURITY is intentionally NOT used. On Supabase the table owner
-- (`postgres`) has BYPASSRLS, so FORCE is a no-op there, and on other hosts it could break the
-- SECURITY DEFINER functions defined in 004/005/006.

do $$
declare
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
  -- 1. Tables, views and sequences: nothing for anon / PUBLIC.
  revoke all on all tables in schema public from public;
  revoke all on all sequences in schema public from public;
  revoke all on all functions in schema public from public;
  if has_anon then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
    revoke all on all functions in schema public from anon;
    revoke usage on schema public from anon;
  end if;

  -- 2. Functions: PUBLIC used to be the source of EXECUTE for signed-in users. Restore it
  --    explicitly for `authenticated` and `service_role` so existing RPC calls keep working.
  if has_auth then
    grant usage on schema public to authenticated;
    grant execute on all functions in schema public to authenticated;
  end if;
  if has_service then
    grant execute on all functions in schema public to service_role;
  end if;

  -- 3. Future objects created by this role must not be reachable by anon either.
  if has_anon then
    alter default privileges in schema public revoke all on tables from anon;
    alter default privileges in schema public revoke all on sequences from anon;
    alter default privileges in schema public revoke all on functions from anon;
  end if;
  alter default privileges in schema public revoke all on functions from public;
end
$$;
```

## Part 2: Security audit (run after Part 1; read-only)

Queries 1, 2, 3, 5, 6 and 7 should each return **zero rows**. Query 4 is informational and is expected to list rows. Send me anything that returns rows.

```sql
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

-- 4. INFORMATIONAL: policies with no TO clause apply to PUBLIC (incl. anon). After migration 007 anon has no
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
```

## Notes
- I tested Part 1 on a PostgreSQL test database with your real migrations 001 to 006 loaded: all 42 tables have RLS, anonymous access is blocked ("permission denied"), and signed-in access is unchanged. I could not test against your live Supabase project.
- `FORCE ROW LEVEL SECURITY` is deliberately not used. On Supabase the table owner bypasses RLS anyway, and on other hosts it could break your `SECURITY DEFINER` functions.
- If something breaks after running Part 1, tell me the exact error and I will write a targeted fix.
