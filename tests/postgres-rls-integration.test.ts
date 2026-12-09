/**
 * Waitless Turn — Real PostgreSQL Row Level Security (RLS), Composite FK,
 * Function Privilege, Audit Immutability, Storage Policy, Realtime Publication
 * & Transactional RPC Integration Tests.
 *
 * IMPORTANT:
 * - Connects to a REAL PostgreSQL database:
 *     1) External disposable PostgreSQL via TEST_DATABASE_URL, OR
 *     2) Embedded disposable PostgreSQL 17 engine via @electric-sql/pglite
 *        when TEST_DATABASE_URL is unset (zero touch to MAIN Supabase!).
 * - NEVER relies on SQL regex checks to claim RLS security.
 * - Verifies `row_security_active(...) = true` under `SET LOCAL ROLE authenticated`
 *   to prove PostgreSQL genuinely enforces every RLS policy.
 * - NEVER runs against MAIN / production databases.
 *
 * Usage:
 *   # Disposable embedded PostgreSQL 17 (applies migrations 001..006 fresh):
 *   npx tsx tests/postgres-rls-integration.test.ts
 *   # External disposable PostgreSQL:
 *   APPLY_MIGRATIONS_TO_TEST_DB=true TEST_DATABASE_URL="postgresql://..." npx tsx tests/postgres-rls-integration.test.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

interface SqlClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
}

interface RlsTestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: RlsTestResult[] = [];

async function runTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, error: message });
    console.error(`  FAIL  ${name}\n        ${message}`);
  }
}

function wrapPgClient(client: PoolClient): SqlClient {
  return {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
      const res = await client.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount };
    },
    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
  };
}

function wrapPglite(pg: PGlite): SqlClient {
  return {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
      const res = await pg.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async exec(sql: string): Promise<void> {
      await pg.exec(sql);
    },
  };
}

/**
 * Impersonates a real PostgreSQL `authenticated` identity with Firebase JWT claims
 * inside a savepoint so RLS policies execute identically to Supabase PostgREST / Realtime,
 * then rolls back the savepoint so the parent transaction stays owner-scoped and clean.
 */
async function asAuthenticatedUser<T>(
  client: SqlClient,
  uid: string,
  email: string,
  fn: (c: SqlClient) => Promise<T>
): Promise<T> {
  const sp = `sp_auth_${Math.random().toString(36).slice(2, 10)}`;
  await client.query(`savepoint ${sp}`);
  try {
    const claims = JSON.stringify({
      sub: uid,
      email,
      role: 'authenticated',
      aud: 'authenticated',
    });
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
    await client.query(`set local role authenticated`);
    return await fn(client);
  } finally {
    await client.query(`rollback to savepoint ${sp}`);
    await client.query(`release savepoint ${sp}`);
  }
}

async function asRole<T>(
  client: SqlClient,
  roleName: 'anon' | 'authenticated' | 'service_role',
  fn: (c: SqlClient) => Promise<T>
): Promise<T> {
  const sp = `sp_role_${Math.random().toString(36).slice(2, 10)}`;
  await client.query(`savepoint ${sp}`);
  try {
    await client.query(`set local role ${roleName}`);
    return await fn(client);
  } finally {
    await client.query(`rollback to savepoint ${sp}`);
    await client.query(`release savepoint ${sp}`);
  }
}

async function expectSqlError(
  client: SqlClient,
  fn: (c: SqlClient) => Promise<unknown>,
  expectedPattern?: RegExp
): Promise<void> {
  const sp = `sp_err_${Math.random().toString(36).slice(2, 10)}`;
  await client.query(`savepoint ${sp}`);
  let threw = false;
  try {
    await fn(client);
  } catch (err) {
    threw = true;
    if (expectedPattern) {
      const msg = err instanceof Error ? err.message : String(err);
      assert.match(msg, expectedPattern, `Unexpected SQL error message: ${msg}`);
    }
  } finally {
    await client.query(`rollback to savepoint ${sp}`);
    await client.query(`release savepoint ${sp}`);
  }
  assert.equal(threw, true, 'Expected PostgreSQL to reject the operation, but it succeeded');
}

// Deterministic test UUIDs
const IDS = {
  hospA: 'a1000000-0000-4000-8000-000000000001',
  hospB: 'b2000000-0000-4000-8000-000000000002',
  hospSusp: 'c3000000-0000-4000-8000-000000000003',
  branchA1: 'a1000000-0000-4000-8000-000000000011',
  branchA2: 'a1000000-0000-4000-8000-000000000012',
  branchB1: 'b2000000-0000-4000-8000-000000000021',
  branchSusp1: 'c3000000-0000-4000-8000-000000000031',
  deptA1: 'a1000000-0000-4000-8000-000000000101',
  deptA2: 'a1000000-0000-4000-8000-000000000102',
  deptB1: 'b2000000-0000-4000-8000-000000000201',
  docA1: 'a1000000-0000-4000-8000-000000000301',
  docA2: 'a1000000-0000-4000-8000-000000000302',
  docB1: 'b2000000-0000-4000-8000-000000000303',
  pat1: 'd4000000-0000-4000-8000-000000000401',
  pat2: 'd4000000-0000-4000-8000-000000000402',
  pat3: 'd4000000-0000-4000-8000-000000000403',
  pat4: 'd4000000-0000-4000-8000-000000000404',
  regPat1A: 'd4000000-0000-4000-8000-000000000411',
  regPat2A: 'd4000000-0000-4000-8000-000000000412',
  regPat2B: 'd4000000-0000-4000-8000-000000000413',
  regPat3APending: 'd4000000-0000-4000-8000-000000000414',
  apptA1Pat1: 'e5000000-0000-4000-8000-000000000501',
  apptA2Pat2: 'e5000000-0000-4000-8000-000000000502',
  apptB1Pat2: 'e5000000-0000-4000-8000-000000000503',
  sessionA1: 'f6000000-0000-4000-8000-000000000601',
  sessionA2: 'f6000000-0000-4000-8000-000000000602',
  sessionB1: 'f6000000-0000-4000-8000-000000000603',
  storeA1: '17000000-0000-4000-8000-000000000701',
  storeA2: '17000000-0000-4000-8000-000000000702',
  storeB1: '17000000-0000-4000-8000-000000000703',
  invA1: '17000000-0000-4000-8000-000000000711',
  invA2: '17000000-0000-4000-8000-000000000712',
  orderA1Pat1: '18000000-0000-4000-8000-000000000801',
  orderA2Pat2: '18000000-0000-4000-8000-000000000802',
  orderB1Pat2: '18000000-0000-4000-8000-000000000803',
  medDocPat1Lab: '19000000-0000-4000-8000-000000000901',
  medDocPat1Rx: '19000000-0000-4000-8000-000000000902',
  medDocPat2Lab: '19000000-0000-4000-8000-000000000903',
  docReq1: '20000000-0000-4000-8000-000000001001',
  docApproval1: '20000000-0000-4000-8000-000000001002',
  docAuthCode1: '20000000-0000-4000-8000-000000001003',
  docSession1: '20000000-0000-4000-8000-000000001004',
  floorA1: '21000000-0000-4000-8000-000000001101',
  floorA2: '21000000-0000-4000-8000-000000001102',
  floorB1: '21000000-0000-4000-8000-000000001103',
  nodeA1: '22000000-0000-4000-8000-000000001201',
  nodeA1b: '22000000-0000-4000-8000-000000001211',
  nodeA2: '22000000-0000-4000-8000-000000001202',
  nodeA2b: '22000000-0000-4000-8000-000000001212',
  nodeB1: '22000000-0000-4000-8000-000000001203',
  edgeA1: '22000000-0000-4000-8000-000000001221',
  edgeA2: '22000000-0000-4000-8000-000000001222',
  beaconA1: '23000000-0000-4000-8000-000000001301',
  beaconA2: '23000000-0000-4000-8000-000000001302',
  promoA1: '24000000-0000-4000-8000-000000001401',
  promoA2: '24000000-0000-4000-8000-000000001402',
  promoHospWide: '24000000-0000-4000-8000-000000001403',
  auditEventA1: '25000000-0000-4000-8000-000000001501',
  auditEventA2: '25000000-0000-4000-8000-000000001502',
  docUbmA1: 'a1000000-0000-4000-8000-000000000311',
  docPendingA1: 'a1000000-0000-4000-8000-000000000312',
  docSuspendedA1: 'a1000000-0000-4000-8000-000000000313',
};

const UIDS = {
  superAdmin: 'rls-test-uid-super-admin',
  adminA: 'rls-test-uid-admin-a',
  adminA1Only: 'rls-test-uid-admin-a1-only',
  adminB: 'rls-test-uid-admin-b',
  adminRevoked: 'rls-test-uid-admin-revoked',
  adminSuspended: 'rls-test-uid-admin-suspended',
  recA1: 'rls-test-uid-rec-a1',
  pharmA1: 'rls-test-uid-pharm-a1',
  docA1: 'rls-test-uid-doc-a1',
  docB1: 'rls-test-uid-doc-b1',
  branchOnlyUbmA1: 'rls-test-uid-ubm-doc-a1',
  pendingDocA1: 'rls-test-uid-pending-doc-a1',
  suspendedDocA1: 'rls-test-uid-suspended-doc-a1',
  pat1: 'rls-test-uid-pat-1',
  pat2: 'rls-test-uid-pat-2',
  pat3: 'rls-test-uid-pat-3',
  pat4: 'rls-test-uid-pat-4',
};

