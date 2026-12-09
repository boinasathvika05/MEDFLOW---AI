-- =============================================================================
-- MediFlow AI — Migration 015: Hospital billing profile + invoice seller snapshot
-- Additive + idempotent. The profile holds the optional tax number (GSTIN) and an
-- invoice footer. Each invoice stores an immutable snapshot of the seller details
-- at issue time, so later profile edits never alter already-issued invoices.
-- =============================================================================
begin;

create table if not exists public.hospital_billing_profiles (
  hospital_id uuid primary key references public.hospitals(id) on delete cascade,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  invoice_footer text check (invoice_footer is null or char_length(invoice_footer) <= 300),
  updated_by_uid text,
  updated_at timestamptz not null default now()
);

alter table public.invoices add column if not exists seller_snapshot jsonb;

alter table public.hospital_billing_profiles enable row level security;
drop policy if exists billing_profile_select_scoped on public.hospital_billing_profiles;
create policy billing_profile_select_scoped on public.hospital_billing_profiles
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.is_active_hospital_member(hospital_id)
  );

do $$
begin
  revoke all on table public.hospital_billing_profiles from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.hospital_billing_profiles from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.hospital_billing_profiles from service_role;
    grant select, insert, update on table public.hospital_billing_profiles to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.hospital_billing_profiles from authenticated;
    grant select on table public.hospital_billing_profiles to authenticated;
  end if;
end $$;

commit;
