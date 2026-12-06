-- =============================================================================
-- MediFlow AI — Migration 009: Tamper-Evident Audit Hash Chain, Envelope-
-- Encrypted Sensitive Columns, Soft-Delete & Retention Metadata
--
-- Strictly additive migration preserving Migrations 001–008 and all existing
-- data. Idempotent and safe to run multiple times in Supabase SQL Editor.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. TAMPER-EVIDENT HASH CHAIN ON public.audit_logs
--    Uses a serialized BEFORE INSERT trigger (never mutating existing rows)
--    so every new audit entry records `chain_seq`, `prev_hash`, and `entry_hash`
--    linking sequentially back to GENESIS.
-- -----------------------------------------------------------------------------
create sequence if not exists public.audit_logs_chain_seq;

alter table public.audit_logs
  add column if not exists chain_seq bigint,
  add column if not exists prev_hash text,
  add column if not exists entry_hash text;

create unique index if not exists idx_audit_logs_chain_seq
  on public.audit_logs(chain_seq)
  where chain_seq is not null;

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
  -- Serialize hash-chain link computation across concurrent audit writes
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

-- Verifier RPC: runs as SECURITY INVOKER so current_user is the true caller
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
-- 2. APP-LEVEL ENVELOPE ENCRYPTION COLUMNS (KEYS NEVER STORED IN POSTGRESQL)
--    Ciphertext format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64> (AES-256-GCM)
-- -----------------------------------------------------------------------------
alter table public.patients
  add column if not exists phone_encrypted text,
  add column if not exists national_id_encrypted text,
  add column if not exists encryption_key_version text;

alter table public.visits
  add column if not exists notes_encrypted text,
  add column if not exists encryption_key_version text;

alter table public.patient_medical_documents
  add column if not exists notes_encrypted text,
  add column if not exists encryption_key_version text;

-- -----------------------------------------------------------------------------
-- 3. SOFT-DELETE & RETENTION POLICY METADATA COLUMNS + INVARIANTS
-- -----------------------------------------------------------------------------
alter table public.hospitals
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.hospital_branches
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.departments
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.doctors
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.patients
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.patient_medical_documents
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

alter table public.pharmacy_inventory_items
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_uid text,
  add column if not exists retention_until timestamptz;

do $$
declare
  t text;
  cname text;
begin
  foreach t in array array[
    'hospitals',
    'hospital_branches',
    'departments',
    'doctors',
    'patients',
    'patient_medical_documents',
    'pharmacy_inventory_items'
  ] loop
    cname := format('chk_%s_retention_after_delete', t);
    if not exists (
      select 1 from pg_constraint
      where conname = cname
        and conrelid = ('public.' || t)::regclass
    ) then
      execute format(
        'alter table public.%I add constraint %I check (retention_until is null or deleted_at is null or retention_until >= deleted_at)',
        t,
        cname
      );
    end if;
  end loop;
end $$;

create index if not exists idx_hospitals_deleted_at on public.hospitals(deleted_at) where deleted_at is not null;
create index if not exists idx_patients_deleted_at on public.patients(deleted_at) where deleted_at is not null;
create index if not exists idx_patient_med_docs_deleted_at on public.patient_medical_documents(deleted_at) where deleted_at is not null;

-- -----------------------------------------------------------------------------
-- 4. RE-ASSERT ANON / PUBLIC PRIVILEGE LOCKDOWN ON NEW OBJECTS
-- -----------------------------------------------------------------------------
revoke all on sequence public.audit_logs_chain_seq from public, anon, authenticated;
revoke all on function public.compute_audit_log_hash(text, text, text, text, text, text, uuid, text, jsonb, timestamptz) from public, anon;
revoke all on function public.audit_logs_assign_hash_chain() from public, anon, authenticated;
revoke all on function public.verify_audit_log_chain(integer) from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.compute_audit_log_hash(text, text, text, text, text, text, uuid, text, jsonb, timestamptz) to authenticated;
    grant execute on function public.verify_audit_log_chain(integer) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant select, insert on table public.audit_logs to service_role;
    revoke update, delete, truncate on table public.audit_logs from public, anon, authenticated, service_role;
    grant usage, select on sequence public.audit_logs_chain_seq to service_role;
    grant execute on function public.compute_audit_log_hash(text, text, text, text, text, text, uuid, text, jsonb, timestamptz) to service_role;
    grant execute on function public.audit_logs_assign_hash_chain() to service_role;
    grant execute on function public.verify_audit_log_chain(integer) to service_role;
  end if;
end $$;

commit;
