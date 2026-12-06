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

-- Backfill existing revoked/inactive rows deterministically without losing data:
--   * Any row with revoked_at IS NOT NULL is normalized to REVOKED + active = false
--     (satisfies Migration 007 active/revoked invariant without deleting rows).
--   * Inactive non-revoked rows with default APPROVED become SUSPENDED.
update public.hospital_memberships
set
  membership_status = case
    when revoked_at is not null then 'REVOKED'
    when active = false and membership_status = 'APPROVED' then 'SUSPENDED'
    else membership_status
  end,
  active = case
    when revoked_at is not null then false
    else active
  end
where (revoked_at is not null and (membership_status <> 'REVOKED' or active = true))
   or (active = false and membership_status = 'APPROVED');

-- Existing active, approved hospital_admin memberships without a specific branch
-- retain hospital-wide access (never promotes revoked/suspended/pending rows).
update public.hospital_memberships
set all_branches_access = true
where role = 'hospital_admin'
  and branch_id is null
  and active = true
  and revoked_at is null
  and membership_status = 'APPROVED'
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
  active boolean not null default false,
  approved_by_uid text,
  approved_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_user_branch_memberships_active_requires_approved
    check (active = false or (membership_status = 'APPROVED' and revoked_at is null)),
  constraint fk_user_branch_memberships_hospital_branch
    foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id)
    on delete restrict,
  constraint uq_user_branch_memberships_user_hospital_branch
    unique (user_uid, hospital_id, branch_id)
);

do $$
begin
  -- Ensure existing installs also receive the invariant safely
  update public.user_branch_memberships
  set active = false
  where active = true and (membership_status <> 'APPROVED' or revoked_at is not null);

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_user_branch_memberships_active_requires_approved'
      and conrelid = 'public.user_branch_memberships'::regclass
  ) then
    alter table public.user_branch_memberships
      add constraint chk_user_branch_memberships_active_requires_approved
      check (active = false or (membership_status = 'APPROVED' and revoked_at is null));
  end if;
end $$;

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
for each row execute function public.prevent_audit_log_mutation();

drop trigger if exists trg_audit_logs_no_truncate on public.audit_logs;
create trigger trg_audit_logs_no_truncate
before truncate on public.audit_logs
for each statement execute function public.prevent_audit_log_mutation();

do $$ begin
  revoke truncate on public.audit_logs from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke truncate on public.audit_logs from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke truncate on public.audit_logs from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke truncate on public.audit_logs from service_role;
  end if;
end $$;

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
  constraint fk_indoor_beacons_node
    foreign key (hospital_id, branch_id, node_id)
    references public.indoor_navigation_nodes(hospital_id, branch_id, id)
    on delete set null (node_id),
  constraint uq_indoor_beacons_hw unique (hospital_id, branch_id, hardware_identifier)
);

-- Ensure composite FK on indoor_positioning_beacons(hospital_id, branch_id, node_id)
-- is present on existing installs after validating no cross-tenant/orphan node_id rows exist.
do $$
declare
  v_orphans bigint;
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_indoor_beacons_node'
      and conrelid = 'public.indoor_positioning_beacons'::regclass
  ) then
    select count(*) into v_orphans
    from public.indoor_positioning_beacons b
    where b.node_id is not null
      and not exists (
        select 1 from public.indoor_navigation_nodes n
        where n.hospital_id = b.hospital_id
          and n.branch_id = b.branch_id
          and n.id = b.node_id
      );

    if v_orphans > 0 then
      raise exception 'Migration 005 preflight failed: % indoor_positioning_beacons rows reference missing or cross-branch navigation nodes', v_orphans
        using errcode = '23503';
    end if;

    alter table public.indoor_positioning_beacons
      add constraint fk_indoor_beacons_node
      foreign key (hospital_id, branch_id, node_id)
      references public.indoor_navigation_nodes(hospital_id, branch_id, id)
      on delete set null (node_id);
  end if;
