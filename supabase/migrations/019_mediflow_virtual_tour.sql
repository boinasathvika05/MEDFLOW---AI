-- 019: 360 degree hospital virtual tour. Reuses indoor_floors (floors) and indoor_navigation_nodes
-- (destinations): a scene can point at a navigation node so "Pharmacy" in the tour and "Pharmacy" in
-- navigation are the same record. All writes go through the server (service_role); images live in the
-- private `hospital-tours` bucket and are served by short-lived signed URLs.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hospital-tours', 'hospital-tours', false, 26214400, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 26214400, allowed_mime_types = array['image/jpeg', 'image/webp'];

create table if not exists public.indoor_tour_assets (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  storage_bucket text not null default 'hospital-tours' check (storage_bucket = 'hospital-tours'),
  storage_path text not null unique,
  content_type text not null check (content_type in ('image/jpeg', 'image/webp')),
  width_px integer not null check (width_px between 2000 and 16384),
  height_px integer not null check (height_px between 1000 and 8192),
  size_bytes bigint check (size_bytes is null or size_bytes between 1 and 26214400),
  uploaded_by_uid text not null,
  created_at timestamptz not null default now(),
  -- equirectangular panoramas are 2:1 (small tolerance for rounding)
  constraint ck_tour_asset_equirect check (abs(width_px - 2 * height_px) <= 4),
  unique (id, hospital_id)
);

create table if not exists public.indoor_tour_scenes (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  floor_id uuid not null references public.indoor_floors(id) on delete cascade,
  node_id uuid references public.indoor_navigation_nodes(id) on delete set null,
  asset_id uuid not null,
  title text not null check (char_length(title) between 1 and 80),
  description text check (description is null or char_length(description) <= 300),
  initial_yaw numeric not null default 0 check (initial_yaw between -360 and 360),
  sort_order integer not null default 0 check (sort_order between 0 and 1000),
  published boolean not null default false,
  created_by_uid text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (asset_id, hospital_id) references public.indoor_tour_assets (id, hospital_id),
  unique (id, hospital_id)
);
create index if not exists idx_tour_scene_branch on public.indoor_tour_scenes (hospital_id, branch_id, floor_id, sort_order);

create table if not exists public.indoor_tour_hotspots (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  from_scene_id uuid not null,
  to_scene_id uuid not null,
  yaw numeric not null check (yaw between -360 and 360),
  pitch numeric not null default 0 check (pitch between -90 and 90),
  label text check (label is null or char_length(label) <= 60),
  created_at timestamptz not null default now(),
  foreign key (from_scene_id, hospital_id) references public.indoor_tour_scenes (id, hospital_id) on delete cascade,
  foreign key (to_scene_id, hospital_id) references public.indoor_tour_scenes (id, hospital_id) on delete cascade,
  constraint ck_hotspot_not_self check (from_scene_id <> to_scene_id)
);
create index if not exists idx_tour_hotspot_from on public.indoor_tour_hotspots (from_scene_id);

-- At most 12 hotspots per scene, and a scene's node must belong to the same hospital/branch/floor.
create or replace function public.guard_tour_hotspot_limit()
returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.indoor_tour_hotspots where from_scene_id = new.from_scene_id) >= 12 then
    raise exception 'A scene can have at most 12 hotspots.';
  end if;
  return new;
end $$;
revoke all on function public.guard_tour_hotspot_limit() from public;
drop trigger if exists trg_guard_tour_hotspot_limit on public.indoor_tour_hotspots;
create trigger trg_guard_tour_hotspot_limit before insert on public.indoor_tour_hotspots
  for each row execute function public.guard_tour_hotspot_limit();

create or replace function public.guard_tour_scene_refs()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.indoor_floors f where f.id = new.floor_id
                 and f.hospital_id = new.hospital_id and f.branch_id = new.branch_id) then
    raise exception 'Floor does not belong to this hospital branch.';
  end if;
  if new.node_id is not null and not exists (select 1 from public.indoor_navigation_nodes n where n.id = new.node_id
                 and n.hospital_id = new.hospital_id and n.branch_id = new.branch_id) then
    raise exception 'Destination does not belong to this hospital branch.';
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.guard_tour_scene_refs() from public;
drop trigger if exists trg_guard_tour_scene_refs on public.indoor_tour_scenes;
create trigger trg_guard_tour_scene_refs before insert or update on public.indoor_tour_scenes
  for each row execute function public.guard_tour_scene_refs();

alter table public.indoor_tour_assets enable row level security;
alter table public.indoor_tour_scenes enable row level security;
alter table public.indoor_tour_hotspots enable row level security;

drop policy if exists tour_assets_select_admin on public.indoor_tour_assets;
create policy tour_assets_select_admin on public.indoor_tour_assets for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists tour_scenes_select_admin on public.indoor_tour_scenes;
create policy tour_scenes_select_admin on public.indoor_tour_scenes for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists tour_hotspots_select_admin on public.indoor_tour_hotspots;
create policy tour_hotspots_select_admin on public.indoor_tour_hotspots for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
-- Patients read published scenes through the server (which checks approved hospital registration).

revoke all on public.indoor_tour_assets, public.indoor_tour_scenes, public.indoor_tour_hotspots from anon, authenticated;
grant select on public.indoor_tour_assets, public.indoor_tour_scenes, public.indoor_tour_hotspots to authenticated;
grant select, insert, update, delete on public.indoor_tour_assets, public.indoor_tour_scenes, public.indoor_tour_hotspots to service_role;
