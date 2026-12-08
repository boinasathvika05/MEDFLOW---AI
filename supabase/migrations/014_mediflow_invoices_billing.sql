-- =============================================================================
-- MediFlow AI — Migration 014: Consultation invoices and billing
-- Additive. Money is integer paise/cents. Totals are enforced by a check
-- constraint; issued invoices are immutable except UNPAID -> PAID / VOID.
-- =============================================================================
begin;

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  branch_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  invoice_number text not null,
  status text not null default 'UNPAID' check (status in ('UNPAID', 'PAID', 'VOID')),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  subtotal_cents bigint not null check (subtotal_cents >= 0),
  tax_cents bigint not null default 0 check (tax_cents >= 0),
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  total_cents bigint not null check (total_cents >= 0),
  payment_method text check (payment_method is null or payment_method in ('CASH', 'CARD', 'UPI', 'INSURANCE', 'OTHER')),
  paid_at timestamptz,
  void_reason text,
  issued_by_uid text not null,
  issued_by_role text not null,
  created_at timestamptz not null default now(),
  constraint ck_invoice_total check (total_cents = subtotal_cents + tax_cents - discount_cents),
  constraint ck_invoice_paid check ((status = 'PAID') = (paid_at is not null and payment_method is not null)),
  constraint fk_invoice_hospital_branch foreign key (hospital_id, branch_id)
    references public.hospital_branches(hospital_id, id) on delete restrict,
  unique (hospital_id, invoice_number)
);

create table if not exists public.invoice_line_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  position integer not null check (position between 1 and 50),
  description text not null check (char_length(description) between 1 and 160),
  quantity integer not null check (quantity between 1 and 1000),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  line_total_cents bigint not null check (line_total_cents = quantity * unit_price_cents),
  unique (invoice_id, position)
);

create index if not exists idx_invoices_branch on public.invoices (hospital_id, branch_id, created_at desc);
create index if not exists idx_invoices_patient on public.invoices (patient_id, created_at desc);

create or replace function public.guard_invoice_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status <> 'UNPAID' then
    raise exception 'Paid or void invoices are immutable';
  end if;
  if new.status = 'UNPAID'
     or new.id <> old.id or new.hospital_id <> old.hospital_id or new.branch_id <> old.branch_id
     or new.patient_id <> old.patient_id or new.invoice_number <> old.invoice_number
     or new.subtotal_cents <> old.subtotal_cents or new.tax_cents <> old.tax_cents
     or new.discount_cents <> old.discount_cents or new.total_cents <> old.total_cents then
    raise exception 'Invoice amounts and identity are immutable; only mark paid or void';
  end if;
  return new;
end; $$;
revoke all on function public.guard_invoice_update() from public;
drop trigger if exists trg_guard_invoice_update on public.invoices;
create trigger trg_guard_invoice_update before update on public.invoices
  for each row execute function public.guard_invoice_update();

create or replace function public.guard_invoice_item_mutation()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.invoices i where i.id = new.invoice_id
               and i.created_at < now() - interval '1 minute') then
      raise exception 'Line items cannot be added to an issued invoice';
    end if;
    return new;
  end if;
  raise exception 'Invoice line items are immutable';
end; $$;
revoke all on function public.guard_invoice_item_mutation() from public;
drop trigger if exists trg_guard_invoice_item_mutation on public.invoice_line_items;
create trigger trg_guard_invoice_item_mutation before insert or update or delete on public.invoice_line_items
  for each row execute function public.guard_invoice_item_mutation();

alter table public.invoices enable row level security;
alter table public.invoice_line_items enable row level security;

drop policy if exists invoices_select_scoped on public.invoices;
create policy invoices_select_scoped on public.invoices
  for select to authenticated using (
    public.is_platform_super_admin()
    or public.has_hospital_role(hospital_id, array['hospital_admin'::public.platform_role])
    or public.is_own_patient_record(patient_id)
    or public.has_branch_access(hospital_id, branch_id, array['receptionist'::public.platform_role])
  );
drop policy if exists invoice_items_select_scoped on public.invoice_line_items;
create policy invoice_items_select_scoped on public.invoice_line_items
  for select to authenticated using (exists (select 1 from public.invoices i where i.id = invoice_id));

do $$
begin
  revoke all on table public.invoices from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.invoices from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.invoices from service_role;
    grant select, insert, update on table public.invoices to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.invoices from authenticated;
    grant select on table public.invoices to authenticated;
  end if;
end $$;

do $$
begin
  revoke all on table public.invoice_line_items from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.invoice_line_items from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on table public.invoice_line_items from service_role;
    grant select, insert on table public.invoice_line_items to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.invoice_line_items from authenticated;
    grant select on table public.invoice_line_items to authenticated;
  end if;
end $$;

commit;
