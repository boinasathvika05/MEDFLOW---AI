-- =============================================================================
-- MediFlow AI — Migration 005: Enterprise Security, Multi-Hospital/Branch RBAC,
-- Immutable Audit Hardening, Control Center Subscriptions & Indoor Navigation
-- =============================================================================
-- STRICTLY ADDITIVE & IDEMPOTENT:
--   * Never drops or truncates existing tables.
--   * Preserves all 34 existing tables, columns, rows, and 5 Storage buckets.
--   * Extends hospital_memberships with explicit lifecycle states and branch scope.
--   * Adds user_branch_memberships for granular multi-hospital, multi-branch roles.
--   * Adds user_login_history and user_session_revocations for Identity Security.
--   * Hardens audit_logs with append-only trigger (blocks UPDATE & DELETE).
--   * Adds hospital_subscriptions for Platform Control Center billing governance.
--   * Adds indoor_floors, indoor_navigation_nodes, indoor_navigation_edges, and
--     indoor_positioning_beacons for MediFlow Indoor Navigation (Module 6).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Ensure composite uniqueness on hospital_branches(hospital_id, id)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'uq_hospital_branches_hospital_id_id'
      and conrelid = 'public.hospital_branches'::regclass
  ) then
    alter table public.hospital_branches
      add constraint uq_hospital_branches_hospital_id_id unique (hospital_id, id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Extend hospital_memberships for Module 2 & Module 10
-- ---------------------------------------------------------------------------
alter table public.hospital_memberships
  add column if not exists membership_status text not null default 'APPROVED';

alter table public.hospital_memberships
  add column if not exists all_branches_access boolean not null default false;

alter table public.hospital_memberships
  add column if not exists permissions jsonb not null default '{}'::jsonb;

alter table public.hospital_memberships
  add column if not exists approved_by_uid text;

alter table public.hospital_memberships
  add column if not exists approved_at timestamptz;

alter table public.hospital_memberships
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_hospital_memberships_status'
      and conrelid = 'public.hospital_memberships'::regclass
  ) then
    alter table public.hospital_memberships
      add constraint chk_hospital_memberships_status
      check (membership_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED'));
  end if;
end $$;

-- Backfill existing revoked/inactive rows deterministically without losing data
update public.hospital_memberships
set membership_status = case
  when revoked_at is not null then 'REVOKED'
  when active = false then 'SUSPENDED'
  else 'APPROVED'
end
where membership_status = 'APPROVED'
  and (revoked_at is not null or active = false);

-- Existing hospital_admin memberships without a specific branch retain hospital-wide access
update public.hospital_memberships
set all_branches_access = true
where role = 'hospital_admin'
  and branch_id is null
  and all_branches_access = false;

create index if not exists idx_hospital_memberships_uid_status
  on public.hospital_memberships (user_uid, membership_status, active);

create index if not exists idx_hospital_memberships_hospital_status
  on public.hospital_memberships (hospital_id, membership_status, active);

-- ---------------------------------------------------------------------------
-- 3. Granular Multi-Hospital, Multi-Branch Memberships (Module 10)
-- ---------------------------------------------------------------------------
create table if not exists public.user_branch_memberships (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.user_profiles(firebase_uid) on delete restrict,
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  role text not null check (role in ('hospital_admin', 'doctor', 'receptionist', 'pharmacist')),
  membership_status text not null default 'PENDING'
    check (membership_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED')),
  permissions jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  approved_by_uid text,
  approved_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_user_branch_memberships_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint uq_user_branch_memberships_user_hospital_branch
    unique (user_uid, hospital_id, branch_id)
);

create index if not exists idx_user_branch_memberships_uid
  on public.user_branch_memberships (user_uid, membership_status, active);

create index if not exists idx_user_branch_memberships_hospital_branch
  on public.user_branch_memberships (hospital_id, branch_id, membership_status);

-- ---------------------------------------------------------------------------
-- 4. Authentication Security: Login History & Server-Side Session Revocation
-- ---------------------------------------------------------------------------
create table if not exists public.user_login_history (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.user_profiles(firebase_uid) on delete restrict,
  email text,
  auth_provider text not null default 'firebase',
  surface text not null default 'hospital-app'
    check (surface in ('hospital-app', 'control-center')),
  mfa_verified boolean not null default false,
  ip_hash text,
  user_agent text,
  outcome text not null check (outcome in ('SUCCESS', 'DENIED', 'MFA_REQUIRED', 'SESSION_REVOKED')),
  failure_reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_login_history_uid_created
  on public.user_login_history (user_uid, created_at desc);

create index if not exists idx_user_login_history_surface_created
  on public.user_login_history (surface, created_at desc);

create table if not exists public.user_session_revocations (
  user_uid text primary key references public.user_profiles(firebase_uid) on delete restrict,
  revoked_before timestamptz not null default now(),
  reason text not null default 'USER_OR_ADMIN_REVOCATION',
  revoked_by_uid text not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. Immutable Append-Only Audit Log Hardening (Module 3)
-- ---------------------------------------------------------------------------
alter table public.audit_logs
  add column if not exists branch_id uuid;

alter table public.audit_logs
  add column if not exists outcome text not null default 'SUCCESS';

alter table public.audit_logs
  add column if not exists request_id text;

alter table public.audit_logs
  add column if not exists ip_hash text;

alter table public.audit_logs
  add column if not exists user_agent text;

create index if not exists idx_audit_logs_hospital_created
  on public.audit_logs (hospital_id, created_at desc);

create index if not exists idx_audit_logs_actor_created
  on public.audit_logs (actor_uid, created_at desc);

create index if not exists idx_audit_logs_action_created
  on public.audit_logs (action, created_at desc);

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs is append-only; UPDATE and DELETE operations are prohibited'
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_audit_logs_append_only on public.audit_logs;
create trigger trg_audit_logs_append_only
before update or delete on public.audit_logs
for each row execute function public.prevent_audit_log_mutation();

-- ---------------------------------------------------------------------------
-- 6. Platform Control Center Subscriptions (Module 5)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_subscriptions (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null unique references public.hospitals(id) on delete restrict,
  plan_tier text not null default 'STANDARD'
    check (plan_tier in ('STARTER', 'STANDARD', 'ENTERPRISE', 'CUSTOM')),
  status text not null default 'ACTIVE'
    check (status in ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED')),
  seat_limit integer not null default 50 check (seat_limit > 0),
  branch_limit integer not null default 5 check (branch_limit > 0),
  monthly_price_cents integer not null default 0 check (monthly_price_cents >= 0),
  currency text not null default 'INR',
  renews_at timestamptz,
  notes text,
  updated_by_uid text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 7. MediFlow Indoor Navigation Schema (Module 6)
-- ---------------------------------------------------------------------------
create table if not exists public.indoor_floors (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  floor_number integer not null,
  floor_name text not null,
  floor_plan_storage_bucket text,
  floor_plan_storage_path text,
  map_width_meters numeric(8, 2) not null default 100.00 check (map_width_meters > 0),
  map_height_meters numeric(8, 2) not null default 60.00 check (map_height_meters > 0),
  is_active boolean not null default true,
  created_by_uid text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_indoor_floors_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint uq_indoor_floors_branch_number unique (hospital_id, branch_id, floor_number),
  constraint uq_indoor_floors_hospital_branch_id unique (hospital_id, branch_id, id)
);

create table if not exists public.indoor_navigation_nodes (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  floor_id uuid not null,
  x numeric(8, 3) not null check (x >= 0 and x <= 100),
  y numeric(8, 3) not null check (y >= 0 and y <= 100),
  location_name text not null,
  location_type text not null check (location_type in (
    'ENTRANCE', 'EXIT', 'RECEPTION', 'DEPARTMENT', 'ROOM',
    'PHARMACY', 'LABORATORY', 'ELEVATOR', 'STAIRS', 'CORRIDOR',
    'WAITING_AREA', 'RESTROOM', 'EMERGENCY', 'BILLING', 'RADIOLOGY'
  )),
  description text,
  is_wheelchair_accessible boolean not null default true,
  is_public boolean not null default true,
  landmark_storage_bucket text,
  landmark_storage_path text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_indoor_nodes_floor
    foreign key (hospital_id, branch_id, floor_id)
    references public.indoor_floors(hospital_id, branch_id, id)
    on delete cascade,
  constraint uq_indoor_nodes_hospital_branch_id unique (hospital_id, branch_id, id)
);

create table if not exists public.indoor_navigation_edges (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  from_node_id uuid not null,
  to_node_id uuid not null,
  distance_meters numeric(8, 2) not null check (distance_meters > 0),
  is_wheelchair_accessible boolean not null default true,
  is_floor_transition boolean not null default false,
  transition_type text check (transition_type in ('WALKWAY', 'ELEVATOR', 'STAIRS', 'RAMP')),
  bidirectional boolean not null default true,
  created_at timestamptz not null default now(),
  constraint chk_indoor_edges_distinct_nodes check (from_node_id <> to_node_id),
  constraint fk_indoor_edges_from_node
    foreign key (hospital_id, branch_id, from_node_id)
    references public.indoor_navigation_nodes(hospital_id, branch_id, id)
    on delete cascade,
  constraint fk_indoor_edges_to_node
    foreign key (hospital_id, branch_id, to_node_id)
    references public.indoor_navigation_nodes(hospital_id, branch_id, id)
    on delete cascade
);

-- Future Bluetooth BLE / Wi-Fi / UWB Beacon Positioning Anchor Table
create table if not exists public.indoor_positioning_beacons (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete restrict,
  branch_id uuid not null,
  floor_id uuid not null,
  node_id uuid,
  protocol text not null check (protocol in ('BLE_IBEACON', 'BLE_EDDYSTONE', 'WIFI_RTT', 'UWB')),
  hardware_identifier text not null,
  x numeric(8, 3) not null check (x >= 0 and x <= 100),
  y numeric(8, 3) not null check (y >= 0 and y <= 100),
  tx_power_dbm integer,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint fk_indoor_beacons_floor
    foreign key (hospital_id, branch_id, floor_id)
    references public.indoor_floors(hospital_id, branch_id, id)
    on delete cascade,
  constraint uq_indoor_beacons_hw unique (hospital_id, branch_id, hardware_identifier)
);

create index if not exists idx_indoor_floors_branch
  on public.indoor_floors (hospital_id, branch_id, floor_number);
create index if not exists idx_indoor_nodes_floor
  on public.indoor_navigation_nodes (hospital_id, branch_id, floor_id);
create index if not exists idx_indoor_edges_branch
  on public.indoor_navigation_edges (hospital_id, branch_id);

-- ---------------------------------------------------------------------------
-- 8. Upgrade Authorization Helper Functions to Enforce APPROVED + Multi-Branch
-- ---------------------------------------------------------------------------
create or replace function public.is_approved_hospital_member(p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.hospitals h on h.id = hm.hospital_id
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = p_hospital_id
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  ) or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = p_hospital_id
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_hospital_role(
  target_hospital_id uuid,
  allowed_roles public.platform_role[]
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.hospitals h on h.id = hm.hospital_id
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  ) or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = target_hospital_id
      and ubm.role = any(allowed_roles::text[])
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_branch_access(
  target_hospital_id uuid,
  target_branch_id uuid,
  allowed_roles public.platform_role[]
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hospital_memberships hm
    join public.hospitals h on h.id = hm.hospital_id
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = target_hospital_id
      and hm.role = any(allowed_roles)
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.all_branches_access = true
        or (hm.role = 'hospital_admin' and hm.branch_id is null)
        or hm.branch_id = target_branch_id
      )
  )
  or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = target_hospital_id
      and ubm.branch_id = target_branch_id
      and ubm.role = any(allowed_roles::text[])
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

create or replace function public.has_any_branch_access(p_hospital_id uuid, p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_platform_super_admin()
  or exists (
    select 1
    from public.hospital_memberships hm
    join public.hospitals h on h.id = hm.hospital_id
    join public.user_profiles up on up.firebase_uid = hm.user_uid
    where hm.user_uid = public.current_firebase_uid()
      and hm.hospital_id = p_hospital_id
      and hm.active = true
      and hm.membership_status = 'APPROVED'
      and hm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and (
        hm.all_branches_access = true
        or (hm.role = 'hospital_admin' and hm.branch_id is null)
        or hm.branch_id = p_branch_id
      )
  )
  or exists (
    select 1
    from public.user_branch_memberships ubm
    join public.hospitals h on h.id = ubm.hospital_id
    join public.user_profiles up on up.firebase_uid = ubm.user_uid
    where ubm.user_uid = public.current_firebase_uid()
      and ubm.hospital_id = p_hospital_id
      and ubm.branch_id = p_branch_id
      and ubm.active = true
      and ubm.membership_status = 'APPROVED'
      and ubm.revoked_at is null
      and up.active = true
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  );
$$;

-- ---------------------------------------------------------------------------
-- 9. Enable RLS & Least-Privilege Grants on New Tables
-- ---------------------------------------------------------------------------
alter table public.user_branch_memberships enable row level security;
alter table public.user_login_history enable row level security;
alter table public.user_session_revocations enable row level security;
alter table public.hospital_subscriptions enable row level security;
alter table public.indoor_floors enable row level security;
alter table public.indoor_navigation_nodes enable row level security;
alter table public.indoor_navigation_edges enable row level security;
alter table public.indoor_positioning_beacons enable row level security;

revoke all on table
  public.user_branch_memberships,
  public.user_login_history,
  public.user_session_revocations,
  public.hospital_subscriptions,
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
from anon, public;

grant select, insert, update, delete on table
  public.user_branch_memberships,
  public.user_login_history,
  public.user_session_revocations,
  public.hospital_subscriptions,
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
to service_role;

grant select, insert, update on table public.user_branch_memberships to authenticated;
grant select, insert on table public.user_login_history to authenticated;
grant select, insert, update on table public.user_session_revocations to authenticated;
grant select on table public.hospital_subscriptions to authenticated;
grant select, insert, update, delete on table
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
to authenticated;

-- RLS Policies for new tables
drop policy if exists user_branch_memberships_select_scoped on public.user_branch_memberships;
create policy user_branch_memberships_select_scoped on public.user_branch_memberships
for select to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists user_branch_memberships_manage_admin on public.user_branch_memberships;
create policy user_branch_memberships_manage_admin on public.user_branch_memberships
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists user_login_history_select_self_or_super on public.user_login_history;
create policy user_login_history_select_self_or_super on public.user_login_history
for select to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
);

drop policy if exists user_login_history_insert_self_or_super on public.user_login_history;
create policy user_login_history_insert_self_or_super on public.user_login_history
for insert to authenticated
with check (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
);

drop policy if exists user_session_revocations_self_or_super on public.user_session_revocations;
create policy user_session_revocations_self_or_super on public.user_session_revocations
for all to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
)
with check (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
);

drop policy if exists hospital_subscriptions_select_scoped on public.hospital_subscriptions;
create policy hospital_subscriptions_select_scoped on public.hospital_subscriptions
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_floors_select_scoped on public.indoor_floors;
create policy indoor_floors_select_scoped on public.indoor_floors
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(hospital_id, branch_id)
  or exists (
    select 1 from public.hospitals h
    where h.id = hospital_id
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
      and is_active = true
  )
);

drop policy if exists indoor_floors_write_admin on public.indoor_floors;
create policy indoor_floors_write_admin on public.indoor_floors
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_nodes_select_scoped on public.indoor_navigation_nodes;
create policy indoor_nodes_select_scoped on public.indoor_navigation_nodes
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(hospital_id, branch_id)
  or (
    is_public = true
    and exists (
      select 1 from public.hospitals h
      where h.id = hospital_id
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
  )
);

drop policy if exists indoor_nodes_write_admin on public.indoor_navigation_nodes;
create policy indoor_nodes_write_admin on public.indoor_navigation_nodes
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_edges_select_scoped on public.indoor_navigation_edges;
create policy indoor_edges_select_scoped on public.indoor_navigation_edges
for select to authenticated
using (
  public.is_platform_super_admin()
  or public.has_any_branch_access(hospital_id, branch_id)
  or exists (
    select 1 from public.hospitals h
    where h.id = hospital_id
      and h.onboarding_status = 'APPROVED'
      and h.operational_active = true
  )
);

drop policy if exists indoor_edges_write_admin on public.indoor_navigation_edges;
create policy indoor_edges_write_admin on public.indoor_navigation_edges
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

drop policy if exists indoor_beacons_admin_only on public.indoor_positioning_beacons;
create policy indoor_beacons_admin_only on public.indoor_positioning_beacons
for all to authenticated
using (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
)
with check (
  public.is_platform_super_admin()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

-- Restrict SECURITY DEFINER helper EXECUTE grants (zero anon/PUBLIC execution)
revoke all on function public.prevent_audit_log_mutation() from public, anon;
revoke all on function public.is_approved_hospital_member(uuid) from public, anon;
revoke all on function public.has_hospital_role(uuid, public.platform_role[]) from public, anon;
revoke all on function public.has_branch_access(uuid, uuid, public.platform_role[]) from public, anon;
revoke all on function public.has_any_branch_access(uuid, uuid) from public, anon;

grant execute on function public.is_approved_hospital_member(uuid) to authenticated, service_role;
grant execute on function public.has_hospital_role(uuid, public.platform_role[]) to authenticated, service_role;
grant execute on function public.has_branch_access(uuid, uuid, public.platform_role[]) to authenticated, service_role;
grant execute on function public.has_any_branch_access(uuid, uuid) to authenticated, service_role;

commit;