async function ensureVanillaPostgresPrereqs(client: SqlClient, includeSupabaseSim: boolean): Promise<void> {
  await client.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin bypassrls;
      end if;
    end $$;

    create schema if not exists auth;
    create or replace function auth.jwt()
    returns jsonb
    language sql
    stable
    as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
    $$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant execute on function auth.jwt() to authenticated, anon, service_role;
    grant usage on schema public to authenticated, anon, service_role;
  `);

  if (includeSupabaseSim) {
    // Provision minimal Supabase-equivalent storage schema + supabase_realtime publication
    // so Migrations 004 and 006 Storage policies & Realtime publication blocks execute and are tested live.
    await client.exec(`
      create schema if not exists storage;
      create table if not exists storage.buckets (
        id text primary key,
        name text not null,
        public boolean not null default false,
        file_size_limit bigint,
        allowed_mime_types text[]
      );
      create table if not exists storage.objects (
        id uuid primary key default gen_random_uuid(),
        bucket_id text not null references storage.buckets(id),
        name text not null,
        created_at timestamptz not null default now()
      );
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated, service_role;
      grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
      grant select on storage.buckets to anon, authenticated, service_role;

      -- Permissive baseline policy on storage.objects to prove 004 RESTRICTIVE policies override it
      drop policy if exists test_allow_all_objects on storage.objects;
      create policy test_allow_all_objects on storage.objects
        for all to anon, authenticated
        using (true) with check (true);

      do $$ begin
        if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
          create publication supabase_realtime;
        end if;
      end $$;
    `);
  }
}

async function applyMigrationsAndVerifyLegacy006(client: SqlClient, applyMigrations: boolean): Promise<void> {
  if (!applyMigrations) {
    return;
  }

  const pre006Files = [
    '001_mediflow_phase1_schema.sql',
    '002_mediflow_clinical_operations_schema.sql',
    '003_mediflow_pharmacy_and_medical_records_schema.sql',
    '004_mediflow_rls_and_transactional_ops.sql',
    '005_mediflow_enterprise_expansion.sql',
  ];

  for (const file of pre006Files) {
    const sql = await fs.readFile(path.resolve('supabase/migrations', file), 'utf8');
    await client.exec(sql);
  }

  // Test Migration 006 preflight & legacy ACTIVE/INACTIVE preservation against real pre-006 rows!
  await runTest('Migration 006/LegacyPreservation: Preflight query & legacy ACTIVE/INACTIVE conversion preserves 100% of rows', async () => {
    const legacyHosp = '99000000-0000-4000-8000-000000000001';
    const legacyBranch = '99000000-0000-4000-8000-000000000011';
    const legacyPatActive = '99000000-0000-4000-8000-000000000101';
    const legacyPatInactive = '99000000-0000-4000-8000-000000000102';
    const legacyRegActive = '99000000-0000-4000-8000-000000000201';
    const legacyRegInactive = '99000000-0000-4000-8000-000000000202';

    await client.query(
      `insert into public.hospitals (
         id, mediflow_reg_number, legal_name, display_name, hospital_type,
         government_reg_number, registration_authority, address, state, district, pin_code,
         official_email, official_phone, onboarding_status, operational_active
       ) values (
         $1, 'MFH-2026-880001', 'Legacy Hospital Legal', 'Legacy Hospital', 'General',
         'GOV-LEG-1', 'State Board', '1 Legacy Rd', 'ST', 'DT', '100001',
         'legacy@mediflow.test', '+15558801', 'APPROVED', true
       )`,
      [legacyHosp]
    );
    await client.query(
      `insert into public.hospital_branches (id, hospital_id, branch_code, name, address, city, phone)
       values ($1, $2, 'L1', 'Legacy Main', '1 Legacy Rd', 'CityL', '+15558802')`,
      [legacyBranch, legacyHosp]
    );
    await client.query(
      `insert into public.patients (id, full_name, phone)
       values ($1, 'Legacy Active Pat', '+15558811'), ($2, 'Legacy Inactive Pat', '+15558812')`,
      [legacyPatActive, legacyPatInactive]
    );
    await client.query(
      `insert into public.patient_hospital_registrations (
         id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status
       ) values
         ($1, $3, $5, $6, 'MRN-LEG-1', 'ACTIVE'),
         ($2, $4, $5, $6, 'MRN-LEG-2', 'INACTIVE')`,
      [legacyRegActive, legacyRegInactive, legacyPatActive, legacyPatInactive, legacyHosp, legacyBranch]
    );

    // Run read-only preflight script to confirm exact SQL validity
    const preflightSql = await fs.readFile(path.resolve('supabase/scripts/preflight_migration_006.sql'), 'utf8');
    await client.exec(preflightSql);

    // Apply Migration 006 now
    const sql006 = await fs.readFile(
      path.resolve('supabase/migrations', '006_mediflow_patient_registration_approval.sql'),
      'utf8'
    );
    await client.exec(sql006);

    // Run read-only preflight_migration_007.sql before applying Migration 007
    const preflight007Sql = await fs.readFile(path.resolve('supabase/scripts/preflight_migration_007.sql'), 'utf8');
    const preflight007Res = await client.query<{ check_name: string; violation_count: number }>(preflight007Sql);
    const blocking007 = preflight007Res.rows.filter(
      (r) => !r.check_name.startsWith('13_') && Number(r.violation_count) > 0
    );
    assert.deepEqual(blocking007, [], `Preflight 007 must have zero blocking violations: ${JSON.stringify(blocking007)}`);

    // Apply Migration 007
    const sql007 = await fs.readFile(
      path.resolve('supabase/migrations', '007_mediflow_rls_fk_and_schema_hardening.sql'),
      'utf8'
    );
    await client.exec(sql007);

    // Apply Migration 008 (anon/PUBLIC privilege lockdown)
    const sql008 = await fs.readFile(
      path.resolve('supabase/migrations', '008_mediflow_anon_lockdown.sql'),
      'utf8'
    );
    await client.exec(sql008);

    // Apply Migration 009 (audit_logs SHA-256 hash chain, encrypted columns & soft-delete/retention)
    const sql009 = await fs.readFile(
      path.resolve('supabase/migrations', '009_mediflow_audit_hash_chain_encryption_and_retention.sql'),
      'utf8'
    );
    await client.exec(sql009);

    // Apply Migration 010 (deployed DB grants & append-only audit remediation)
    const sql010 = await fs.readFile(
      path.resolve('supabase/migrations', '010_mediflow_deployed_db_grants_and_audit_fix.sql'),
      'utf8'
    );
    await client.exec(sql010);

    // Re-apply 004..010 once more to verify strict idempotency!
    for (const file of [
      '004_mediflow_rls_and_transactional_ops.sql',
      '005_mediflow_enterprise_expansion.sql',
      '006_mediflow_patient_registration_approval.sql',
      '007_mediflow_rls_fk_and_schema_hardening.sql',
      '008_mediflow_anon_lockdown.sql',
      '009_mediflow_audit_hash_chain_encryption_and_retention.sql',
      '010_mediflow_deployed_db_grants_and_audit_fix.sql',
    ]) {
      const sql = await fs.readFile(path.resolve('supabase/migrations', file), 'utf8');
      await client.exec(sql);
    }

    const rows = await client.query<{
      id: string;
      registration_status: string;
      legacy_registration_status: string;
      active: boolean;
      approved_at: string | null;
      revoked_at: string | null;
    }>(
      `select id, registration_status, legacy_registration_status, active, approved_at, revoked_at
       from public.patient_hospital_registrations
       where id in ($1, $2)
       order by id`,
      [legacyRegActive, legacyRegInactive]
    );
    assert.equal(rows.rows.length, 2, 'Zero rows may be dropped during 006 migration');
    const rActive = rows.rows.find((r) => r.id === legacyRegActive)!;
    const rInactive = rows.rows.find((r) => r.id === legacyRegInactive)!;

    assert.equal(rActive.registration_status, 'APPROVED');
    assert.equal(rActive.legacy_registration_status, 'ACTIVE');
    assert.equal(rActive.active, true);
    assert.ok(rActive.approved_at);

    assert.equal(rInactive.registration_status, 'REVOKED');
    assert.equal(rInactive.legacy_registration_status, 'INACTIVE');
    assert.equal(rInactive.active, false);
    assert.ok(rInactive.revoked_at);
  });
}

async function seedFixture(client: SqlClient): Promise<void> {
  const existingSuper = await client.query<{ firebase_uid: string; email: string }>(
    `select firebase_uid, email from public.user_profiles where platform_role = 'platform_super_admin' limit 1`
  );
  if (existingSuper.rows.length > 0) {
    UIDS.superAdmin = existingSuper.rows[0].firebase_uid;
  } else {
    await client.query(
      `insert into public.user_profiles (firebase_uid, email, full_name, platform_role, email_verified, active)
       values ($1, 'rls-super@mediflow.test', 'RLS Super Admin', 'platform_super_admin', true, true)`,
      [UIDS.superAdmin]
    );
  }

  const users: Array<[string, string, string, string]> = [
    [UIDS.adminA, 'rls-admin-a@mediflow.test', 'Admin A', 'hospital_admin'],
    [UIDS.adminA1Only, 'rls-admin-a1-only@mediflow.test', 'Admin A1 Branch-Only', 'hospital_admin'],
    [UIDS.adminB, 'rls-admin-b@mediflow.test', 'Admin B', 'hospital_admin'],
    [UIDS.adminRevoked, 'rls-admin-revoked@mediflow.test', 'Revoked Admin', 'hospital_admin'],
    [UIDS.adminSuspended, 'rls-admin-susp@mediflow.test', 'Suspended Admin', 'hospital_admin'],
    [UIDS.recA1, 'rls-rec-a1@mediflow.test', 'Reception A1', 'receptionist'],
    [UIDS.pharmA1, 'rls-pharm-a1@mediflow.test', 'Pharmacist A1', 'pharmacist'],
    [UIDS.docA1, 'rls-doc-a1@mediflow.test', 'Doctor A1', 'doctor'],
    [UIDS.docB1, 'rls-doc-b1@mediflow.test', 'Doctor B1', 'doctor'],
    [UIDS.branchOnlyUbmA1, 'rls-ubm-doc-a1@mediflow.test', 'UBM Doctor A1 Only', 'doctor'],
    [UIDS.pendingDocA1, 'rls-pending-doc-a1@mediflow.test', 'Pending Doctor A1', 'doctor'],
    [UIDS.suspendedDocA1, 'rls-suspended-doc-a1@mediflow.test', 'Suspended Doctor A1', 'doctor'],
    [UIDS.pat1, 'rls-pat-1@mediflow.test', 'Patient One', 'patient'],
    [UIDS.pat2, 'rls-pat-2@mediflow.test', 'Patient Two', 'patient'],
    [UIDS.pat3, 'rls-pat-3@mediflow.test', 'Patient Three (Pending)', 'patient'],
    [UIDS.pat4, 'rls-pat-4@mediflow.test', 'Patient Four (Unregistered)', 'patient'],
  ];

  for (const [uid, email, fullName, role] of users) {
    await client.query(
      `insert into public.user_profiles (firebase_uid, email, full_name, platform_role, email_verified, active)
       values ($1, $2, $3, $4::public.platform_role, true, true)`,
      [uid, email, fullName, role]
    );
  }

  // Hospitals: A (Approved+Active), B (Approved+Active), Suspended (SUSPENDED + operational_active = false)
  await client.query(
    `insert into public.hospitals (
       id, mediflow_reg_number, legal_name, display_name, hospital_type,
       government_reg_number, registration_authority, address, state, district, pin_code,
       official_email, official_phone, onboarding_status, operational_active
     ) values
       ($1, 'MFH-2026-990001', 'Hospital Alpha Legal', 'Hospital Alpha', 'Multi-Specialty',
        'GOV-A-9901', 'State Health Board', '1 Alpha Way', 'StateA', 'DistA', '500001',
        'alpha@mediflow.test', '+15550001', 'APPROVED', true),
       ($2, 'MFH-2026-990002', 'Hospital Beta Legal', 'Hospital Beta', 'Multi-Specialty',
        'GOV-B-9902', 'State Health Board', '2 Beta Way', 'StateB', 'DistB', '500002',
        'beta@mediflow.test', '+15550002', 'APPROVED', true),
       ($3, 'MFH-2026-990003', 'Hospital Suspended Legal', 'Hospital Suspended', 'Clinic',
        'GOV-S-9903', 'State Health Board', '3 Gamma Way', 'StateC', 'DistC', '500003',
        'susp@mediflow.test', '+15550003', 'SUSPENDED', false)`,
    [IDS.hospA, IDS.hospB, IDS.hospSusp]
  );

  // Branches
  await client.query(
    `insert into public.hospital_branches (id, hospital_id, branch_code, name, address, city, phone)
     values
       ($1, $5, 'A1', 'Alpha North', '10 North', 'CityA', '+1555101'),
       ($2, $5, 'A2', 'Alpha South', '20 South', 'CityA', '+1555102'),
       ($3, $6, 'B1', 'Beta Central', '30 Central', 'CityB', '+1555201'),
       ($4, $7, 'S1', 'Suspended Branch', '40 Closed', 'CityC', '+1555301')`,
    [IDS.branchA1, IDS.branchA2, IDS.branchB1, IDS.branchSusp1, IDS.hospA, IDS.hospB, IDS.hospSusp]
  );

  // Memberships (including branch-restricted admin A1, UBM-only doctor A1, pending/suspended/revoked memberships)
  await client.query(
    `insert into public.hospital_memberships (user_uid, hospital_id, branch_id, role, active, revoked_at, membership_status, all_branches_access)
     values
       ($1, $9, null, 'hospital_admin', true, null, 'APPROVED', true),
       ($2, $10, null, 'hospital_admin', true, null, 'APPROVED', true),
       ($3, $9, $12, 'hospital_admin', false, now(), 'REVOKED', false),
       ($4, $11, $14, 'hospital_admin', true, null, 'APPROVED', true),
       ($5, $9, $12, 'receptionist', true, null, 'APPROVED', false),
       ($6, $9, $12, 'pharmacist', true, null, 'APPROVED', false),
       ($7, $9, $12, 'doctor', true, null, 'APPROVED', false),
       ($8, $10, $13, 'doctor', true, null, 'APPROVED', false),
       ($15, $9, $12, 'hospital_admin', true, null, 'APPROVED', false),
       ($16, $9, $12, 'doctor', false, null, 'PENDING', false),
       ($17, $9, $12, 'doctor', false, null, 'SUSPENDED', false)`,
    [
      UIDS.adminA,
      UIDS.adminB,
      UIDS.adminRevoked,
      UIDS.adminSuspended,
      UIDS.recA1,
      UIDS.pharmA1,
      UIDS.docA1,
      UIDS.docB1,
      IDS.hospA,
      IDS.hospB,
      IDS.hospSusp,
      IDS.branchA1,
      IDS.branchB1,
      IDS.branchSusp1,
      UIDS.adminA1Only,
      UIDS.pendingDocA1,
      UIDS.suspendedDocA1,
    ]
  );

  // Branch-only membership via user_branch_memberships (NO hospital_memberships row) + pending UBM row
  await client.query(
    `insert into public.user_branch_memberships (user_uid, hospital_id, branch_id, role, membership_status, active)
     values
       ($1, $3, $4, 'doctor', 'APPROVED', true),
       ($2, $3, $4, 'doctor', 'PENDING', false)`,
    [UIDS.branchOnlyUbmA1, UIDS.pendingDocA1, IDS.hospA, IDS.branchA1]
  );

  // Departments
  await client.query(
    `insert into public.departments (id, hospital_id, branch_id, code, name, floor, wing)
     values
       ($1, $4, $6, 'CARD', 'Cardiology', '2', 'East'),
       ($2, $4, $7, 'ORTH', 'Orthopedics', '3', 'West'),
       ($3, $5, $8, 'NEUR', 'Neurology', '4', 'North')`,
    [IDS.deptA1, IDS.deptA2, IDS.deptB1, IDS.hospA, IDS.hospB, IDS.branchA1, IDS.branchA2, IDS.branchB1]
  );

  // Doctors (including UBM-only doctor A1, pending doctor A1, and suspended doctor A1)
  await client.query(
    `insert into public.doctors (
       id, hospital_id, branch_id, department_id, user_uid,
       full_name, email, specialization, license_number, room_number
     ) values
       ($1, $4, $6, $9, $12, 'Dr. Alpha One', 'doc-a1@mediflow.test', 'Cardiology', 'LIC-A1-99', '201'),
       ($2, $4, $7, $10, null, 'Dr. Alpha Two', 'doc-a2@mediflow.test', 'Orthopedics', 'LIC-A2-99', '301'),
       ($3, $5, $8, $11, $13, 'Dr. Beta One', 'doc-b1@mediflow.test', 'Neurology', 'LIC-B1-99', '401'),
       ($14, $4, $6, $9, $17, 'Dr. UBM Alpha One', 'ubm-doc-a1@mediflow.test', 'Cardiology', 'LIC-A1-UBM', '202'),
       ($15, $4, $6, $9, $18, 'Dr. Pending Alpha One', 'pending-doc-a1@mediflow.test', 'Cardiology', 'LIC-A1-PEND', '203'),
       ($16, $4, $6, $9, $19, 'Dr. Suspended Alpha One', 'suspended-doc-a1@mediflow.test', 'Cardiology', 'LIC-A1-SUSP', '204')`,
    [
      IDS.docA1,
      IDS.docA2,
      IDS.docB1,
      IDS.hospA,
      IDS.hospB,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
      IDS.deptA1,
      IDS.deptA2,
      IDS.deptB1,
      UIDS.docA1,
      UIDS.docB1,
      IDS.docUbmA1,
      IDS.docPendingA1,
      IDS.docSuspendedA1,
      UIDS.branchOnlyUbmA1,
      UIDS.pendingDocA1,
      UIDS.suspendedDocA1,
    ]
  );

  // Patients & Hospital Registrations
  await client.query(
    `insert into public.patients (id, user_uid, full_name, phone, email)
     values
       ($1, $5, 'Patient One', '+15559001', 'rls-pat-1@mediflow.test'),
       ($2, $6, 'Patient Two', '+15559002', 'rls-pat-2@mediflow.test'),
       ($3, $7, 'Patient Three', '+15559003', 'rls-pat-3@mediflow.test'),
       ($4, $8, 'Patient Four', '+15559004', 'rls-pat-4@mediflow.test')`,
    [IDS.pat1, IDS.pat2, IDS.pat3, IDS.pat4, UIDS.pat1, UIDS.pat2, UIDS.pat3, UIDS.pat4]
  );

  await client.query(
    `insert into public.patient_hospital_registrations (
       id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, approved_at
     ) values
       ($1, $5, $8, $10, 'MRN-A-1001', 'APPROVED', true, now()),
       ($2, $6, $8, $11, 'MRN-A-1002', 'APPROVED', true, now()),
       ($3, $6, $9, $12, 'MRN-B-2002', 'APPROVED', true, now()),
       ($4, $7, $8, $10, 'MRN-A-1003', 'PENDING', false, null)`,
    [
      IDS.regPat1A,
      IDS.regPat2A,
      IDS.regPat2B,
      IDS.regPat3APending,
      IDS.pat1,
      IDS.pat2,
      IDS.pat3,
      IDS.hospA,
      IDS.hospB,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
    ]
  );

  // Appointments
  await client.query(
    `insert into public.appointments (
       id, hospital_id, branch_id, department_id, doctor_id, patient_id,
       patient_registration_id, booking_code, appointment_date, time_slot
     ) values
       ($1, $4, $6, $9, $12, $15, $17, 'BK-RLS-A1', current_date, '09:00'),
       ($2, $4, $7, $10, $13, $16, $18, 'BK-RLS-A2', current_date, '10:00'),
       ($3, $5, $8, $11, $14, $16, $19, 'BK-RLS-B1', current_date, '11:00')`,
    [
      IDS.apptA1Pat1,
      IDS.apptA2Pat2,
      IDS.apptB1Pat2,
      IDS.hospA,
      IDS.hospB,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
      IDS.deptA1,
      IDS.deptA2,
      IDS.deptB1,
      IDS.docA1,
      IDS.docA2,
      IDS.docB1,
      IDS.pat1,
      IDS.pat2,
      IDS.regPat1A,
      IDS.regPat2A,
      IDS.regPat2B,
    ]
  );

  // Queue Sessions & Entries
  await client.query(
    `insert into public.queue_sessions (id, hospital_id, branch_id, department_id, doctor_id, session_date)
     values
       ($1, $4, $6, $9, $12, current_date),
       ($2, $4, $7, $10, $13, current_date),
       ($3, $5, $8, $11, $14, current_date)`,
    [
      IDS.sessionA1,
      IDS.sessionA2,
      IDS.sessionB1,
      IDS.hospA,
      IDS.hospB,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
      IDS.deptA1,
      IDS.deptA2,
      IDS.deptB1,
      IDS.docA1,
      IDS.docA2,
      IDS.docB1,
    ]
  );

  await client.query(
    `select public.rpc_queue_enqueue($1, $2, 'appointment', 'normal', $3, null, 'Follow-up', $4, 'receptionist')`,
    [IDS.sessionA1, IDS.pat1, IDS.apptA1Pat1, UIDS.recA1]
  );
  await client.query(
    `select public.rpc_queue_enqueue($1, $2, 'appointment', 'normal', $3, null, 'Ortho check', $4, 'hospital_admin')`,
    [IDS.sessionA2, IDS.pat2, IDS.apptA2Pat2, UIDS.adminA]
  );
  await client.query(
    `select public.rpc_queue_enqueue($1, $2, 'appointment', 'normal', $3, null, 'Neuro check', $4, 'hospital_admin')`,
    [IDS.sessionB1, IDS.pat2, IDS.apptB1Pat2, UIDS.adminB]
  );

  // Notifications
  await client.query(
    `insert into public.notifications (
       hospital_id, branch_id, patient_id, recipient_role, category, notification_type, title, message
     ) values
       ($1, $2, $4, 'patient', 'queue', 'check-in', 'Patient 1 Checked In', 'Token ready'),
       ($1, $3, $5, 'patient', 'queue', 'check-in', 'Patient 2 Checked In', 'Token ready')`,
    [IDS.hospA, IDS.branchA1, IDS.branchA2, IDS.pat1, IDS.pat2]
  );

  // Pharmacy Stores, Inventory & Orders
  await client.query(
    `insert into public.pharmacy_stores (id, hospital_id, branch_id, store_code, name, license_number)
     values
       ($1, $4, $6, 'PH-A1', 'Alpha North Pharmacy', 'PHL-A1'),
       ($2, $4, $7, 'PH-A2', 'Alpha South Pharmacy', 'PHL-A2'),
       ($3, $5, $8, 'PH-B1', 'Beta Pharmacy', 'PHL-B1')`,
    [IDS.storeA1, IDS.storeA2, IDS.storeB1, IDS.hospA, IDS.hospB, IDS.branchA1, IDS.branchA2, IDS.branchB1]
  );

  await client.query(
    `insert into public.pharmacy_inventory_items (
       id, hospital_id, branch_id, pharmacy_store_id, sku, medicine_name, dosage_form,
       batch_number, expiry_date, quantity_on_hand, unit_price_cents
     ) values
       ($1, $3, $4, $6, 'SKU-AMOX-500', 'Amoxicillin 500mg', 'Capsule', 'B-101', current_date + 180, 10, 500),
       ($2, $3, $5, $7, 'SKU-IBU-400', 'Ibuprofen 400mg', 'Tablet', 'B-202', current_date + 180, 25, 300)`,
    [IDS.invA1, IDS.invA2, IDS.hospA, IDS.branchA1, IDS.branchA2, IDS.storeA1, IDS.storeA2]
  );

  await client.query(
    `insert into public.pharmacy_orders (
       id, hospital_id, branch_id, pharmacy_store_id, patient_id, order_code, status
     ) values
       ($1, $4, $6, $9, $12, 'ORD-A1-01', 'REQUESTED'),
       ($2, $4, $7, $10, $13, 'ORD-A2-02', 'REQUESTED'),
       ($3, $5, $8, $11, $13, 'ORD-B1-03', 'REQUESTED')`,
    [
      IDS.orderA1Pat1,
      IDS.orderA2Pat2,
      IDS.orderB1Pat2,
      IDS.hospA,
      IDS.hospB,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
      IDS.storeA1,
      IDS.storeA2,
      IDS.storeB1,
      IDS.pat1,
      IDS.pat2,
    ]
  );

  // Private Medical Documents
  await client.query(
    `insert into public.patient_medical_documents (
       id, hospital_id, branch_id, patient_id, category, title, file_name,
       mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
     ) values
       ($1, $4, $5, $7, 'Lab Report', 'Pat1 Blood Panel', 'pat1-lab.pdf',
        'application/pdf', 1024, 'rls-test/pat1/lab.pdf', $9, 'patient'),
       ($2, $4, $5, $7, 'Prescription', 'Pat1 Private Rx', 'pat1-rx.pdf',
        'application/pdf', 2048, 'rls-test/pat1/rx.pdf', $9, 'patient'),
       ($3, $4, $6, $8, 'Lab Report', 'Pat2 Blood Panel', 'pat2-lab.pdf',
        'application/pdf', 1024, 'rls-test/pat2/lab.pdf', $10, 'patient')`,
    [
      IDS.medDocPat1Lab,
      IDS.medDocPat1Rx,
      IDS.medDocPat2Lab,
      IDS.hospA,
      IDS.branchA1,
      IDS.branchA2,
      IDS.pat1,
      IDS.pat2,
      UIDS.pat1,
      UIDS.pat2,
    ]
  );

  // Pending document access request from Doctor A1 for Patient 1
  await client.query(
    `insert into public.document_access_requests (
       id, hospital_id, branch_id, patient_id, doctor_id, department_id,
       requested_categories, reason, status
     ) values
       ($1, $2, $3, $4, $5, $6, array['Lab Report'], 'Cardiology review', 'PENDING_PATIENT_APPROVAL')`,
    [IDS.docReq1, IDS.hospA, IDS.branchA1, IDS.pat1, IDS.docA1, IDS.deptA1]
  );

  // Indoor Navigation Floors, Nodes, Edges & Beacons (Hospital A1, A2, and Hospital B1)
  await client.query(
    `insert into public.indoor_floors (id, hospital_id, branch_id, floor_number, floor_name, created_by_uid)
     values
       ($1, $4, $6, 1, 'Alpha North Ground', $9),
       ($2, $4, $7, 1, 'Alpha South Ground', $9),
       ($3, $5, $8, 1, 'Beta Central Ground', $10)`,
    [IDS.floorA1, IDS.floorA2, IDS.floorB1, IDS.hospA, IDS.hospB, IDS.branchA1, IDS.branchA2, IDS.branchB1, UIDS.adminA, UIDS.adminB]
  );

  await client.query(
    `insert into public.indoor_navigation_nodes (
       id, hospital_id, branch_id, floor_id, x, y, location_name, location_type
     ) values
       ($1, $6, $8, $11, 10, 10, 'Alpha North Lobby', 'ENTRANCE'),
       ($2, $6, $8, $11, 15, 15, 'Alpha North Lab', 'LABORATORY'),
       ($3, $6, $9, $12, 20, 20, 'Alpha South Lobby', 'ENTRANCE'),
       ($4, $6, $9, $12, 25, 25, 'Alpha South Lab', 'LABORATORY'),
       ($5, $7, $10, $13, 30, 30, 'Beta Lobby', 'ENTRANCE')`,
    [
      IDS.nodeA1,
      IDS.nodeA1b,
      IDS.nodeA2,
      IDS.nodeA2b,
      IDS.nodeB1,
      IDS.hospA,
      IDS.hospB,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
      IDS.floorA1,
      IDS.floorA2,
      IDS.floorB1,
    ]
  );

  await client.query(
    `insert into public.indoor_navigation_edges (
       id, hospital_id, branch_id, from_node_id, to_node_id, distance_meters
     ) values
       ($1, $3, $4, $6, $7, 12.5),
       ($2, $3, $5, $8, $9, 14.0)`,
    [IDS.edgeA1, IDS.edgeA2, IDS.hospA, IDS.branchA1, IDS.branchA2, IDS.nodeA1, IDS.nodeA1b, IDS.nodeA2, IDS.nodeA2b]
  );

  await client.query(
    `insert into public.indoor_positioning_beacons (
       id, hospital_id, branch_id, floor_id, node_id, protocol, hardware_identifier, x, y
     ) values
       ($1, $2, $3, $4, $5, 'BLE_IBEACON', 'HW-SEED-A2', 20, 20)`,
    [IDS.beaconA2, IDS.hospA, IDS.branchA2, IDS.floorA2, IDS.nodeA2]
  );

  // Hospital Promotions (Branch A1, Branch A2, and Hospital-Wide branch_id IS NULL)
  await client.query(
    `insert into public.hospital_promotions (
       id, hospital_id, branch_id, title, description, category, valid_from, valid_until, active, created_by_uid
     ) values
       ($1, $4, $5, 'Branch A1 Cardio Camp', 'North wing screening', 'preventive-campaign', current_date, current_date + 30, true, $7),
       ($2, $4, $6, 'Branch A2 Ortho Camp', 'South wing screening', 'preventive-campaign', current_date, current_date + 30, true, $7),
       ($3, $4, null, 'Hospital A Annual Checkup', 'All branches campaign', 'health-package', current_date, current_date + 30, true, $7)`,
    [IDS.promoA1, IDS.promoA2, IDS.promoHospWide, IDS.hospA, IDS.branchA1, IDS.branchA2, UIDS.adminA]
  );

  // Document Access Audit Events (Branch A1 and Branch A2)
  await client.query(
    `insert into public.document_access_audit_events (
       id, hospital_id, branch_id, patient_id, doctor_id, document_id, event_type, actor_uid, actor_role
     ) values
       ($1, $3, $4, $6, $8, $9, 'SIGNED_URL_ISSUED', $11, 'patient'),
       ($2, $3, $5, $7, null, $10, 'SIGNED_URL_ISSUED', $12, 'patient')`,
    [
      IDS.auditEventA1,
      IDS.auditEventA2,
      IDS.hospA,
      IDS.branchA1,
      IDS.branchA2,
      IDS.pat1,
      IDS.pat2,
      IDS.docA1,
      IDS.medDocPat1Lab,
      IDS.medDocPat2Lab,
      UIDS.pat1,
      UIDS.pat2,
    ]
  );

  // Seed one audit log row for immutability tests
  await client.query(
    `insert into public.audit_logs (actor_uid, actor_role, action, target_type, target_id, hospital_id, outcome)
     values ($1, 'hospital_admin', 'SEED_AUDIT_TEST', 'hospitals', $2::text, $2::uuid, 'SUCCESS')`,
    [UIDS.adminA, IDS.hospA]
  );
}

async function runSuite(client: SqlClient, usedEmbeddedPglite: boolean): Promise<void> {
  const ver = await client.query<{ version: string }>(`select version() as version`);
  console.log(`  Engine: ${ver.rows[0]?.version}`);
  console.log(`  Target: ${usedEmbeddedPglite ? 'Disposable in-memory PostgreSQL (PGlite)' : 'External TEST_DATABASE_URL'}\n`);

  // -----------------------------------------------------------------------
  // 0. VERIFY REAL POSTGRESQL RLS ENFORCEMENT IS ACTIVE UNDER `authenticated`
  // -----------------------------------------------------------------------
  await runTest('Engine/RLSActive: SET LOCAL ROLE authenticated genuinely activates PostgreSQL row-level security', async () => {
    await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
      const check = await c.query<{ current_user: string; rls_active: boolean }>(
        `select current_user, row_security_active('public.patient_hospital_registrations') as rls_active`
      );
      assert.equal(check.rows[0]?.current_user, 'authenticated');
      assert.equal(check.rows[0]?.rls_active, true, 'PostgreSQL RLS MUST be active for role authenticated');
    });
  });

  // -----------------------------------------------------------------------
  // 1. SECURITY DEFINER FUNCTION PRIVILEGE VERIFICATION
  // -----------------------------------------------------------------------
  await runTest('RLS/Privileges: anon/PUBLIC cannot execute SECURITY DEFINER helpers or transactional RPCs', async () => {
    const fns = [
      'public.generate_mediflow_hospital_id()',
      'public.is_platform_super_admin()',
      'public.is_approved_hospital_member(uuid)',
      'public.is_active_user()',
      'public.is_active_hospital_member(uuid)',
      'public.has_hospital_role(uuid, public.platform_role[])',
      'public.has_hospital_wide_role(uuid, public.platform_role[])',
      'public.has_branch_access(uuid, uuid, public.platform_role[])',
      'public.has_any_branch_access(uuid, uuid)',
      'public.is_own_patient_record(uuid)',
      'public.is_own_doctor_record(uuid)',
      'public.can_access_assigned_patient(uuid, uuid)',
      'public.has_active_document_session(uuid, uuid, text)',
      'public.can_manage_pharmacy_branch(uuid, uuid)',
      'public.is_approved_hospital_patient(uuid)',
      'public.is_approved_patient_for_hospital(uuid, uuid)',
      'public.can_patient_log_document_audit_event(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text)',
      'public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role)',
      'public.rpc_queue_call_next(uuid, uuid, text, public.platform_role)',
      'public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text)',
    ];
    for (const sig of fns) {
      const res = await client.query<{ can_exec: boolean }>(
        `select has_function_privilege('anon', $1, 'EXECUTE') as can_exec`,
        [sig]
      );
      assert.equal(res.rows[0]?.can_exec, false, `anon must NOT have EXECUTE on ${sig}`);
    }
    for (const rpcSig of [
      'public.generate_mediflow_hospital_id()',
      'public.rpc_queue_enqueue(uuid, uuid, text, text, uuid, uuid, text, text, public.platform_role)',
      'public.rpc_queue_call_next(uuid, uuid, text, public.platform_role)',
      'public.rpc_pharmacy_adjust_inventory(uuid, integer, text, text, uuid, text)',
    ]) {
      const res = await client.query<{ can_exec: boolean }>(
        `select has_function_privilege('authenticated', $1, 'EXECUTE') as can_exec`,
        [rpcSig]
      );
      assert.equal(res.rows[0]?.can_exec, false, `authenticated must NOT directly EXECUTE service_role RPC ${rpcSig}`);
    }
  });

  // -----------------------------------------------------------------------
  // 2. SUPER ADMIN & ANTI-PRIVILEGE-ESCALATION (004 + 005)
  // -----------------------------------------------------------------------
  await runTest('RLS/AntiEscalation: Non-super-admin cannot escalate platform_role; Hospital Admin cannot grant hospital_admin or all_branches_access', async () => {
    await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
      await expectSqlError(c, () =>
        c.query(`update public.user_profiles set platform_role = 'platform_super_admin' where firebase_uid = $1`, [
          UIDS.pat1,
        ])
      );
    });

    // Hospital Admin A CANNOT promote someone to hospital_admin in user_branch_memberships
    await asAuthenticatedUser(client, UIDS.adminA, 'rls-admin-a@mediflow.test', async (c) => {
      await expectSqlError(c, () =>
        c.query(
          `insert into public.user_branch_memberships (user_uid, hospital_id, branch_id, role, membership_status, active)
           values ($1, $2, $3, 'hospital_admin', 'APPROVED', true)`,
          [UIDS.recA1, IDS.hospA, IDS.branchA2]
        )
      );

      // Hospital Admin A CANNOT grant all_branches_access = true in hospital_memberships
      await expectSqlError(c, () =>
        c.query(
          `insert into public.hospital_memberships (user_uid, hospital_id, branch_id, role, active, membership_status, all_branches_access)
           values ($1, $2, $3, 'doctor', true, 'APPROVED', true)`,
          [UIDS.pat4, IDS.hospA, IDS.branchA2]
        )
      );

      // Hospital Admin A CAN assign a valid non-admin staff role (pharmacist) in Hospital A Branch A2
      const ok = await c.query<{ id: string }>(
        `insert into public.user_branch_memberships (user_uid, hospital_id, branch_id, role, membership_status, active)
         values ($1, $2, $3, 'pharmacist', 'APPROVED', true)
         returning id`,
        [UIDS.pharmA1, IDS.hospA, IDS.branchA2]
      );
      assert.equal(ok.rows.length, 1);

      // Least-privilege grant verification: authenticated has NO DELETE privilege on user_branch_memberships
      await expectSqlError(c, () =>
        c.query(`delete from public.user_branch_memberships where id = $1`, [ok.rows[0].id])
      );

      // Hospital Admin A CANNOT assign a branch membership in Hospital B
      await expectSqlError(c, () =>
        c.query(
          `insert into public.user_branch_memberships (user_uid, hospital_id, branch_id, role, membership_status, active)
           values ($1, $2, $3, 'pharmacist', 'APPROVED', true)`,
          [UIDS.pharmA1, IDS.hospB, IDS.branchB1]
        )
      );
    });
  });

  // -----------------------------------------------------------------------
  // 3. CROSS-HOSPITAL TENANT ISOLATION
  // -----------------------------------------------------------------------
  await runTest('RLS/TenantIsolation: Hospital A Admin sees Hospital A only and ZERO rows from Hospital B', async () => {
    await asAuthenticatedUser(client, UIDS.adminA, 'rls-admin-a@mediflow.test', async (c) => {
      const hosps = await c.query<{ id: string }>(
        `select id from public.hospitals where id = any($1::uuid[])`,
        [[IDS.hospA, IDS.hospB]]
      );
      assert.deepEqual(hosps.rows.map((r) => r.id), [IDS.hospA]);

      const appts = await c.query<{ id: string; hospital_id: string }>(
        `select id, hospital_id from public.appointments where id = any($1::uuid[])`,
        [[IDS.apptA1Pat1, IDS.apptA2Pat2, IDS.apptB1Pat2]]
      );
      assert.equal(appts.rows.every((r) => r.hospital_id === IDS.hospA), true);
      assert.equal(appts.rows.some((r) => r.id === IDS.apptB1Pat2), false);

      const orders = await c.query<{ id: string }>(
        `select id from public.pharmacy_orders where id = any($1::uuid[])`,
        [[IDS.orderA1Pat1, IDS.orderA2Pat2, IDS.orderB1Pat2]]
      );
      assert.equal(orders.rows.some((r) => r.id === IDS.orderB1Pat2), false);
    });
  });

  // -----------------------------------------------------------------------
  // 4. CROSS-BRANCH ISOLATION (RECEPTIONIST, PHARMACIST & DOCTOR)
  // -----------------------------------------------------------------------
  await runTest('RLS/CrossBranchIsolation: Branch A1 Receptionist & Pharmacist isolated from Branch A2/Hosp B and blocked from medical records', async () => {
    await asAuthenticatedUser(client, UIDS.recA1, 'rls-rec-a1@mediflow.test', async (c) => {
      const appts = await c.query<{ id: string }>(
        `select id from public.appointments where id = any($1::uuid[])`,
        [[IDS.apptA1Pat1, IDS.apptA2Pat2, IDS.apptB1Pat2]]
      );
      assert.deepEqual(appts.rows.map((r) => r.id), [IDS.apptA1Pat1]);

      const qEntries = await c.query<{ branch_id: string }>(
        `select branch_id from public.queue_entries where session_id = any($1::uuid[])`,
        [[IDS.sessionA1, IDS.sessionA2, IDS.sessionB1]]
      );
      assert.equal(qEntries.rows.length > 0, true);
      assert.equal(qEntries.rows.every((r) => r.branch_id === IDS.branchA1), true);

      const medDocs = await c.query(
        `select id from public.patient_medical_documents where id = any($1::uuid[])`,
        [[IDS.medDocPat1Lab, IDS.medDocPat1Rx, IDS.medDocPat2Lab]]
      );
      assert.equal(medDocs.rows.length, 0);
    });

    await asAuthenticatedUser(client, UIDS.pharmA1, 'rls-pharm-a1@mediflow.test', async (c) => {
      const inv = await c.query<{ id: string }>(
        `select id from public.pharmacy_inventory_items where id = any($1::uuid[])`,
        [[IDS.invA1, IDS.invA2]]
      );
      assert.deepEqual(inv.rows.map((r) => r.id), [IDS.invA1]);

      const orders = await c.query<{ id: string }>(
        `select id from public.pharmacy_orders where id = any($1::uuid[])`,
        [[IDS.orderA1Pat1, IDS.orderA2Pat2, IDS.orderB1Pat2]]
      );
      assert.deepEqual(orders.rows.map((r) => r.id), [IDS.orderA1Pat1]);

      const medDocs = await c.query(
        `select id from public.patient_medical_documents where id = any($1::uuid[])`,
        [[IDS.medDocPat1Lab, IDS.medDocPat1Rx, IDS.medDocPat2Lab]]
      );
      assert.equal(medDocs.rows.length, 0);
    });
  });

  // -----------------------------------------------------------------------
  // 5. MIGRATION 006: RECEPTIONIST SELF-APPROVAL DENIAL
  // -----------------------------------------------------------------------
  await runTest('RLS/006 ReceptionistRegistration: Receptionist may create PENDING only, NEVER APPROVED, and CANNOT approve via UPDATE', async () => {
    let recCreatedRegId = '';
    await asAuthenticatedUser(client, UIDS.recA1, 'rls-rec-a1@mediflow.test', async (c) => {
      // 1. Receptionist MUST be rejected if trying to insert an APPROVED registration
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_hospital_registrations (
             patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, approved_at
           ) values ($1, $2, $3, 'MRN-REC-BAD1', 'APPROVED', true, now())`,
          [IDS.pat4, IDS.hospA, IDS.branchA1]
        )
      );

      // 2. Receptionist MUST be rejected if trying to insert PENDING with active=true or approved_by_uid set
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_hospital_registrations (
             patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, approved_by_uid
           ) values ($1, $2, $3, 'MRN-REC-BAD2', 'PENDING', false, $4)`,
          [IDS.pat4, IDS.hospA, IDS.branchA1, UIDS.recA1]
        )
      );

      // 3. Receptionist CANNOT create even a PENDING registration in Branch A2 (cross-branch)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_hospital_registrations (
             patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active
           ) values ($1, $2, $3, 'MRN-REC-BAD3', 'PENDING', false)`,
          [IDS.pat4, IDS.hospA, IDS.branchA2]
        )
      );

      // 4. Receptionist CAN create a PENDING registration with active=false in their authorized Branch A1
      const inserted = await c.query<{ id: string; registration_status: string; active: boolean }>(
        `insert into public.patient_hospital_registrations (
           patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active
         ) values ($1, $2, $3, 'MRN-REC-PEND', 'PENDING', false)
         returning id, registration_status, active`,
        [IDS.pat4, IDS.hospA, IDS.branchA1]
      );
      assert.equal(inserted.rows.length, 1);
      assert.equal(inserted.rows[0].registration_status, 'PENDING');
      assert.equal(inserted.rows[0].active, false);
      recCreatedRegId = inserted.rows[0].id;

      // 5. Receptionist CANNOT approve via UPDATE (RLS yields 0 updated rows)
      const upd = await c.query(
        `update public.patient_hospital_registrations
         set registration_status = 'APPROVED', active = true, approved_at = now()
         where id = $1
         returning id`,
        [recCreatedRegId]
      );
      assert.equal(upd.rows.length, 0, 'Receptionist must NEVER be able to UPDATE/approve a registration');
    });

    // 6. Hospital Admin A CAN approve a PENDING registration (savepoint rolls back so pat3 stays PENDING for Test 7)
    await asAuthenticatedUser(client, UIDS.adminA, 'rls-admin-a@mediflow.test', async (adminC) => {
      const approved = await adminC.query<{ registration_status: string; active: boolean }>(
        `update public.patient_hospital_registrations
         set registration_status = 'APPROVED', active = true, approved_by_uid = $1, approved_at = now()
         where id = $2
         returning registration_status, active`,
        [UIDS.adminA, IDS.regPat3APending]
      );
      assert.equal(approved.rows.length, 1);
      assert.equal(approved.rows[0].registration_status, 'APPROVED');
      assert.equal(approved.rows[0].active, true);
    });
  });

  // -----------------------------------------------------------------------
  // 6. MIGRATION 006: PATIENT SELF-APPROVAL DENIAL & CROSS-HOSPITAL ISOLATION
  // -----------------------------------------------------------------------
  await runTest('RLS/006 PatientIsolation: Patient can only request PENDING, cannot self-approve, and has ZERO cross-hospital access', async () => {
    await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
      // Patient 1 CANNOT insert APPROVED registration for Hospital B
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_hospital_registrations (
             patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active
           ) values ($1, $2, $3, 'MRN-PAT1-BAD-B', 'APPROVED', true)`,
          [IDS.pat1, IDS.hospB, IDS.branchB1]
        )
      );

      // Patient 1 CANNOT insert PENDING registration for ANOTHER patient (Patient 4)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_hospital_registrations (
             patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active
           ) values ($1, $2, $3, 'MRN-PAT4-BAD-B', 'PENDING', false)`,
          [IDS.pat4, IDS.hospB, IDS.branchB1]
        )
      );

      // Patient 1 CAN submit own PENDING registration with active=false for Hospital B
      const req = await c.query<{ id: string }>(
        `insert into public.patient_hospital_registrations (
           patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active
         ) values ($1, $2, $3, 'MRN-PAT1-REQ-B', 'PENDING', false)
         returning id`,
        [IDS.pat1, IDS.hospB, IDS.branchB1]
      );
      assert.equal(req.rows.length, 1);

      // Patient 1 CANNOT self-approve own PENDING registration via UPDATE
      const selfUpd = await c.query(
        `update public.patient_hospital_registrations
         set registration_status = 'APPROVED', active = true, approved_at = now()
         where id = $1
         returning id`,
        [req.rows[0].id]
      );
      assert.equal(selfUpd.rows.length, 0, 'Patient must NEVER self-approve via UPDATE');

      // Cross-hospital isolation: Patient 1 (APPROVED at Hospital A, PENDING at Hospital B)
      // sees Hospital A indoor floors ONLY (zero Hospital B floors)
      const floors = await c.query<{ id: string; hospital_id: string }>(
        `select id, hospital_id from public.indoor_floors where id = any($1::uuid[])`,
        [[IDS.floorA1, IDS.floorB1]]
      );
      assert.deepEqual(floors.rows.map((r) => r.id), [IDS.floorA1]);

      // Patient 1 CANNOT book an appointment or create a pharmacy order at Hospital B
      await expectSqlError(c, () =>
        c.query(
          `insert into public.appointments (
             hospital_id, branch_id, department_id, doctor_id, patient_id,
             booking_code, appointment_date, time_slot
           ) values ($1, $2, $3, $4, $5, 'BK-ILLEGAL-B', current_date, '14:00')`,
          [IDS.hospB, IDS.branchB1, IDS.deptB1, IDS.docB1, IDS.pat1]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.pharmacy_orders (
             hospital_id, branch_id, pharmacy_store_id, patient_id, order_code, status
           ) values ($1, $2, $3, $4, 'ORD-ILLEGAL-B', 'REQUESTED')`,
          [IDS.hospB, IDS.branchB1, IDS.storeB1, IDS.pat1]
        )
      );
    });
  });

  // -----------------------------------------------------------------------
  // 7. MIGRATION 006: UNAUTHORIZED MEDICAL DOCUMENT INSERTION (CORRELATED SUBQUERY FIX!)
  // -----------------------------------------------------------------------
  await runTest('RLS/006 MedicalDocInsert: Blocks doc upload for unapproved/PENDING patient even when other patients are approved; blocks cross-hospital doctors & non-clinical roles', async () => {
    // CRITICAL PROOF OF CORRELATED-SUBQUERY FIX:
    // Patient 1 IS approved at Hospital A, while Patient 3 is ONLY PENDING at Hospital A.
    // Under the old bare-column bug (`phr.hospital_id = hospital_id`), Doctor A1 & Admin A
    // would falsely pass the EXISTS check for Patient 3 because Patient 1 exists!
    await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
      // Doctor A1 MUST be blocked from inserting a doc for PENDING Patient 3 at Hospital A
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_medical_documents (
             hospital_id, branch_id, patient_id, doctor_id, category, title, file_name,
             mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
           ) values (
             $1, $2, $3, $4, 'Lab Report', 'Unauthorized Pending Doc', 'bad.pdf',
             'application/pdf', 512, 'rls-test/pat3/bad.pdf', $5, 'doctor'
           )`,
          [IDS.hospA, IDS.branchA1, IDS.pat3, IDS.docA1, UIDS.docA1]
        )
      );

      // Doctor A1 MUST be blocked from inserting a doc into Hospital B for Patient 2 (who IS approved at Hospital B!)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_medical_documents (
             hospital_id, branch_id, patient_id, doctor_id, category, title, file_name,
             mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
           ) values (
             $1, $2, $3, $4, 'Lab Report', 'Cross-Hospital Doc', 'cross.pdf',
             'application/pdf', 512, 'rls-test/pat2/cross.pdf', $5, 'doctor'
           )`,
          [IDS.hospB, IDS.branchB1, IDS.pat2, IDS.docA1, UIDS.docA1]
        )
      );

      // Doctor A1 CAN insert a doc for APPROVED Patient 1 in Doctor A1's own Hospital A / Branch A1
      // (Without RETURNING, because SELECT on patient_medical_documents remains strictly consent-gated!)
      const ins = await c.query(
        `insert into public.patient_medical_documents (
           hospital_id, branch_id, patient_id, doctor_id, category, title, file_name,
           mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
         ) values (
           $1, $2, $3, $4, 'Lab Report', 'Valid Approved Doc', 'good.pdf',
           'application/pdf', 512, 'rls-test/pat1/good.pdf', $5, 'doctor'
         )`,
        [IDS.hospA, IDS.branchA1, IDS.pat1, IDS.docA1, UIDS.docA1]
      );
      assert.equal(ins.rowCount, 1, 'Authorized doctor document insert must succeed for approved patient');
    });

    // Hospital Admin A MUST also be blocked from inserting a doc for PENDING Patient 3
    await asAuthenticatedUser(client, UIDS.adminA, 'rls-admin-a@mediflow.test', async (c) => {
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_medical_documents (
             hospital_id, branch_id, patient_id, category, title, file_name,
             mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
           ) values (
             $1, $2, $3, 'Lab Report', 'Admin Pending Doc', 'bad-admin.pdf',
             'application/pdf', 512, 'rls-test/pat3/bad-admin.pdf', $4, 'hospital_admin'
           )`,
          [IDS.hospA, IDS.branchA1, IDS.pat3, UIDS.adminA]
        )
      );
    });

    // Receptionist A1 & Pharmacist A1 MUST NEVER insert medical documents even for approved Patient 1
    for (const [uid, email, role] of [
      [UIDS.recA1, 'rls-rec-a1@mediflow.test', 'receptionist'],
      [UIDS.pharmA1, 'rls-pharm-a1@mediflow.test', 'pharmacist'],
    ] as const) {
      await asAuthenticatedUser(client, uid, email, async (c) => {
        await expectSqlError(c, () =>
          c.query(
            `insert into public.patient_medical_documents (
               hospital_id, branch_id, patient_id, category, title, file_name,
               mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
             ) values (
               $1, $2, $3, 'Lab Report', 'Non-Clinical Upload', 'no.pdf',
               'application/pdf', 512, 'rls-test/pat1/no.pdf', $4, $5::public.platform_role
             )`,
            [IDS.hospA, IDS.branchA1, IDS.pat1, uid, role]
          )
        );
      });
    }

    // Pending Patient 3 CANNOT self-upload a medical document to Hospital A before approval
    await asAuthenticatedUser(client, UIDS.pat3, 'rls-pat-3@mediflow.test', async (c) => {
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_medical_documents (
             hospital_id, branch_id, patient_id, category, title, file_name,
             mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
           ) values (
             $1, $2, $3, 'Lab Report', 'Pending Patient Self-Upload', 'self.pdf',
             'application/pdf', 512, 'rls-test/pat3/self.pdf', $4, 'patient'
           )`,
          [IDS.hospA, IDS.branchA1, IDS.pat3, UIDS.pat3]
        )
      );
    });
  });

  // -----------------------------------------------------------------------
  // 8. DOCTOR CONSENT, SELF-APPROVAL BLOCK, CATEGORY SCOPE & REVOCATION
  // -----------------------------------------------------------------------
  await runTest('RLS/DoctorConsent: Doctor blocked pre-consent, cannot self-approve, sees approved category only, blocked after revocation', async () => {
    await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
      const docsBefore = await c.query(
        `select id from public.patient_medical_documents where patient_id = $1`,
        [IDS.pat1]
      );
      assert.equal(docsBefore.rows.length, 0);

      await expectSqlError(c, () =>
        c.query(`update public.document_access_requests set status = 'APPROVED' where id = $1`, [IDS.docReq1])
      );
    });

    await client.query(
      `insert into public.document_access_approvals (
         id, request_id, hospital_id, branch_id, patient_id, doctor_id, approved_categories, status
       ) values ($1, $2, $3, $4, $5, $6, array['Lab Report'], 'APPROVED')`,
      [IDS.docApproval1, IDS.docReq1, IDS.hospA, IDS.branchA1, IDS.pat1, IDS.docA1]
    );
    await client.query(
      `insert into public.document_auth_codes (
         id, request_id, approval_id, hospital_id, branch_id, patient_id, doctor_id,
         code_hash, code_salt, code_hint, status, expires_at
       ) values ($1, $2, $3, $4, $5, $6, $7, 'sha256-hash', 'salt', 'AB****', 'USED', now() + interval '15 minutes')`,
      [IDS.docAuthCode1, IDS.docReq1, IDS.docApproval1, IDS.hospA, IDS.branchA1, IDS.pat1, IDS.docA1]
    );
    await client.query(
      `insert into public.document_access_sessions (
         id, request_id, approval_id, auth_code_id, hospital_id, branch_id, patient_id, doctor_id,
         approved_categories, status, expires_at
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, array['Lab Report'], 'ACTIVE', now() + interval '30 minutes')`,
      [IDS.docSession1, IDS.docReq1, IDS.docApproval1, IDS.docAuthCode1, IDS.hospA, IDS.branchA1, IDS.pat1, IDS.docA1]
    );

    await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
      const docsDuring = await c.query<{ id: string }>(
        `select id from public.patient_medical_documents where id = any($1::uuid[])`,
        [[IDS.medDocPat1Lab, IDS.medDocPat1Rx, IDS.medDocPat2Lab]]
      );
      assert.deepEqual(docsDuring.rows.map((r) => r.id), [IDS.medDocPat1Lab]);
    });

    await client.query(
      `update public.document_access_sessions set status = 'REVOKED', revoked_at = now() where id = $1`,
      [IDS.docSession1]
    );
    await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
      const docsAfterRevoke = await c.query(
        `select id from public.patient_medical_documents where patient_id = $1`,
        [IDS.pat1]
      );
      assert.equal(docsAfterRevoke.rows.length, 0);
    });
  });

  // -----------------------------------------------------------------------
  // 9. MIGRATION 005: AUDIT LOG IMMUTABILITY AGAINST UPDATE, DELETE & TRUNCATE
  // -----------------------------------------------------------------------
  await runTest('AuditLogs/005 Immutability: UPDATE, DELETE, and TRUNCATE on public.audit_logs are ALL rejected by PostgreSQL', async () => {
    await expectSqlError(
      client,
      (c) => c.query(`update public.audit_logs set action = 'TAMPERED' where hospital_id = $1`, [IDS.hospA]),
      /append-only.*UPDATE/i
    );

    await expectSqlError(
      client,
      (c) => c.query(`delete from public.audit_logs where hospital_id = $1`, [IDS.hospA]),
      /append-only.*DELETE/i
    );

    await expectSqlError(
      client,
      (c) => c.query(`truncate table public.audit_logs`),
      /append-only.*TRUNCATE/i
    );

    // Also verify service_role has NO TRUNCATE privilege on audit_logs
    const truncPriv = await client.query<{ can_trunc: boolean }>(
      `select has_table_privilege('service_role', 'public.audit_logs', 'TRUNCATE') as can_trunc`
    );
    assert.equal(truncPriv.rows[0]?.can_trunc, false, 'service_role must NOT hold TRUNCATE on audit_logs');
  });

  // -----------------------------------------------------------------------
  // 10. MIGRATION 005: BEACON COMPOSITE FK ON node_id + ON DELETE SET NULL(node_id)
  // -----------------------------------------------------------------------
  await runTest('Schema/005 BeaconCompositeFK: Rejects cross-branch node_id and clears only node_id when referenced node is deleted', async () => {
    // Beacon in Branch A1 referencing Node A2 (Branch A2!) must fail
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.indoor_positioning_beacons (
             hospital_id, branch_id, floor_id, node_id, protocol, hardware_identifier, x, y
           ) values ($1, $2, $3, $4, 'BLE_IBEACON', 'HW-CROSS-BAD', 10, 10)`,
          [IDS.hospA, IDS.branchA1, IDS.floorA1, IDS.nodeA2]
        ),
      /foreign key|fk_indoor_beacons_node/i
    );

    // Valid same-branch beacon insert succeeds
    await client.query(
      `insert into public.indoor_positioning_beacons (
         id, hospital_id, branch_id, floor_id, node_id, protocol, hardware_identifier, x, y
       ) values ($1, $2, $3, $4, $5, 'BLE_IBEACON', 'HW-VALID-A1', 10, 10)`,
      [IDS.beaconA1, IDS.hospA, IDS.branchA1, IDS.floorA1, IDS.nodeA1]
    );

    // Deleting nodeA1 sets ONLY node_id = NULL without failing on NOT NULL hospital_id/branch_id
    // (wrapped in savepoint so seeded nodeA1 / edgeA1 remain intact for downstream branch-isolation tests)
    await client.query(`savepoint sp_beacon_del`);
    try {
      await client.query(`delete from public.indoor_navigation_nodes where id = $1`, [IDS.nodeA1]);
      const beaconAfter = await client.query<{ hospital_id: string; branch_id: string; node_id: string | null }>(
        `select hospital_id, branch_id, node_id from public.indoor_positioning_beacons where id = $1`,
        [IDS.beaconA1]
      );
      assert.equal(beaconAfter.rows[0]?.hospital_id, IDS.hospA);
      assert.equal(beaconAfter.rows[0]?.branch_id, IDS.branchA1);
      assert.equal(beaconAfter.rows[0]?.node_id, null);
    } finally {
      await client.query(`rollback to savepoint sp_beacon_del`);
      await client.query(`release savepoint sp_beacon_del`);
    }
  });

  // -----------------------------------------------------------------------
  // 11. MIGRATION 004 & 005: RPC ACTOR IDENTITY & ROLE VALIDATION
  // -----------------------------------------------------------------------
  await runTest('RPC/004+005 Authorization: Enforces verified actor_uid & authoritative DB role on queue and pharmacy RPCs', async () => {
    // Blank/null actor_uid MUST fail
    await expectSqlError(
      client,
      (c) => c.query(`select public.rpc_queue_call_next($1, null, '', 'doctor')`, [IDS.sessionA1]),
      /verified actor_uid is required/i
    );

    // Receptionist A1 CANNOT call rpc_queue_call_next (even if spoofing p_actor_role='doctor')
    await expectSqlError(
      client,
      (c) => c.query(`select public.rpc_queue_call_next($1, null, $2, 'doctor')`, [IDS.sessionA1, UIDS.recA1]),
      /only the assigned doctor or hospital admin/i
    );

    // Doctor B1 (Hospital B) CANNOT call rpc_queue_call_next on Hospital A's session
    await expectSqlError(
      client,
      (c) => c.query(`select public.rpc_queue_call_next($1, null, $2, 'doctor')`, [IDS.sessionA1, UIDS.docB1]),
      /only the assigned doctor or hospital admin/i
    );

    // Receptionist A1 & Doctor A1 CANNOT adjust pharmacy inventory
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `select public.rpc_pharmacy_adjust_inventory($1, 5, 'RESTOCK', $2, null, 'Unauthorized')`,
          [IDS.invA1, UIDS.recA1]
        ),
      /not authorized to adjust pharmacy inventory/i
    );

    // Pharmacist A1 CANNOT adjust Branch A2 inventory
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `select public.rpc_pharmacy_adjust_inventory($1, 5, 'RESTOCK', $2, null, 'Wrong branch')`,
          [IDS.invA2, UIDS.pharmA1]
        ),
      /not authorized to adjust pharmacy inventory/i
    );

    // Pharmacist A1 adjusting Branch A1 beyond stock -> blocked by negative-stock invariant
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `select public.rpc_pharmacy_adjust_inventory($1, -50, 'DISPENSED', $2, null, 'Over-deduct')`,
          [IDS.invA1, UIDS.pharmA1]
        ),
      /negative inventory|Insufficient stock/i
    );

    // Enqueue with Receptionist A1 even if caller passed bogus p_actor_role='hospital_admin' ->
    // DB derives authoritative actor_role='receptionist' in queue_events!
    const enq = await client.query<{ id: string }>(
      `select id from public.rpc_queue_enqueue($1, $2, 'walk-in', 'normal', null, null, 'Role-derive check', $3, 'hospital_admin')`,
      [IDS.sessionA1, IDS.pat2, UIDS.recA1]
    );
    const ev = await client.query<{ actor_uid: string; actor_role: string }>(
      `select actor_uid, actor_role from public.queue_events where queue_entry_id = $1 limit 1`,
      [enq.rows[0].id]
    );
    assert.equal(ev.rows[0]?.actor_uid, UIDS.recA1);
    assert.equal(ev.rows[0]?.actor_role, 'receptionist');

    // Assigned Doctor A1 calls next -> succeeds; second call while active -> blocked
    const called1 = await client.query<{ id: string; status: string }>(
      `select id, status from public.rpc_queue_call_next($1, null, $2, 'doctor')`,
      [IDS.sessionA1, UIDS.docA1]
    );
    assert.equal(called1.rows[0]?.status, 'called');

    await expectSqlError(
      client,
      (c) => c.query(`select public.rpc_queue_call_next($1, null, $2, 'doctor')`, [IDS.sessionA1, UIDS.docA1]),
      /already called or in consultation/i
    );
  });

  // -----------------------------------------------------------------------
  // 12. MIGRATION 004: STORAGE RESTRICTIVE POLICIES & REALTIME PUBLICATION
  // -----------------------------------------------------------------------
  await runTest('Storage&Realtime/004+006: Restrictive storage policies block anon/authenticated while allowing service_role; Realtime publication includes all operational tables', async () => {
    const hasStorage = (
      await client.query<{ exists: boolean }>(
        `select exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') as exists`
      )
    ).rows[0]?.exists;

    if (hasStorage) {
      // service_role (BYPASSRLS — used by storageService.ts) CAN upload/read objects in private buckets
      await asRole(client, 'service_role', async (c) => {
        const ins = await c.query<{ id: string }>(
          `insert into storage.objects (bucket_id, name)
           values ('private-medical-records', 'hospA/pat1/test.pdf')
           returning id`
        );
        assert.equal(ins.rows.length, 1);
      });

      // anon MUST be denied reading or inserting private bucket objects
      await asRole(client, 'anon', async (c) => {
        const rows = await c.query(`select id from storage.objects where bucket_id = 'private-medical-records'`);
        assert.equal(rows.rows.length, 0);
        await expectSqlError(c, () =>
          c.query(`insert into storage.objects (bucket_id, name) values ('private-medical-records', 'anon.pdf')`)
        );
      });

      // authenticated direct client MUST be denied reading or inserting private bucket objects
      await asRole(client, 'authenticated', async (c) => {
        const rows = await c.query(`select id from storage.objects where bucket_id = 'private-medical-records'`);
        assert.equal(rows.rows.length, 0);
        await expectSqlError(c, () =>
          c.query(`insert into storage.objects (bucket_id, name) values ('private-medical-records', 'direct.pdf')`)
        );
      });
    }

    // Verify supabase_realtime publication contains every required table
    const pubTables = await client.query<{ tablename: string }>(
      `select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'`
    );
    const names = new Set(pubTables.rows.map((r) => r.tablename));
    for (const expected of [
      'appointments',
      'queue_sessions',
      'queue_entries',
      'notifications',
      'pharmacy_orders',
      'document_access_requests',
      'document_access_sessions',
      'hospital_promotions',
      'patient_hospital_registrations',
    ]) {
      assert.equal(names.has(expected), true, `Expected public.${expected} in supabase_realtime publication`);
    }
  });

  // -----------------------------------------------------------------------
  // 13. REVOKED MEMBERSHIP, SUSPENDED HOSPITAL & COMPOSITE FK CHECKS
  // -----------------------------------------------------------------------
  await runTest('RLS/RevocationSuspensionFK: Revoked admin & suspended hospital blocked; cross-tenant composite FKs rejected', async () => {
    await asAuthenticatedUser(client, UIDS.adminRevoked, 'rls-admin-revoked@mediflow.test', async (c) => {
      const appts = await c.query(`select id from public.appointments where hospital_id = $1`, [IDS.hospA]);
      assert.equal(appts.rows.length, 0);
    });

    await asAuthenticatedUser(client, UIDS.adminSuspended, 'rls-admin-susp@mediflow.test', async (c) => {
      const hosps = await c.query(`select id from public.hospitals where id = $1`, [IDS.hospSusp]);
      assert.equal(hosps.rows.length, 0);
    });

    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.departments (hospital_id, branch_id, code, name, floor, wing)
           values ($1, $2, 'XBAD', 'Cross Tenant Dept', '1', 'X')`,
          [IDS.hospA, IDS.branchB1]
        ),
      /foreign key|fk_departments_hospital_branch/i
    );

    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.appointments (
             hospital_id, branch_id, department_id, doctor_id, patient_id,
             booking_code, appointment_date, time_slot
           ) values ($1, $2, $3, $4, $5, 'BK-CROSS-BAD', current_date, '15:00')`,
          [IDS.hospA, IDS.branchA1, IDS.deptA1, IDS.docB1, IDS.pat1]
        ),
      /foreign key|fk_appointments_doctor_scope/i
    );
  });

  // -----------------------------------------------------------------------
  // 14. MIGRATION 007: VERIFY_MIGRATIONS.SQL & PREFLIGHT_MIGRATION_007.SQL
  // -----------------------------------------------------------------------
  await runTest('Scripts/007 VerifyAndPreflight: verify_migrations.sql passes all 12 checks and preflight_migration_007.sql reports zero blocking anomalies', async () => {
    const preflightSql = await fs.readFile(path.resolve('supabase/scripts/preflight_migration_007.sql'), 'utf8');
    const preRes = await client.query<{ check_name: string; violation_count: number }>(preflightSql);
    const blocking = preRes.rows.filter(
      (r) => !r.check_name.startsWith('13_') && Number(r.violation_count) > 0
    );
    assert.deepEqual(blocking, [], `Preflight 007 blocking violations: ${JSON.stringify(blocking)}`);

    const verifySql = await fs.readFile(path.resolve('supabase/scripts/verify_migrations.sql'), 'utf8');
    const verRes = await client.query<{ check_name: string; status: string; details: string }>(verifySql);
    assert.equal(verRes.rows.length, 12, 'verify_migrations.sql must return all 12 checks');
    const failedChecks = verRes.rows.filter((r) => r.status !== 'PASS');
    assert.deepEqual(failedChecks, [], `verify_migrations.sql failures: ${JSON.stringify(failedChecks)}`);
  });

  // -----------------------------------------------------------------------
  // 15. MIGRATION 007: STRICT BRANCH A1 vs BRANCH A2 ISOLATION (COMBINED EFFECTIVE RLS)
  // -----------------------------------------------------------------------
  await runTest('RLS/007 BranchIsolation: Branch A1-only users (hospital_memberships & user_branch_memberships) cannot read or modify Branch A2 across any helper or policy', async () => {
    // 15a. Verify Branch A1-only users get FALSE from hospital-wide helpers, TRUE from is_approved_hospital_member
    for (const [uid, email] of [
      [UIDS.adminA1Only, 'rls-admin-a1-only@mediflow.test'],
      [UIDS.branchOnlyUbmA1, 'rls-ubm-doc-a1@mediflow.test'],
      [UIDS.docA1, 'rls-doc-a1@mediflow.test'],
    ] as const) {
      await asAuthenticatedUser(client, uid, email, async (c) => {
        const helperCheck = await c.query<{
          active_wide: boolean;
          wide_admin: boolean;
          approved_hosp: boolean;
          branch_a1: boolean;
          branch_a2: boolean;
        }>(
          `select
             public.is_active_hospital_member($1) as active_wide,
             public.has_hospital_wide_role($1, array['hospital_admin'::public.platform_role]) as wide_admin,
             public.is_approved_hospital_member($1) as approved_hosp,
             public.has_any_branch_access($1, $2) as branch_a1,
             public.has_any_branch_access($1, $3) as branch_a2`,
          [IDS.hospA, IDS.branchA1, IDS.branchA2]
        );
        assert.equal(helperCheck.rows[0]?.active_wide, false, `${uid} must NOT pass hospital-wide is_active_hospital_member`);
        assert.equal(helperCheck.rows[0]?.wide_admin, false, `${uid} must NOT pass has_hospital_wide_role`);
        assert.equal(helperCheck.rows[0]?.approved_hosp, true, `${uid} must still read parent hospitals row`);
        assert.equal(helperCheck.rows[0]?.branch_a1, true, `${uid} must have Branch A1 access`);
        assert.equal(helperCheck.rows[0]?.branch_a2, false, `${uid} must NOT have Branch A2 access`);

        // Parent hospitals row IS readable (genuinely hospital-wide)
        const hosps = await c.query<{ id: string }>(`select id from public.hospitals where id = $1`, [IDS.hospA]);
        assert.deepEqual(hosps.rows.map((r) => r.id), [IDS.hospA]);

        // Combined effective RLS SELECT isolation across every affected branch-scoped table:
        const branches = await c.query<{ id: string }>(`select id from public.hospital_branches where hospital_id = $1`, [IDS.hospA]);
        assert.deepEqual(branches.rows.map((r) => r.id), [IDS.branchA1], `${uid} must ONLY see Branch A1`);

        const depts = await c.query<{ id: string }>(`select id from public.departments where hospital_id = $1`, [IDS.hospA]);
        assert.deepEqual(depts.rows.map((r) => r.id), [IDS.deptA1], `${uid} must ONLY see Dept A1`);

        const docs = await c.query<{ branch_id: string }>(`select distinct branch_id from public.doctors where hospital_id = $1`, [IDS.hospA]);
        assert.deepEqual(docs.rows.map((r) => r.branch_id), [IDS.branchA1], `${uid} must ONLY see Branch A1 doctors`);

        const promos = await c.query<{ id: string }>(`select id from public.hospital_promotions where hospital_id = $1 order by id`, [IDS.hospA]);
        assert.deepEqual(
          promos.rows.map((r) => r.id).sort(),
          [IDS.promoA1, IDS.promoHospWide].sort(),
          `${uid} must see Branch A1 + hospital-wide promo, NEVER Branch A2 promo`
        );

        const floors = await c.query<{ id: string }>(`select id from public.indoor_floors where hospital_id = $1`, [IDS.hospA]);
        assert.deepEqual(floors.rows.map((r) => r.id), [IDS.floorA1], `${uid} must ONLY see Floor A1`);

        const nodes = await c.query<{ branch_id: string }>(`select distinct branch_id from public.indoor_navigation_nodes where hospital_id = $1`, [IDS.hospA]);
        assert.deepEqual(nodes.rows.map((r) => r.branch_id), [IDS.branchA1], `${uid} must ONLY see Branch A1 nodes`);

        const edges = await c.query<{ id: string }>(`select id from public.indoor_navigation_edges where hospital_id = $1`, [IDS.hospA]);
        assert.deepEqual(edges.rows.map((r) => r.id), [IDS.edgeA1], `${uid} must ONLY see Branch A1 edges`);
      });
    }

    // 15b. Branch A1-restricted hospital_admin CANNOT read or modify Branch A2 records across ALL affected tables
    await asAuthenticatedUser(client, UIDS.adminA1Only, 'rls-admin-a1-only@mediflow.test', async (c) => {
      // Cannot see Branch A2 beacons, Branch A2 audit events, or Branch A2 patient (Patient 2)
      const beaconsA2 = await c.query(`select id from public.indoor_positioning_beacons where branch_id = $1`, [IDS.branchA2]);
      assert.equal(beaconsA2.rows.length, 0, 'Branch A1 admin must NOT read Branch A2 beacons');

      const auditEvents = await c.query<{ id: string }>(`select id from public.document_access_audit_events where hospital_id = $1`, [IDS.hospA]);
      assert.deepEqual(auditEvents.rows.map((r) => r.id), [IDS.auditEventA1], 'Branch A1 admin must ONLY see Branch A1 document audit events');

      const visiblePats = await c.query<{ id: string }>(`select id from public.patients where id in ($1, $2)`, [IDS.pat1, IDS.pat2]);
      assert.deepEqual(visiblePats.rows.map((r) => r.id), [IDS.pat1], 'Branch A1 admin must ONLY see Branch A1 patient');

      // Cannot INSERT/UPDATE/DELETE Branch A2 indoor navigation (floors, nodes, edges, beacons)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.indoor_floors (hospital_id, branch_id, floor_number, floor_name, created_by_uid)
           values ($1, $2, 9, 'Illegal Floor A2', $3)`,
          [IDS.hospA, IDS.branchA2, UIDS.adminA1Only]
        )
      );
      const updFloorA2 = await c.query(
        `update public.indoor_floors set floor_name = 'Hijacked A2' where id = $1`,
        [IDS.floorA2]
      );
      assert.equal(updFloorA2.rowCount, 0, 'Branch A1 admin must affect 0 rows on Branch A2 floor UPDATE');

      await expectSqlError(c, () =>
        c.query(
          `insert into public.indoor_navigation_nodes (hospital_id, branch_id, floor_id, x, y, location_name, location_type)
           values ($1, $2, $3, 5, 5, 'Illegal Node A2', 'ROOM')`,
          [IDS.hospA, IDS.branchA2, IDS.floorA2]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.indoor_navigation_edges (hospital_id, branch_id, from_node_id, to_node_id, distance_meters)
           values ($1, $2, $3, $4, 5.0)`,
          [IDS.hospA, IDS.branchA2, IDS.nodeA2b, IDS.nodeA2]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.indoor_positioning_beacons (hospital_id, branch_id, floor_id, node_id, protocol, hardware_identifier, x, y)
           values ($1, $2, $3, $4, 'BLE_IBEACON', 'HW-ILLEGAL-A2', 1, 1)`,
          [IDS.hospA, IDS.branchA2, IDS.floorA2, IDS.nodeA2]
        )
      );

      // Cannot modify Branch A2 hospital_branches, departments, doctors, promotions, hospital-wide promos, audit events, or medical docs
      const updBranchA2 = await c.query(`update public.hospital_branches set name = 'Hijacked A2' where id = $1`, [IDS.branchA2]);
      assert.equal(updBranchA2.rowCount, 0);

      await expectSqlError(c, () =>
        c.query(
          `insert into public.departments (hospital_id, branch_id, code, name, floor, wing)
           values ($1, $2, 'BAD2', 'Illegal A2 Dept', '2', 'S')`,
          [IDS.hospA, IDS.branchA2]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.doctors (hospital_id, branch_id, department_id, full_name, email, specialization, license_number)
           values ($1, $2, $3, 'Illegal Doc A2', 'bad-a2@mediflow.test', 'Ortho', 'LIC-BAD-A2')`,
          [IDS.hospA, IDS.branchA2, IDS.deptA2]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.hospital_promotions (hospital_id, branch_id, title, description, category, valid_from, valid_until, created_by_uid)
           values ($1, $2, 'Illegal A2 Promo', 'No access', 'hospital-announcement', current_date, current_date + 10, $3)`,
          [IDS.hospA, IDS.branchA2, UIDS.adminA1Only]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.hospital_promotions (hospital_id, branch_id, title, description, category, valid_from, valid_until, created_by_uid)
           values ($1, null, 'Illegal Hospital-Wide Promo', 'No hospital-wide role', 'hospital-announcement', current_date, current_date + 10, $2)`,
          [IDS.hospA, UIDS.adminA1Only]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, branch_id, event_type, actor_uid, actor_role)
           values ($1, $2, 'FORGED_A2', $3, 'hospital_admin')`,
          [IDS.hospA, IDS.branchA2, UIDS.adminA1Only]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, branch_id, event_type, actor_uid, actor_role)
           values ($1, null, 'FORGED_WIDE', $2, 'hospital_admin')`,
          [IDS.hospA, UIDS.adminA1Only]
        )
      );
      await expectSqlError(c, () =>
        c.query(
          `insert into public.patient_medical_documents (
             hospital_id, branch_id, patient_id, category, title, file_name,
             mime_type, file_size_bytes, storage_path, uploaded_by_uid, uploaded_by_role
           ) values (
             $1, $2, $3, 'Lab Report', 'Illegal A2 Doc', 'a2.pdf',
             'application/pdf', 256, 'rls-test/pat2/illegal-a2.pdf', $4, 'hospital_admin'
           )`,
          [IDS.hospA, IDS.branchA2, IDS.pat2, UIDS.adminA1Only]
        )
      );

      // CAN manage own Branch A1 indoor navigation & promotions & audit events
      const okFloorA1 = await c.query(
        `insert into public.indoor_floors (hospital_id, branch_id, floor_number, floor_name, created_by_uid)
         values ($1, $2, 2, 'Alpha North Level 2', $3) returning id`,
        [IDS.hospA, IDS.branchA1, UIDS.adminA1Only]
      );
      assert.equal(okFloorA1.rows.length, 1);

      const okAuditA1 = await c.query(
        `insert into public.document_access_audit_events (hospital_id, branch_id, event_type, actor_uid, actor_role)
         values ($1, $2, 'VALID_A1_AUDIT', $3, 'hospital_admin') returning id`,
        [IDS.hospA, IDS.branchA1, UIDS.adminA1Only]
      );
      assert.equal(okAuditA1.rows.length, 1);
    });

    // 15c. Hospital-wide admin (adminA) & Platform Super Admin CAN manage both Branch A1 and Branch A2
    await asAuthenticatedUser(client, UIDS.adminA, 'rls-admin-a@mediflow.test', async (c) => {
      const okFloorA2 = await c.query(
        `insert into public.indoor_floors (hospital_id, branch_id, floor_number, floor_name, created_by_uid)
         values ($1, $2, 2, 'Alpha South Level 2', $3) returning id`,
        [IDS.hospA, IDS.branchA2, UIDS.adminA]
      );
      assert.equal(okFloorA2.rows.length, 1);
    });
  });

  // -----------------------------------------------------------------------
  // 16. MIGRATION 007: PENDING, SUSPENDED & REVOKED MEMBERSHIP DENIAL
  // -----------------------------------------------------------------------
  await runTest('RLS/007 MembershipLifecycle: CHECK blocks active non-APPROVED rows; PENDING/SUSPENDED/REVOKED memberships lose all data & doc-session access immediately', async () => {
    // 16a. hospital_memberships CHECK constraint blocks active=true when PENDING/SUSPENDED/REVOKED
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.hospital_memberships (user_uid, hospital_id, branch_id, role, active, membership_status)
           values ($1, $2, $3, 'receptionist', true, 'PENDING')`,
          [UIDS.pat4, IDS.hospA, IDS.branchA1]
        ),
      /chk_hospital_memberships_active_requires_approved/i
    );
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.hospital_memberships (user_uid, hospital_id, branch_id, role, active, membership_status)
           values ($1, $2, $3, 'doctor', true, 'SUSPENDED')`,
          [UIDS.pat4, IDS.hospA, IDS.branchA1]
        ),
      /chk_hospital_memberships_active_requires_approved/i
    );

    // 16b. PENDING and SUSPENDED doctors receive FALSE from every helper and 0 rows across protected tables
    for (const [uid, email, docId] of [
      [UIDS.pendingDocA1, 'rls-pending-doc-a1@mediflow.test', IDS.docPendingA1],
      [UIDS.suspendedDocA1, 'rls-suspended-doc-a1@mediflow.test', IDS.docSuspendedA1],
    ] as const) {
      await asAuthenticatedUser(client, uid, email, async (c) => {
        const flags = await c.query<{
          active_hosp: boolean;
          own_doc: boolean;
          assigned_pat: boolean;
          doc_session: boolean;
        }>(
          `select
             public.is_active_hospital_member($1) as active_hosp,
             public.is_own_doctor_record($2) as own_doc,
             public.can_access_assigned_patient($1, $3) as assigned_pat,
             public.has_active_document_session($1, $3, 'Lab Report') as doc_session`,
          [IDS.hospA, docId, IDS.pat1]
        );
        assert.equal(flags.rows[0]?.active_hosp, false);
        assert.equal(flags.rows[0]?.own_doc, false);
        assert.equal(flags.rows[0]?.assigned_pat, false);
        assert.equal(flags.rows[0]?.doc_session, false);

        const branches = await c.query(`select id from public.hospital_branches where hospital_id = $1`, [IDS.hospA]);
        assert.equal(branches.rows.length, 0);
        const depts = await c.query(`select id from public.departments where hospital_id = $1`, [IDS.hospA]);
        assert.equal(depts.rows.length, 0);
        const docs = await c.query(`select id from public.doctors where hospital_id = $1`, [IDS.hospA]);
        assert.equal(docs.rows.length, 0);
        const pats = await c.query(`select id from public.patients where id = $1`, [IDS.pat1]);
        assert.equal(pats.rows.length, 0);
      });
    }

    // 16c. Suspending an APPROVED doctor who holds an ACTIVE non-expired document_access_sessions row immediately revokes document access
    await client.query(`savepoint sp_susp_doc_test`);
    try {
      await client.query(
        `update public.document_access_sessions
         set status = 'ACTIVE', revoked_at = null, expires_at = now() + interval '30 minutes'
         where id = $1`,
        [IDS.docSession1]
      );
      // Confirm Doctor A1 CAN read Lab Report before suspension (and NEVER Prescription!)
      await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
        const docs = await c.query<{ id: string }>(
          `select id from public.patient_medical_documents where patient_id = $1`,
          [IDS.pat1]
        );
        assert.deepEqual(docs.rows.map((r) => r.id), [IDS.medDocPat1Lab]);
      });

      // Suspend Doctor A1 membership
      await client.query(
        `update public.hospital_memberships
         set membership_status = 'SUSPENDED', active = false
         where user_uid = $1 and hospital_id = $2 and role = 'doctor'`,
        [UIDS.docA1, IDS.hospA]
      );
      await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
        const docsAfterSusp = await c.query(
          `select id from public.patient_medical_documents where patient_id = $1`,
          [IDS.pat1]
        );
        assert.equal(docsAfterSusp.rows.length, 0, 'Suspended doctor must lose active document session access immediately');
        const apptsAfterSusp = await c.query(
          `select id from public.appointments where doctor_id = $1`,
          [IDS.docA1]
        );
        assert.equal(apptsAfterSusp.rows.length, 0, 'Suspended doctor must lose appointment access immediately');
      });
    } finally {
      await client.query(`rollback to savepoint sp_susp_doc_test`);
      await client.query(`release savepoint sp_susp_doc_test`);
    }
  });

  // -----------------------------------------------------------------------
  // 17. MIGRATION 007: PATIENT DOCUMENT AUDIT EVENT BRANCH & TARGET VALIDATION
  // -----------------------------------------------------------------------
  await runTest('RLS/007 PatientAuditEventIntegrity: Approved patient can log own Branch A1 doc event; blocked from unauthorized/inconsistent branch, forged role, or another patient doc', async () => {
    await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
      // Valid: own Branch A1 document + matching Branch A1 + actor_role='patient'
      const valid = await c.query(
        `insert into public.document_access_audit_events (
           hospital_id, branch_id, patient_id, document_id, event_type, actor_uid, actor_role
         ) values ($1, $2, $3, $4, 'PATIENT_VIEWED_DOC', $5, 'patient') returning id`,
        [IDS.hospA, IDS.branchA1, IDS.pat1, IDS.medDocPat1Lab, UIDS.pat1]
      );
      assert.equal(valid.rows.length, 1);

      // Blocked: inconsistent branch (Branch A2 tagged on a Branch A1 document)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (
             hospital_id, branch_id, patient_id, document_id, event_type, actor_uid, actor_role
           ) values ($1, $2, $3, $4, 'INCONSISTENT_BRANCH', $5, 'patient')`,
          [IDS.hospA, IDS.branchA2, IDS.pat1, IDS.medDocPat1Lab, UIDS.pat1]
        )
      );

      // Blocked: unauthorized branch (Patient 1 has NO registration/visit/appointment/doc at Branch A2)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (
             hospital_id, branch_id, patient_id, event_type, actor_uid, actor_role
           ) values ($1, $2, $3, 'UNAUTHORIZED_BRANCH', $4, 'patient')`,
          [IDS.hospA, IDS.branchA2, IDS.pat1, UIDS.pat1]
        )
      );

      // Blocked: forged actor_role='hospital_admin'
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (
             hospital_id, branch_id, patient_id, document_id, event_type, actor_uid, actor_role
           ) values ($1, $2, $3, $4, 'FORGED_ROLE', $5, 'hospital_admin')`,
          [IDS.hospA, IDS.branchA1, IDS.pat1, IDS.medDocPat1Lab, UIDS.pat1]
        )
      );

      // Blocked: referencing another patient's document (Patient 2's doc)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (
             hospital_id, branch_id, patient_id, document_id, event_type, actor_uid, actor_role
           ) values ($1, $2, $3, $4, 'OTHER_PATIENT_DOC', $5, 'patient')`,
          [IDS.hospA, IDS.branchA2, IDS.pat1, IDS.medDocPat2Lab, UIDS.pat1]
        )
      );

      // Blocked: cross-hospital event (Hospital B where Patient 1 is NOT approved)
      await expectSqlError(c, () =>
        c.query(
          `insert into public.document_access_audit_events (
             hospital_id, branch_id, patient_id, event_type, actor_uid, actor_role
           ) values ($1, $2, $3, 'CROSS_HOSPITAL', $4, 'patient')`,
          [IDS.hospB, IDS.branchB1, IDS.pat1, UIDS.pat1]
        )
      );
    });
  });

  // -----------------------------------------------------------------------
  // 18. MIGRATION 007: COMPOSITE FKS, MATCH SIMPLE, SET NULL(col), POSTGREST DISAMBIGUATION & STORAGE COLUMNS
  // -----------------------------------------------------------------------
  await runTest('Schema/007 CompositeFKsAndStorageCols: Rejects all cross-tenant FK links, preserves ON DELETE SET NULL(col), eliminates duplicate FKs, and validates logo/avatar columns', async () => {
    // 1. hospital_memberships cross-hospital branch rejected
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.hospital_memberships (user_uid, hospital_id, branch_id, role, active, membership_status)
           values ($1, $2, $3, 'doctor', true, 'APPROVED')`,
          [UIDS.pat4, IDS.hospA, IDS.branchB1]
        ),
      /fk_hospital_memberships_hospital_branch/i
    );

    // 2. hospital_promotions cross-hospital branch rejected
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.hospital_promotions (hospital_id, branch_id, title, description, category, valid_from, valid_until, created_by_uid)
           values ($1, $2, 'Cross Promo', 'Bad', 'hospital-announcement', current_date, current_date + 5, $3)`,
          [IDS.hospA, IDS.branchB1, UIDS.adminA]
        ),
      /fk_hospital_promotions_hospital_branch/i
    );

    // 3. pharmacy_order_items cross-branch inventory_item_id rejected (Order A1 referencing Inventory A2!)
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.pharmacy_order_items (
             hospital_id, branch_id, pharmacy_order_id, inventory_item_id, medicine_name, requested_qty
           ) values ($1, $2, $3, $4, 'Cross Branch Med', 1)`,
          [IDS.hospA, IDS.branchA1, IDS.orderA1Pat1, IDS.invA2]
        ),
      /fk_pharmacy_order_items_inventory_tenant/i
    );

    // 4. document_access_approvals mismatched branch/hospital against parent request rejected
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_approvals (
             request_id, hospital_id, branch_id, patient_id, doctor_id, approved_categories, status
           ) values ($1, $2, $3, $4, $5, array['Lab Report'], 'APPROVED')`,
          [IDS.docReq1, IDS.hospA, IDS.branchA2, IDS.pat1, IDS.docA1]
        ),
      /fk_doc_access_approvals_req_tenant/i
    );

    // 5. document_auth_codes mismatched doctor against parent approval rejected
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_auth_codes (
             request_id, approval_id, hospital_id, branch_id, patient_id, doctor_id,
             code_hash, code_salt, code_hint, status, expires_at
           ) values ($1, $2, $3, $4, $5, $6, 'h', 's', 'XX****', 'ACTIVE', now() + interval '10 min')`,
          [IDS.docReq1, IDS.docApproval1, IDS.hospA, IDS.branchA1, IDS.pat1, IDS.docA2]
        ),
      /fk_doc_auth_codes_approval_tenant/i
    );

    // 6. document_access_sessions mismatched patient against parent auth_code rejected
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_sessions (
             request_id, approval_id, auth_code_id, hospital_id, branch_id, patient_id, doctor_id,
             approved_categories, status, expires_at
           ) values ($1, $2, $3, $4, $5, $6, $7, array['Lab Report'], 'ACTIVE', now() + interval '10 min')`,
          [IDS.docReq1, IDS.docApproval1, IDS.docAuthCode1, IDS.hospA, IDS.branchA1, IDS.pat2, IDS.docA1]
        ),
      /fk_doc_access_sessions_auth_code_tenant/i
    );

    // 7–11. document_access_audit_events cross-hospital branch, doctor, document, request, session rejected
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, branch_id, event_type, actor_uid, actor_role)
           values ($1, $2, 'BAD_BR', $3, 'hospital_admin')`,
          [IDS.hospA, IDS.branchB1, UIDS.adminA]
        ),
      /fk_doc_audit_hospital_branch/i
    );
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, doctor_id, event_type, actor_uid, actor_role)
           values ($1, $2, 'BAD_DOC', $3, 'hospital_admin')`,
          [IDS.hospA, IDS.docB1, UIDS.adminA]
        ),
      /fk_doc_audit_hospital_doctor/i
    );
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, document_id, event_type, actor_uid, actor_role)
           values ($1, $2, 'BAD_MEDDOC', $3, 'hospital_admin')`,
          [IDS.hospB, IDS.medDocPat1Lab, UIDS.adminB]
        ),
      /fk_doc_audit_hospital_document/i
    );
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, request_id, event_type, actor_uid, actor_role)
           values ($1, $2, 'BAD_REQ', $3, 'hospital_admin')`,
          [IDS.hospB, IDS.docReq1, UIDS.adminB]
        ),
      /fk_doc_audit_hospital_request/i
    );
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `insert into public.document_access_audit_events (hospital_id, session_id, event_type, actor_uid, actor_role)
           values ($1, $2, 'BAD_SESS', $3, 'hospital_admin')`,
          [IDS.hospB, IDS.docSession1, UIDS.adminB]
        ),
      /fk_doc_audit_hospital_session/i
    );

    // Verify ON DELETE SET NULL (column) on composite FK clears ONLY nullable column without failing on hospital_id NOT NULL
    await client.query(`savepoint sp_setnull_test`);
    try {
      const tempBranch = '98000000-0000-4000-8000-000000000099';
      const tempPromo = '98000000-0000-4000-8000-000000000098';
      await client.query(
        `insert into public.hospital_branches (id, hospital_id, branch_code, name, address, city, phone)
         values ($1, $2, 'TMP', 'Temp Branch', '1 Tmp', 'CityT', '+1555999')`,
        [tempBranch, IDS.hospA]
      );
      await client.query(
        `insert into public.hospital_promotions (id, hospital_id, branch_id, title, description, category, valid_from, valid_until, created_by_uid)
         values ($1, $2, $3, 'Temp Promo', 'Desc', 'hospital-announcement', current_date, current_date + 10, $4)`,
        [tempPromo, IDS.hospA, tempBranch, UIDS.adminA]
      );
      await client.query(`delete from public.hospital_branches where id = $1`, [tempBranch]);
      const promoAfter = await client.query<{ hospital_id: string; branch_id: string | null }>(
        `select hospital_id, branch_id from public.hospital_promotions where id = $1`,
        [tempPromo]
      );
      assert.equal(promoAfter.rows[0]?.hospital_id, IDS.hospA);
      assert.equal(promoAfter.rows[0]?.branch_id, null);
    } finally {
      await client.query(`rollback to savepoint sp_setnull_test`);
      await client.query(`release savepoint sp_setnull_test`);
    }

    // Verify PostgREST disambiguation: exactly ONE FK exists between pharmacy_order_items and pharmacy_orders
    const poiFks = await client.query<{ conname: string }>(
      `select conname from pg_constraint
       where conrelid = 'public.pharmacy_order_items'::regclass
         and confrelid = 'public.pharmacy_orders'::regclass
         and contype = 'f'`
    );
    assert.deepEqual(poiFks.rows.map((r) => r.conname), ['fk_pharmacy_order_items_order_tenant']);

    // Verify Phase 4 additive logo/avatar storage columns & constraints
    await client.query(`savepoint sp_storage_cols`);
    try {
      await client.query(
        `update public.hospitals set logo_storage_bucket = 'hospital-assets', logo_storage_path = 'hospA/logo.png' where id = $1`,
        [IDS.hospA]
      );
      await client.query(
        `update public.patients set avatar_storage_bucket = 'patient-avatars', avatar_storage_path = 'pat1/avatar.png' where id = $1`,
        [IDS.pat1]
      );
      await expectSqlError(
        client,
        (c) => c.query(`update public.hospitals set logo_storage_bucket = 'wrong-bucket', logo_storage_path = 'x.png' where id = $1`, [IDS.hospA]),
        /chk_hospitals_logo_storage_bucket/i
      );
      await expectSqlError(
        client,
        (c) => c.query(`update public.patients set avatar_storage_bucket = 'patient-avatars', avatar_storage_path = null where id = $1`, [IDS.pat1]),
        /chk_patients_avatar_storage_pair/i
      );
    } finally {
      await client.query(`rollback to savepoint sp_storage_cols`);
      await client.query(`release savepoint sp_storage_cols`);
    }
  });

  // -----------------------------------------------------------------------
  // 19. MIGRATION 007: AUDIT LOG PRIVILEGES (PUBLIC/anon/authenticated/service_role) & TRUST BOUNDARY
  // -----------------------------------------------------------------------
  await runTest('AuditLogs/007 PrivilegesAndTrustBoundary: Revokes UPDATE/DELETE/TRUNCATE from PUBLIC, anon, authenticated & service_role; distinguishes owner/superuser boundary', async () => {
    // Verify service_role retains SELECT and INSERT on public.audit_logs and USAGE/SELECT on audit_logs_chain_seq
    for (const priv of ['SELECT', 'INSERT'] as const) {
      const res = await client.query<{ has_priv: boolean }>(
        `select has_table_privilege('service_role', 'public.audit_logs', $1) as has_priv`,
        [priv]
      );
      assert.equal(res.rows[0]?.has_priv, true, `service_role MUST have ${priv} on public.audit_logs`);
    }

    // Verify effective privileges (including inherited PUBLIC grants) are FALSE for all non-owner roles on mutation ops
    for (const role of ['anon', 'authenticated', 'service_role'] as const) {
      for (const priv of ['UPDATE', 'DELETE', 'TRUNCATE'] as const) {
        const res = await client.query<{ has_priv: boolean }>(
          `select has_table_privilege($1, 'public.audit_logs', $2) as has_priv`,
          [role, priv]
        );
        assert.equal(res.rows[0]?.has_priv, false, `${role} must NOT have ${priv} on public.audit_logs`);
      }
    }

    // Verify zero PUBLIC (=...) ACL grant remains on public.audit_logs
    const pubAcl = await client.query<{ has_public_grant: boolean }>(
      `select exists (
         select 1
         from unnest(coalesce((select relacl::text[] from pg_class where oid = 'public.audit_logs'::regclass), array[]::text[])) acl_entry
         where acl_entry like '=%'
       ) as has_public_grant`
    );
    assert.equal(pubAcl.rows[0]?.has_public_grant, false, 'PUBLIC must have zero grants on public.audit_logs');

    // Verify live INSERT under SET LOCAL ROLE service_role succeeds and assigns SHA-256 hash chain
    await asRole(client, 'service_role', async (c) => {
      const ins = await c.query<{ id: string; chain_seq: string; entry_hash: string }>(
        `insert into public.audit_logs (actor_uid, actor_role, action, target_type, target_id, hospital_id, outcome, details)
         values ($1, 'hospital_admin', 'SERVICE_ROLE_AUDIT_WRITE_TEST', 'hospitals', $2::text, $2::uuid, 'SUCCESS', '{"verified":true}'::jsonb)
         returning id, chain_seq::text, entry_hash`,
        [UIDS.adminA, IDS.hospA]
      );
      assert.equal(ins.rows.length, 1);
      assert.match(ins.rows[0].entry_hash, /^[0-9a-f]{64}$/);
    });

    // Under authenticated AND service_role: UPDATE, DELETE, TRUNCATE, and DISABLE TRIGGER are ALL rejected
    for (const role of ['authenticated', 'service_role'] as const) {
      await asRole(client, role, async (c) => {
        await expectSqlError(c, () => c.query(`update public.audit_logs set action = 'TAMPERED' where hospital_id = $1`, [IDS.hospA]));
        await expectSqlError(c, () => c.query(`delete from public.audit_logs where hospital_id = $1`, [IDS.hospA]));
        await expectSqlError(c, () => c.query(`truncate table public.audit_logs`));
        await expectSqlError(
          c,
          () => c.query(`alter table public.audit_logs disable trigger all`),
          /must be owner|permission denied/i
        );
      });
    }

    // Trust-boundary check: under the table owner / superuser connection, normal DML still trips
    // trg_audit_logs_append_only / trg_audit_logs_no_truncate, while DDL trigger management remains
    // an administrative owner/superuser capability outside RLS/trigger immutability guarantees.
    await expectSqlError(
      client,
      (c) => c.query(`update public.audit_logs set action = 'OWNER_ACCIDENT' where hospital_id = $1`, [IDS.hospA]),
      /append-only.*UPDATE/i
    );
    await expectSqlError(
      client,
      (c) => c.query(`delete from public.audit_logs where hospital_id = $1`, [IDS.hospA]),
      /append-only.*DELETE/i
    );
    await expectSqlError(
      client,
      (c) => c.query(`truncate table public.audit_logs`),
      /append-only.*TRUNCATE/i
    );
  });

  // -----------------------------------------------------------------------
  // 20. MIGRATION 008 & SECURITY_AUDIT.SQL: ZERO ANON / PUBLIC PRIVILEGES
  // -----------------------------------------------------------------------
  await runTest('Lockdown/008 SecurityAudit: anon/PUBLIC hold zero privileges; security_audit.sql checks 1-3 and 5-7 return zero rows', async () => {
    const tablesWithoutRls = await client.query<{ table_without_rls: string }>(
      `select c.relname as table_without_rls
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`
    );
    assert.deepEqual(tablesWithoutRls.rows, [], 'Every public table MUST have RLS enabled');

    const anonPublicTableGrants = await client.query<{
      table_name: string;
      grantee: string;
      privilege_type: string;
    }>(
      `select table_name, grantee, privilege_type
       from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon', 'PUBLIC')`
    );
    assert.deepEqual(anonPublicTableGrants.rows, [], 'anon and PUBLIC must hold ZERO table grants');

    const allowAllPolicies = await client.query<{ tablename: string; policyname: string }>(
      `select tablename, policyname
       from pg_policies
       where schemaname = 'public'
         and (trim(coalesce(qual, '')) = 'true' or trim(coalesce(with_check, '')) = 'true')`
    );
    assert.deepEqual(allowAllPolicies.rows, [], 'No public RLS policy may use bare true');

    const unsafeSecDef = await client.query<{ proname: string }>(
      `select p.proname
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef
         and not exists (
           select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%'
         )`
    );
    assert.deepEqual(unsafeSecDef.rows, [], 'Every SECURITY DEFINER function must fix search_path');

    const anonExecFns = await client.query<{ proname: string }>(
      `select p.proname
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')`
    );
    assert.deepEqual(anonExecFns.rows, [], 'anon must NOT have EXECUTE on any public function');

    const publicBuckets = await client.query<{ id: string }>(
      `select id from storage.buckets where public`
    );
    assert.deepEqual(publicBuckets.rows, [], 'All storage buckets must be private (public = false)');

    // Runtime check under actual anon role
    await asRole(client, 'anon', async (c) => {
      await expectSqlError(c, () => c.query(`select id from public.hospitals limit 1`), /permission denied/i);
      await expectSqlError(c, () => c.query(`select id from public.patients limit 1`), /permission denied/i);
      await expectSqlError(c, () => c.query(`select id from public.audit_logs limit 1`), /permission denied/i);
    });
  });

  // -----------------------------------------------------------------------
  // 21. MIGRATION 009: AUDIT LOG HASH CHAIN, ENCRYPTED COLS & RETENTION CHECK
  // -----------------------------------------------------------------------
  await runTest('AuditChain/009 RetentionAndEncryption: audit_logs SHA-256 chain links sequentially, non-super-admin verifier rejected, and retention CHECK enforced', async () => {
    await client.query(
      `insert into public.audit_logs (actor_uid, actor_role, action, target_type, target_id, hospital_id, outcome, details)
       values
         ($1, 'hospital_admin', 'PHASE5_CHAIN_EVT_1', 'hospitals', $2::text, $2::uuid, 'SUCCESS', '{"step":1}'::jsonb),
         ($1, 'hospital_admin', 'PHASE5_CHAIN_EVT_2', 'hospitals', $2::text, $2::uuid, 'SUCCESS', '{"step":2}'::jsonb)`,
      [UIDS.adminA, IDS.hospA]
    );

    const chained = await client.query<{
      chain_seq: string;
      prev_hash: string;
      entry_hash: string;
    }>(
      `select chain_seq::text, prev_hash, entry_hash
       from public.audit_logs
       where action in ('PHASE5_CHAIN_EVT_1', 'PHASE5_CHAIN_EVT_2')
       order by chain_seq asc`
    );
    assert.equal(chained.rows.length, 2);
    assert.match(chained.rows[0].entry_hash, /^[0-9a-f]{64}$/);
    assert.match(chained.rows[1].entry_hash, /^[0-9a-f]{64}$/);
    assert.equal(chained.rows[1].prev_hash, chained.rows[0].entry_hash, 'Second audit entry prev_hash must link to first entry_hash');

    // Super Admin can verify chain integrity
    await asAuthenticatedUser(client, UIDS.superAdmin, 'rls-super@mediflow.test', async (c) => {
      const verify = await c.query<{
        chain_valid: boolean;
        checked_rows: number;
        broken_id: string | null;
      }>(`select chain_valid, checked_rows, broken_id from public.verify_audit_log_chain(500)`);
      assert.equal(verify.rows[0]?.chain_valid, true);
      assert.ok((verify.rows[0]?.checked_rows ?? 0) >= 2);
      assert.equal(verify.rows[0]?.broken_id, null);
    });

    // Non-super-admin authenticated caller (patient / doctor) MUST be rejected inside SECURITY DEFINER verifier
    await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
      await expectSqlError(
        c,
        () => c.query(`select * from public.verify_audit_log_chain(50)`),
        /Forbidden: only Platform Super Admin/i
      );
    });

    // Soft-delete retention CHECK constraint rejects retention_until earlier than deleted_at
    await expectSqlError(
      client,
      (c) =>
        c.query(
          `update public.patients
           set deleted_at = '2026-06-01T00:00:00Z', retention_until = '2026-05-01T00:00:00Z'
           where id = $1`,
          [IDS.pat1]
        ),
      /chk_patients_retention_after_delete/i
    );

    // Valid retention & encrypted column write succeeds
    await client.query(`savepoint sp_mig009_pat`);
    try {
      await client.query(
        `update public.patients
         set phone_encrypted = 'v1:aaaa:bbbb:cccc',
             encryption_key_version = 'v1',
             deleted_at = '2026-06-01T00:00:00Z',
             deleted_by_uid = $2,
             retention_until = '2033-06-01T00:00:00Z'
         where id = $1`,
        [IDS.pat1, UIDS.superAdmin]
      );
    } finally {
      await client.query(`rollback to savepoint sp_mig009_pat`);
      await client.query(`release savepoint sp_mig009_pat`);
    }
  });
}

