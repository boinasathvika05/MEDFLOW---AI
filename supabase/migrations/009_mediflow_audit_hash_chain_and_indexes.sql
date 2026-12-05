-- 009: Tamper-evident audit log (hash chain) + two missing indexes.
--
-- Every new audit_logs row stores prev_hash (hash of the previous row) and row_hash
-- (SHA-256 over this row's content + prev_hash). Editing or deleting a past row breaks the chain,
-- which public.verify_audit_log_chain() detects. Rows written before this migration keep NULL
-- hashes (the table is append-only, so they cannot be back-filled); the chain starts at the first
-- row inserted after it. Inserts are serialised with an advisory lock so the chain has no forks.
-- Idempotent.

alter table public.audit_logs add column if not exists chain_seq bigint generated always as identity;
alter table public.audit_logs add column if not exists prev_hash text;
alter table public.audit_logs add column if not exists row_hash text;

create unique index if not exists uq_audit_logs_chain_seq on public.audit_logs (chain_seq);

create or replace function public.audit_log_row_digest(r public.audit_logs, prev text)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
  select encode(
    sha256(convert_to(
      coalesce(prev, 'GENESIS') || '|' ||
      r.id::text || '|' ||
      coalesce(r.actor_uid, '') || '|' ||
      coalesce(r.actor_email, '') || '|' ||
      r.actor_role || '|' ||
      r.action || '|' ||
      r.target_type || '|' ||
      r.target_id || '|' ||
      coalesce(r.hospital_id::text, '') || '|' ||
      r.details::text || '|' ||
      to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'UTF8')),
    'hex');
$$;

create or replace function public.audit_log_chain_before_insert()
returns trigger
language plpgsql
security definer  -- must see ALL rows (RLS would hide them from the inserting role and fork the chain)
set search_path = pg_catalog, public
as $$
declare
  last_hash text;
begin
  perform pg_advisory_xact_lock(hashtextextended('mediflow_audit_chain', 0));
  select a.row_hash into last_hash
  from public.audit_logs a
  where a.row_hash is not null
  order by a.chain_seq desc
  limit 1;
  new.prev_hash := last_hash;
  new.row_hash := public.audit_log_row_digest(new, last_hash);
  return new;
end;
$$;

drop trigger if exists trg_audit_logs_hash_chain on public.audit_logs;
create trigger trg_audit_logs_hash_chain
  before insert on public.audit_logs
  for each row execute function public.audit_log_chain_before_insert();

-- Verifies the chain. Returns one row: ok, number of hashed rows checked, first broken chain_seq.
create or replace function public.verify_audit_log_chain()
returns table (ok boolean, rows_checked bigint, first_broken_seq bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  rec public.audit_logs;
  expected_prev text := null;
  checked bigint := 0;
begin
  for rec in
    select * from public.audit_logs where row_hash is not null order by chain_seq asc
  loop
    if rec.prev_hash is distinct from expected_prev
       or rec.row_hash is distinct from public.audit_log_row_digest(rec, expected_prev) then
      return query select false, checked, rec.chain_seq;
      return;
    end if;
    expected_prev := rec.row_hash;
    checked := checked + 1;
  end loop;
  return query select true, checked, null::bigint;
end;
$$;

revoke all on function public.verify_audit_log_chain() from public;
revoke all on function public.audit_log_row_digest(public.audit_logs, text) from public;
revoke all on function public.audit_log_chain_before_insert() from public;
-- Supabase's default privileges grant EXECUTE on new functions to anon/authenticated/service_role,
-- so revoke from those roles explicitly; only the server (service_role) may verify the chain.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.verify_audit_log_chain() from anon;
    revoke all on function public.audit_log_row_digest(public.audit_logs, text) from anon;
    revoke all on function public.audit_log_chain_before_insert() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.verify_audit_log_chain() from authenticated;
    revoke all on function public.audit_log_row_digest(public.audit_logs, text) from authenticated;
    revoke all on function public.audit_log_chain_before_insert() from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.verify_audit_log_chain() to service_role;
  end if;
end
$$;

-- Indexes justified by real queries:
--  * GET /api/notifications for doctors filters on doctor_id and sorts by created_at desc
--    (only patient_id and hospital/branch/role had indexes).
--  * GET /api/platform/audit-logs (super admin) sorts the whole table by created_at desc.
create index if not exists idx_notifications_doctor_created
  on public.notifications (doctor_id, created_at desc)
  where doctor_id is not null;
create index if not exists idx_audit_logs_created_desc
  on public.audit_logs (created_at desc);
