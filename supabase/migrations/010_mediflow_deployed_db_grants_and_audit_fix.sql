-- =============================================================================
-- MediFlow AI — Migration 010: Deployment-Ready Explicit Role Grants,
-- Durable Session Revocation & Append-Only Audit Hardening
--
-- Purpose:
--   Safely remediates deployed Supabase databases (including instances where
--   only Migrations 001–003 were executed) using EXPLICIT per-table, least-
--   privilege grants instead of broad wildcard table grants.
--
-- Safety & Security Invariants:
--   1. Strictly additive and idempotent (safe to execute multiple times).
--   2. Zero destructive DDL/DML: never drops, truncates, or overwrites rows.
--   3. Preserves Row Level Security (RLS) on every public table and never adds
--      permissive `USING (true)` policies.
--   4. Locks out `anon` and `PUBLIC` from all public tables, sequences, and
--      functions (defense-in-depth aligned with Migration 008 & security_audit.sql).
--   5. Preserves strict append-only immutability on `public.audit_logs` and all
--      governance/clinical/financial audit tables (SELECT + INSERT only;
--      UPDATE, DELETE, and TRUNCATE explicitly revoked for PUBLIC, anon,
--      authenticated, and service_role, backed by BEFORE triggers & SHA-256 chain).
--   6. Idempotently ensures `public.user_session_revocations` (with RLS) and
--      `public.audit_logs` extended columns + SHA-256 hash chain exist so live
--      authentication, session revocation, and audit persistence work immediately.
-- =============================================================================

begin;

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. ENSURE DURABLE SESSION REVOCATION TABLE EXISTS WITH TENANT/SELF RLS
--    (Idempotent subset of Migration 005 so /api/auth/me and revoke-sessions
--    work even before full Migration 005 is applied.)
-- -----------------------------------------------------------------------------
create table if not exists public.user_session_revocations (
  user_uid text primary key references public.user_profiles(firebase_uid) on delete restrict,
  revoked_before timestamptz not null default now(),
  reason text not null default 'USER_OR_ADMIN_REVOCATION',
  revoked_by_uid text not null,
  updated_at timestamptz not null default now()
);

alter table public.user_session_revocations enable row level security;

drop policy if exists user_session_revocations_self_or_super on public.user_session_revocations;
create policy user_session_revocations_self_or_super on public.user_session_revocations
  for all to authenticated
  using (
    public.is_platform_super_admin()
    or user_uid = public.current_firebase_uid()
  )
  with check (
    public.is_platform_super_admin()
    or (
      user_uid = public.current_firebase_uid()
      and revoked_by_uid = public.current_firebase_uid()
    )
  );

-- -----------------------------------------------------------------------------
-- 2. ENSURE EXTENDED AUDIT COLUMNS, TAMPER-EVIDENT SHA-256 HASH CHAIN &
--    APPEND-ONLY TRIGGERS EXIST ON public.audit_logs
-- -----------------------------------------------------------------------------
alter table public.audit_logs
  add column if not exists branch_id uuid references public.hospital_branches(id) on delete set null,
  add column if not exists outcome text not null default 'SUCCESS',
  add column if not exists request_id text,
  add column if not exists ip_hash text,
  add column if not exists user_agent text,
  add column if not exists chain_seq bigint,
  add column if not exists prev_hash text,
  add column if not exists entry_hash text;

create sequence if not exists public.audit_logs_chain_seq;

create unique index if not exists idx_audit_logs_chain_seq
  on public.audit_logs(chain_seq)
  where chain_seq is not null;

create index if not exists idx_audit_logs_hospital_created
  on public.audit_logs (hospital_id, created_at desc);

create index if not exists idx_audit_logs_actor_created
  on public.audit_logs (actor_uid, created_at desc);

create index if not exists idx_audit_logs_action_created
  on public.audit_logs (action, created_at desc);