async function main(): Promise<void> {
  console.log('\n=== Waitless Turn — Real PostgreSQL RLS & Transactional Integration Suite ===\n');

  const testDbUrl = (process.env.TEST_DATABASE_URL || '').trim();
  const useEmbeddedPglite = !testDbUrl;

  if (!useEmbeddedPglite) {
    if (/prod|production/i.test(testDbUrl) && process.env.ALLOW_RLS_TEST_DB !== 'true') {
      console.error(
        '  ABORT Refusing to run RLS integration tests against a URL containing "prod". Set ALLOW_RLS_TEST_DB=true only for a dedicated staging/test database.'
      );
      process.exit(1);
    }

    const pool = new Pool({ connectionString: testDbUrl });
    const pgClient = await pool.connect();
    const client = wrapPgClient(pgClient);
    try {
      await ensureVanillaPostgresPrereqs(client, process.env.APPLY_MIGRATIONS_TO_TEST_DB === 'true');
      await applyMigrationsAndVerifyLegacy006(client, process.env.APPLY_MIGRATIONS_TO_TEST_DB === 'true');

      await client.query('begin');
      await seedFixture(client);
      await runSuite(client, false);
      await client.query('rollback');
    } finally {
      pgClient.release();
      await pool.end();
    }
  } else {
    const pg = new PGlite({ extensions: { pgcrypto } });
    await pg.waitReady;
    const client = wrapPglite(pg);
    try {
      await ensureVanillaPostgresPrereqs(client, true);
      await applyMigrationsAndVerifyLegacy006(client, true);

      await client.query('begin');
      await seedFixture(client);
      await runSuite(client, true);
      await client.query('rollback');
    } finally {
      await pg.close();
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nRLS Integration Summary: ${passed} passed, ${failed} failed (total ${results.length})\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('PostgreSQL RLS integration runner fatal error:', err);
  process.exit(1);
});
