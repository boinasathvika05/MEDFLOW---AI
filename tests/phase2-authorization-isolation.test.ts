/**
 * Phase 2: Authorization, Tenant/Branch Isolation, IDOR/BOLA & Mass-Assignment Attack Suite
 *
 * Proves deny-by-default across every route family:
 * 1. Cross-hospital reads/writes fail (403 on URL scope, 404 on persisted DB record IDs)
 * 2. Cross-branch reads/writes fail (403 on branch URLs, 404 on foreign-branch DB IDs)
 * 3. Lower-role escalation across staff & super-admin routes fails (403)
 * 4. Patient A cannot read/mutate Patient B records (403/404)
 * 5. Mass-assignment & unknown/privileged fields rejected by strict Zod schemas (400)
 * 6. Suspended/Pending/Revoked memberships/registrations blocked (403)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../server';
import { setSupabaseServerClientForTest } from '../server/config/env';
import type { AuthenticatedUser, DecodedFirebaseToken } from '../server/middleware/auth';
import { can } from '../server/services/authorizationPolicy';
import { resetSessionSecurityState } from '../server/services/sessionSecurityService';

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`  PASS  ${name}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, error: msg });
    console.error(`  FAIL  ${name}\n        -> ${msg}`);
  }
}

// ============================================================================
// Deterministic RFC 4122 UUIDs
// ============================================================================
const SUPER_ADMIN_EMAIL = 'owner.phase2@mediflow.test';

const HOSP_A = '11111111-1111-4111-8111-111111111111';
const HOSP_B = '22222222-2222-4222-8222-222222222222';

const BRANCH_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const BRANCH_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const BRANCH_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const DEPT_A1 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const DEPT_A2 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
const DEPT_B1 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';

const DOC_A1 = '33333333-3333-4333-8333-333333333301';
const DOC_A2 = '33333333-3333-4333-8333-333333333302';
const DOC_B1 = '33333333-3333-4333-8333-333333333303';

const PAT_A = '44444444-4444-4444-8444-444444444401';
const PAT_B = '44444444-4444-4444-8444-444444444402';
const PAT_PENDING = '44444444-4444-4444-8444-444444444403';
const PAT_SUSPENDED = '44444444-4444-4444-8444-444444444404';

const REG_A1 = '55555555-5555-4555-8555-555555555501';
const REG_A2 = '55555555-5555-4555-8555-555555555502';
const REG_B1 = '55555555-5555-4555-8555-555555555503';
const REG_A1_PENDING = '55555555-5555-4555-8555-555555555504';

const APPT_A1 = '66666666-6666-4666-8666-666666666601';
const APPT_A2 = '66666666-6666-4666-8666-666666666602';
const APPT_B1 = '66666666-6666-4666-8666-666666666603';

const Q_SESS_A1 = '77777777-7777-4777-8777-777777777701';
const Q_SESS_A2 = '77777777-7777-4777-8777-777777777702';
const Q_SESS_B1 = '77777777-7777-4777-8777-777777777703';

const STORE_A1 = '88888888-8888-4888-8888-888888888801';
const STORE_B1 = '88888888-8888-4888-8888-888888888802';

const INV_A1 = '99999999-9999-4999-8999-999999999901';
const INV_B1 = '99999999-9999-4999-8999-999999999902';

const ORD_A1 = 'abababab-abab-4bab-8bab-ababababab01';
const ORD_B1 = 'abababab-abab-4bab-8bab-ababababab02';

const BILL_A1 = 'acacacac-acac-4cac-8cac-acacacacac01';
const BILL_B1 = 'acacacac-acac-4cac-8cac-acacacacac02';

const MED_DOC_A1 = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd01';
const MED_DOC_B1 = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd02';

const MED_REQ_A1 = 'cececece-cece-4ece-8ece-cecececece01';
const MED_REQ_B1 = 'cececece-cece-4ece-8ece-cecececece02';

const MED_SESS_A1 = 'cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf01';
const MED_SESS_B1 = 'cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf02';

const NAV_FLOOR_A1 = 'dadadada-dada-4ada-8ada-dadadadada01';
const NAV_FLOOR_B1 = 'dadadada-dada-4ada-8ada-dadadadada02';

const NAV_NODE_A1 = 'dbdbdbdb-dbdb-4bdb-8bdb-dbdbdbdbdb01';
const NAV_NODE_A2 = 'dbdbdbdb-dbdb-4bdb-8bdb-dbdbdbdbdb02';
const NAV_NODE_B1 = 'dbdbdbdb-dbdb-4bdb-8bdb-dbdbdbdbdb03';

const PROMO_A1 = 'dcdcdcdc-dcdc-4cdc-8cdc-dcdcdcdcdc01';
const PROMO_A2 = 'dcdcdcdc-dcdc-4cdc-8cdc-dcdcdcdcdc02';
const PROMO_B1 = 'dcdcdcdc-dcdc-4cdc-8cdc-dcdcdcdcdc03';

const NOTIF_PAT_A = 'edededed-eded-4ede-8ede-ededededed01';
const NOTIF_PAT_B = 'edededed-eded-4ede-8ede-ededededed02';
const NOTIF_DOC_A1 = 'edededed-eded-4ede-8ede-ededededed03';

const MEMB_A1_STAFF = 'fefefefe-fefe-4efe-8efe-fefefefefe01';
const MEMB_A2_STAFF = 'fefefefe-fefe-4efe-8efe-fefefefefe02';
const MEMB_A1_ADMIN = 'fefefefe-fefe-4efe-8efe-fefefefefe03';
const MEMB_B1_STAFF = 'fefefefe-fefe-4efe-8efe-fefefefefe04';

const BR_MEMB_A2 = 'fafafafa-fafa-4afa-8afa-fafafafafa01';
const BR_MEMB_B1 = 'fafafafa-fafa-4afa-8afa-fafafafafa02';

const APP_A = 'e0e0e0e0-e0e0-40e0-80e0-e0e0e0e0e001';
const APP_B = 'e0e0e0e0-e0e0-40e0-80e0-e0e0e0e0e002';

// ============================================================================
// Minimal In-Memory PostgREST / Supabase Mock
// ============================================================================
type Row = Record<string, any>;

function createSeedTables(): Record<string, Row[]> {
  return {
    hospitals: [
      {
        id: HOSP_A,
        mediflow_reg_number: 'MFH-2026-000101',
        legal_name: 'Sunrise Health Pvt Ltd',
        display_name: 'Sunrise Hospital A',
        onboarding_status: 'APPROVED',
        operational_active: true,
        created_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: HOSP_B,
        mediflow_reg_number: 'MFH-2026-000202',
        legal_name: 'Apex Care Pvt Ltd',
        display_name: 'Apex Hospital B',
        onboarding_status: 'APPROVED',
        operational_active: true,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    hospital_branches: [
      { id: BRANCH_A1, hospital_id: HOSP_A, name: 'Sunrise Main A1', branch_code: 'A1', active: true },
      { id: BRANCH_A2, hospital_id: HOSP_A, name: 'Sunrise West A2', branch_code: 'A2', active: true },
      { id: BRANCH_B1, hospital_id: HOSP_B, name: 'Apex Central B1', branch_code: 'B1', active: true },
    ],
    departments: [
      { id: DEPT_A1, hospital_id: HOSP_A, branch_id: BRANCH_A1, name: 'General Medicine', code: 'GM', active: true },
      { id: DEPT_A2, hospital_id: HOSP_A, branch_id: BRANCH_A2, name: 'Cardiology', code: 'CAR', active: true },
      { id: DEPT_B1, hospital_id: HOSP_B, branch_id: BRANCH_B1, name: 'Neurology', code: 'NEU', active: true },
    ],
    hospital_staff: [],
    doctors: [
      {
        id: DOC_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        department_id: DEPT_A1,
        user_uid: 'uid-doc-a1',
        full_name: 'Dr. Ananya A1',
        email: 'doc.a1@hosp-a.test',
        active: true,
      },
      {
        id: DOC_A2,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A2,
        department_id: DEPT_A2,
        user_uid: 'uid-doc-a2',
        full_name: 'Dr. Vikram A2',
        email: 'doc.a2@hosp-a.test',
        active: true,
      },
      {
        id: DOC_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        department_id: DEPT_B1,
        user_uid: 'uid-doc-b1',
        full_name: 'Dr. Priya B1',
        email: 'doc.b1@hosp-b.test',
        active: true,
      },
    ],
    patients: [
      { id: PAT_A, user_uid: 'uid-pat-a', full_name: 'Kiran Patient A', phone: '9000000001', email: 'pat.a@test.org', active: true },
      { id: PAT_B, user_uid: 'uid-pat-b', full_name: 'Rohan Patient B', phone: '9000000002', email: 'pat.b@test.org', active: true },
    ],
    patient_hospital_registrations: [
      {
        id: REG_A1,
        patient_id: PAT_A,
        hospital_id: HOSP_A,
        primary_branch_id: BRANCH_A1,
        registration_status: 'APPROVED',
        active: true,
        registered_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: REG_A2,
        patient_id: PAT_A,
        hospital_id: HOSP_A,
        primary_branch_id: BRANCH_A2,
        registration_status: 'PENDING',
        active: false,
        registered_at: '2026-01-02T00:00:00.000Z',
      },
      {
        id: REG_B1,
        patient_id: PAT_B,
        hospital_id: HOSP_B,
        primary_branch_id: BRANCH_B1,
        registration_status: 'APPROVED',
        active: true,
        registered_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: REG_A1_PENDING,
        patient_id: PAT_B,
        hospital_id: HOSP_A,
        primary_branch_id: BRANCH_A1,
        registration_status: 'PENDING',
        active: false,
        registered_at: '2026-01-03T00:00:00.000Z',
      },
    ],
    appointments: [
      {
        id: APPT_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        department_id: DEPT_A1,
        doctor_id: DOC_A1,
        patient_id: PAT_A,
        appointment_date: '2026-12-20',
        time_slot: '10:00 AM',
        status: 'confirmed',
        reason: 'Routine check',
      },
      {
        id: APPT_A2,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A2,
        department_id: DEPT_A2,
        doctor_id: DOC_A2,
        patient_id: PAT_A,
        appointment_date: '2026-12-21',
        time_slot: '11:00 AM',
        status: 'confirmed',
        reason: 'Cardio check',
      },
      {
        id: APPT_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        department_id: DEPT_B1,
        doctor_id: DOC_B1,
        patient_id: PAT_B,
        appointment_date: '2026-12-20',
        time_slot: '10:30 AM',
        status: 'confirmed',
        reason: 'Neuro check',
      },
    ],
    queue_sessions: [
      {
        id: Q_SESS_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        doctor_id: DOC_A1,
        department_id: DEPT_A1,
        session_date: '2026-12-20',
        is_paused: false,
        delay_minutes: 0,
      },
      {
        id: Q_SESS_A2,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A2,
        doctor_id: DOC_A2,
        department_id: DEPT_A2,
        session_date: '2026-12-20',
        is_paused: false,
        delay_minutes: 0,
      },
      {
        id: Q_SESS_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        doctor_id: DOC_B1,
        department_id: DEPT_B1,
        session_date: '2026-12-20',
        is_paused: false,
        delay_minutes: 0,
      },
    ],
    queue_entries: [
      {
        id: '10101010-1010-4010-8010-101010101001',
        queue_session_id: Q_SESS_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        doctor_id: DOC_A1,
        patient_id: PAT_A,
        token_number: 1,
        status: 'WAITING',
        created_at: '2026-12-20T09:00:00.000Z',
      },
      {
        id: '10101010-1010-4010-8010-101010101002',
        queue_session_id: Q_SESS_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        doctor_id: DOC_B1,
        patient_id: PAT_B,
        token_number: 1,
        status: 'WAITING',
        created_at: '2026-12-20T09:00:00.000Z',
      },
    ],
    pharmacy_stores: [
      { id: STORE_A1, hospital_id: HOSP_A, branch_id: BRANCH_A1, name: 'Sunrise Pharmacy A1' },
      { id: STORE_B1, hospital_id: HOSP_B, branch_id: BRANCH_B1, name: 'Apex Pharmacy B1' },
    ],
    pharmacy_inventory: [
      {
        id: INV_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        pharmacy_store_id: STORE_A1,
        medicine_name: 'Paracetamol',
        quantity_on_hand: 50,
        unit_price_cents: 2000,
      },
      {
        id: INV_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        pharmacy_store_id: STORE_B1,
        medicine_name: 'Cetirizine',
        quantity_on_hand: 40,
        unit_price_cents: 3500,
      },
    ],
    pharmacy_inventory_audit: [],
    pharmacy_orders: [
      {
        id: ORD_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        pharmacy_store_id: STORE_A1,
        patient_id: PAT_A,
        status: 'REQUESTED',
        prescription_storage_path: `${HOSP_A}/${BRANCH_A1}/${PAT_A}/rx.pdf`,
        created_at: '2026-12-20T09:00:00.000Z',
      },
      {
        id: ORD_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        pharmacy_store_id: STORE_B1,
        patient_id: PAT_B,
        status: 'REQUESTED',
        prescription_storage_path: `${HOSP_B}/${BRANCH_B1}/${PAT_B}/rx.pdf`,
        created_at: '2026-12-20T09:00:00.000Z',
      },
    ],
    pharmacy_bills: [
      { id: BILL_A1, hospital_id: HOSP_A, branch_id: BRANCH_A1, patient_id: PAT_A, status: 'OPEN', total_cents: 5000 },
      { id: BILL_B1, hospital_id: HOSP_B, branch_id: BRANCH_B1, patient_id: PAT_B, status: 'OPEN', total_cents: 6000 },
    ],
    pharmacy_payments: [],
    patient_medical_documents: [
      {
        id: MED_DOC_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        patient_id: PAT_A,
        category: 'Lab Report',
        title: 'CBC A',
        storage_path: `${HOSP_A}/${BRANCH_A1}/${PAT_A}/cbc.pdf`,
        is_revoked: false,
        revoked_at: null,
        created_at: '2026-12-19T09:00:00.000Z',
      },
      {
        id: MED_DOC_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        patient_id: PAT_B,
        category: 'Lab Report',
        title: 'MRI B',
        storage_path: `${HOSP_B}/${BRANCH_B1}/${PAT_B}/mri.pdf`,
        is_revoked: false,
        revoked_at: null,
        created_at: '2026-12-19T09:00:00.000Z',
      },
    ],
    document_access_requests: [
      {
        id: MED_REQ_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        department_id: DEPT_A1,
        patient_id: PAT_A,
        doctor_id: DOC_A1,
        requested_categories: ['Lab Report'],
        status: 'PENDING',
      },
      {
        id: MED_REQ_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        department_id: DEPT_B1,
        patient_id: PAT_B,
        doctor_id: DOC_B1,
        requested_categories: ['Lab Report'],
        status: 'PENDING',
      },
    ],
    document_access_codes: [],
    document_access_sessions: [
      {
        id: MED_SESS_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        patient_id: PAT_A,
        doctor_id: DOC_A1,
        approved_categories: ['Lab Report'],
        status: 'ACTIVE',
        active: true,
        revoked_at: null,
        expires_at: '2099-01-01T00:00:00.000Z',
      },
      {
        id: MED_SESS_B1,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        patient_id: PAT_B,
        doctor_id: DOC_B1,
        approved_categories: ['Lab Report'],
        status: 'ACTIVE',
        active: true,
        revoked_at: null,
        expires_at: '2099-01-01T00:00:00.000Z',
      },
    ],
    document_access_audit_events: [],
    hospital_floors: [
      { id: NAV_FLOOR_A1, hospital_id: HOSP_A, branch_id: BRANCH_A1, floor_number: 0, floor_name: 'Ground' },
      { id: NAV_FLOOR_B1, hospital_id: HOSP_B, branch_id: BRANCH_B1, floor_number: 0, floor_name: 'Ground B' },
    ],
    navigation_nodes: [
      { id: NAV_NODE_A1, hospital_id: HOSP_A, branch_id: BRANCH_A1, floor_id: NAV_FLOOR_A1, location_name: 'Lobby A1' },
      { id: NAV_NODE_A2, hospital_id: HOSP_A, branch_id: BRANCH_A2, floor_id: NAV_FLOOR_A1, location_name: 'Lobby A2' },
      { id: NAV_NODE_B1, hospital_id: HOSP_B, branch_id: BRANCH_B1, floor_id: NAV_FLOOR_B1, location_name: 'Lobby B1' },
    ],
    navigation_edges: [],
    indoor_positioning_beacons: [],
    hospital_promotions: [
      { id: PROMO_A1, hospital_id: HOSP_A, branch_id: BRANCH_A1, title: 'Camp A1', description: 'Checkup', active: true },
      { id: PROMO_A2, hospital_id: HOSP_A, branch_id: BRANCH_A2, title: 'Camp A2', description: 'Heart', active: true },
      { id: PROMO_B1, hospital_id: HOSP_B, branch_id: BRANCH_B1, title: 'Camp B1', description: 'Neuro', active: true },
    ],
    notifications: [
      {
        id: NOTIF_PAT_A,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        patient_id: PAT_A,
        doctor_id: null,
        recipient_role: 'patient',
        title: 'Notice A',
        is_read: false,
        created_at: '2026-12-20T09:00:00.000Z',
      },
      {
        id: NOTIF_PAT_B,
        hospital_id: HOSP_B,
        branch_id: BRANCH_B1,
        patient_id: PAT_B,
        doctor_id: null,
        recipient_role: 'patient',
        title: 'Notice B',
        is_read: false,
        created_at: '2026-12-20T09:00:00.000Z',
      },
      {
        id: NOTIF_DOC_A1,
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        patient_id: null,
        doctor_id: DOC_A1,
        recipient_role: 'doctor',
        title: 'Doc Notice A1',
        is_read: false,
        created_at: '2026-12-20T09:00:00.000Z',
      },
    ],
    hospital_memberships: [
      { id: MEMB_A1_STAFF, user_uid: 'uid-doc-a1', hospital_id: HOSP_A, branch_id: BRANCH_A1, role: 'doctor', active: true },
      { id: MEMB_A2_STAFF, user_uid: 'uid-doc-a2', hospital_id: HOSP_A, branch_id: BRANCH_A2, role: 'doctor', active: true },
      { id: MEMB_A1_ADMIN, user_uid: 'uid-admin-a1', hospital_id: HOSP_A, branch_id: BRANCH_A1, role: 'hospital_admin', active: true },
      { id: MEMB_B1_STAFF, user_uid: 'uid-doc-b1', hospital_id: HOSP_B, branch_id: BRANCH_B1, role: 'doctor', active: true },
    ],
    user_branch_memberships: [
      { id: BR_MEMB_A2, user_uid: 'uid-doc-a2', hospital_id: HOSP_A, branch_id: BRANCH_A2, role: 'doctor', active: true },
      { id: BR_MEMB_B1, user_uid: 'uid-doc-b1', hospital_id: HOSP_B, branch_id: BRANCH_B1, role: 'doctor', active: true },
    ],
    hospital_applications: [
      { id: APP_A, applicant_uid: 'uid-applicant-a', legal_name: 'App A', display_name: 'App A', status: 'SUBMITTED' },
      { id: APP_B, applicant_uid: 'uid-applicant-b', legal_name: 'App B', display_name: 'App B', status: 'SUBMITTED' },
    ],
    hospital_documents: [],
    hospital_approval_history: [],
    hospital_subscriptions: [],
    audit_logs: [],
    user_profiles: [],
  };
}

function createMockSupabase(db: Record<string, Row[]>) {
  class QueryBuilder {
    private table: string;
    private filters: Array<(r: Row) => boolean> = [];
    private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    private payload: any = null;
    private upsertConflict: string | undefined;
    private orderCol: string | null = null;
    private orderAsc = true;
    private limitNum: number | null = null;
    private rangeBounds: [number, number] | null = null;
    private returnMode: 'many' | 'single' | 'maybeSingle' = 'many';

    constructor(table: string) {
      this.table = table;
    }

    select(_cols?: string, _opts?: { count?: string }) {
      return this;
    }
    eq(col: string, val: unknown) {
      this.filters.push((r) => r[col] === val);
      return this;
    }
    neq(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }
    in(col: string, vals: unknown[]) {
      const set = new Set(vals);
      this.filters.push((r) => set.has(r[col]));
      return this;
    }
    is(col: string, val: unknown) {
      this.filters.push((r) => (r[col] ?? null) === val);
      return this;
    }
    gt(col: string, val: any) {
      this.filters.push((r) => r[col] !== undefined && r[col] > val);
      return this;
    }
    lt(col: string, val: any) {
      this.filters.push((r) => r[col] !== undefined && r[col] < val);
      return this;
    }
    gte(col: string, val: any) {
      this.filters.push((r) => r[col] !== undefined && r[col] >= val);
      return this;
    }
    lte(col: string, val: any) {
      this.filters.push((r) => r[col] !== undefined && r[col] <= val);
      return this;
    }
    order(col: string, opts?: { ascending?: boolean }) {
      this.orderCol = col;
      this.orderAsc = opts?.ascending !== false;
      return this;
    }
    range(from: number, to: number) {
      this.rangeBounds = [from, to];
      return this;
    }
    limit(n: number) {
      this.limitNum = n;
      return this;
    }
    insert(rows: Row | Row[]) {
      this.op = 'insert';
      this.payload = Array.isArray(rows) ? rows : [rows];
      return this;
    }
    update(patch: Row) {
      this.op = 'update';
      this.payload = patch;
      return this;
    }
    upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
      this.op = 'upsert';
      this.payload = Array.isArray(rows) ? rows : [rows];
      this.upsertConflict = opts?.onConflict;
      return this;
    }
    delete() {
      this.op = 'delete';
      return this;
    }
    single() {
      this.returnMode = 'single';
      return this.execute();
    }
    maybeSingle() {
      this.returnMode = 'maybeSingle';
      return this.execute();
    }
    then<TResult1 = any, TResult2 = never>(
      onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return this.execute().then(onfulfilled, onrejected);
    }

    private async execute(): Promise<{ data: any; count?: number; error: any }> {
      if (!db[this.table]) db[this.table] = [];
      const rows = db[this.table];

      if (this.op === 'insert') {
        const inserted = (this.payload as Row[]).map((item) => ({
          id: item.id || crypto.randomUUID(),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        }));
        rows.push(...inserted);
        if (this.returnMode === 'single') return { data: inserted[0], error: null };
        if (this.returnMode === 'maybeSingle') return { data: inserted[0] ?? null, error: null };
        return { data: inserted, count: inserted.length, error: null };
      }

      if (this.op === 'upsert') {
        const conflictCols = this.upsertConflict ? this.upsertConflict.split(',').map((s) => s.trim()) : ['id'];
        const out: Row[] = [];
        for (const item of this.payload as Row[]) {
          const existingIdx = rows.findIndex((r) => conflictCols.every((c) => r[c] === item[c]));
          if (existingIdx >= 0) {
            rows[existingIdx] = { ...rows[existingIdx], ...item };
            out.push(rows[existingIdx]);
          } else {
            const created = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item };
            rows.push(created);
            out.push(created);
          }
        }
        if (this.returnMode === 'single') return { data: out[0], error: null };
        if (this.returnMode === 'maybeSingle') return { data: out[0] ?? null, error: null };
        return { data: out, count: out.length, error: null };
      }

      const matching = rows.filter((r) => this.filters.every((fn) => fn(r)));

      if (this.op === 'update') {
        if (matching.length === 0) {
          if (this.returnMode === 'single') return { data: null, error: { message: 'Not found' } };
          if (this.returnMode === 'maybeSingle') return { data: null, error: null };
          return { data: [], count: 0, error: null };
        }
        for (const r of matching) {
          Object.assign(r, this.payload);
        }
        if (this.returnMode === 'single') return { data: matching[0], error: null };
        if (this.returnMode === 'maybeSingle') return { data: matching[0] ?? null, error: null };
        return { data: matching, count: matching.length, error: null };
      }

      if (this.op === 'delete') {
        db[this.table] = rows.filter((r) => !this.filters.every((fn) => fn(r)));
        if (this.returnMode === 'single') return { data: matching[0] ?? null, error: null };
        if (this.returnMode === 'maybeSingle') return { data: matching[0] ?? null, error: null };
        return { data: matching, count: matching.length, error: null };
      }

      // select
      let result = [...matching];
      if (this.orderCol) {
        const col = this.orderCol;
        const asc = this.orderAsc;
        result.sort((a, b) => {
          if (a[col] === b[col]) return 0;
          if (a[col] == null) return asc ? -1 : 1;
          if (b[col] == null) return asc ? 1 : -1;
          return a[col] < b[col] ? (asc ? -1 : 1) : asc ? 1 : -1;
        });
      }
      const total = result.length;
      if (this.rangeBounds) {
        result = result.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
      } else if (this.limitNum !== null) {
        result = result.slice(0, this.limitNum);
      }

      if (this.returnMode === 'single') {
        if (result.length === 0) return { data: null, error: { message: 'Not found' } };
        return { data: result[0], error: null };
      }
      if (this.returnMode === 'maybeSingle') {
        return { data: result[0] ?? null, error: null };
      }
      return { data: result, count: total, error: null };
    }
  }

  return {
    from(table: string) {
      return new QueryBuilder(table);
    },
    async rpc(name: string) {
      if (name === 'generate_mediflow_hospital_id') {
        return { data: 'MFH-2026-999001', error: null };
      }
      return { data: null, error: { message: `Unsupported mock RPC ${name}` } };
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(path: string) {
            return { data: { path }, error: null };
          },
          async createSignedUrl(path: string) {
            return { data: { signedUrl: `https://storage.mock/${bucket}/${path}?sig=ok` }, error: null };
          },
          async remove() {
            return { data: [], error: null };
          },
        };
      },
    },
  };
}

// ============================================================================
// Token Fixtures
// ============================================================================
function freshAuthTime(offsetSec = -10): number {
  return Math.floor(Date.now() / 1000) + offsetSec;
}

function buildUsers() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const authTime = freshAuthTime(-10);

  const mkEntry = (
    uid: string,
    email: string,
    platformRole: AuthenticatedUser['platformRole'],
    extra: Partial<AuthenticatedUser> = {}
  ): { decoded: DecodedFirebaseToken; user: AuthenticatedUser } => ({
    decoded: {
      uid,
      email,
      email_verified: true,
      exp,
      auth_time: authTime,
      firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
    },
    user: {
      uid,
      email,
      emailVerified: true,
      fullName: extra.fullName || uid,
      platformRole,
      active: true,
      mfaVerified: true,
      mfaFactor: 'totp',
      authTimeSec: authTime,
      memberships: [],
      branchMemberships: [],
      patientRegistrations: [],
      authSource: 'firebase-id-token',
      databaseConfigured: true,
      ...extra,
    },
  });

  return {
    'tok-sa-12345678901234567890': mkEntry('uid-sa', SUPER_ADMIN_EMAIL, 'platform_super_admin', {
      fullName: 'Platform Owner',
    }),
    'tok-admin-a-1234567890123456': mkEntry('uid-admin-a', 'admin.a@hosp-a.test', 'hospital_admin', {
      memberships: [
        {
          id: 'm-admin-a',
          hospitalId: HOSP_A,
          branchId: null,
          role: 'hospital_admin',
          active: true,
          membershipStatus: 'APPROVED',
          allBranchesAccess: true,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-admin-a1-123456789012345': mkEntry('uid-admin-a1', 'admin.a1@hosp-a.test', 'hospital_admin', {
      memberships: [
        {
          id: MEMB_A1_ADMIN,
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          role: 'hospital_admin',
          active: true,
          membershipStatus: 'APPROVED',
          allBranchesAccess: false,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-admin-b-1234567890123456': mkEntry('uid-admin-b', 'admin.b@hosp-b.test', 'hospital_admin', {
      memberships: [
        {
          id: 'm-admin-b',
          hospitalId: HOSP_B,
          branchId: null,
          role: 'hospital_admin',
          active: true,
          membershipStatus: 'APPROVED',
          allBranchesAccess: true,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-doc-a1-12345678901234567': mkEntry('uid-doc-a1', 'doc.a1@hosp-a.test', 'doctor', {
      doctorId: DOC_A1,
      memberships: [
        {
          id: MEMB_A1_STAFF,
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          role: 'doctor',
          active: true,
          membershipStatus: 'APPROVED',
          allBranchesAccess: false,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-rec-a1-12345678901234567': mkEntry('uid-rec-a1', 'rec.a1@hosp-a.test', 'receptionist', {
      memberships: [
        {
          id: 'm-rec-a1',
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          role: 'receptionist',
          active: true,
          membershipStatus: 'APPROVED',
          allBranchesAccess: false,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-pharm-a1-123456789012345': mkEntry('uid-pharm-a1', 'pharm.a1@hosp-a.test', 'pharmacist', {
      memberships: [
        {
          id: 'm-pharm-a1',
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          role: 'pharmacist',
          active: true,
          membershipStatus: 'APPROVED',
          allBranchesAccess: false,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-pat-a-123456789012345678': mkEntry('uid-pat-a', 'pat.a@test.org', 'patient', {
      patientId: PAT_A,
      mfaVerified: false,
      patientRegistrations: [
        {
          id: REG_A1,
          hospitalId: HOSP_A,
          primaryBranchId: BRANCH_A1,
          patientId: PAT_A,
          registrationStatus: 'APPROVED',
          active: true,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-pat-b-123456789012345678': mkEntry('uid-pat-b', 'pat.b@test.org', 'patient', {
      patientId: PAT_B,
      mfaVerified: false,
      patientRegistrations: [
        {
          id: REG_B1,
          hospitalId: HOSP_B,
          primaryBranchId: BRANCH_B1,
          patientId: PAT_B,
          registrationStatus: 'APPROVED',
          active: true,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-pat-pend-123456789012345': mkEntry('uid-pat-pend', 'pat.pend@test.org', 'patient', {
      patientId: PAT_PENDING,
      mfaVerified: false,
      patientRegistrations: [
        {
          id: 'reg-p',
          hospitalId: HOSP_A,
          primaryBranchId: BRANCH_A1,
          patientId: PAT_PENDING,
          registrationStatus: 'PENDING',
          active: false,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-doc-susp-123456789012345': mkEntry('uid-doc-susp', 'doc.susp@hosp-a.test', 'doctor', {
      doctorId: '33333333-3333-4333-8333-333333333399',
      memberships: [
        {
          id: 'm-susp',
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          role: 'doctor',
          active: false,
          membershipStatus: 'SUSPENDED',
          allBranchesAccess: false,
          hospitalStatus: 'APPROVED',
          hospitalOperationalActive: true,
        },
      ],
    }),
    'tok-app-a-123456789012345678': mkEntry('uid-applicant-a', 'applicant.a@hosp-a.test', 'patient', {
      patientId: '44444444-4444-4444-8444-444444444499',
      mfaVerified: false,
    }),
  } as Record<string, { decoded: DecodedFirebaseToken; user: AuthenticatedUser }>;
}

async function main() {
  console.log('\n=== Phase 2: Authorization, Tenant/Branch Isolation & Mass-Assignment Attack Suite ===\n');

  const prevOwner = process.env.PLATFORM_SUPER_ADMIN_EMAIL;
  const prevHw = process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;
  process.env.PLATFORM_SUPER_ADMIN_EMAIL = SUPER_ADMIN_EMAIL;
  delete process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;

  const db = createSeedTables();
  setSupabaseServerClientForTest(createMockSupabase(db) as unknown as SupabaseClient);

  const users = buildUsers();
  const app = createApp({
    verifyToken: async (idToken: string) => {
      const entry = users[idToken];
      if (!entry) throw new Error('Invalid token');
      return entry.decoded;
    },
    resolveProfile: async (decoded: DecodedFirebaseToken) => {
      const match = Object.values(users).find((e) => e.decoded.uid === decoded.uid);
      return match?.user ?? null;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const reqJson = async (
    endpoint: string,
    opts: { method?: string; token?: string; body?: unknown } = {}
  ) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };

  try {
    // -----------------------------------------------------------------------
    // 1. Central Policy Engine `can()` direct assertions (deny-by-default)
    // -----------------------------------------------------------------------
    await runTest('Central Policy can(): denies null/inactive user, blocks super-admin promotion & cross-branch escalation', () => {
      assert.equal(can(null, 'workspace:read').status, 401);
      const adminA1 = users['tok-admin-a1-123456789012345'].user;
      assert.equal(can(adminA1, 'platform:promote_super_admin').status, 403);
      assert.equal(can(adminA1, 'platform:manage_hospitals').status, 403);
      assert.equal(
        can(adminA1, 'hospital:create_membership', {
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          targetRole: 'hospital_admin',
        }).status,
        403
      );
      assert.equal(
        can(adminA1, 'hospital:create_membership', {
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          targetRole: 'doctor',
          allBranchesAccess: true,
        }).status,
        403
      );
      assert.equal(
        can(adminA1, 'hospital:view_analytics', {
          hospitalId: HOSP_A,
          branchId: BRANCH_A2,
        }).status,
        403
      );
    });

    // -----------------------------------------------------------------------
    // 2. Cross-Hospital Isolation (Hospital A -> Hospital B) & IDOR 404 Checks
    // -----------------------------------------------------------------------
    await runTest('Cross-Hospital Isolation: Hosp A staff & patients blocked (403 on URL scope, 404 on Hosp B IDs)', async () => {
      const adminA = 'tok-admin-a-1234567890123456';
      const docA1 = 'tok-doc-a1-12345678901234567';
      const recA1 = 'tok-rec-a1-12345678901234567';
      const pharmA1 = 'tok-pharm-a1-123456789012345';
      const patA = 'tok-pat-a-123456789012345678';

      // URL-level hospital B access blocked 403 across route families
      assert.equal((await reqJson(`/api/hospitals/${HOSP_B}/branches`, { method: 'POST', token: adminA, body: { name: 'X', code: 'X' } })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_B}/analytics`, { token: adminA })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/appointments`, { token: recA1 })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/pharmacy/orders`, { token: pharmA1 })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/navigation/graph`, { token: patA })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_B}/promotions`, { token: patA })).status, 403);

      // IDOR/BOLA: Probing Hosp B persisted DB IDs via Hosp A / global endpoints MUST return 404 (not 403/200)
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments/${APPT_B1}`, {
          method: 'PATCH',
          token: recA1,
          body: { status: 'cancelled' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/queues/${Q_SESS_B1}/call-next`, {
          method: 'POST',
          token: docA1,
          body: {},
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders/${ORD_B1}/status`, {
          method: 'PATCH',
          token: pharmA1,
          body: { status: 'IN_REVIEW' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/inventory/${INV_B1}/adjust`, {
          method: 'POST',
          token: pharmA1,
          body: { quantityDelta: 1, changeType: 'RESTOCK' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/navigation/nodes/${NAV_NODE_B1}`, {
          method: 'DELETE',
          token: adminA,
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/promotions/${PROMO_B1}`, {
          method: 'DELETE',
          token: adminA,
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/notifications/${NOTIF_PAT_B}/read`, {
          method: 'PATCH',
          token: adminA,
          body: {},
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/memberships/${MEMB_B1_STAFF}/decision`, {
          method: 'POST',
          token: adminA,
          body: { status: 'REVOKED' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branch-memberships/${BR_MEMB_B1}/decision`, {
          method: 'POST',
          token: adminA,
          body: { status: 'REVOKED' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/patient-registrations/${REG_B1}/decision`, {
          method: 'POST',
          token: adminA,
          body: { status: 'APPROVED' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/medical-records/${MED_DOC_B1}/signed-url`, {
          method: 'POST',
          token: docA1,
          body: {},
        })).status,
        404
      );

      // Workspace bootstrap returns zero Hospital B records to Hospital A Admin
      const bootA = await reqJson('/api/workspace/bootstrap', { token: adminA });
      assert.equal(bootA.status, 200);
      assert.ok((bootA.json.tables.hospitals as Row[]).every((h) => h.id === HOSP_A));
      assert.ok((bootA.json.tables.appointments as Row[]).every((a) => a.hospital_id === HOSP_A));
      assert.ok((bootA.json.tables.pharmacy_orders as Row[]).every((o) => o.hospital_id === HOSP_A));
    });

    // -----------------------------------------------------------------------
    // 3. Branch Isolation (Branch A1 -> Branch A2)
    // -----------------------------------------------------------------------
    await runTest('Branch Isolation: Branch A1 staff & branch-restricted Admin A1 cannot access Branch A2 (403/404)', async () => {
      const adminA1 = 'tok-admin-a1-123456789012345';
      const recA1 = 'tok-rec-a1-12345678901234567';
      const pharmA1 = 'tok-pharm-a1-123456789012345';
      const docA1 = 'tok-doc-a1-12345678901234567';

      // Branch-restricted Admin A1 denied Branch A2 URLs & analytics branch filter
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/analytics?branchId=${BRANCH_A2}`, { token: adminA1 })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/appointments`, { token: adminA1 })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/navigation/floors`, {
        method: 'POST',
        token: adminA1,
        body: { floorNumber: 1, floorName: 'Rogue' },
      })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/pharmacy/inventory`, { token: pharmA1 })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/appointments`, { token: recA1 })).status, 403);

      // Branch-restricted Admin A1 cannot probe or mutate Branch A2 record IDs (404)
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/memberships/${MEMB_A2_STAFF}/decision`, {
          method: 'POST',
          token: adminA1,
          body: { status: 'REVOKED' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branch-memberships/${BR_MEMB_A2}/decision`, {
          method: 'POST',
          token: adminA1,
          body: { status: 'REVOKED' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/patient-registrations/${REG_A2}/decision`, {
          method: 'POST',
          token: adminA1,
          body: { status: 'APPROVED' },
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/promotions/${PROMO_A2}`, {
          method: 'DELETE',
          token: adminA1,
        })).status,
        404
      );
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/navigation/nodes/${NAV_NODE_A2}`, {
          method: 'DELETE',
          token: adminA1,
        })).status,
        404
      );

      // Doctor A1 cannot operate on Doctor A2's queue session or Branch A2 appointment
      assert.equal(
        (await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/queues/${Q_SESS_A2}/start`, {
          method: 'POST',
          token: docA1,
          body: {},
        })).status,
        404
      );

      // Workspace bootstrap scopes Branch-restricted Admin A1 to BRANCH_A1 only
      const bootA1 = await reqJson('/api/workspace/bootstrap', { token: adminA1 });
      assert.equal(bootA1.status, 200);
      assert.ok((bootA1.json.tables.appointments as Row[]).every((a) => a.branch_id === BRANCH_A1));
    });

    // -----------------------------------------------------------------------
    // 4. Lower-Role Escalation Matrix Across Route Families
    // -----------------------------------------------------------------------
    await runTest('Role Escalation Matrix: lower roles blocked from higher-role & cross-specialty routes (403)', async () => {
      const patA = 'tok-pat-a-123456789012345678';
      const recA1 = 'tok-rec-a1-12345678901234567';
      const pharmA1 = 'tok-pharm-a1-123456789012345';
      const docA1 = 'tok-doc-a1-12345678901234567';
      const adminA = 'tok-admin-a-1234567890123456';

      // Receptionist cannot call Doctor-only or Pharmacist-only or Admin-only or Super-Admin endpoints
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/queues/${Q_SESS_A1}/call-next`, { method: 'POST', token: recA1, body: {} })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/queues/${Q_SESS_A1}/complete`, { method: 'POST', token: recA1, body: {} })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders`, { token: recA1 })).status, 403);
      assert.equal((await reqJson('/api/medical-records/requests', {
        method: 'POST', token: recA1, body: { hospitalId: HOSP_A, branchId: BRANCH_A1, departmentId: DEPT_A1, patientId: PAT_A, requestedCategories: ['Lab Report'] },
      })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/doctors`, {
        method: 'POST', token: recA1, body: { branchId: BRANCH_A1, departmentId: DEPT_A1, fullName: 'X', email: 'x@a.test' },
      })).status, 403);

      // Pharmacist cannot call clinical patient registration, queue controls, or doctor records
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/patients/register`, {
        method: 'POST', token: pharmA1, body: { fullName: 'Test', phone: '9999999999' },
      })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/queues/${Q_SESS_A1}/start`, { method: 'POST', token: pharmA1, body: {} })).status, 403);
      assert.equal((await reqJson(`/api/medical-records/${MED_DOC_A1}/signed-url`, { method: 'POST', token: pharmA1, body: {} })).status, 403);

      // Doctor cannot manage hospital admins/staff/pharmacy inventory or Super Admin routes
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches`, { method: 'POST', token: docA1, body: { name: 'B', code: 'B' } })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/inventory/${INV_A1}/adjust`, {
        method: 'POST', token: docA1, body: { quantityDelta: -1, changeType: 'MANUAL_ADJUSTMENT' },
      })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/memberships`, { method: 'GET', token: docA1 })).status, 403);

      // Hospital Admin cannot manage another hospital_admin membership (Super Admin ONLY) or call Platform Super Admin routes
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/memberships`, {
        method: 'POST', token: adminA, body: { userUid: 'uid-x', role: 'hospital_admin', branchId: BRANCH_A1 },
      })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/memberships/${MEMB_A1_ADMIN}/decision`, {
        method: 'POST', token: adminA, body: { status: 'REVOKED' },
      })).status, 403);
      assert.equal((await reqJson('/api/platform/audit-logs', { token: adminA })).status, 403);
      assert.equal((await reqJson('/api/platform/admins/assign', {
        method: 'POST', token: adminA, body: { hospitalId: HOSP_A, targetUid: 'uid-x' },
      })).status, 403);

      // Patient cannot call staff/admin/super-admin routes or revoke another user's sessions
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders/${ORD_A1}/payment`, {
        method: 'POST', token: patA, body: { billId: BILL_A1, patientId: PAT_A, paymentMethod: 'UPI', amountCents: 100 },
      })).status, 403);
      assert.equal((await reqJson('/api/auth/revoke-sessions', {
        method: 'POST', token: patA, body: { targetUid: 'uid-pat-b' },
      })).status, 403);
      assert.equal((await reqJson('/api/auth/revoke-sessions', {
        method: 'POST', token: adminA, body: { targetUid: 'uid-pat-b' },
      })).status, 403);
    });

    // -----------------------------------------------------------------------
    // 5. Patient-to-Patient Isolation (Patient A vs Patient B) & Approvals
    // -----------------------------------------------------------------------
    await runTest('Patient Privacy: Patient A cannot read, approve, upload, order, or modify Patient B records', async () => {
      const patA = 'tok-pat-a-123456789012345678';
      const patPend = 'tok-pat-pend-123456789012345';
      const appA = 'tok-app-a-123456789012345678';
      const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64');

      // Patient A cannot view Patient B queue or upload avatar for B
      assert.equal((await reqJson(`/api/patients/${PAT_B}/queue-status`, { token: patA })).status, 403);
      assert.equal((await reqJson(`/api/patients/${PAT_B}/avatar`, {
        method: 'POST', token: patA, body: { fileName: 'a.pdf', mimeType: 'application/pdf', base64Data: validPdf },
      })).status, 403);

      // Patient A cannot spoof patientId=PAT_B when booking appointment, ordering pharmacy, or uploading medical doc
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments`, {
        method: 'POST',
        token: patA,
        body: { departmentId: DEPT_A1, doctorId: DOC_A1, patientId: PAT_B, appointmentDate: '2026-12-25', timeSlot: '09:30 AM' },
      })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders`, {
        method: 'POST',
        token: patA,
        body: { pharmacyStoreId: STORE_A1, patientId: PAT_B },
      })).status, 403);
      assert.equal((await reqJson('/api/medical-records/upload', {
        method: 'POST',
        token: patA,
        body: {
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          patientId: PAT_B,
          category: 'Lab Report',
          title: 'Spoof',
          fileName: 'lab.pdf',
          mimeType: 'application/pdf',
          base64Data: validPdf,
        },
      })).status, 403);

      // Patient A probing Patient B record IDs receives 404
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments/${APPT_B1}`, {
        method: 'PATCH', token: patA, body: { status: 'cancelled' },
      })).status, 404);
      assert.equal((await reqJson(`/api/medical-records/requests/${MED_REQ_B1}/approve`, {
        method: 'POST', token: patA, body: { approvedCategories: ['Lab Report'] },
      })).status, 404);
      assert.equal((await reqJson(`/api/medical-records/sessions/${MED_SESS_B1}/revoke`, {
        method: 'POST', token: patA, body: {},
      })).status, 404);
      assert.equal((await reqJson(`/api/medical-records/${MED_DOC_B1}/signed-url`, {
        method: 'POST', token: patA, body: {},
      })).status, 404);
      assert.equal((await reqJson(`/api/medical-records/${MED_DOC_B1}`, {
        method: 'DELETE', token: patA,
      })).status, 404);
      assert.equal((await reqJson(`/api/notifications/${NOTIF_PAT_B}/read`, {
        method: 'PATCH', token: patA, body: {},
      })).status, 404);

      // Patient A can ONLY cancel own appointment, NOT mark own appointment completed/checked-in
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments/${APPT_A1}`, {
        method: 'PATCH', token: patA, body: { status: 'completed' },
      })).status, 403);

      // Patient A cannot read Patient B hospital applications or upload verification docs to APP_B (404)
      assert.equal((await reqJson('/api/platform/documents/upload', {
        method: 'POST',
        token: appA,
        body: {
          applicationId: APP_B,
          fileName: 'doc.pdf',
          mimeType: 'application/pdf',
          base64Data: validPdf,
        },
      })).status, 404);

      // Pending patient & Suspended doctor blocked (403)
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments`, { token: patPend })).status, 403);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments`, { token: 'tok-doc-susp-123456789012345' })).status, 403);
    });

    // -----------------------------------------------------------------------
    // 5b. Front-desk verification of patient hospital requests
    // -----------------------------------------------------------------------
    await runTest('Patient requests: receptionist verifies PENDING patients in their own branch only; admin-only actions stay admin-only', async () => {
      const recA1 = 'tok-rec-a1-12345678901234567';
      const pharmA1 = 'tok-pharm-a1-123456789012345';
      const patA = 'tok-pat-a-123456789012345678';
      const base = `/api/hospitals/${HOSP_A}/patient-registrations`;

      // Lists only their own branch's requests (never Branch A2 or Hospital B)
      const list = await reqJson(`${base}?status=PENDING`, { token: recA1 });
      assert.equal(list.status, 200);
      const ids = (list.json.registrations as Row[]).map((r) => r.id);
      assert.ok(ids.includes(REG_A1_PENDING));
      assert.ok(!ids.includes(REG_A2) && !ids.includes(REG_B1));

      // Non-front-desk roles cannot list or decide
      assert.equal((await reqJson(base, { token: pharmA1 })).status, 403);
      assert.equal((await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: patA, body: { status: 'APPROVED', identityVerified: true } })).status, 403);

      // Approval requires the identity-check confirmation; rejection requires a reason
      const noId = await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: recA1, body: { status: 'APPROVED' } });
      assert.equal(noId.status, 400);
      assert.equal(noId.json.code, 'IDENTITY_VERIFICATION_REQUIRED');
      const noReason = await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: recA1, body: { status: 'REJECTED' } });
      assert.equal(noReason.status, 400);
      assert.equal(noReason.json.code, 'REASON_REQUIRED');

      // Receptionists cannot suspend/revoke, cannot touch another branch, and unknown fields are rejected
      for (const status of ['SUSPENDED', 'REVOKED']) {
        const r = await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: recA1, body: { status, reason: 'x' } });
        assert.equal(r.status, 403);
        assert.equal(r.json.code, 'FORBIDDEN_RECEPTIONIST_DECISION');
      }
      assert.equal((await reqJson(`${base}/${REG_A2}/decision`, { method: 'POST', token: recA1, body: { status: 'APPROVED', identityVerified: true } })).status, 404);
      assert.equal((await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: recA1, body: { status: 'APPROVED', identityVerified: true, active: true } })).status, 400);

      // Legitimate approval works once; a decided request can't be re-decided by the front desk
      const ok = await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: recA1, body: { status: 'APPROVED', identityVerified: true } });
      assert.equal(ok.status, 200);
      assert.equal(ok.json.registration.registration_status, 'APPROVED');
      assert.equal(ok.json.registration.active, true);
      const again = await reqJson(`${base}/${REG_A1_PENDING}/decision`, { method: 'POST', token: recA1, body: { status: 'REJECTED', reason: 'changed mind' } });
      assert.equal(again.status, 409);
    });

    await runTest('Patient hospital directory: patients only, minimal fields', async () => {
      const patA = 'tok-pat-a-123456789012345678';
      const recA1 = 'tok-rec-a1-12345678901234567';
      const dir = await reqJson('/api/patients/hospital-directory', { token: patA });
      assert.equal(dir.status, 200);
      assert.ok(Array.isArray(dir.json.hospitals));
      assert.ok(!JSON.stringify(dir.json).includes('government'));
      assert.equal((await reqJson('/api/patients/hospital-directory', { token: recA1 })).status, 403);
      assert.equal((await reqJson('/api/patients/hospital-directory', {})).status, 401);
    });

    // -----------------------------------------------------------------------
    // 6. Mass-Assignment & Strict Zod Rejection (400 VALIDATION_ERROR)
    // -----------------------------------------------------------------------
    await runTest('Mass-Assignment Defense: unknown/privileged fields & invalid params rejected cleanly (400)', async () => {
      const sa = 'tok-sa-12345678901234567890';
      const adminA = 'tok-admin-a-1234567890123456';
      const patA = 'tok-pat-a-123456789012345678';
      const recA1 = 'tok-rec-a1-12345678901234567';
      const pharmA1 = 'tok-pharm-a1-123456789012345';

      // Extra privileged field on own profile update
      const profileExtra = await reqJson('/api/auth/profile', {
        method: 'PATCH',
        token: patA,
        body: { fullName: 'Legit Name', platformRole: 'platform_super_admin', active: true },
      });
      assert.equal(profileExtra.status, 400);
      assert.equal(profileExtra.json?.code, 'VALIDATION_ERROR');

      // Extra privileged field on hospital application
      const appExtra = await reqJson('/api/platform/applications', {
        method: 'POST',
        token: patA,
        body: {
          legalName: 'Rogue Clinic',
          displayName: 'Rogue Clinic',
          governmentRegNumber: 'REG-999',
          approved_by_uid: 'uid-attacker',
        },
      });
      assert.equal(appExtra.status, 400);
      assert.equal(appExtra.json?.code, 'VALIDATION_ERROR');

      // Unknown field on appointment creation
      const apptExtra = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments`, {
        method: 'POST',
        token: recA1,
        body: {
          departmentId: DEPT_A1,
          doctorId: DOC_A1,
          patientId: PAT_A,
          appointmentDate: '2026-12-28',
          timeSlot: '09:00 AM',
          hospitalId: HOSP_B,
        },
      });
      assert.equal(apptExtra.status, 400);
      assert.equal(apptExtra.json?.code, 'VALIDATION_ERROR');

      // Unknown field on pharmacy order status update
      const pharmExtra = await reqJson(
        `/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders/${ORD_A1}/status`,
        {
          method: 'PATCH',
          token: pharmA1,
          body: { status: 'IN_REVIEW', patientId: PAT_B },
        }
      );
      assert.equal(pharmExtra.status, 400);
      assert.equal(pharmExtra.json?.code, 'VALIDATION_ERROR');

      // Unknown query parameter rejected
      const badQuery = await reqJson(`/api/hospitals/${HOSP_A}/analytics?period=monthly&debug=true`, {
        token: adminA,
      });
      assert.equal(badQuery.status, 400);
      assert.equal(badQuery.json?.code, 'VALIDATION_ERROR');

      // Malformed non-UUID param rejected by Zod
      const badUuid = await reqJson('/api/platform/hospitals/not-a-uuid/status', {
        method: 'PATCH',
        token: sa,
        body: { action: 'SUSPEND' },
      });
      assert.equal(badUuid.status, 400);
      assert.equal(badUuid.json?.code, 'VALIDATION_ERROR');

      // Demo route mass-assignment rejection
      const demoSession = await reqJson('/api/demo/session', {
        method: 'POST',
        body: { accountKey: 'patient', role: 'platform_super_admin' },
      });
      assert.equal(demoSession.status, 400);
      assert.equal(demoSession.json?.code, 'VALIDATION_ERROR');
    });

    // -----------------------------------------------------------------------
    // 7. Authorized Happy Paths & Demo Role Boundary Verification
    // -----------------------------------------------------------------------
    await runTest('Authorized Baseline: legitimate hospital/branch/patient owners succeed & demo roles remain isolated', async () => {
      const adminA = 'tok-admin-a-1234567890123456';
      const patA = 'tok-pat-a-123456789012345678';
      const pharmA1 = 'tok-pharm-a1-123456789012345';
      const docA1 = 'tok-doc-a1-12345678901234567';

      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/analytics?period=monthly`, { token: adminA })).status, 200);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments/${APPT_A1}`, {
        method: 'PATCH', token: patA, body: { status: 'cancelled', cancellationReason: 'Schedule conflict' },
      })).status, 200);
      assert.equal((await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders/${ORD_A1}/status`, {
        method: 'PATCH', token: pharmA1, body: { status: 'IN_REVIEW' },
      })).status, 200);
      assert.equal((await reqJson(`/api/medical-records/${MED_DOC_A1}/signed-url`, {
        method: 'POST', token: docA1, body: {},
      })).status, 200);

      // Demo session role isolation
      const demoRec = await reqJson('/api/demo/session', { method: 'POST', body: { accountKey: 'receptionist' } });
      assert.equal(demoRec.status, 201);
      const recTok = demoRec.json.token as string;
      assert.equal((await reqJson('/api/demo/queue/call-next', { method: 'POST', token: recTok, body: {} })).status, 403);
      assert.equal((await reqJson('/api/demo/consultations', {
        method: 'POST', token: recTok, body: { patientId: 'demo-pat-kiran', clinicalNotes: 'x', diagnosis: 'y' },
      })).status, 403);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setSupabaseServerClientForTest(null);
    resetSessionSecurityState();
    if (prevOwner === undefined) delete process.env.PLATFORM_SUPER_ADMIN_EMAIL;
    else process.env.PLATFORM_SUPER_ADMIN_EMAIL = prevOwner;
    if (prevHw === undefined) delete process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;
    else process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY = prevHw;
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nPhase 2 Authorization Suite Summary: ${passed}/${results.length} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Unhandled error in Phase 2 authorization suite:', err);
  process.exit(1);
});
