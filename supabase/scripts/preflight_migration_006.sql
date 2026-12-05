-- =============================================================================
-- MediFlow AI — Read-Only Preflight Script for Migration 006
-- Run BEFORE applying 006_mediflow_patient_registration_approval.sql.
-- Performs ZERO modifications. Reports exact registration_status counts and
-- validates row preservation / branch-hospital integrity.
-- =============================================================================

-- 1. Exact status distribution prior to Migration 006
select
  coalesce(registration_status, '<NULL>') as current_registration_status,
  count(*) as row_count,
  case
    when registration_status = 'ACTIVE' then 'APPROVED (active=true, legacy_registration_status=ACTIVE)'
    when registration_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED') then 'PRESERVED AS-IS'
    else 'REVOKED (active=false, legacy_registration_status preserved)'
  end as planned_migration_006_mapping
from public.patient_hospital_registrations
group by 1, 3
order by row_count desc, current_registration_status asc;

-- 2. Total rows check (must match post-migration total row count; zero rows deleted)
select count(*) as total_patient_hospital_registrations
from public.patient_hospital_registrations;

-- 3. Detect any unexpected/unknown registration_status values
select
  id,
  patient_id,
  hospital_id,
  registration_status,
  registered_at
from public.patient_hospital_registrations
where registration_status not in (
  'ACTIVE', 'INACTIVE', 'MERGED',
  'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED'
)
order by registered_at desc
limit 50;

-- 4. Verify primary_branch_id belongs to the same hospital_id (cross-tenant sanity check)
select count(*) as mismatched_primary_branch_rows
from public.patient_hospital_registrations phr
where phr.primary_branch_id is not null
  and not exists (
    select 1 from public.hospital_branches hb
    where hb.id = phr.primary_branch_id
      and hb.hospital_id = phr.hospital_id
  );
