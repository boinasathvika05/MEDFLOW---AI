/**
 * Migration chain test: proves 001..010 apply cleanly (a) fresh, (b) a second time
 * (idempotent re-run), and (c) in two phases (001-003 first, then 004-010) like a
 * database that was only partly migrated.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const DIR = path.resolve('supabase/migrations');

const PREREQ = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create or replace function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;
  grant usage on schema auth to authenticated, anon, service_role;
  grant execute on function auth.jwt() to authenticated, anon, service_role;
  grant usage on schema public to authenticated, anon, service_role;
  create schema if not exists storage;
  create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
  create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null, created_at timestamptz not null default now());
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
  grant select on storage.buckets to anon, authenticated, service_role;
  do $$ begin if not exists (select 1 from pg_publication where pubname='supabase_realtime') then create publication supabase_realtime; end if; end $$;
`;

let failed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); console.log(`  PASS ${name}`); }
  catch (e) { failed++; console.error(`  FAIL ${name}\n    ${(e as Error).message}`); }
}

async function fresh(): Promise<PGlite> {
  const pg = new PGlite({ extensions: { pgcrypto } });
  await pg.waitReady;
  await pg.exec(PREREQ);
  return pg;
}

async function apply(pg: PGlite, file: string) {
  const sql = await fs.readFile(path.join(DIR, file), 'utf8');
  try { await pg.exec(sql); }
  catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
}

async function main() {
  const files = (await fs.readdir(DIR)).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
  assert.equal(files.length, 15, 'expected migrations 001..015');

  await test('fresh apply 001..010 succeeds in order', async () => {
    const pg = await fresh();
    for (const f of files) await apply(pg, f);
    const r = await pg.query<{ n: number }>(`select count(*)::int n from pg_proc where proname in ('verify_audit_log_chain','compute_audit_log_hash')`);
    assert.equal(r.rows[0].n, 2, '009 audit chain functions missing');
    await pg.close();
  });

  await test('re-running every migration a second time is idempotent', async () => {
    const pg = await fresh();
    for (const f of files) await apply(pg, f);
    for (const f of files) await apply(pg, f);
    await pg.close();
  });

  await test('partial database: 001-003 first, 004-010 afterwards', async () => {
    const pg = await fresh();
    for (const f of files.slice(0, 3)) await apply(pg, f);
    for (const f of files.slice(3)) await apply(pg, f);
    const r = await pg.query<{ c: number }>(`select count(*)::int c from information_schema.columns where table_name='audit_logs' and column_name in ('chain_seq','prev_hash','entry_hash')`);
    assert.equal(r.rows[0].c, 3);
    await pg.close();
  });

  await test('010 can be applied alone on top of 001-009 (already-deployed DB)', async () => {
    const pg = await fresh();
    for (const f of files.slice(0, 9)) await apply(pg, f);
    await apply(pg, files[9]);
    await pg.close();
  });

  await test('drifted DB (002 applied from an older variant, composite constraints missing): 004 self-heals', async () => {
    const pg = await fresh();
    for (const f of files.slice(0, 3)) await apply(pg, f);
    const cons = await pg.query<{ t: string; c: string }>(
      `select conrelid::regclass::text t, conname c from pg_constraint where connamespace='public'::regnamespace and (conname like 'uq\\_%' or conname like 'fk\\_%')`
    );
    for (const c of cons.rows) await pg.exec(`alter table ${c.t} drop constraint if exists ${c.c} cascade`);
    for (const f of files.slice(3)) await apply(pg, f);
    const r = await pg.query<{ n: number }>(`select count(*)::int n from pg_constraint where conname='uq_hospital_branches_hospital_id_id'`);
    assert.equal(r.rows[0].n, 1);
    await pg.close();
  });

  await test('all-in-one and catchup bundles equal concatenation of migrations (no drift)', async () => {
    const bundle = await fs.readFile(path.resolve('supabase/ALL_MIGRATIONS_001_to_010.sql'), 'utf8');
    const catchup = await fs.readFile(path.resolve('supabase/MIGRATIONS_004_to_010_CATCHUP.sql'), 'utf8');
    const core = files.filter((f) => Number(f.slice(0, 3)) <= 10);
    const feat = await fs.readFile(path.resolve('supabase/FEATURE_MIGRATIONS_011_to_015.sql'), 'utf8');
    for (const f of files.filter((x) => Number(x.slice(0, 3)) >= 11)) {
      const body = (await fs.readFile(path.join(DIR, f), 'utf8')).trim();
      assert.ok(feat.includes(body), `FEATURE bundle is stale: ${f} differs; run npm run build:migrations-bundle`);
    }
    for (const f of core) {
      const body = (await fs.readFile(path.join(DIR, f), 'utf8')).trim();
      assert.ok(bundle.includes(body), `ALL bundle is stale: ${f} differs; run npm run build:migrations-bundle`);
    }
    for (const f of core.slice(3)) {
      const body = (await fs.readFile(path.join(DIR, f), 'utf8')).trim();
      assert.ok(catchup.includes(body), `CATCHUP bundle is stale: ${f} differs; run npm run build:migrations-bundle`);
    }
  });

  await test('non-superuser fresh bundle (ALL_MIGRATIONS_001_to_010.sql) + idempotent rerun + 17-check post-verify', async () => {
    const pg = new PGlite({ extensions: { pgcrypto } });
    await pg.waitReady;
    // Simulate hosted Supabase: non-superuser migrator (`mediflow_migrator`),
    // `pgcrypto` installed in `extensions`, and `storage.objects` owned by `supabase_storage_admin`.
    await pg.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create role supabase_storage_admin nologin;
      create role mediflow_migrator nologin createrole;
      create schema if not exists extensions;
      create extension if not exists pgcrypto schema extensions;
      grant usage on schema extensions to public, mediflow_migrator, authenticated, service_role;
      create schema if not exists auth;
      create or replace function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;
      grant usage on schema auth to authenticated, anon, service_role, mediflow_migrator;
      grant execute on function auth.jwt() to authenticated, anon, service_role, mediflow_migrator;
      alter schema public owner to mediflow_migrator;
      grant all on schema public to mediflow_migrator;
      create schema if not exists storage;
      create table storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null, created_at timestamptz not null default now());
      alter table storage.objects enable row level security;
      alter table storage.objects owner to supabase_storage_admin;
      grant usage on schema storage to mediflow_migrator, anon, authenticated, service_role;
      grant select, insert on storage.buckets to mediflow_migrator;
      grant select on storage.buckets to service_role;
      grant select on storage.objects to mediflow_migrator, service_role;
      create publication supabase_realtime;
      alter publication supabase_realtime owner to mediflow_migrator;
      grant anon, authenticated, service_role to mediflow_migrator with admin option;
    `);

    const allBundle = await fs.readFile(path.resolve('supabase/ALL_MIGRATIONS_001_to_010.sql'), 'utf8');
    const postVerifySql = await fs.readFile(path.resolve('supabase/scripts/post_migration_verify_001_to_010.sql'), 'utf8');

    await pg.exec(`set role mediflow_migrator;`);
    // Verify we are genuinely NOT a superuser
    const roleInfo = await pg.query<{ usr: string; super_user: boolean }>(
      `select current_user as usr, (select rolsuper from pg_roles where rolname = current_user) as super_user`
    );
    assert.equal(roleInfo.rows[0].usr, 'mediflow_migrator');
    assert.equal(roleInfo.rows[0].super_user, false, 'Must run under non-superuser context');

    // Run fresh ALL bundle TWICE for idempotency
    await pg.exec(allBundle);
    await pg.exec(allBundle);

    // Run 17-check post-migration verification script under non-superuser service_role
    await pg.exec(`begin; set local role service_role;`);
    const verify = await pg.query<{ check_id: string; status: string; observed: string; expected: string }>(postVerifySql);
    await pg.exec(`rollback;`);
    assert.equal(verify.rows.length, 17, 'Expected 17 verification checks');
    const fails = verify.rows.filter((r) => r.status === 'FAIL');
    assert.equal(
      fails.length,
      0,
      `Fresh non-superuser post-verify had FAILs: ${fails.map((f) => `${f.check_id}: ${f.observed} (expected ${f.expected})`).join('; ')}`
    );
    // Check 16 should be WARN (non-superuser skipped storage.objects policy DDL, 5/5 buckets private)
    const storageCheck = verify.rows.find((r) => r.check_id === '16_private_storage_buckets');
    assert.equal(storageCheck?.status, 'WARN', 'Expected storage WARN when storage.objects is owned by supabase_storage_admin');
    assert.ok(storageCheck?.observed.includes('private_buckets=5/5'), `Expected 5/5 private buckets, got ${storageCheck?.observed}`);

    await pg.exec(`reset role;`);
    await pg.close();
  });

  await test('non-superuser catch-up (001-003 seeded -> preflight -> CATCHUP 004-010 -> rerun -> RLS & privilege proofs)', async () => {
    const pg = new PGlite({ extensions: { pgcrypto } });
    await pg.waitReady;
    await pg.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create role supabase_storage_admin nologin;
      create role mediflow_migrator nologin createrole;
      create schema if not exists extensions;
      create extension if not exists pgcrypto schema extensions;
      grant usage on schema extensions to public, mediflow_migrator, authenticated, service_role;
      create schema if not exists auth;
      create or replace function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;
      grant usage on schema auth to authenticated, anon, service_role, mediflow_migrator;
      grant execute on function auth.jwt() to authenticated, anon, service_role, mediflow_migrator;
      alter schema public owner to mediflow_migrator;
      grant all on schema public to mediflow_migrator;
      create schema if not exists storage;
      create table storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null, created_at timestamptz not null default now());
      alter table storage.objects enable row level security;
      alter table storage.objects owner to supabase_storage_admin;
      grant usage on schema storage to mediflow_migrator, anon, authenticated, service_role;
      grant select, insert on storage.buckets to mediflow_migrator;
      grant select on storage.buckets to service_role;
      grant select on storage.objects to mediflow_migrator, service_role;
      create publication supabase_realtime;
      alter publication supabase_realtime owner to mediflow_migrator;
      grant anon, authenticated, service_role to mediflow_migrator with admin option;
    `);

    await pg.exec(`set role mediflow_migrator;`);

    // 1. Apply 001..003 only (simulates live 34-table Supabase DB)
    for (const f of files.slice(0, 3)) await apply(pg, f);
    const tblCount34 = await pg.query<{ n: number }>(
      `select count(*)::int as n from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`
    );
    assert.equal(tblCount34.rows[0].n, 34, 'Expected 34 tables after 001-003');

    // 2. Simulate live DB messy grants + extra unallowlisted function in public + seeded existing records
    await pg.exec(`
      grant select, insert, update, delete, truncate on table public.audit_logs to service_role;
      grant references, trigger, truncate on table public.audit_logs to anon, authenticated;

      create or replace function public.unallowlisted_helper() returns text language sql as $$ select 'should-be-revoked'; $$;
      grant execute on function public.unallowlisted_helper() to public, anon, authenticated, service_role;

      insert into public.user_profiles (firebase_uid, email, full_name, platform_role, email_verified, active) values
        ('uid-super', 'super@mediflow.test', 'Super Admin', 'platform_super_admin', true, true),
        ('uid-admin-wide', 'admin-wide@mediflow.test', 'Wide Admin', 'hospital_admin', true, true),
        ('uid-admin-revoked', 'admin-revoked@mediflow.test', 'Revoked Admin', 'hospital_admin', true, true),
        ('uid-admin-a1', 'admin-a1@mediflow.test', 'Branch A1 Admin', 'hospital_admin', true, true),
        ('uid-staff-a2', 'staff-a2@mediflow.test', 'Branch A2 Staff', 'receptionist', true, true),
        ('uid-pat-1', 'boinasathvika05@gmail.com', 'Patient One', 'patient', true, true),
        ('uid-pat-2', 'pat2@mediflow.test', 'Patient Two', 'patient', true, true);

      insert into public.hospitals (id, mediflow_reg_number, legal_name, display_name, hospital_type, government_reg_number, registration_authority, address, state, district, pin_code, official_email, official_phone, onboarding_status, operational_active) values
        ('10000000-0000-0000-0000-000000000001', 'MFH-2026-100001', 'Hospital A Legal', 'Hospital A', 'General', 'REG-A', 'State Medical Board', '1 Main', 'TX', 'Travis', '78701', 'a@hosp.test', '555-0001', 'APPROVED', true),
        ('10000000-0000-0000-0000-000000000002', 'MFH-2026-100002', 'Hospital B Legal', 'Hospital B', 'General', 'REG-B', 'State Medical Board', '2 Main', 'TX', 'Dallas', '75201', 'b@hosp.test', '555-0002', 'APPROVED', true);

      insert into public.hospital_branches (id, hospital_id, branch_code, name, address, phone, city, active) values
        ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'A1', 'Branch A1', 'Addr A1', '555-1001', 'Austin', true),
        ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'A2', 'Branch A2', 'Addr A2', '555-1002', 'Austin', true),
        ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'B1', 'Branch B1', 'Addr B1', '555-2001', 'Dallas', true);

      -- Edge-case hospital_memberships:
      -- 1) Active wide hospital_admin (branch_id NULL) -> gets all_branches_access = true
      -- 2) Revoked hospital_admin with active=true AND revoked_at NOT NULL -> normalized to REVOKED + active=false + all_branches_access=false
      -- 3) Branch A1-only hospital_admin (branch_id = A1) -> stays branch-scoped
      insert into public.hospital_memberships (id, user_uid, hospital_id, branch_id, role, active, revoked_at) values
        ('30000000-0000-0000-0000-000000000001', 'uid-admin-wide', '10000000-0000-0000-0000-000000000001', null, 'hospital_admin', true, null),
        ('30000000-0000-0000-0000-000000000002', 'uid-admin-revoked', '10000000-0000-0000-0000-000000000001', null, 'hospital_admin', true, now() - interval '1 day'),
        ('30000000-0000-0000-0000-000000000003', 'uid-admin-a1', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'hospital_admin', true, null);

      insert into public.staff (id, hospital_id, branch_id, user_uid, full_name, email, staff_role) values
        ('35000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'uid-staff-a2', 'Branch A2 Staff', 'staff-a2@mediflow.test', 'Receptionist');

      insert into public.pharmacy_stores (id, hospital_id, branch_id, store_code, name, license_number) values
        ('36000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'PH-A1', 'Pharmacy A1', 'LIC-A1'),
        ('36000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'PH-A2', 'Pharmacy A2', 'LIC-A2'),
        ('36000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 'PH-B1', 'Pharmacy B1', 'LIC-B1');

      insert into public.notifications (id, hospital_id, branch_id, recipient_uid, recipient_role, category, notification_type, title, message) values
        ('37000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'uid-staff-a2', 'receptionist', 'announcement', 'branch_alert', 'Branch A2 Alert', 'Internal A2 alert');

      insert into public.patients (id, user_uid, full_name, email, phone) values
        ('40000000-0000-0000-0000-000000000001', 'uid-pat-1', 'Patient One', 'boinasathvika05@gmail.com', '555-9001'),
        ('40000000-0000-0000-0000-000000000002', 'uid-pat-2', 'Patient Two', 'pat2@mediflow.test', '555-9002');

      insert into public.patient_hospital_registrations (id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status) values
        ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'MRN-A1-1', 'ACTIVE'),
        ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'MRN-A2-2', 'INACTIVE');

      insert into public.patient_medical_documents (id, patient_id, hospital_id, branch_id, uploaded_by_uid, uploaded_by_role, category, title, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, is_private) values
        ('60000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'uid-pat-1', 'patient', 'Lab Report', 'Pat1 Lab A1', 'private-medical-records', 'hosp-a/pat-1/lab1.pdf', 'lab1.pdf', 'application/pdf', 1024, true);

      -- Seed 13 legacy audit_logs rows (mirrors live DB count)
      insert into public.audit_logs (actor_uid, actor_role, action, target_type, target_id, hospital_id, details)
      select 'uid-super', 'platform_super_admin', 'LEGACY_EVENT_' || g, 'hospitals', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', jsonb_build_object('seq', g)
      from generate_series(1, 13) g;
    `);

    // 3. Execute read-only preflight script before catch-up
    const preflightSql = await fs.readFile(path.resolve('supabase/scripts/preflight_catchup_004_to_010.sql'), 'utf8');
    await pg.exec(preflightSql);

    // 4. Execute CATCHUP bundle (004..010)
    const catchupBundle = await fs.readFile(path.resolve('supabase/MIGRATIONS_004_to_010_CATCHUP.sql'), 'utf8');
    await pg.exec(catchupBundle);

    // 5. Verify existing data preservation & deterministic backfills
    const hmRows = await pg.query<{ id: string; membership_status: string; active: boolean; all_branches_access: boolean }>(
      `select id::text, membership_status, active, all_branches_access from public.hospital_memberships order by id`
    );
    assert.equal(hmRows.rows.length, 3, 'All 3 hospital_memberships rows must be preserved');
    assert.deepEqual(hmRows.rows[0], { id: '30000000-0000-0000-0000-000000000001', membership_status: 'APPROVED', active: true, all_branches_access: true });
    assert.deepEqual(hmRows.rows[1], { id: '30000000-0000-0000-0000-000000000002', membership_status: 'REVOKED', active: false, all_branches_access: false });
    assert.deepEqual(hmRows.rows[2], { id: '30000000-0000-0000-0000-000000000003', membership_status: 'APPROVED', active: true, all_branches_access: false });

    // Insert a post-006 APPROVED + active=false row and re-run CATCHUP bundle to prove zero mutation on rerun
    await pg.exec(`
      insert into public.patient_hospital_registrations (id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, approved_at)
      values ('50000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 'MRN-B1-POST006', 'APPROVED', false, now());
    `);
    await pg.exec(catchupBundle);

    const phrPostRerun = await pg.query<{ id: string; registration_status: string; active: boolean; legacy_registration_status: string | null }>(
      `select id::text, registration_status, active, legacy_registration_status from public.patient_hospital_registrations order by id`
    );
    assert.equal(phrPostRerun.rows.length, 3);
    assert.equal(phrPostRerun.rows[0].registration_status, 'APPROVED');
    assert.equal(phrPostRerun.rows[0].active, true);
    assert.equal(phrPostRerun.rows[0].legacy_registration_status, 'ACTIVE');
    assert.equal(phrPostRerun.rows[1].registration_status, 'REVOKED');
    assert.equal(phrPostRerun.rows[1].active, false);
    assert.equal(phrPostRerun.rows[1].legacy_registration_status, 'INACTIVE');
    assert.equal(phrPostRerun.rows[2].registration_status, 'APPROVED');
    assert.equal(phrPostRerun.rows[2].active, false, 'Migration 006 rerun must NOT flip APPROVED+active=false back to true');

    // Verify all 13 legacy pre-009 audit_logs rows are preserved strictly untouched (append-only, never mutated)
    const auditCnt = await pg.query<{ n: number; hashed: number }>(
      `select count(*)::int as n, count(entry_hash)::int as hashed from public.audit_logs`
    );
    assert.equal(auditCnt.rows[0].n, 13, 'All 13 existing audit_logs rows must be preserved');
    assert.equal(auditCnt.rows[0].hashed, 0, 'Pre-009 immutable audit_logs rows must not be retroactively mutated');

    // 6. Verify unallowlisted function in public has ZERO EXECUTE for anon, PUBLIC, authenticated, AND service_role
    const fnPriv = await pg.query<{ anon: boolean; auth: boolean; svc: boolean }>(
      `select
         has_function_privilege('anon', 'public.unallowlisted_helper()', 'EXECUTE') as anon,
         has_function_privilege('authenticated', 'public.unallowlisted_helper()', 'EXECUTE') as auth,
         has_function_privilege('service_role', 'public.unallowlisted_helper()', 'EXECUTE') as svc`
    );
    assert.deepEqual(fnPriv.rows[0], { anon: false, auth: false, svc: false }, 'Unallowlisted function must have EXECUTE revoked from all app roles');

    // 7. Run 17-check post-migration verification script under non-superuser service_role (ZERO FAIL)
    const postVerifySql = await fs.readFile(path.resolve('supabase/scripts/post_migration_verify_001_to_010.sql'), 'utf8');
    await pg.exec(`begin; set local role service_role;`);
    const verify = await pg.query<{ check_id: string; status: string; observed: string; expected: string }>(postVerifySql);
    await pg.exec(`rollback;`);
    assert.equal(verify.rows.length, 17);
    const fails = verify.rows.filter((r) => r.status === 'FAIL');
    assert.equal(
      fails.length,
      0,
      `Catch-up non-superuser post-verify had FAILs: ${fails.map((f) => `${f.check_id}: ${f.observed} (expected ${f.expected})`).join('; ')}`
    );

    // 8. Negative RLS Proofs for newly closed security vulnerabilities
    // 8a. Patient 1 CANNOT reassign own document to Hospital B or Patient 2 (patient_med_docs_update_owner WITH CHECK)
    await pg.exec(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"uid-pat-1","email":"boinasathvika05@gmail.com"}', true);
    `);
    await assert.rejects(
      pg.query(
        `update public.patient_medical_documents
         set hospital_id = '10000000-0000-0000-0000-000000000002',
             branch_id = '20000000-0000-0000-0000-000000000003'
         where id = '60000000-0000-0000-0000-000000000001'`
      ),
      /row-level security/i,
      'Patient 1 must NOT reassign medical document to unapproved Hospital B'
    );
    await pg.exec(`rollback;`);

    await pg.exec(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"uid-pat-1","email":"boinasathvika05@gmail.com"}', true);
    `);
    await assert.rejects(
      pg.query(
        `update public.patient_medical_documents
         set patient_id = '40000000-0000-0000-0000-000000000002'
         where id = '60000000-0000-0000-0000-000000000001'`
      ),
      /row-level security/i,
      'Patient 1 must NOT reassign medical document to Patient 2'
    );
    await pg.exec(`rollback;`);

    await pg.exec(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"uid-pat-1","email":"boinasathvika05@gmail.com"}', true);
    `);
    const patStores = await pg.query<{ id: string; hospital_id: string }>(`select id::text, hospital_id::text from public.pharmacy_stores`);
    assert.equal(
      patStores.rows.some((r) => r.hospital_id === '10000000-0000-0000-0000-000000000002'),
      false,
      'Unapproved patient at Hospital B must NOT read Hospital B pharmacy_stores'
    );
    await pg.exec(`rollback;`);

    // 8b. Branch A1-only Admin CANNOT read/modify Branch A2 staff, pharmacy_stores, notifications, or registrations,
    //     and CANNOT move a Branch A1 medical document to Branch A2 (0 rows affected / RLS blocked)
    await pg.exec(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"uid-admin-a1","email":"admin-a1@mediflow.test"}', true);
    `);
    const a2Staff = await pg.query(`select id from public.staff where branch_id = '20000000-0000-0000-0000-000000000002'`);
    assert.equal(a2Staff.rows.length, 0, 'Branch A1 admin must NOT read Branch A2 staff');
    const a2Stores = await pg.query(`select id from public.pharmacy_stores where branch_id = '20000000-0000-0000-0000-000000000002'`);
    assert.equal(a2Stores.rows.length, 0, 'Branch A1 admin must NOT read Branch A2 pharmacy_stores');
    const a2Notifs = await pg.query(`select id from public.notifications where branch_id = '20000000-0000-0000-0000-000000000002'`);
    assert.equal(a2Notifs.rows.length, 0, 'Branch A1 admin must NOT read Branch A2 notifications');
    const a2Regs = await pg.query(`select id from public.patient_hospital_registrations where primary_branch_id = '20000000-0000-0000-0000-000000000002'`);
    assert.equal(a2Regs.rows.length, 0, 'Branch A1 admin must NOT read Branch A2 patient registrations');
    const moveDoc = await pg.query(
      `update public.patient_medical_documents
       set branch_id = '20000000-0000-0000-0000-000000000002'
       where id = '60000000-0000-0000-0000-000000000001'`
    );
    assert.equal(moveDoc.affectedRows ?? 0, 0, 'Branch A1 admin must affect 0 rows when trying to move medical doc to Branch A2');
    await pg.exec(`rollback;`);

    // 8c. service_role can SELECT user_profiles, SELECT/INSERT audit_logs (chained), and CANNOT UPDATE/DELETE/TRUNCATE audit_logs or user_login_history
    await pg.exec(`begin; set local role service_role;`);
    const prof = await pg.query<{ email: string }>(`select email from public.user_profiles where firebase_uid = 'uid-pat-1'`);
    assert.equal(prof.rows[0]?.email, 'boinasathvika05@gmail.com');
    const insAudit = await pg.query<{ chain_seq: string; prev_hash: string; entry_hash: string }>(
      `insert into public.audit_logs (actor_uid, actor_role, action, target_type, target_id, hospital_id, outcome)
       values ('uid-super', 'platform_super_admin', 'POST_CATCHUP_SMOKE', 'hospitals', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'SUCCESS')
       returning chain_seq::text, prev_hash, entry_hash`
    );
    assert.equal(insAudit.rows[0]?.chain_seq, '1', 'First post-009 audit row must start chain at seq 1');
    assert.equal(insAudit.rows[0]?.prev_hash, 'GENESIS', 'First post-009 audit row must link to GENESIS');
    assert.equal(insAudit.rows[0]?.entry_hash.length, 64, 'SHA-256 hex digest must be 64 chars');
    const chainOk = await pg.query<{ chain_valid: boolean; checked_rows: number }>(`select chain_valid, checked_rows from public.verify_audit_log_chain(500)`);
    assert.equal(chainOk.rows[0]?.chain_valid, true);
    assert.equal(chainOk.rows[0]?.checked_rows, 1);
    await pg.exec(`savepoint sp_audit_mut;`);
    await assert.rejects(pg.query(`update public.audit_logs set action = 'X'`), /permission denied/i);
    await pg.exec(`rollback to savepoint sp_audit_mut;`);
    await assert.rejects(pg.query(`delete from public.user_login_history`), /permission denied/i);
    await pg.exec(`rollback;`);

    await pg.exec(`reset role;`);
    await pg.close();
  });

  if (failed) { console.error(`\nmigration-chain: ${failed} failed`); process.exit(1); }
  console.log('\nmigration-chain: all passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
