-- 008: Lock out the anonymous/PUBLIC roles from every application object (defence in depth).
-- Numbered 008 because 007_mediflow_rls_fk_and_schema_hardening.sql already exists in this repo.
-- Supabase grants broad default privileges to `anon` on objects in `public`. RLS already blocks
-- those rows, but a single missing policy would expose data. This migration removes the grants.
-- Behaviour-preserving for the app: the API uses `service_role` (server) and `authenticated`
-- (signed-in users / realtime bridge token). Idempotent: safe to run more than once.
--
-- NOTE: FORCE ROW LEVEL SECURITY is intentionally NOT used. On Supabase the table owner
-- (`postgres`) has BYPASSRLS, so FORCE is a no-op there, and on other hosts it could break the
-- SECURITY DEFINER functions defined in 004/005/006/007.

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
  --    explicitly for `authenticated` and `service_role` so existing RPC calls keep working,
  --    while keeping privileged service_role-only RPCs revoked from `authenticated`.
  if has_auth then
    grant usage on schema public to authenticated;
    grant execute on all functions in schema public to authenticated;
    if to_regprocedure('public.generate_mediflow_hospital_id()') is not null then
      revoke execute on function public.generate_mediflow_hospital_id() from authenticated;
    end if;
    if to_regprocedure('public.rpc_queue_enqueue(uuid,uuid,text,text,uuid,uuid,text,text,public.platform_role)') is not null then
      revoke execute on function public.rpc_queue_enqueue(uuid,uuid,text,text,uuid,uuid,text,text,public.platform_role) from authenticated;
    end if;
    if to_regprocedure('public.rpc_queue_call_next(uuid,uuid,text,public.platform_role)') is not null then
      revoke execute on function public.rpc_queue_call_next(uuid,uuid,text,public.platform_role) from authenticated;
    end if;
    if to_regprocedure('public.rpc_pharmacy_adjust_inventory(uuid,integer,text,text,uuid,text)') is not null then
      revoke execute on function public.rpc_pharmacy_adjust_inventory(uuid,integer,text,text,uuid,text) from authenticated;
    end if;
  end if;
  if has_service then
    grant usage on schema public to service_role;
    grant select, insert on table public.audit_logs to service_role;
    revoke update, delete, truncate on table public.audit_logs from service_role;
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