end $$;

create index if not exists idx_indoor_floors_branch
  on public.indoor_floors (hospital_id, branch_id, floor_number);
create index if not exists idx_indoor_nodes_floor
  on public.indoor_navigation_nodes (hospital_id, branch_id, floor_id);
create index if not exists idx_indoor_edges_branch
  on public.indoor_navigation_edges (hospital_id, branch_id);

-- ---------------------------------------------------------------------------
-- 8. Upgrade Authorization Helper Functions to Enforce APPROVED + Multi-Branch
-- ---------------------------------------------------------------------------
create or replace function public.is_approved_hospital_member(target_hospital_id uuid)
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
-- 8.1 Upgrade Transactional Queue & Pharmacy RPCs for Multi-Branch RBAC
-- Honors membership_status = 'APPROVED', all_branches_access, and user_branch_memberships.
-- ---------------------------------------------------------------------------
create or replace function public.rpc_queue_enqueue(
  p_session_id uuid,
  p_patient_id uuid,
  p_entry_type text,
  p_priority text default 'normal',
  p_appointment_id uuid default null,
  p_visit_id uuid default null,
  p_reason text default null,
  p_actor_uid text default null,
  p_actor_role public.platform_role default 'receptionist'
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.queue_sessions%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_effective_role public.platform_role;
  v_hospital_ok boolean;
  v_next_seq integer;
  v_token text;
  v_entry public.queue_entries%rowtype;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_queue_enqueue'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_session
  from public.queue_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Queue session not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_session.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_effective_role := 'platform_super_admin';
  else
    if not coalesce(v_hospital_ok, false) then
      raise exception 'Forbidden: hospital is not approved and operationally active'
        using errcode = '42501';
    end if;

    if exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'hospital_admin'
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and (hm.all_branches_access = true or hm.branch_id is null or hm.branch_id = v_session.branch_id)
    ) or exists (
      select 1 from public.user_branch_memberships ubm
      where ubm.user_uid = v_actor_uid
        and ubm.hospital_id = v_session.hospital_id
        and ubm.branch_id = v_session.branch_id
        and ubm.role = 'hospital_admin'
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
    ) then
      v_effective_role := 'hospital_admin';
    elsif exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'receptionist'
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and (hm.all_branches_access = true or hm.branch_id = v_session.branch_id)
    ) or exists (
      select 1 from public.user_branch_memberships ubm
      where ubm.user_uid = v_actor_uid
        and ubm.hospital_id = v_session.hospital_id
        and ubm.branch_id = v_session.branch_id
        and ubm.role = 'receptionist'
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
    ) then
      v_effective_role := 'receptionist';
    elsif exists (
      select 1 from public.doctors d
      where d.id = v_session.doctor_id
        and d.hospital_id = v_session.hospital_id
        and d.branch_id = v_session.branch_id
        and d.user_uid = v_actor_uid
        and d.active = true
        and (
          exists (
            select 1 from public.hospital_memberships hm
            where hm.user_uid = v_actor_uid
              and hm.hospital_id = v_session.hospital_id
              and hm.role = 'doctor'
              and hm.active = true
              and hm.membership_status = 'APPROVED'
              and hm.revoked_at is null
              and (hm.all_branches_access = true or hm.branch_id = v_session.branch_id)
          )
          or exists (
            select 1 from public.user_branch_memberships ubm
            where ubm.user_uid = v_actor_uid
              and ubm.hospital_id = v_session.hospital_id
              and ubm.branch_id = v_session.branch_id
              and ubm.role = 'doctor'
              and ubm.active = true
              and ubm.membership_status = 'APPROVED'
              and ubm.revoked_at is null
          )
        )
    ) then
      v_effective_role := 'doctor';
    else
      raise exception 'Forbidden: actor % does not hold an authorized role for this queue session', v_actor_uid
        using errcode = '42501';
    end if;
  end if;

  if p_appointment_id is not null then
    select * into v_entry
    from public.queue_entries
    where session_id = p_session_id
      and appointment_id = p_appointment_id
      and status in ('waiting', 'called', 'in-consultation')
    limit 1;
    if found then
      return v_entry;
    end if;
  end if;

  v_next_seq := v_session.next_token_sequence + 1;
  v_token := lpad(v_next_seq::text, 3, '0');

  update public.queue_sessions
  set next_token_sequence = v_next_seq,
      revision = revision + 1,
      updated_at = now()
  where id = p_session_id;

  insert into public.queue_entries (
    session_id, hospital_id, branch_id, department_id, doctor_id,
    patient_id, appointment_id, visit_id,
    token_number, token_sequence, entry_type, priority,
    status, extended_status, reason, checked_in_at
  )
  values (
    v_session.id, v_session.hospital_id, v_session.branch_id, v_session.department_id, v_session.doctor_id,
    p_patient_id, p_appointment_id, p_visit_id,
    v_token, v_next_seq, p_entry_type, coalesce(p_priority, 'normal'),
    'waiting', 'waiting', p_reason, now()
  )
  returning * into v_entry;

  insert into public.queue_events (
    session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  )
  values (
    v_session.id, v_entry.id, v_session.hospital_id, v_session.branch_id, v_session.doctor_id,
    case when p_entry_type = 'walk-in' then 'WALK_IN_REGISTERED' else 'CHECK_IN' end,
    null, 'waiting', v_actor_uid, v_effective_role,
    jsonb_build_object('token_number', v_token, 'priority', v_entry.priority)
  );

  return v_entry;
