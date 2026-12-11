-- 017: secure staff invitations, hospital join settings (hide from directory / join code), reception check-in verification.
-- All writes go through the server (service_role). Authenticated users get SELECT-scoped RLS; anon gets nothing.

-- ---------------------------------------------------------------------------
-- 1. staff_invitations (token stored hashed; shown to the inviter once)
-- ---------------------------------------------------------------------------
create table if not exists public.staff_invitations (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid references public.hospital_branches(id) on delete cascade,
  role public.platform_role not null check (role in ('hospital_admin','receptionist','doctor','pharmacist')),
  invitee_name text not null check (char_length(invitee_name) between 2 and 120),
  invitee_contact text check (invitee_contact is null or char_length(invitee_contact) between 5 and 120),
  token_hash text not null unique check (char_length(token_hash) = 64),
  status text not null default 'PENDING' check (status in ('PENDING','ACCEPTED','REVOKED','EXPIRED')),
  expires_at timestamptz not null,
  invited_by_uid text not null,
  accepted_by_uid text,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ck_invite_branch_role check (role = 'hospital_admin' or branch_id is not null),
  constraint ck_invite_accept check ((status = 'ACCEPTED') = (accepted_by_uid is not null))
);
create index if not exists idx_staff_invites_hospital on public.staff_invitations (hospital_id, created_at desc);

create or replace function public.guard_staff_invitation_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Invitations are never deleted.';
  end if;
  if old.status <> 'PENDING' then
    raise exception 'A closed invitation cannot change.';
  end if;
  if new.status = 'PENDING' then
    raise exception 'Invitation is still pending; only closing is allowed.';
  end if;
  if new.hospital_id <> old.hospital_id or new.branch_id is distinct from old.branch_id
     or new.role <> old.role or new.token_hash <> old.token_hash
     or new.invitee_name <> old.invitee_name or new.invitee_contact is distinct from old.invitee_contact
     or new.expires_at <> old.expires_at or new.invited_by_uid <> old.invited_by_uid then
    raise exception 'Invitation details are immutable.';
  end if;
  return new;
end $$;
revoke all on function public.guard_staff_invitation_update() from public;
drop trigger if exists trg_guard_staff_invitation_update on public.staff_invitations;
create trigger trg_guard_staff_invitation_update before update or delete on public.staff_invitations
  for each row execute function public.guard_staff_invitation_update();

-- ---------------------------------------------------------------------------
-- 2. hospital_join_settings (directory visibility + join code for QR)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_join_settings (
  hospital_id uuid primary key references public.hospitals(id) on delete cascade,
  directory_visible boolean not null default true,
  join_code text unique check (join_code is null or join_code ~ '^[A-Z0-9]{8}$'),
  updated_by_uid text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. checkin_verifications (append-only reception verification record)
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_verifications (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null,
  branch_id uuid not null,
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  patient_id uuid not null,
  verified_by_uid text not null,
  id_verified boolean not null,
  details_verified boolean not null,
  payment_status text not null default 'NOT_REQUIRED' check (payment_status in ('PAID','UNPAID','NOT_REQUIRED')),
  decision text not null check (decision in ('APPROVED','REJECTED')),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  constraint ck_checkin_approved check (decision <> 'APPROVED' or (id_verified and details_verified)),
  constraint fk_checkin_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict
);
create index if not exists idx_checkin_appt on public.checkin_verifications (appointment_id, created_at desc);

create or replace function public.guard_checkin_verification()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Check-in verifications are append-only.';
end $$;
revoke all on function public.guard_checkin_verification() from public;
drop trigger if exists trg_guard_checkin_verification on public.checkin_verifications;
create trigger trg_guard_checkin_verification before update or delete on public.checkin_verifications
  for each row execute function public.guard_checkin_verification();

-- ---------------------------------------------------------------------------
-- RLS + grants
-- ---------------------------------------------------------------------------
alter table public.staff_invitations enable row level security;
alter table public.hospital_join_settings enable row level security;
alter table public.checkin_verifications enable row level security;

drop policy if exists staff_invitations_select_admin on public.staff_invitations;
create policy staff_invitations_select_admin on public.staff_invitations
  for select to authenticated using (
    public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );
drop policy if exists join_settings_select_admin on public.hospital_join_settings;
create policy join_settings_select_admin on public.hospital_join_settings
  for select to authenticated using (
    public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  );
drop policy if exists checkin_select_staff on public.checkin_verifications;
create policy checkin_select_staff on public.checkin_verifications
  for select to authenticated using (
    public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role, 'doctor'::public.platform_role])
  );

revoke all on public.staff_invitations, public.hospital_join_settings, public.checkin_verifications from anon, authenticated;
grant select on public.staff_invitations, public.hospital_join_settings, public.checkin_verifications to authenticated;
grant select, insert, update on public.staff_invitations to service_role;
grant select, insert, update on public.hospital_join_settings to service_role;
grant select, insert on public.checkin_verifications to service_role;
