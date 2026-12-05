/**
 * MediFlow AI — Real PostgreSQL Row Level Security (RLS), Composite FK,
 * Function Privilege & Transactional RPC Integration Tests.
 *
 * IMPORTANT:
 * - This test suite connects to an actual PostgreSQL database via TEST_DATABASE_URL.
 * - It NEVER relies on SQL regex checks to claim RLS security.
 * - It wraps all seeded rows and role-impersonated queries in a rolled-back
 *   transaction (using SAVEPOINTs per test) so the test database remains clean.
 * - It NEVER executes migrations against production without explicit opt-in
 *   (APPLY_MIGRATIONS_TO_TEST_DB=true on a non-production TEST_DATABASE_URL).
 *
 * Usage:
 *   TEST_DATABASE_URL="postgresql://..." npx tsx tests/postgres-rls-integration.test.ts
 *   # Optional for fresh disposable test DB:
 *   APPLY_MIGRATIONS_TO_TEST_DB=true TEST_DATABASE_URL="postgresql://..." npx tsx tests/postgres-rls-integration.test.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';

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

/**
 * Impersonates a real PostgreSQL `authenticated` identity with Firebase JWT claims
 * inside a savepoint so RLS policies execute identically to Supabase PostgREST / Realtime,
 * then rolls back the savepoint so the parent transaction stays owner-scoped and clean.
 */