end;
$$;

create or replace function public.rpc_queue_call_next(
  p_session_id uuid,
  p_entry_id uuid default null,
  p_actor_uid text default null,
  p_actor_role public.platform_role default 'doctor'
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.queue_sessions%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_effective_role public.platform_role;
  v_hospital_ok boolean;
  v_active_count integer;
  v_target public.queue_entries%rowtype;
  v_waiting record;
  v_pos integer := 0;
  v_milestone text;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_queue_call_next'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_session
  from public.queue_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Queue session not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_session.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_effective_role := 'platform_super_admin';
  else
    if not coalesce(v_hospital_ok, false) then
      raise exception 'Forbidden: hospital is not approved and operationally active'
        using errcode = '42501';
    end if;

    if exists (
      select 1 from public.hospital_memberships hm
      where hm.user_uid = v_actor_uid
        and hm.hospital_id = v_session.hospital_id
        and hm.role = 'hospital_admin'
        and hm.active = true
        and hm.membership_status = 'APPROVED'
        and hm.revoked_at is null
        and (hm.all_branches_access = true or hm.branch_id is null or hm.branch_id = v_session.branch_id)
    ) or exists (
      select 1 from public.user_branch_memberships ubm
      where ubm.user_uid = v_actor_uid
        and ubm.hospital_id = v_session.hospital_id
        and ubm.branch_id = v_session.branch_id
        and ubm.role = 'hospital_admin'
        and ubm.active = true
        and ubm.membership_status = 'APPROVED'
        and ubm.revoked_at is null
    ) then
      v_effective_role := 'hospital_admin';
    elsif exists (
      select 1 from public.doctors d
      where d.id = v_session.doctor_id
        and d.hospital_id = v_session.hospital_id
        and d.branch_id = v_session.branch_id
        and d.user_uid = v_actor_uid
        and d.active = true
        and (
          exists (
            select 1 from public.hospital_memberships hm
            where hm.user_uid = v_actor_uid
              and hm.hospital_id = v_session.hospital_id
              and hm.role = 'doctor'
              and hm.active = true
              and hm.membership_status = 'APPROVED'
              and hm.revoked_at is null
              and (hm.all_branches_access = true or hm.branch_id = v_session.branch_id)
          )
          or exists (
            select 1 from public.user_branch_memberships ubm
            where ubm.user_uid = v_actor_uid
              and ubm.hospital_id = v_session.hospital_id
              and ubm.branch_id = v_session.branch_id
              and ubm.role = 'doctor'
              and ubm.active = true
              and ubm.membership_status = 'APPROVED'
              and ubm.revoked_at is null
          )
        )
    ) then
      v_effective_role := 'doctor';
    else
      raise exception 'Forbidden: only the assigned doctor or hospital admin may call the next patient'
        using errcode = '42501';
    end if;
  end if;

  if v_session.is_paused then
    raise exception 'Queue is paused; resume before calling the next patient';
  end if;

  select count(*) into v_active_count
  from public.queue_entries
  where session_id = p_session_id
    and status in ('called', 'in-consultation');

  if v_active_count > 0 then
    raise exception 'Another patient is already called or in consultation for this session';
  end if;

  if p_entry_id is not null then
    select * into v_target
    from public.queue_entries
    where id = p_entry_id
      and session_id = p_session_id
      and status in ('waiting', 'skipped')
    for update;
  else
    select * into v_target
    from public.queue_entries
    where session_id = p_session_id
      and status = 'waiting'
    order by
      case when priority = 'emergency' then 0 else 1 end asc,
      token_sequence asc
    limit 1
    for update;
  end if;

  if not found then
    raise exception 'No waiting patient available to call';
  end if;

  update public.queue_entries
  set status = 'called',
      extended_status = 'called',
      called_at = now(),
      updated_at = now()
  where id = v_target.id
  returning * into v_target;

  update public.queue_sessions
  set revision = revision + 1,
      updated_at = now()
  where id = p_session_id
  returning * into v_session;

  insert into public.queue_events (
    session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  )
  values (
    v_session.id, v_target.id, v_session.hospital_id, v_session.branch_id, v_session.doctor_id,
    'CALLED_NEXT', 'waiting', 'called', v_actor_uid, v_effective_role,
    jsonb_build_object('token_number', v_target.token_number, 'revision', v_session.revision)
  );

  insert into public.notifications (
    hospital_id, branch_id, patient_id, doctor_id, recipient_role,
    category, notification_type, title, message,
    queue_entry_id, appointment_id, visit_id, token_number, dedupe_key
  )
  values (
    v_session.hospital_id, v_session.branch_id, v_target.patient_id, v_session.doctor_id, 'patient',
    'queue', 'your-turn',
    'Your Turn — Queue #' || v_target.token_number,
    'Your doctor is ready to see you now. Please proceed to the consultation room.',
    v_target.id, v_target.appointment_id, v_target.visit_id, v_target.token_number,
    v_target.id::text || '-your-turn-rev-' || v_session.revision::text
  )
  on conflict (hospital_id, dedupe_key) where dedupe_key is not null do nothing;

  for v_waiting in
    select id, patient_id, appointment_id, visit_id, token_number
    from public.queue_entries
    where session_id = p_session_id
      and status = 'waiting'
    order by
      case when priority = 'emergency' then 0 else 1 end asc,
      token_sequence asc
  loop
    v_pos := v_pos + 1;
    if v_pos in (1, 2, 3, 5) then
      v_milestone := case v_pos
        when 1 then 'one-ahead'
        when 2 then 'two-ahead'
        when 3 then 'three-ahead'
        else 'five-ahead'
      end;
      insert into public.notifications (
        hospital_id, branch_id, patient_id, doctor_id, recipient_role,
        category, notification_type, title, message,
        queue_entry_id, appointment_id, visit_id, token_number, dedupe_key
      )
      values (
        v_session.hospital_id, v_session.branch_id, v_waiting.patient_id, v_session.doctor_id, 'patient',
        'queue', v_milestone,
        v_pos::text || ' Patient' || case when v_pos > 1 then 's' else '' end || ' Ahead — Queue #' || v_waiting.token_number,
        'There ' || case when v_pos = 1 then 'is 1 patient' else 'are ' || v_pos::text || ' patients' end || ' ahead of you. Please stay near the waiting area.',
        v_waiting.id, v_waiting.appointment_id, v_waiting.visit_id, v_waiting.token_number,
        v_waiting.id::text || '-' || v_milestone
      )
      on conflict (hospital_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end loop;

  return v_target;
end;
$$;

create or replace function public.rpc_pharmacy_adjust_inventory(
  p_inventory_item_id uuid,
  p_quantity_delta integer,
  p_change_type text,
  p_actor_uid text,
  p_reference_order_id uuid default null,
  p_notes text default null
)
returns public.pharmacy_inventory_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.pharmacy_inventory_items%rowtype;
  v_actor_uid text;
  v_profile_role public.platform_role;
  v_hospital_ok boolean;
  v_authorized boolean := false;
  v_new_balance integer;
begin
  v_actor_uid := coalesce(
    nullif(public.current_firebase_uid(), ''),
    nullif(trim(coalesce(p_actor_uid, '')), '')
  );
  if v_actor_uid is null then
    raise exception 'Forbidden: verified actor_uid is required for rpc_pharmacy_adjust_inventory'
      using errcode = '42501';
  end if;

  select up.platform_role into v_profile_role
  from public.user_profiles up
  where up.firebase_uid = v_actor_uid
    and up.active = true;

  if not found then
    raise exception 'Forbidden: actor % is not an active platform user', v_actor_uid
      using errcode = '42501';
  end if;

  select * into v_item
  from public.pharmacy_inventory_items
  where id = p_inventory_item_id
  for update;

  if not found then
    raise exception 'Pharmacy inventory item not found';
  end if;

  select (h.onboarding_status = 'APPROVED' and h.operational_active = true)
  into v_hospital_ok
  from public.hospitals h
  where h.id = v_item.hospital_id;

  if v_profile_role = 'platform_super_admin' then
    v_authorized := true;
  elsif coalesce(v_hospital_ok, false) then
    select (
      exists (
        select 1 from public.hospital_memberships hm
        where hm.user_uid = v_actor_uid
          and hm.hospital_id = v_item.hospital_id
          and hm.active = true
          and hm.membership_status = 'APPROVED'
          and hm.revoked_at is null
          and (
            (hm.role = 'hospital_admin' and (hm.all_branches_access = true or hm.branch_id is null or hm.branch_id = v_item.branch_id))
            or (hm.role = 'pharmacist' and (hm.all_branches_access = true or hm.branch_id = v_item.branch_id))
          )
      )
      or exists (
        select 1 from public.user_branch_memberships ubm
        where ubm.user_uid = v_actor_uid
          and ubm.hospital_id = v_item.hospital_id
          and ubm.branch_id = v_item.branch_id
          and ubm.role in ('hospital_admin', 'pharmacist')
          and ubm.active = true
          and ubm.membership_status = 'APPROVED'
          and ubm.revoked_at is null
      )
    ) into v_authorized;
  end if;

  if not v_authorized then
    raise exception 'Forbidden: actor % is not authorized to adjust pharmacy inventory for this branch', v_actor_uid
      using errcode = '42501';
  end if;

  v_new_balance := v_item.quantity_on_hand + p_quantity_delta;
  if v_new_balance < 0 then
    raise exception 'Insufficient stock: requested adjustment would result in negative inventory (%)', v_new_balance;
  end if;

  update public.pharmacy_inventory_items
  set quantity_on_hand = v_new_balance,
      updated_at = now()
  where id = p_inventory_item_id
  returning * into v_item;

  insert into public.pharmacy_inventory_logs (
    hospital_id, branch_id, inventory_item_id, reference_order_id,
    change_type, quantity_delta, balance_after, actor_uid, notes
  )
  values (
    v_item.hospital_id, v_item.branch_id, v_item.id, p_reference_order_id,
    p_change_type, p_quantity_delta, v_new_balance, v_actor_uid, p_notes
  );

  return v_item;
end;
$$;

revoke all on function public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role) from public;
grant execute on function public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role) to service_role;

