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

begin;

do $$
declare
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');
  rec record;
begin
  -- 1. Schema, tables, views, sequences, and functions: revoke ALL from PUBLIC and anon first.
  --    Revoking USAGE on schema public from PUBLIC ensures `anon` cannot inherit schema USAGE.
  revoke all on all tables in schema public from public;
  revoke all on all sequences in schema public from public;
  revoke all on all functions in schema public from public;
  revoke usage, create on schema public from public;
  if has_anon then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
    revoke all on all functions in schema public from anon;
    revoke usage, create on schema public from anon;
  end if;

  -- 2. Functions: revoke ALL from authenticated and service_role BEFORE applying an
  --    explicit allowlist (never use wildcard GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public).
  if has_auth then
    revoke create on schema public from authenticated;
    grant usage on schema public to authenticated;
    revoke all on all functions in schema public from authenticated;
  end if;
  if has_service then
    revoke create on schema public from service_role;
    grant usage on schema public to service_role;
    revoke all on all functions in schema public from service_role;
    grant select, insert on table public.audit_logs to service_role;
    revoke update, delete, truncate on table public.audit_logs from service_role;
  end if;

  -- 2b. Grant EXECUTE ONLY on the approved MediFlow function allowlist
  for rec in
    select
      p.oid::regprocedure as fn_sig,
      p.proname as fn_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        -- RLS helpers callable by authenticated + service_role
        'current_firebase_uid',
        'is_platform_super_admin',
        'is_active_user',
        'is_active_hospital_member',
        'is_approved_hospital_member',
        'is_operational_hospital',
        'has_hospital_role',
        'has_hospital_wide_role',
        'has_branch_access',
        'has_any_branch_access',
        'is_own_patient_record',
        'is_own_doctor_record',
        'is_approved_hospital_patient',
        'is_approved_patient_for_hospital',
        'can_access_assigned_patient',
        'has_active_document_session',
        'can_manage_pharmacy_branch',
        'can_patient_log_document_audit_event',
        -- Server-only RPCs & trigger functions (service_role ONLY)
        'set_updated_at',
        'generate_mediflow_hospital_id',
        'rpc_queue_enqueue',
        'rpc_queue_call_next',
        'rpc_pharmacy_adjust_inventory',
        'prevent_audit_log_mutation'
      ])
  loop
    if has_service then
      execute format('grant execute on function %s to service_role', rec.fn_sig);
    end if;
    if has_auth and not (rec.fn_name = any (array[
      'set_updated_at',
      'generate_mediflow_hospital_id',
      'rpc_queue_enqueue',
      'rpc_queue_call_next',
      'rpc_pharmacy_adjust_inventory',
      'prevent_audit_log_mutation'
    ])) then
      execute format('grant execute on function %s to authenticated', rec.fn_sig);
    end if;
  end loop;

  -- 3. Default privileges: future objects must NEVER auto-grant to anon, PUBLIC,
  --    authenticated, or service_role without explicit migration grants.
  if has_anon then
    alter default privileges in schema public revoke all on tables from anon;
    alter default privileges in schema public revoke all on sequences from anon;
    alter default privileges in schema public revoke all on functions from anon;
  end if;
  if has_auth then
    alter default privileges in schema public revoke all on tables from authenticated;
    alter default privileges in schema public revoke all on sequences from authenticated;
    alter default privileges in schema public revoke all on functions from authenticated;
  end if;
  if has_service then
    alter default privileges in schema public revoke all on tables from service_role;
    alter default privileges in schema public revoke all on sequences from service_role;
    alter default privileges in schema public revoke all on functions from service_role;
  end if;
  alter default privileges in schema public revoke all on tables from public;
  alter default privileges in schema public revoke all on sequences from public;
  alter default privileges in schema public revoke all on functions from public;
end
$$;

commit;