async function asAuthenticatedUser<T>(
  client: PoolClient,
  uid: string,
  email: string,
  fn: (c: PoolClient) => Promise<T>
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

async function expectSqlError(
  client: PoolClient,
  fn: (c: PoolClient) => Promise<unknown>,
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

// Deterministic test UUIDs (rolled back at end of run)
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
  regPat1A: 'd4000000-0000-4000-8000-000000000411',
  regPat2A: 'd4000000-0000-4000-8000-000000000412',
  regPat2B: 'd4000000-0000-4000-8000-000000000413',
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
};

const UIDS = {
  superAdmin: 'rls-test-uid-super-admin',
  adminA: 'rls-test-uid-admin-a',
  adminB: 'rls-test-uid-admin-b',
  adminRevoked: 'rls-test-uid-admin-revoked',
  adminSuspended: 'rls-test-uid-admin-suspended',
  recA1: 'rls-test-uid-rec-a1',
  pharmA1: 'rls-test-uid-pharm-a1',
  docA1: 'rls-test-uid-doc-a1',
  pat1: 'rls-test-uid-pat-1',
  pat2: 'rls-test-uid-pat-2',
};

async function ensureVanillaPostgresPrereqs(client: PoolClient): Promise<void> {
  await client.query(`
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
  `);

  // Minimal Supabase auth.jwt() compatibility shim when running on plain PostgreSQL
  await client.query(`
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
}

async function applyMigrationsIfRequested(client: PoolClient): Promise<void> {
  if (process.env.APPLY_MIGRATIONS_TO_TEST_DB !== 'true') {
    return;
  }
  const files = [
    '001_mediflow_phase1_schema.sql',
    '002_mediflow_clinical_operations_schema.sql',
    '003_mediflow_pharmacy_and_medical_records_schema.sql',
    '004_mediflow_rls_and_transactional_ops.sql',
    '005_mediflow_enterprise_expansion.sql',
    '006_mediflow_patient_registration_approval.sql',
  ];
  for (const file of files) {
    const sql = await fs.readFile(path.resolve('supabase/migrations', file), 'utf8');
    await client.query(sql);
  }
  // Ensure `authenticated` has standard table privileges (Supabase grants these by default; vanilla Postgres needs them)
  await client.query(`
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant usage, select on all sequences in schema public to authenticated;
  `);
}

async function seedFixture(client: PoolClient): Promise<void> {
  // Note: 001 enforces a single platform_super_admin row via unique partial index.
  // Reuse any existing super_admin UID if running against a seeded test DB, otherwise insert ours.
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
    [UIDS.adminB, 'rls-admin-b@mediflow.test', 'Admin B', 'hospital_admin'],
    [UIDS.adminRevoked, 'rls-admin-revoked@mediflow.test', 'Revoked Admin', 'hospital_admin'],
    [UIDS.adminSuspended, 'rls-admin-susp@mediflow.test', 'Suspended Admin', 'hospital_admin'],
    [UIDS.recA1, 'rls-rec-a1@mediflow.test', 'Reception A1', 'receptionist'],
    [UIDS.pharmA1, 'rls-pharm-a1@mediflow.test', 'Pharmacist A1', 'pharmacist'],
    [UIDS.docA1, 'rls-doc-a1@mediflow.test', 'Doctor A1', 'doctor'],
    [UIDS.pat1, 'rls-pat-1@mediflow.test', 'Patient One', 'patient'],
    [UIDS.pat2, 'rls-pat-2@mediflow.test', 'Patient Two', 'patient'],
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

  // Memberships (including revoked admin & suspended hospital admin)
  await client.query(
    `insert into public.hospital_memberships (user_uid, hospital_id, branch_id, role, active, revoked_at)
     values
       ($1, $8, $11, 'hospital_admin', true, null),
       ($2, $9, $13, 'hospital_admin', true, null),
       ($3, $8, $11, 'hospital_admin', false, now()),
       ($4, $10, $14, 'hospital_admin', true, null),
       ($5, $8, $11, 'receptionist', true, null),
       ($6, $8, $11, 'pharmacist', true, null),
       ($7, $8, $11, 'doctor', true, null)`,
    [
      UIDS.adminA,
      UIDS.adminB,
      UIDS.adminRevoked,
      UIDS.adminSuspended,
      UIDS.recA1,
      UIDS.pharmA1,
      UIDS.docA1,
      IDS.hospA,
      IDS.hospB,
      IDS.hospSusp,
      IDS.branchA1,
      IDS.branchA2,
      IDS.branchB1,
      IDS.branchSusp1,
    ]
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

  // Doctors
  await client.query(
    `insert into public.doctors (
       id, hospital_id, branch_id, department_id, user_uid,
       full_name, email, specialization, license_number, room_number
     ) values
       ($1, $4, $6, $9, $12, 'Dr. Alpha One', 'doc-a1@mediflow.test', 'Cardiology', 'LIC-A1-99', '201'),
       ($2, $4, $7, $10, null, 'Dr. Alpha Two', 'doc-a2@mediflow.test', 'Orthopedics', 'LIC-A2-99', '301'),
       ($3, $5, $8, $11, null, 'Dr. Beta One', 'doc-b1@mediflow.test', 'Neurology', 'LIC-B1-99', '401')`,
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
    ]
  );

  // Patients & Hospital Registrations
  await client.query(
    `insert into public.patients (id, user_uid, full_name, phone, email)
     values
       ($1, $3, 'Patient One', '+15559001', 'rls-pat-1@mediflow.test'),
       ($2, $4, 'Patient Two', '+15559002', 'rls-pat-2@mediflow.test')`,
    [IDS.pat1, IDS.pat2, UIDS.pat1, UIDS.pat2]
  );

  const hasApprovalWorkflowRes = await client.query<{ exists: boolean }>(
    `select exists (
       select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = 'patient_hospital_registrations'
         and column_name = 'approved_at'
     ) as exists`
  );
  const hasApprovalWorkflow = Boolean(hasApprovalWorkflowRes.rows[0]?.exists);

  if (hasApprovalWorkflow) {
    await client.query(
      `insert into public.patient_hospital_registrations (
         id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, approved_at
       ) values
         ($1, $4, $6, $8, 'MRN-A-1001', 'APPROVED', true, now()),
         ($2, $5, $6, $9, 'MRN-A-1002', 'APPROVED', true, now()),
         ($3, $5, $7, $10, 'MRN-B-2002', 'APPROVED', true, now())`,
      [
        IDS.regPat1A,
        IDS.regPat2A,
        IDS.regPat2B,
        IDS.pat1,
        IDS.pat2,
        IDS.hospA,
        IDS.hospB,
        IDS.branchA1,
        IDS.branchA2,
        IDS.branchB1,
      ]
    );
  } else {
    await client.query(
      `insert into public.patient_hospital_registrations (id, patient_id, hospital_id, primary_branch_id, hospital_mrn)
       values
         ($1, $4, $6, $8, 'MRN-A-1001'),
         ($2, $5, $6, $9, 'MRN-A-1002'),
         ($3, $5, $7, $10, 'MRN-B-2002')`,
      [
        IDS.regPat1A,
        IDS.regPat2A,
        IDS.regPat2B,
        IDS.pat1,
        IDS.pat2,
        IDS.hospA,
        IDS.hospB,
        IDS.branchA1,
        IDS.branchA2,
        IDS.branchB1,
      ]
    );
  }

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
       ($1, $3, $5, 'patient', 'queue', 'check-in', 'Patient 1 Checked In', 'Token ready'),
       ($1, $4, $6, 'patient', 'queue', 'check-in', 'Patient 2 Checked In', 'Token ready')`,
    [IDS.hospA, IDS.hospB, IDS.branchA1, IDS.branchA2, IDS.pat1, IDS.pat2]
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

  // Private Medical Documents (Patient 1 Lab + Rx; Patient 2 Lab)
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
}

async function main(): Promise<void> {
  console.log('\n=== MediFlow AI — Real PostgreSQL RLS & Transactional Integration Suite ===\n');

  const testDbUrl = (process.env.TEST_DATABASE_URL || '').trim();
  if (!testDbUrl) {
    console.log(
      '  SKIP  BLOCKED BY CONFIGURATION: TEST_DATABASE_URL is not configured in this environment.'
    );
    console.log(
      '        Supply a disposable PostgreSQL/Supabase test connection string via TEST_DATABASE_URL'
    );
    console.log(
      '        to execute live PostgreSQL RLS, composite FK, and RPC integration tests.\n'
    );
    if (process.env.REQUIRE_LIVE_RLS_TESTS === 'true') {
      process.exit(1);
    }
    return;
  }

  // Safety guard: refuse running against likely production URLs unless explicitly acknowledged
  if (
    /prod|production/i.test(testDbUrl) &&
    process.env.ALLOW_RLS_TEST_DB !== 'true'
  ) {
    console.error(
      '  ABORT Refusing to run RLS integration tests against a URL containing "prod". Set ALLOW_RLS_TEST_DB=true only for a dedicated staging/test database.'
    );
    process.exit(1);
  }

  const pool = new Pool({ connectionString: testDbUrl });
  const client = await pool.connect();

  try {
    await ensureVanillaPostgresPrereqs(client);
    await applyMigrationsIfRequested(client);

    await client.query('begin');
    await seedFixture(client);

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
        'public.has_branch_access(uuid, uuid, public.platform_role[])',
        'public.is_own_patient_record(uuid)',
        'public.is_own_doctor_record(uuid)',
        'public.can_access_assigned_patient(uuid, uuid)',
        'public.has_active_document_session(uuid, uuid, text)',
        'public.can_manage_pharmacy_branch(uuid, uuid)',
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
      // Transactional service_role RPCs must also be denied to `authenticated`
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
        assert.equal(
          res.rows[0]?.can_exec,
          false,
          `authenticated must NOT directly EXECUTE service_role RPC ${rpcSig}`
        );
      }
    });

    // -----------------------------------------------------------------------
    // 2. SUPER ADMIN & ANTI-PRIVILEGE-ESCALATION
    // -----------------------------------------------------------------------
    await runTest('RLS/SuperAdmin: Super Admin reads all hospitals; non-super-admin cannot escalate platform_role', async () => {
      const hospitals = await asAuthenticatedUser(
        client,
        UIDS.superAdmin,
        'rls-super@mediflow.test',
        async (c) => {
          const r = await c.query<{ id: string }>(
            `select id from public.hospitals where id = any($1::uuid[])`,
            [[IDS.hospA, IDS.hospB, IDS.hospSusp]]
          );
          return r.rows.map((row) => row.id);
        }
      );
      assert.equal(hospitals.length, 3);

      await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
        await expectSqlError(c, () =>
          c.query(
            `update public.user_profiles set platform_role = 'platform_super_admin' where firebase_uid = $1`,
            [UIDS.pat1]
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
    // 4. RECEPTIONIST BRANCH ISOLATION & CLINICAL PRIVACY
    // -----------------------------------------------------------------------
    await runTest('RLS/Receptionist: Branch A1 Receptionist isolated from Branch A2/Hosp B and blocked from medical records', async () => {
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
        assert.equal(medDocs.rows.length, 0, 'Receptionist must NEVER read patient_medical_documents');

        const reqs = await c.query(
          `select id from public.document_access_requests where id = $1`,
          [IDS.docReq1]
        );
        assert.equal(reqs.rows.length, 0, 'Receptionist must NEVER read document_access_requests');
      });
    });

    // -----------------------------------------------------------------------
    // 5. PHARMACIST BRANCH ISOLATION & CLINICAL PRIVACY
    // -----------------------------------------------------------------------
    await runTest('RLS/Pharmacist: Branch A1 Pharmacist sees Branch A1 pharmacy only and ZERO medical records', async () => {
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
        assert.equal(medDocs.rows.length, 0, 'Pharmacist must NEVER read patient_medical_documents');
      });
    });

    // -----------------------------------------------------------------------
    // 6. PATIENT RECORD ISOLATION
    // -----------------------------------------------------------------------
    await runTest('RLS/Patient: Patient 1 sees ONLY own profile, appointments, queues, notifications, orders & documents', async () => {
      await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
        const pats = await c.query<{ id: string }>(
          `select id from public.patients where id = any($1::uuid[])`,
          [[IDS.pat1, IDS.pat2]]
        );
        assert.deepEqual(pats.rows.map((r) => r.id), [IDS.pat1]);

        const appts = await c.query<{ id: string }>(
          `select id from public.appointments where id = any($1::uuid[])`,
          [[IDS.apptA1Pat1, IDS.apptA2Pat2, IDS.apptB1Pat2]]
        );
        assert.deepEqual(appts.rows.map((r) => r.id), [IDS.apptA1Pat1]);

        const docs = await c.query<{ id: string; patient_id: string }>(
          `select id, patient_id from public.patient_medical_documents where id = any($1::uuid[])`,
          [[IDS.medDocPat1Lab, IDS.medDocPat1Rx, IDS.medDocPat2Lab]]
        );
        assert.equal(docs.rows.length, 2);
        assert.equal(docs.rows.every((r) => r.patient_id === IDS.pat1), true);

        const notifs = await c.query<{ patient_id: string }>(
          `select patient_id from public.notifications where hospital_id = $1`,
          [IDS.hospA]
        );
        assert.equal(notifs.rows.every((r) => r.patient_id === IDS.pat1), true);

        const orders = await c.query<{ id: string }>(
          `select id from public.pharmacy_orders where id = any($1::uuid[])`,
          [[IDS.orderA1Pat1, IDS.orderA2Pat2, IDS.orderB1Pat2]]
        );
        assert.deepEqual(orders.rows.map((r) => r.id), [IDS.orderA1Pat1]);
      });
    });

    // -----------------------------------------------------------------------
    // 7. DOCTOR CONSENT, SELF-APPROVAL BLOCK, CATEGORY SCOPE & REVOCATION
    // -----------------------------------------------------------------------
    await runTest('RLS/DoctorConsent: Doctor blocked pre-consent, cannot self-approve, sees approved category only, blocked after revocation', async () => {
      // Pre-consent: Doctor A1 sees ZERO documents for Patient 1
      await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
        const docsBefore = await c.query(
          `select id from public.patient_medical_documents where patient_id = $1`,
          [IDS.pat1]
        );
        assert.equal(docsBefore.rows.length, 0, 'Doctor must NOT view medical docs before consent');

        // Doctor CANNOT self-approve a PENDING_PATIENT_APPROVAL request
        await expectSqlError(c, () =>
          c.query(
            `update public.document_access_requests set status = 'APPROVED' where id = $1`,
            [IDS.docReq1]
          )
        );
      });

      // Grant active consent session ONLY for 'Lab Report' (NOT 'Prescription')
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
        [
          IDS.docSession1,
          IDS.docReq1,
          IDS.docApproval1,
          IDS.docAuthCode1,
          IDS.hospA,
          IDS.branchA1,
          IDS.pat1,
          IDS.docA1,
        ]
      );

      // During active session: Doctor A1 sees ONLY Pat1's Lab Report (not Rx, not Pat2)
      await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
        const docsDuring = await c.query<{ id: string }>(
          `select id from public.patient_medical_documents where id = any($1::uuid[])`,
          [[IDS.medDocPat1Lab, IDS.medDocPat1Rx, IDS.medDocPat2Lab]]
        );
        assert.deepEqual(docsDuring.rows.map((r) => r.id), [IDS.medDocPat1Lab]);
      });

      // After patient revokes session: Doctor A1 immediately loses access
      await client.query(
        `update public.document_access_sessions set status = 'REVOKED', revoked_at = now() where id = $1`,
        [IDS.docSession1]
      );
      await asAuthenticatedUser(client, UIDS.docA1, 'rls-doc-a1@mediflow.test', async (c) => {
        const docsAfterRevoke = await c.query(
          `select id from public.patient_medical_documents where patient_id = $1`,
          [IDS.pat1]
        );
        assert.equal(docsAfterRevoke.rows.length, 0, 'Doctor must lose access immediately after revocation');
      });
    });

    // -----------------------------------------------------------------------
    // 8. REVOKED MEMBERSHIP & SUSPENDED HOSPITAL BLOCKED
    // -----------------------------------------------------------------------
    await runTest('RLS/RevocationAndSuspension: Revoked admin and suspended hospital admin are blocked', async () => {
      await asAuthenticatedUser(
        client,
        UIDS.adminRevoked,
        'rls-admin-revoked@mediflow.test',
        async (c) => {
          const appts = await c.query(
            `select id from public.appointments where hospital_id = $1`,
            [IDS.hospA]
          );
          assert.equal(appts.rows.length, 0, 'Revoked admin must see ZERO appointments');
        }
      );

      await asAuthenticatedUser(
        client,
        UIDS.adminSuspended,
        'rls-admin-susp@mediflow.test',
        async (c) => {
          const hosps = await c.query(
            `select id from public.hospitals where id = $1`,
            [IDS.hospSusp]
          );
          assert.equal(hosps.rows.length, 0, 'Suspended hospital admin must see ZERO operational hospital rows');

          await expectSqlError(c, () =>
            c.query(
              `insert into public.departments (hospital_id, branch_id, code, name, floor, wing)
               values ($1, $2, 'ILL', 'Illegal Dept', '1', 'A')`,
              [IDS.hospSusp, IDS.branchSusp1]
            )
          );
        }
      );
    });

    // -----------------------------------------------------------------------
    // 9. COMPOSITE FOREIGN KEY CROSS-TENANT INTEGRITY
    // -----------------------------------------------------------------------
    await runTest('Schema/CompositeFK: Rejects cross-hospital department/branch and mismatched doctor/branch inserts', async () => {
      // Department claiming Hospital A with Branch B1 (belongs to Hospital B) must fail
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

      // Appointment pairing Hospital A + Branch A1 + Dept A1 with Doctor B1 (Hospital B) must fail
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
    // 10. TRANSACTIONAL RPC INVARIANTS (NEGATIVE STOCK + QUEUE CALL/NO-AUTO-CALL)
    // -----------------------------------------------------------------------
    await runTest('RPC/Transactions: Pharmacy inventory blocks negative stock & queue call enforces single active entry', async () => {
      // Attempt to deduct 50 when quantity_on_hand is 10 -> must raise insufficient stock error
      await expectSqlError(
        client,
        (c) =>
          c.query(
            `select public.rpc_pharmacy_adjust_inventory($1, -50, 'DISPENSED', $2, null, 'Over-deduct test')`,
            [IDS.invA1, UIDS.pharmA1]
          ),
        /negative inventory|Insufficient stock/i
      );

      // Enqueue a second waiting patient on sessionA1, call next, then verify calling again while active fails
      await client.query(
        `select public.rpc_queue_enqueue($1, $2, 'walk-in', 'normal', null, null, 'Walk-in test', $3, 'receptionist')`,
        [IDS.sessionA1, IDS.pat2, UIDS.recA1]
      );
      const called1 = await client.query<{ id: string; status: string }>(
        `select id, status from public.rpc_queue_call_next($1, null, $2, 'doctor')`,
        [IDS.sessionA1, UIDS.docA1]
      );
      assert.equal(called1.rows[0]?.status, 'called');

      await expectSqlError(
        client,
        (c) =>
          c.query(
            `select public.rpc_queue_call_next($1, null, $2, 'doctor')`,
            [IDS.sessionA1, UIDS.docA1]
          ),
        /already called or in consultation/i
      );
    });

    // -----------------------------------------------------------------------
    // 11. MIGRATION 006: PATIENT REGISTRATION APPROVAL & REVOCATION RLS
    // -----------------------------------------------------------------------
    const has006 = (
      await client.query<{ exists: boolean }>(
        `select exists (
           select 1 from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'is_approved_hospital_patient'
         ) as exists`
      )
    ).rows[0]?.exists;

    if (has006) {
      await runTest('RLS/PatientApproval (006): Pending/Revoked patient loses hospital access and cannot self-approve', async () => {
        // Patient 1 cannot self-insert an APPROVED registration for Hospital B
        await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
          await expectSqlError(c, () =>
            c.query(
              `insert into public.patient_hospital_registrations (
                 patient_id, hospital_id, registration_status, active
               ) values ($1, $2, 'APPROVED', true)`,
              [IDS.pat1, IDS.hospB]
            )
          );
        });

        // Revoke Patient 1 at Hospital A -> immediately loses appointment visibility in Hospital A
        await client.query(
          `update public.patient_hospital_registrations
           set registration_status = 'REVOKED', active = false, revoked_at = now()
           where id = $1`,
          [IDS.regPat1A]
        );
        await asAuthenticatedUser(client, UIDS.pat1, 'rls-pat-1@mediflow.test', async (c) => {
          const appts = await c.query(
            `select id from public.appointments where id = $1`,
            [IDS.apptA1Pat1]
          );
          assert.equal(appts.rows.length, 0, 'Revoked patient must see ZERO Hospital A appointments');
        });
      });
    }

    await client.query('rollback');
  } finally {
    client.release();
    await pool.end();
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