revoke all on function public.rpc_queue_call_next(uuid, uuid, text, public.platform_role) from public;
grant execute on function public.rpc_queue_call_next(uuid, uuid, text, public.platform_role) to service_role;

revoke all on function public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text) from public;
grant execute on function public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text) to service_role;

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
from anon, public, authenticated, service_role;

grant select, insert, update, delete on table
  public.user_branch_memberships,
  public.user_session_revocations,
  public.hospital_subscriptions,
  public.indoor_floors,
  public.indoor_navigation_nodes,
  public.indoor_navigation_edges,
  public.indoor_positioning_beacons
to service_role;

-- user_login_history is append-only security telemetry (SELECT, INSERT only)
grant select, insert on table public.user_login_history to service_role;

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

-- Anti-privilege-escalation hardening for hospital_memberships:
-- Hospital Admins may manage ONLY non-admin staff roles (doctor, receptionist, pharmacist)
-- with all_branches_access = false. Only Platform Super Admin may grant hospital_admin
-- or hospital-wide all_branches_access.
drop policy if exists hospital_memberships_write_authorized on public.hospital_memberships;
create policy hospital_memberships_write_authorized on public.hospital_memberships
for all to authenticated
using (
  public.is_platform_super_admin()
  or (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    and role in ('receptionist', 'doctor', 'pharmacist')
  )
)
with check (
  role <> 'platform_super_admin'
  and (
    public.is_platform_super_admin()
    or (
      public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
      and role in ('receptionist', 'doctor', 'pharmacist')
      and all_branches_access = false
    )
  )
);