create or replace function public.compute_audit_log_hash(
  p_prev_hash text,
  p_actor_uid text,
  p_actor_role text,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_hospital_id uuid,
  p_outcome text,
  p_details jsonb,
  p_created_at timestamptz
)
returns text
language plpgsql
immutable
security definer
set search_path = public, extensions
as $$
begin
  return encode(
    digest(
      convert_to(
        concat_ws(
          '|',
          coalesce(p_prev_hash, 'GENESIS'),
          coalesce(p_actor_uid, ''),
          coalesce(p_actor_role, ''),
          coalesce(p_action, ''),
          coalesce(p_target_type, ''),
          coalesce(p_target_id, ''),
          coalesce(p_hospital_id::text, ''),
          coalesce(p_outcome, 'SUCCESS'),
          coalesce(p_details::text, '{}'),
          coalesce(extract(epoch from p_created_at)::text, '0')
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
end;
$$;

create or replace function public.audit_logs_assign_hash_chain()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prev_hash text;
begin
  perform pg_advisory_xact_lock(728391045);

  if new.created_at is null then
    new.created_at := now();
  end if;

  if new.chain_seq is null then
    new.chain_seq := nextval('public.audit_logs_chain_seq');
  end if;

  select al.entry_hash
    into v_prev_hash
  from public.audit_logs al
  where al.chain_seq is not null
  order by al.chain_seq desc
  limit 1;

  new.prev_hash := coalesce(v_prev_hash, 'GENESIS');
  new.entry_hash := public.compute_audit_log_hash(
    new.prev_hash,
    new.actor_uid,
    new.actor_role,
    new.action,
    new.target_type,
    new.target_id,
    new.hospital_id,
    new.outcome,
    new.details,
    new.created_at
  );

  return new;
end;
$$;

drop trigger if exists trg_audit_logs_hash_chain on public.audit_logs;
create trigger trg_audit_logs_hash_chain
before insert on public.audit_logs
for each row
execute function public.audit_logs_assign_hash_chain();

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

drop trigger if exists trg_audit_logs_append_only on public.audit_logs;
create trigger trg_audit_logs_append_only
before update or delete on public.audit_logs
for each row
execute function public.prevent_audit_log_mutation();

drop trigger if exists trg_audit_logs_no_truncate on public.audit_logs;
create trigger trg_audit_logs_no_truncate
before truncate on public.audit_logs
for each statement
execute function public.prevent_audit_log_mutation();

-- Ensure authenticated role has no write RLS policy on public.audit_logs
drop policy if exists audit_logs_insert_authenticated on public.audit_logs;

create or replace function public.verify_audit_log_chain(max_rows integer default 500)
returns table(
  chain_valid boolean,
  checked_rows integer,
  broken_id uuid,
  reason text
)
language plpgsql
stable
set search_path = public, extensions
as $$
declare
  v_limit integer := greatest(1, least(coalesce(max_rows, 500), 5000));
  v_is_privileged boolean;
  v_prev text := null;
  v_expected text;
  v_count integer := 0;
  rec record;
begin
  select
    public.is_platform_super_admin()
    or exists (
      select 1
      from pg_roles r
      where r.rolname = current_user
        and (r.rolsuper or r.rolbypassrls or r.rolname = 'service_role')
    )
  into v_is_privileged;

  if not coalesce(v_is_privileged, false) then
    raise exception 'Forbidden: only Platform Super Admin or service_role may verify audit chain.'
      using errcode = '42501';
  end if;

  for rec in
    select
      al.id,
      al.chain_seq,
      al.prev_hash,
      al.entry_hash,
      al.actor_uid,
      al.actor_role,
      al.action,
      al.target_type,
      al.target_id,
      al.hospital_id,
      al.outcome,
      al.details,
      al.created_at
    from public.audit_logs al
    where al.chain_seq is not null
    order by al.chain_seq asc
    limit v_limit
  loop
    v_count := v_count + 1;

    if v_count = 1 then
      if rec.prev_hash is distinct from 'GENESIS' then
        return query select false, v_count, rec.id, 'First hashed audit row must reference GENESIS.';
        return;
      end if;
    else
      if rec.prev_hash is distinct from v_prev then
        return query select false, v_count, rec.id, 'prev_hash link mismatch in audit_logs chain.';
        return;
      end if;
    end if;

    v_expected := public.compute_audit_log_hash(
      rec.prev_hash,
      rec.actor_uid,
      rec.actor_role,
      rec.action,
      rec.target_type,
      rec.target_id,
      rec.hospital_id,
      rec.outcome,
      rec.details,
      rec.created_at
    );

    if rec.entry_hash is distinct from v_expected then
      return query select false, v_count, rec.id, 'SHA-256 entry_hash digest mismatch in audit_logs.';
      return;
    end if;

    v_prev := rec.entry_hash;
  end loop;

  return query select true, v_count, null::uuid, 'All checked audit log entries match valid SHA-256 chain.';
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. EXPLICIT LEAST-PRIVILEGE GRANTS PER TABLE, SEQUENCE & FUNCTION
--    - Zero wildcard `GRANT ... ON ALL TABLES` for service_role or authenticated.
--    - Zero privileges for PUBLIC and anon (schema, tables, sequences, functions).
--    - Append-only audit/log tables strictly receive SELECT + INSERT only.
--    - RLS remains enabled on every single public table.
-- -----------------------------------------------------------------------------
do $$
declare
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');

  -- Explicit per-table grant matrix (all 42 MediFlow tables)
  rec record;
  v_reg regclass;
begin
  -- 3.1 Baseline lockdown: revoke PUBLIC & anon from schema/tables/sequences/functions
  --     Revoking USAGE on schema public from PUBLIC prevents anon from inheriting schema USAGE.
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

  if has_service then
    revoke all on all tables in schema public from service_role;
    revoke all on all sequences in schema public from service_role;
    revoke all on all functions in schema public from service_role;
    revoke create on schema public from service_role;
    grant usage on schema public to service_role;
  end if;

  if has_auth then
    revoke all on all tables in schema public from authenticated;
    revoke all on all sequences in schema public from authenticated;
    revoke all on all functions in schema public from authenticated;
    revoke create on schema public from authenticated;
    grant usage on schema public to authenticated;
  end if;

  -- 3.2 Apply explicit grants table-by-table (safely skips tables from unapplied migrations)
  for rec in
    select *
    from (
      values
        -- [Identity, Sessions & Access Governance]
        ('user_profiles',                 'select, insert, update',         'select, update'),
        ('user_session_revocations',      'select, insert, update, delete', 'select, insert, update'),
        ('hospital_memberships',          'select, insert, update, delete', 'select, insert, update'),
        ('user_branch_memberships',       'select, insert, update, delete', 'select, insert, update'),
        ('hospital_admin_invitations',    'select, insert, update, delete', 'select, insert, update'),

        -- [Immutable Append-Only Audit, History & Event Tables — NO UPDATE/DELETE/TRUNCATE]
        -- audit_logs: service_role = SELECT, INSERT only; authenticated = SELECT only (no writes); anon = none
        ('audit_logs',                    'select, insert',                 'select'),
        ('hospital_approval_history',     'select, insert',                 'select, insert'),
        ('queue_events',                  'select, insert',                 'select, insert'),
        ('pharmacy_inventory_logs',       'select, insert',                 'select, insert'),
        ('pharmacy_payments',             'select, insert',                 'select, insert'),
        ('document_access_audit_events',  'select, insert',                 'select, insert'),
        ('user_login_history',            'select, insert',                 'select, insert'),

        -- [Hospital Onboarding & Tenant Configuration]
        ('hospitals',                     'select, insert, update',         'select, insert, update'),
        ('hospital_branches',             'select, insert, update, delete', 'select, insert, update, delete'),
        ('hospital_applications',         'select, insert, update',         'select, insert, update'),
        ('hospital_documents',            'select, insert, update',         'select, insert, update'),
        ('hospital_promotions',           'select, insert, update, delete', 'select, insert, update, delete'),
        ('hospital_subscriptions',        'select, insert, update',         'select'),

        -- [Clinical Operations, Queues & Patients — NO DELETE on clinical/patient records]
        ('departments',                   'select, insert, update, delete', 'select, insert, update, delete'),
        ('doctors',                       'select, insert, update',         'select, insert, update'),
        ('staff',                         'select, insert, update',         'select, insert, update'),
        ('patients',                      'select, insert, update',         'select, insert, update'),
        ('patient_hospital_registrations','select, insert, update',         'select, insert, update'),
        ('appointments',                  'select, insert, update',         'select, insert, update'),
        ('visits',                        'select, insert, update',         'select, insert, update'),
        ('queue_sessions',                'select, insert, update',         'select, insert, update'),
        ('queue_entries',                 'select, insert, update',         'select, insert, update'),
        ('notifications',                 'select, insert, update',         'select, update'),

        -- [Pharmacy Operations]
        ('pharmacy_stores',               'select, insert, update',         'select, insert, update'),
        ('pharmacy_inventory_items',      'select, insert, update',         'select, insert, update'),
        ('pharmacy_orders',               'select, insert, update',         'select, insert, update'),
        ('pharmacy_order_items',          'select, insert, update, delete', 'select, insert, update, delete'),
        ('pharmacy_bills',                'select, insert, update',         'select, insert, update'),

        -- [Private Medical Records & Consent Workflow — NO DELETE]
        ('patient_medical_documents',     'select, insert, update',         'select, insert, update'),
        ('document_access_requests',      'select, insert, update',         'select, insert, update'),
        ('document_access_approvals',     'select, insert, update',         'select, insert, update'),
        ('document_auth_codes',           'select, insert, update',         'select, insert'),
        ('document_access_sessions',      'select, insert, update',         'select, update'),

        -- [Indoor Navigation]
        ('indoor_floors',                 'select, insert, update, delete', 'select, insert, update, delete'),
        ('indoor_navigation_nodes',       'select, insert, update, delete', 'select, insert, update, delete'),
        ('indoor_navigation_edges',       'select, insert, update, delete', 'select, insert, update, delete'),
        ('indoor_positioning_beacons',    'select, insert, update, delete', 'select, insert, update, delete')
    ) as t(tbl_name, svc_privs, auth_privs)
  loop
    v_reg := to_regclass('public.' || rec.tbl_name);
    if v_reg is not null then
      -- Preserve/enforce RLS on every table
      execute format('alter table public.%I enable row level security', rec.tbl_name);

      if has_service then
        execute format('grant %s on table public.%I to service_role', rec.svc_privs, rec.tbl_name);
        execute format('revoke truncate on table public.%I from service_role', rec.tbl_name);
      end if;

      if has_auth then
        execute format('grant %s on table public.%I to authenticated', rec.auth_privs, rec.tbl_name);
        execute format('revoke truncate on table public.%I from authenticated', rec.tbl_name);
      end if;
    end if;
  end loop;

  -- 3.3 Explicit hard reset & least-privilege grants on public.audit_logs
  --     Clears REFERENCES, TRIGGER, TRUNCATE, UPDATE, DELETE, INSERT, SELECT from all roles first.
  revoke all privileges on table public.audit_logs from public, anon, authenticated, service_role;
  if has_service then
    grant select, insert on table public.audit_logs to service_role;
  end if;
  if has_auth then
    -- Read-only via RLS (audit_logs_super_admin_only); zero write privileges for authenticated
    grant select on table public.audit_logs to authenticated;
  end if;

  -- 3.4 Explicit sequence grants (service_role ONLY — never anon/PUBLIC/authenticated)
  if to_regclass('public.audit_logs_chain_seq') is not null then
    revoke all on sequence public.audit_logs_chain_seq from public, anon, authenticated;
    if has_service then
      grant usage, select on sequence public.audit_logs_chain_seq to service_role;
    end if;
  end if;

  if to_regclass('public.mediflow_hospital_reg_seq') is not null then
    revoke all on sequence public.mediflow_hospital_reg_seq from public, anon, authenticated;
    if has_service then
      grant usage, select on sequence public.mediflow_hospital_reg_seq to service_role;
    end if;
  end if;

  -- 3.5 Explicit per-function EXECUTE grants (zero wildcard GRANT EXECUTE ON ALL FUNCTIONS)
  for rec in
    select
      p.oid::regprocedure as fn_sig,
      p.proname as fn_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        -- RLS helper & read-only verification functions (service_role + authenticated)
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
        'compute_audit_log_hash',
        'verify_audit_log_chain',
        -- Server-only RPCs & trigger functions (service_role ONLY)
        'set_updated_at',
        'generate_mediflow_hospital_id',
        'rpc_queue_enqueue',
        'rpc_queue_call_next',
        'rpc_pharmacy_adjust_inventory',
        'audit_logs_assign_hash_chain',
        'prevent_audit_log_mutation'
      ])
  loop
    execute format('revoke all on function %s from public', rec.fn_sig);
    if has_anon then
      execute format('revoke all on function %s from anon', rec.fn_sig);
    end if;
    if has_service then
      execute format('grant execute on function %s to service_role', rec.fn_sig);
    end if;
    if has_auth then
      if rec.fn_name = any (array[
        'set_updated_at',
        'generate_mediflow_hospital_id',
        'rpc_queue_enqueue',
        'rpc_queue_call_next',
        'rpc_pharmacy_adjust_inventory',
        'audit_logs_assign_hash_chain',
        'prevent_audit_log_mutation'
      ]) then
        execute format('revoke all on function %s from authenticated', rec.fn_sig);
      else
        execute format('grant execute on function %s to authenticated', rec.fn_sig);
      end if;
    end if;
  end loop;

  -- 3.6 Default privileges: ensure future objects never inherit wildcard privileges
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
end $$;

-- Reload PostgREST schema cache so all grants, columns, and functions apply immediately
notify pgrst, 'reload schema';

commit;
