-- 018: hospital gallery images, per-hospital paid features (analytics add-on, WhatsApp reminders),
-- WhatsApp consent and the reminder queue. All writes go through the server (service_role).

-- ---------------------------------------------------------------------------
-- 1. hospital_gallery_images (files live in the private `hospital-assets` bucket)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_gallery_images (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  storage_bucket text not null default 'hospital-assets' check (storage_bucket = 'hospital-assets'),
  storage_path text not null unique,
  caption text check (caption is null or char_length(caption) <= 120),
  sort_order integer not null default 0 check (sort_order between 0 and 100),
  uploaded_by_uid text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_gallery_hospital on public.hospital_gallery_images (hospital_id, sort_order, created_at);

-- A hospital may show at most 8 images (keeps the cinematic loop short and pages light).
create or replace function public.guard_gallery_limit()
returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.hospital_gallery_images where hospital_id = new.hospital_id) >= 8 then
    raise exception 'A hospital can show at most 8 images.';
  end if;
  return new;
end $$;
revoke all on function public.guard_gallery_limit() from public;
drop trigger if exists trg_guard_gallery_limit on public.hospital_gallery_images;
create trigger trg_guard_gallery_limit before insert on public.hospital_gallery_images
  for each row execute function public.guard_gallery_limit();

-- ---------------------------------------------------------------------------
-- 2. hospital_features (switched on per hospital by the platform owner)
-- ---------------------------------------------------------------------------
create table if not exists public.hospital_features (
  hospital_id uuid primary key references public.hospitals(id) on delete cascade,
  analytics_addon boolean not null default false,
  whatsapp_reminders boolean not null default false,
  updated_by_uid text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. WhatsApp consent (patient opt-in) and the reminder queue
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_consents (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{9,14}$'),
  consented boolean not null,
  language text not null default 'en' check (language in ('en','te','hi')),
  consented_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint ck_wa_consent_time check (not consented or consented_at is not null)
);

create table if not exists public.reminder_queue (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null references public.hospital_branches(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  kind text not null check (kind in ('APPT_24H','APPT_2H')),
  channel text not null default 'whatsapp' check (channel = 'whatsapp'),
  send_after timestamptz not null,
  status text not null default 'PENDING' check (status in ('PENDING','SENT','FAILED','SKIPPED')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  last_error text check (last_error is null or char_length(last_error) <= 300),
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (appointment_id, kind),
  constraint ck_reminder_sent check ((status = 'SENT') = (sent_at is not null))
);
create index if not exists idx_reminder_due on public.reminder_queue (send_after) where status = 'PENDING';
create index if not exists idx_reminder_hospital on public.reminder_queue (hospital_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS + grants (anon: nothing; authenticated: scoped SELECT only; service_role writes)
-- ---------------------------------------------------------------------------
alter table public.hospital_gallery_images enable row level security;
alter table public.hospital_features enable row level security;
alter table public.whatsapp_consents enable row level security;
alter table public.reminder_queue enable row level security;

drop policy if exists gallery_select_admin on public.hospital_gallery_images;
create policy gallery_select_admin on public.hospital_gallery_images for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists features_select_admin on public.hospital_features;
create policy features_select_admin on public.hospital_features for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role]));
drop policy if exists reminder_select_staff on public.reminder_queue;
create policy reminder_select_staff on public.reminder_queue for select to authenticated using (
  public.is_platform_super_admin() or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
  or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role]));
-- consents are read through the server only (no direct authenticated read)

revoke all on public.hospital_gallery_images, public.hospital_features, public.whatsapp_consents, public.reminder_queue from anon, authenticated;
grant select on public.hospital_gallery_images, public.hospital_features, public.reminder_queue to authenticated;
grant select, insert, update, delete on public.hospital_gallery_images to service_role;
grant select, insert, update on public.hospital_features to service_role;
grant select, insert, update on public.whatsapp_consents to service_role;
grant select, insert, update on public.reminder_queue to service_role;