-- RLS Policies for new tables
drop policy if exists user_branch_memberships_select_scoped on public.user_branch_memberships;
create policy user_branch_memberships_select_scoped on public.user_branch_memberships
for select to authenticated
using (
  public.is_platform_super_admin()
  or user_uid = public.current_firebase_uid()
  or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
);

-- Anti-privilege-escalation: Hospital Admin may ONLY manage branch staff roles
-- (doctor, receptionist, pharmacist) inside their own hospital.
-- Only Platform Super Admin may create, modify, or revoke hospital_admin rows.
drop policy if exists user_branch_memberships_manage_admin on public.user_branch_memberships;
create policy user_branch_memberships_manage_admin on public.user_branch_memberships
for all to authenticated
using (
  public.is_platform_super_admin()
  or (
    public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    and role in ('doctor', 'receptionist', 'pharmacist')
  )
)
with check (
  role in ('hospital_admin', 'doctor', 'receptionist', 'pharmacist')
  and (
    public.is_platform_super_admin()
    or (
      public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
      and role in ('doctor', 'receptionist', 'pharmacist')
    )
  )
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
  or (
    user_uid = public.current_firebase_uid()
    and revoked_by_uid = public.current_firebase_uid()
  )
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
  or public.has_any_branch_access(indoor_floors.hospital_id, indoor_floors.branch_id)
  or (
    indoor_floors.is_active = true
    and exists (
      select 1 from public.hospitals h
      where h.id = indoor_floors.hospital_id
        and h.onboarding_status = 'APPROVED'
        and h.operational_active = true
    )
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
  or public.has_any_branch_access(indoor_navigation_nodes.hospital_id, indoor_navigation_nodes.branch_id)
  or (
    indoor_navigation_nodes.is_public = true
    and exists (
      select 1 from public.hospitals h
      where h.id = indoor_navigation_nodes.hospital_id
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
  or public.has_any_branch_access(indoor_navigation_edges.hospital_id, indoor_navigation_edges.branch_id)
  or exists (
    select 1 from public.hospitals h
    where h.id = indoor_navigation_edges.hospital_id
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
