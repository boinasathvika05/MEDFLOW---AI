import { MemoryRateLimitStore, setRateLimitStore } from '../server/utils/rateLimitStore';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../server';
import type { AuthenticatedUser, DecodedFirebaseToken } from '../server/middleware/auth';
import { createEmptyLiveState, createSeedData } from '../src/data/seedData';
import {
  engineCallNextPatient,
  engineCheckInAppointment,
  engineCompleteConsultation,
  engineStartConsultation,
} from '../src/services/queueEngine';
import { engineAdjustPharmacyInventory } from '../src/services/pharmacyEngine';
import {
  engineApproveDocumentAccess,
  engineRequestDocumentAccess,
  engineVerifyAuthorizationCode,
} from '../src/services/medicalRecordsEngine';
import { buildScopedRealtimeSubscriptions } from '../src/services/queueRealtimeAdapter';
import { applyWorkspaceTables } from '../src/services/workspaceMapper';
import { redactAuditDetails } from '../server/services/auditService';
import {
  computeIndoorRoute,
  createDemoIndoorGraph,
} from '../src/services/indoorNavigationEngine';
import { resolveFirebaseWebConfig } from '../src/lib/firebaseClient';
import { getActiveFirebaseProjectId, getFirebaseConfigSource } from '../server/config/env';

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void): Promise<void> {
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

const HOSP_A = '11111111-1111-4111-8111-111111111111';
const HOSP_B = '22222222-2222-4222-8222-222222222222';
const HOSP_SUSPENDED = '33333333-3333-4333-8333-333333333333';
const BRANCH_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const BRANCH_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const BRANCH_A3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const BRANCH_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const DOCTOR_A1_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const PATIENT_A_ID = 'pppppppp-pppp-4ppp-8ppp-ppppppppppp1';
const PATIENT_B_ID = 'pppppppp-pppp-4ppp-8ppp-ppppppppppp2';

const TEST_USERS: Record<string, AuthenticatedUser> = {
  'token-super-admin-valid-1234567890': {
    uid: 'uid-super-admin',
    email: 'boinasathvika05@gmail.com',
    emailVerified: true,
    fullName: 'Platform Owner',
    platformRole: 'platform_super_admin',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-owner-no-mfa-1234567890': {
    uid: 'uid-super-admin-no-mfa',
    email: 'boinasathvika05@gmail.com',
    emailVerified: true,
    fullName: 'Platform Owner (No MFA)',
    platformRole: 'platform_super_admin',
    active: true,
    mfaVerified: false,
    memberships: [],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-admin-hosp-a-valid-1234567890': {
    uid: 'uid-admin-a',
    email: 'admin-a@hosp-a.org',
    emailVerified: true,
    fullName: 'Hospital A Admin',
    platformRole: 'hospital_admin',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mem-admin-a',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'hospital_admin',
        active: true,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-admin-revoked-valid-1234567890': {
    uid: 'uid-admin-revoked',
    email: 'revoked@hosp-a.org',
    emailVerified: true,
    fullName: 'Revoked Admin',
    platformRole: 'hospital_admin',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mem-revoked',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'hospital_admin',
        active: false,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-admin-suspended-valid-1234567890': {
    uid: 'uid-admin-suspended',
    email: 'admin@suspended-hosp.org',
    emailVerified: true,
    fullName: 'Suspended Hospital Admin',
    platformRole: 'hospital_admin',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mem-suspended',
        hospitalId: HOSP_SUSPENDED,
        branchId: BRANCH_A1,
        role: 'hospital_admin',
        active: true,
        hospitalStatus: 'SUSPENDED',
        hospitalOperationalActive: false,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-receptionist-a1-valid-1234567890': {
    uid: 'uid-rec-a1',
    email: 'rec-a1@hosp-a.org',
    emailVerified: true,
    fullName: 'Branch A1 Receptionist',
    platformRole: 'receptionist',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mem-rec-a1',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'receptionist',
        active: true,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-doctor-a1-valid-1234567890': {
    uid: 'uid-doc-a1',
    email: 'doc-a1@hosp-a.org',
    emailVerified: true,
    fullName: 'Dr. A1',
    platformRole: 'doctor',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    doctorId: DOCTOR_A1_ID,
    memberships: [
      {
        id: 'mem-doc-a1',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'doctor',
        active: true,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-pharmacist-a1-valid-1234567890': {
    uid: 'uid-pharm-a1',
    email: 'pharm-a1@hosp-a.org',
    emailVerified: true,
    fullName: 'Branch A1 Pharmacist',
    platformRole: 'pharmacist',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mem-pharm-a1',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'pharmacist',
        active: true,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-patient-a-valid-1234567890': {
    uid: 'uid-patient-a',
    email: 'patient-a@example.com',
    emailVerified: true,
    fullName: 'Patient A',
    platformRole: 'patient',
    active: true,
    memberships: [],
    patientId: PATIENT_A_ID,
    patientRegistrations: [
      {
        id: 'preg-a-hosp-a',
        patientId: PATIENT_A_ID,
        hospitalId: HOSP_A,
        primaryBranchId: BRANCH_A1,
        registrationStatus: 'APPROVED',
        active: true,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-patient-unregistered-1234567890': {
    uid: 'uid-patient-unreg',
    email: 'patient-unreg@example.com',
    emailVerified: true,
    fullName: 'Unregistered Patient',
    platformRole: 'patient',
    active: true,
    memberships: [],
    patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp3',
    patientRegistrations: [],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-patient-pending-1234567890': {
    uid: 'uid-patient-pending',
    email: 'patient-pending@example.com',
    emailVerified: true,
    fullName: 'Pending Patient',
    platformRole: 'patient',
    active: true,
    memberships: [],
    patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp4',
    patientRegistrations: [
      {
        id: 'preg-pending-a',
        patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp4',
        hospitalId: HOSP_A,
        primaryBranchId: BRANCH_A1,
        registrationStatus: 'PENDING',
        active: false,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-patient-rejected-1234567890': {
    uid: 'uid-patient-rejected',
    email: 'patient-rejected@example.com',
    emailVerified: true,
    fullName: 'Rejected Patient',
    platformRole: 'patient',
    active: true,
    memberships: [],
    patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp5',
    patientRegistrations: [
      {
        id: 'preg-rejected-a',
        patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp5',
        hospitalId: HOSP_A,
        primaryBranchId: BRANCH_A1,
        registrationStatus: 'REJECTED',
        active: false,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-patient-suspended-1234567890': {
    uid: 'uid-patient-suspended',
    email: 'patient-suspended@example.com',
    emailVerified: true,
    fullName: 'Suspended Patient',
    platformRole: 'patient',
    active: true,
    memberships: [],
    patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp6',
    patientRegistrations: [
      {
        id: 'preg-suspended-a',
        patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp6',
        hospitalId: HOSP_A,
        primaryBranchId: BRANCH_A1,
        registrationStatus: 'SUSPENDED',
        active: false,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  'token-patient-revoked-1234567890': {
    uid: 'uid-patient-revoked',
    email: 'patient-revoked@example.com',
    emailVerified: true,
    fullName: 'Revoked Patient',
    platformRole: 'patient',
    active: true,
    memberships: [],
    patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp7',
    patientRegistrations: [
      {
        id: 'preg-revoked-a',
        patientId: 'pppppppp-pppp-4ppp-8ppp-ppppppppppp7',
        hospitalId: HOSP_A,
        primaryBranchId: BRANCH_A1,
        registrationStatus: 'REVOKED',
        active: false,
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  // Module 5: Control Center Owner with MFA + fresh auth_time (< 30 min)
  'token-owner-mfa-fresh-1234567890': {
    uid: 'uid-owner-mfa-fresh',
    email: 'boinasathvika05@gmail.com',
    emailVerified: true,
    fullName: 'Platform Owner (MFA)',
    platformRole: 'platform_super_admin',
    active: true,
    memberships: [],
    mfaVerified: true,
    authTimeSec: Math.floor(Date.now() / 1000) - 60,
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  // Module 5: Control Center Owner with MFA but STALE session (> 30 min)
  'token-owner-mfa-stale-1234567890': {
    uid: 'uid-owner-mfa-stale',
    email: 'boinasathvika05@gmail.com',
    emailVerified: true,
    fullName: 'Platform Owner (Stale)',
    platformRole: 'platform_super_admin',
    active: true,
    memberships: [],
    mfaVerified: true,
    authTimeSec: Math.floor(Date.now() / 1000) - 3600,
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  // Module 1: User whose session was revoked server-side after token issuance
  'token-revoked-session-1234567890': {
    uid: 'uid-session-revoked',
    email: 'revoked-session@hosp-a.org',
    emailVerified: true,
    fullName: 'Revoked Session User',
    platformRole: 'doctor',
    active: true,
    memberships: [],
    authTimeSec: Math.floor(Date.now() / 1000) - 600,
    sessionRevokedBefore: new Date(Date.now() - 60 * 1000).toISOString(),
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  // Module 10: Multi-branch Doctor (Branch A1 + A2 approved, NOT A3)
  'token-multi-branch-doc-1234567890': {
    uid: 'uid-multi-branch-doc',
    email: 'multibranch-doc@hosp-a.org',
    emailVerified: true,
    fullName: 'Dr. Multi Branch',
    platformRole: 'doctor',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [],
    branchMemberships: [
      {
        id: 'bm-a1',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'doctor',
        active: true,
        membershipStatus: 'APPROVED',
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
      {
        id: 'bm-a2',
        hospitalId: HOSP_A,
        branchId: BRANCH_A2,
        role: 'doctor',
        active: true,
        membershipStatus: 'APPROVED',
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  // Module 10: Multi-hospital User (Doctor in Hospital A, Receptionist in Hospital B)
  'token-multi-hosp-dualrole-1234567890': {
    uid: 'uid-multi-hosp-dual',
    email: 'dual@mediflow.org',
    emailVerified: true,
    fullName: 'Dual Role Clinician',
    platformRole: 'doctor',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mh-doc-a',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'doctor',
        active: true,
        membershipStatus: 'APPROVED',
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
      {
        id: 'mh-rec-b',
        hospitalId: HOSP_B,
        branchId: BRANCH_B1,
        role: 'receptionist',
        active: true,
        membershipStatus: 'APPROVED',
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
  // Module 10: Suspended in Hospital A, Active in Hospital B
  'token-suspended-a-active-b-1234567890': {
    uid: 'uid-susp-a-act-b',
    email: 'partial-susp@mediflow.org',
    emailVerified: true,
    fullName: 'Partially Suspended Staff',
    platformRole: 'receptionist',
    active: true,
    mfaVerified: true,
    mfaFactor: 'totp',
    memberships: [
      {
        id: 'mh-susp-a',
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        role: 'receptionist',
        active: false,
        membershipStatus: 'SUSPENDED',
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
      {
        id: 'mh-act-b',
        hospitalId: HOSP_B,
        branchId: BRANCH_B1,
        role: 'receptionist',
        active: true,
        membershipStatus: 'APPROVED',
        hospitalStatus: 'APPROVED',
        hospitalOperationalActive: true,
      },
    ],
    authSource: 'firebase-id-token',
    databaseConfigured: true,
  },
};

async function main() {
  process.env.PLATFORM_SUPER_ADMIN_EMAIL = 'boinasathvika05@gmail.com';
  console.log('\n=== Waitless Turn — Security, Migration, API & Domain Verification ===\n');

  // -------------------------------------------------------------------------
  // 1. SQL MIGRATION & SCHEMA INTEGRITY CHECKS
  // -------------------------------------------------------------------------
  await runTest('SQL: Migration 002 enforces composite tenant foreign keys & default-deny RLS', async () => {
    const sql002 = await fs.readFile(
      path.resolve('supabase/migrations/002_mediflow_clinical_operations_schema.sql'),
      'utf8'
    );
    assert.match(sql002, /uq_hospital_branches_hospital_id_id/i);
    assert.match(sql002, /foreign key\s*\(hospital_id,\s*branch_id\)\s*references public\.hospital_branches\s*\(hospital_id,\s*id\)/i);
    assert.match(sql002, /foreign key\s*\(hospital_id,\s*branch_id,\s*department_id\)\s*references public\.departments/i);
    assert.match(sql002, /foreign key\s*\(hospital_id,\s*branch_id,\s*department_id,\s*doctor_id\)\s*references public\.doctors/i);
    assert.match(sql002, /foreign key\s*\(hospital_id,\s*patient_id\)\s*references public\.patient_hospital_registrations/i);
    assert.match(sql002, /enable row level security/i);
    assert.doesNotMatch(sql002, /create policy/i, 'Migration 002 must NOT add permissive RLS policies');
    assert.doesNotMatch(sql002, /drop table|truncate\s+table/i);
  });

  await runTest('SQL: Migration 004 provides complete RLS, transactional RPCs, private Storage & Realtime', async () => {
    const sql004 = await fs.readFile(
      path.resolve('supabase/migrations/004_mediflow_rls_and_transactional_ops.sql'),
      'utf8'
    );
    assert.match(sql004, /security definer/i);
    assert.match(sql004, /set search_path = public/i);
    assert.match(sql004, /function public\.rpc_queue_enqueue/i);
    assert.match(sql004, /function public\.rpc_queue_call_next/i);
    assert.match(sql004, /function public\.rpc_pharmacy_adjust_inventory/i);
    assert.match(sql004, /for update/i);
    assert.match(sql004, /hospital-verification-docs/i);
    assert.match(sql004, /private-medical-records/i);
    assert.match(sql004, /private-prescriptions/i);
    assert.match(sql004, /hospital-assets/i);
    assert.match(sql004, /patient-avatars/i);
    assert.match(sql004, /grant select, insert, update, delete on all tables in schema public to service_role/i);
    assert.match(sql004, /on conflict \(id\) do nothing/i, 'Migration 004 must never overwrite existing live Storage buckets');
    assert.match(sql004, /supabase_realtime/i);
    assert.match(sql004, /pg_publication_tables/i);
    assert.match(sql004, /'appointments'/i);
    assert.doesNotMatch(sql004, /drop table|truncate\s+table/i);
  });

  await runTest('SQL: Migration 005 is strictly additive, enforces append-only audit_logs & multi-branch/indoor schema', async () => {
    const sql005 = await fs.readFile(
      path.resolve('supabase/migrations/005_mediflow_enterprise_expansion.sql'),
      'utf8'
    );
    assert.match(sql005, /create table if not exists public\.user_branch_memberships/i);
    assert.match(sql005, /create table if not exists public\.user_login_history/i);
    assert.match(sql005, /create table if not exists public\.user_session_revocations/i);
    assert.match(sql005, /create table if not exists public\.hospital_subscriptions/i);
    assert.match(sql005, /create table if not exists public\.indoor_floors/i);
    assert.match(sql005, /create table if not exists public\.indoor_navigation_nodes/i);
    assert.match(sql005, /create table if not exists public\.indoor_navigation_edges/i);
    assert.match(sql005, /create table if not exists public\.indoor_positioning_beacons/i);
    assert.match(sql005, /prevent_audit_log_mutation/i);
    assert.match(sql005, /references public\.user_profiles\(firebase_uid\)/i);
    assert.match(sql005, /h\.onboarding_status = 'APPROVED'/i);
    assert.match(sql005, /create or replace function public\.has_hospital_role\(\s*target_hospital_id uuid,\s*allowed_roles public\.platform_role\[\]/i);
    assert.match(sql005, /create or replace function public\.has_branch_access\(\s*target_hospital_id uuid,\s*target_branch_id uuid,\s*allowed_roles public\.platform_role\[\]/i);
    assert.match(sql005, /revoke all on function public\.has_hospital_role\(uuid, public\.platform_role\[\]\) from public, anon/i);
    assert.doesNotMatch(sql005, /drop table|truncate\s+table/i);
  });

  await runTest('SQL: Migration 006 enforces patient hospital registration approval workflow & RLS isolation', async () => {
    const sql006 = await fs.readFile(
      path.resolve('supabase/migrations/006_mediflow_patient_registration_approval.sql'),
      'utf8'
    );
    assert.match(sql006, /'PENDING',\s*'APPROVED',\s*'REJECTED',\s*'SUSPENDED',\s*'REVOKED'/i);
    assert.match(sql006, /chk_patient_hosp_reg_active_requires_approved/i);
    assert.match(sql006, /function public\.is_approved_hospital_patient\(p_hospital_id uuid\)/i);
    assert.match(sql006, /function public\.is_approved_patient_for_hospital\(\s*p_hospital_id uuid,\s*p_patient_id uuid/i);
    assert.match(sql006, /revoke all on function public\.is_approved_hospital_patient\(uuid\) from public, anon/i);
    assert.match(sql006, /revoke all on function public\.is_approved_patient_for_hospital\(uuid, uuid\) from public, anon/i);
    assert.match(sql006, /patient_registrations_insert_scoped/i);
    assert.match(sql006, /registration_status = 'PENDING'/i);
    assert.match(sql006, /active = false/i);
    assert.doesNotMatch(sql006, /drop table|truncate\s+table/i);
  });

  // -------------------------------------------------------------------------
  // 2. REAL HTTP SERVER SECURITY & RBAC VERIFICATION
  // -------------------------------------------------------------------------
  const app = createApp({
    verifyToken: async (token: string): Promise<DecodedFirebaseToken> => {
      if (token === 'token-expired-valid-format-1234567890') {
        const err = new Error('Firebase ID token has expired');
        (err as { code?: string }).code = 'auth/id-token-expired';
        throw err;
      }
      const user = TEST_USERS[token];
      if (!user) {
        throw new Error('Invalid Firebase ID token');
      }
      return {
        uid: user.uid,
        email: user.email,
        email_verified: user.emailVerified,
        name: user.fullName,
        exp: Math.floor(Date.now() / 1000) + 3600,
        auth_time: user.authTimeSec ?? Math.floor(Date.now() / 1000) - 30,
        firebase: user.mfaVerified
          ? { sign_in_provider: 'password', sign_in_second_factor: 'totp' }
          : { sign_in_provider: 'password' },
      };
    },
    resolveProfile: async (decoded: DecodedFirebaseToken): Promise<AuthenticatedUser | null> => {
      return Object.values(TEST_USERS).find((u) => u.uid === decoded.uid) ?? null;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const reqJson = async (
      endpoint: string,
      opts: { method?: string; token?: string; headers?: Record<string, string>; body?: unknown } = {}
    ) => {
      const headers: Record<string, string> = { ...(opts.headers || {}) };
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method: opts.method || 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const text = await res.text();
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = null;
      }
      return { status: res.status, headers: res.headers, json, text };
    };

    await runTest('HTTP: Health check returns honest status flags & security headers', async () => {
      const res = await reqJson('/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.json?.applicationRunning, true);
      assert.equal(res.json?.authenticationConfigured, undefined, 'public health must not leak config');
      assert.equal(res.json?.firebaseProjectId, undefined);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('strict-transport-security'));
      assert.ok(res.headers.get('x-request-id'));
    });

    await runTest('Medical records: role gates, category allowlist and signed-URL role blocking', async () => {
      const uuid = '11111111-1111-4111-8111-111111111111';
      const PAT = 'token-patient-a-valid-1234567890';
      const DOC = 'token-doctor-a1-valid-1234567890';
      const PHARM = 'token-pharmacist-a1-valid-1234567890';
      const REC = 'token-receptionist-a1-valid-1234567890';
      // Only the owning patient may approve; a doctor must be refused
      const a1 = await reqJson(`/api/medical-records/requests/${uuid}/approve`, {
        method: 'POST', token: DOC, body: { approvedCategories: ['Lab Report'] },
      });
      assert.equal(a1.status, 403);
      // Unsupported / injected category values are rejected before any DB access
      const a2 = await reqJson(`/api/medical-records/requests/${uuid}/approve`, {
        method: 'POST', token: PAT, body: { approvedCategories: ['Lab Report', 'ALL_RECORDS'] },
      });
      assert.equal(a2.status, 400);
      const a3 = await reqJson(`/api/medical-records/requests/${uuid}/approve`, {
        method: 'POST', token: PAT, body: { approvedCategories: [{ $ne: null }] },
      });
      assert.equal(a3.status, 400);
      // Only the requesting doctor may verify codes
      const v1 = await reqJson(`/api/medical-records/requests/${uuid}/verify-code`, {
        method: 'POST', token: PAT, body: { rawCode: 'MF-AAAAAA' },
      });
      assert.equal(v1.status, 403);
      // Pharmacists and receptionists can never fetch private medical documents
      for (const token of [PHARM, REC]) {
        const r = await reqJson(`/api/medical-records/${uuid}/signed-url`, { method: 'POST', token });
        assert.equal(r.status, 403);
      }
      // Only patients revoke sessions
      const rv = await reqJson(`/api/medical-records/sessions/${uuid}/revoke`, { method: 'POST', token: DOC, body: {} });
      assert.equal(rv.status, 403);
    });

    await runTest('Security: CORS rejects *.run.app and unknown origins; oversize JSON rejected', async () => {
      const evil = await reqJson('/api/health', { headers: { Origin: 'https://evil.run.app' } });
      assert.equal(evil.headers.get('access-control-allow-origin'), null);
      const big = await fetch(`${baseUrl}/api/auth/otp-preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ x: 'a'.repeat(200_000) }),
      });
      assert.equal(big.status, 413);
    });

    await runTest('Validation (zod): bad types/enums rejected with 400, unauthenticated still 401, secrets not echoed', async () => {
      const uuid = '11111111-1111-4111-8111-111111111111';
      const SA = 'token-super-admin-valid-1234567890';
      const bad1 = await reqJson(`/api/platform/hospitals/${uuid}/status`, {
        method: 'PATCH', token: SA, body: { action: 'DELETE_EVERYTHING' },
      });
      assert.equal(bad1.status, 400);
      assert.equal(bad1.json?.code, 'VALIDATION_ERROR');
      assert.ok(!JSON.stringify(bad1.json).includes('DELETE_EVERYTHING'), 'submitted value must not be echoed');
      const bad2 = await reqJson(`/api/platform/applications/${uuid}/decision`, {
        method: 'POST', token: SA, body: { decision: { $ne: null } },
      });
      assert.equal(bad2.status, 400);
      const bad3 = await reqJson('/api/auth/profile', {
        method: 'PATCH', token: 'token-patient-a-valid-1234567890', body: { fullName: 'x'.repeat(5000) },
      });
      assert.equal(bad3.status, 400);
      // Auth runs before validation: no token -> 401, not 400
      const unauth = await reqJson(`/api/platform/hospitals/${uuid}/status`, {
        method: 'PATCH', body: { action: 'BOGUS' },
      });
      assert.equal(unauth.status, 401);
    });

    await runTest('Authorization matrix: role x route and cross-hospital isolation (table-driven)', async () => {
      const T = {
        admin: 'token-admin-hosp-a-valid-1234567890',
        reception: 'token-receptionist-a1-valid-1234567890',
        doctor: 'token-doctor-a1-valid-1234567890',
        pharmacist: 'token-pharmacist-a1-valid-1234567890',
        patient: 'token-patient-a-valid-1234567890',
        superAdmin: 'token-super-admin-valid-1234567890',
      } as const;
      type Who = keyof typeof T;
      const A = `/api/hospitals/${HOSP_A}`;
      const B = `/api/hospitals/${HOSP_B}`;
      const AB = `${A}/branches/${BRANCH_A1}`;
      const uuid = '33333333-3333-4333-8333-333333333333';
      // [method, path, roles that MUST be refused (401/403/404)]
      const mustRefuse: Array<[string, string, Who[], Record<string, unknown>?]> = [
        // hospital-admin-only management routes
        ['POST', `${A}/branches`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', `${A}/departments`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', `${A}/staff`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', `${A}/doctors`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', `${A}/promotions`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', `${A}/memberships`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['GET', `${A}/memberships`, ['reception', 'doctor', 'pharmacist', 'patient']],
        ['GET', `${A}/analytics`, ['reception', 'doctor', 'pharmacist', 'patient']],
        // super-admin-only platform routes
        ['PATCH', `/api/platform/hospitals/${uuid}/status`, ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', `/api/platform/applications/${uuid}/decision`, ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', '/api/platform/admins/assign', ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['POST', '/api/platform/hospitals/generate-id', ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['GET', '/api/platform/audit-logs', ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['GET', '/api/platform/audit-logs/verify', ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['GET', '/api/platform/security-activity', ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        ['GET', '/api/health/details', ['admin', 'reception', 'doctor', 'pharmacist', 'patient']],
        // staff-only clinical routes
        ['POST', `${AB}/queues/${uuid}/enqueue`, ['patient']],
        ['POST', `${AB}/pharmacy/inventory/${uuid}/adjust`, ['patient', 'reception', 'doctor']],
        ['GET', `${AB}/pharmacy/inventory`, ['patient']],
        // medical records: only patients approve/revoke, only doctors verify
        ['POST', `/api/medical-records/requests/${uuid}/approve`, ['admin', 'reception', 'doctor', 'pharmacist'], { approvedCategories: ['Lab Report'] }],
        ['POST', `/api/medical-records/sessions/${uuid}/revoke`, ['admin', 'reception', 'doctor', 'pharmacist']],
        ['POST', `/api/medical-records/requests/${uuid}/verify-code`, ['admin', 'reception', 'pharmacist', 'patient'], { rawCode: 'MF-AAAAAA' }],
      ];
      for (const [method, path, roles, validBody] of mustRefuse) {
        for (const who of roles) {
          const r = await reqJson(path, { method, token: T[who], body: method === 'GET' ? undefined : (validBody ?? {}) });
          assert.ok(
            r.status === 401 || r.status === 403 || r.status === 404,
            `${who} ${method} ${path} should be refused but got ${r.status}`
          );
        }
        const anon = await reqJson(path, { method, body: method === 'GET' ? undefined : {} });
        assert.equal(anon.status, 401, `anonymous ${method} ${path} must be 401, got ${anon.status}`);
      }
      // Cross-hospital: a Hospital A admin must be refused on Hospital B resources
      const crossTenant: Array<[string, string]> = [
        ['GET', `${B}/memberships`], ['POST', `${B}/branches`], ['POST', `${B}/departments`],
        ['POST', `${B}/staff`], ['POST', `${B}/doctors`], ['POST', `${B}/promotions`],
        ['GET', `${B}/analytics`], ['GET', `${B}/analytics/export`],
        ['GET', `${B}/branches/${BRANCH_B1}/pharmacy/inventory`],
        ['POST', `${B}/branches/${BRANCH_B1}/pharmacy/orders/${uuid}/payment`],
        ['POST', `${B}/branches/${BRANCH_B1}/navigation/floors`],
      ];
      for (const [method, path] of crossTenant) {
        const r = await reqJson(path, { method, token: T.admin, body: method === 'GET' ? undefined : {} });
        assert.ok([401, 403, 404].includes(r.status), `admin A ${method} ${path} must be refused, got ${r.status}`);
      }
      // Receptionist of branch A1 must not act on sibling branch A2 or on hospital B
      for (const path of [`${A}/branches/${BRANCH_A2}/pharmacy/inventory`, `${B}/branches/${BRANCH_B1}/pharmacy/inventory`]) {
        const r = await reqJson(path, { token: T.reception });
        assert.ok([401, 403, 404].includes(r.status), `receptionist GET ${path} must be refused, got ${r.status}`);
      }
      // Positive control: the right role is NOT refused by the auth layer (DB may be absent -> 400/503)
      const ok = await reqJson(`${A}/departments`, { method: 'POST', token: T.admin, body: {} });
      assert.ok(![401, 403].includes(ok.status), `admin A must pass auth on own hospital, got ${ok.status}`);
    });

    await runTest('Hardening: public supabase health is coarse; App Check enforcement is opt-in and fails closed', async () => {
      const h = await reqJson('/api/supabase/health');
      for (const leaked of ['missingStorageBuckets', 'databaseGrantBlocked', 'hospitalsTableReachable', 'realtimeBridgeConfigured']) {
        assert.equal(h.json?.[leaked], undefined, `${leaked} must not be public`);
      }
      const { createAppCheckMiddleware } = await import('../server/middleware/appCheck');
      const mw = createAppCheckMiddleware(async (tok) => tok === 'good-token');
      const run = async (headers: Record<string, string>, path = '/api/x', method = 'GET') => {
        let status = 0; let nexted = false;
        const req = { method, path, get: (n: string) => headers[n.toLowerCase()] } as never;
        const res = { status: (c: number) => { status = c; return { json: () => undefined }; } } as never;
        await mw(req, res, () => { nexted = true; });
        return { status, nexted };
      };
      delete process.env.APP_CHECK_ENFORCE;
      assert.equal((await run({})).nexted, true, 'not enforced by default');
      process.env.APP_CHECK_ENFORCE = 'true';
      try {
        assert.equal((await run({})).status, 401);
        assert.equal((await run({ 'x-firebase-appcheck': 'bad' })).status, 401);
        assert.equal((await run({ 'x-firebase-appcheck': 'good-token' })).nexted, true);
        assert.equal((await run({}, '/api/health')).nexted, true, 'health probe exempt');
        assert.equal((await run({}, '/api/x', 'OPTIONS')).nexted, true, 'preflight exempt');
      } finally {
        delete process.env.APP_CHECK_ENFORCE;
      }
    });

    await runTest('Auth: Unauthenticated requests rejected with 401', async () => {
      const r1 = await reqJson('/api/auth/me');
      const r2 = await reqJson('/api/platform/hospitals/generate-id', { method: 'POST', body: {} });
      const r3 = await reqJson('/api/ai/chat', { method: 'POST', body: { message: 'hello' } });
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 401);
    });

    await runTest('Auth: Forged client headers (x-mediflow-role/owner-email) rejected with 401', async () => {
      const res = await reqJson('/api/platform/hospitals/generate-id', {
        method: 'POST',
        headers: {
          'x-mediflow-role': 'super-admin',
          'x-mediflow-owner-email': 'boinasathvika05@gmail.com',
        },
        body: {},
      });
      assert.equal(res.status, 401);
    });

    await runTest('Auth: Invalid & expired Firebase tokens rejected with 401', async () => {
      const invalid = await reqJson('/api/auth/me', { token: 'tampered-fake-token-0000000000000' });
      const expired = await reqJson('/api/auth/me', { token: 'token-expired-valid-format-1234567890' });
      assert.equal(invalid.status, 401);
      assert.equal(expired.status, 401);
      assert.equal(expired.json?.code, 'AUTH_EXPIRED_TOKEN');
    });

    await runTest('RBAC: Patient blocked from Platform Super Admin & Super Admin promotion disabled (403)', async () => {
      const gen = await reqJson('/api/platform/hospitals/generate-id', {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: {},
      });
      const promote = await reqJson('/api/platform/super-admin/promote', {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
        body: { email: 'attacker@evil.com' },
      });
      assert.equal(gen.status, 403);
      assert.equal(promote.status, 403);
    });

    await runTest('Tenant Isolation: Hospital A Admin blocked from Hospital B routes (403)', async () => {
      const res = await reqJson(`/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/pharmacy/inventory`, {
        token: 'token-admin-hosp-a-valid-1234567890',
      });
      assert.equal(res.status, 403);
      assert.equal(res.json?.code, 'FORBIDDEN_BRANCH_SCOPE');
    });

    await runTest('Branch Isolation: Receptionist & Pharmacist Branch A1 blocked from Branch A2 (403)', async () => {
      const rec = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/appointments`, {
        token: 'token-receptionist-a1-valid-1234567890',
      });
      const pharm = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/pharmacy/inventory`, {
        token: 'token-pharmacist-a1-valid-1234567890',
      });
      assert.equal(rec.status, 403);
      assert.equal(pharm.status, 403);
    });

    await runTest('Clinical Privacy: Receptionist & Pharmacist blocked from medical record uploads (403)', async () => {
      const validPdfB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64');
      const payload = {
        hospitalId: HOSP_A,
        branchId: BRANCH_A1,
        patientId: PATIENT_A_ID,
        category: 'LAB_REPORT',
        title: 'Blood Panel',
        fileName: 'lab.pdf',
        mimeType: 'application/pdf',
        base64Data: validPdfB64,
      };
      const rec = await reqJson('/api/medical-records/upload', {
        method: 'POST',
        token: 'token-receptionist-a1-valid-1234567890',
        body: payload,
      });
      const pharm = await reqJson('/api/medical-records/upload', {
        method: 'POST',
        token: 'token-pharmacist-a1-valid-1234567890',
        body: payload,
      });
      assert.equal(rec.status, 403);
      assert.equal(pharm.status, 403);
    });

    await runTest('Patient Privacy: Patient A blocked from accessing Patient B queue status (403)', async () => {
      const res = await reqJson(`/api/patients/${PATIENT_B_ID}/queue-status`, {
        token: 'token-patient-a-valid-1234567890',
      });
      assert.equal(res.status, 403);
      assert.equal(res.json?.code, 'FORBIDDEN_PATIENT_OWNERSHIP');
    });

    await runTest('Revocation & Suspension: Revoked Admin and Suspended Hospital blocked (403)', async () => {
      const revoked = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/inventory`, {
        token: 'token-admin-revoked-valid-1234567890',
      });
      const suspended = await reqJson(
        `/api/hospitals/${HOSP_SUSPENDED}/branches/${BRANCH_A1}/pharmacy/inventory`,
        { token: 'token-admin-suspended-valid-1234567890' }
      );
      assert.equal(revoked.status, 403);
      assert.equal(revoked.json?.code, 'FORBIDDEN_REVOKED_MEMBERSHIP');
      assert.equal(suspended.status, 403);
      assert.equal(suspended.json?.code, 'FORBIDDEN_HOSPITAL_SUSPENDED');
    });

    await runTest('Storage Security: Rejects spoofed PDF magic bytes (400), removes ephemeral stream route (404), enforces RBAC & zero in-memory fallback (503)', async () => {
      const spoofed = await reqJson('/api/platform/documents/upload', {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
        body: {
          applicationId: HOSP_A,
          fileName: 'evil.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('<script>alert(1)</script>').toString('base64'),
        },
      });
      assert.equal(spoofed.status, 400);

      // Patient cannot upload hospital verification docs, hospital logos, or another patient's avatar (403)
      const crossLogo = await reqJson(`/api/hospitals/${HOSP_B}/logo`, {
        method: 'POST',
        token: 'token-admin-hosp-a-valid-1234567890',
        body: {
          fileName: 'logo.png',
          mimeType: 'image/png',
          base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64'),
        },
      });
      assert.equal(crossLogo.status, 403);

      const crossAvatar = await reqJson(`/api/patients/${PATIENT_B_ID}/avatar`, {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: {
          fileName: 'avatar.png',
          mimeType: 'image/png',
          base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64'),
        },
      });
      assert.equal(crossAvatar.status, 403);

      const crossPrescription = await reqJson(
        `/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/pharmacy/prescriptions/upload`,
        {
          method: 'POST',
          token: 'token-pharmacist-a1-valid-1234567890',
          body: {
            patientId: PATIENT_A_ID,
            fileName: 'rx.pdf',
            mimeType: 'application/pdf',
            base64Data: Buffer.from('%PDF-1.4\n%Rx\n').toString('base64'),
          },
        }
      );
      assert.equal(crossPrescription.status, 403);

      // Removed in-memory stream endpoint must return 404
      const removedStream = await reqJson('/api/platform/documents/stream/fake-token');
      assert.equal(removedStream.status, 404);

      // Without Supabase Storage configured in isolated unit-test process, valid upload MUST fail closed (503), never fall back to memory
      const validPdf = await reqJson('/api/platform/documents/upload', {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
        body: {
          applicationId: HOSP_A,
          fileName: 'licence.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n%Waitless Turn Test\n').toString('base64'),
        },
      });
      assert.equal(validPdf.status, 503);

      // Patient cannot obtain signed URL for hospital verification docs
      const deniedSign = await reqJson(`/api/platform/documents/${HOSP_A}/signed-url`, {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
      });
      assert.equal(deniedSign.status, 403);
    });

    await runTest('Zero In-Memory Fallback: Hospital ID generation fails closed (503) when PostgreSQL is unconfigured', async () => {
      const res = await reqJson('/api/platform/hospitals/generate-id', {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
        body: {},
      });
      assert.equal(res.status, 503);
    });

    await runTest('AI Guardrails: Enforces clinical diagnosis refusal & 1500-char limit', async () => {
      const medical = await reqJson('/api/ai/chat', {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: { message: 'Can you diagnose my chest pain and prescribe an antibiotic dosage?' },
      });
      assert.equal(medical.status, 200);
      assert.equal(medical.json?.guardrailTriggered, true);

      const oversized = await reqJson('/api/ai/chat', {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: { message: 'a'.repeat(1600) },
      });
      assert.equal(oversized.status, 400);
    });

    await runTest('Realtime Auth Bridge: Unauthenticated 401; mints valid HS256 JWT when configured', async () => {
      const unauth = await reqJson('/api/auth/realtime-token', { method: 'POST', body: {} });
      assert.equal(unauth.status, 401);

      const prevSecret = process.env.SUPABASE_JWT_SECRET;
      try {
        // Without secret -> honest third-party auth fallback mode
        delete process.env.SUPABASE_JWT_SECRET;
        const noSecretRes = await reqJson('/api/auth/realtime-token', {
          method: 'POST',
          token: 'token-patient-a-valid-1234567890',
          body: {},
        });
        assert.equal(noSecretRes.status, 200);
        assert.equal(noSecretRes.json?.mode, 'firebase-third-party-auth');
        assert.equal(noSecretRes.json?.token, null);

        // With secret -> verifiable HS256 JWT bound to authenticated Firebase UID
        const testSecret = 'test-supabase-jwt-secret-minimum-32-bytes-length';
        process.env.SUPABASE_JWT_SECRET = testSecret;
        const bridgeRes = await reqJson('/api/auth/realtime-token', {
          method: 'POST',
          token: 'token-patient-a-valid-1234567890',
          body: {},
        });
        assert.equal(bridgeRes.status, 200);
        assert.equal(bridgeRes.json?.mode, 'supabase-jwt-bridge');
        const jwt = String(bridgeRes.json?.token || '');
        const parts = jwt.split('.');
        assert.equal(parts.length, 3);
        const expectedSig = crypto
          .createHmac('sha256', testSecret)
          .update(`${parts[0]}.${parts[1]}`)
          .digest('base64url');
        assert.equal(parts[2], expectedSig, 'HS256 signature must verify with SUPABASE_JWT_SECRET');
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
        assert.equal(payload.sub, 'uid-patient-a');
        assert.equal(payload.role, 'authenticated');
        assert.equal(payload.aud, 'authenticated');
        assert.equal(typeof payload.exp, 'number');
      } finally {
        if (prevSecret === undefined) delete process.env.SUPABASE_JWT_SECRET;
        else process.env.SUPABASE_JWT_SECRET = prevSecret;
      }
    });

    await runTest('Authoritative Workspace APIs: Require auth (401) & enforce cross-tenant/branch/role isolation (403)', async () => {
      const bootUnauth = await reqJson('/api/workspace/bootstrap');
      const recUnauth = await reqJson('/api/workspace/reconcile?tables=queue_entries');
      assert.equal(bootUnauth.status, 401);
      assert.equal(recUnauth.status, 401);

      // Hospital A Admin cannot create branch in Hospital B
      const crossBranchCreate = await reqJson(`/api/hospitals/${HOSP_B}/branches`, {
        method: 'POST',
        token: 'token-admin-hosp-a-valid-1234567890',
        body: { name: 'Rogue Branch', code: 'ROG' },
      });
      assert.equal(crossBranchCreate.status, 403);

      // Branch A1 Receptionist cannot book appointment in Branch A2
      const crossAppt = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A2}/appointments`, {
        method: 'POST',
        token: 'token-receptionist-a1-valid-1234567890',
        body: {
          departmentId: 'd1',
          doctorId: DOCTOR_A1_ID,
          patientId: PATIENT_A_ID,
          date: '2026-12-10',
          timeSlot: '09:00',
        },
      });
      assert.equal(crossAppt.status, 403);

      // Receptionist cannot adjust pharmacy inventory or create promotions
      const recPharm = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/inventory`, {
        method: 'POST',
        token: 'token-receptionist-a1-valid-1234567890',
        body: { name: 'Amoxicillin' },
      });
      assert.equal(recPharm.status, 403);

      // Patient cannot publish hospital promotions or trigger doctor queue transitions
      const patPromo = await reqJson(`/api/hospitals/${HOSP_A}/promotions`, {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: { title: 'Fake Promo', description: 'Nope' },
      });
      assert.equal(patPromo.status, 403);

      const patQueueStart = await reqJson(
        `/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/queues/sess-1/start`,
        {
          method: 'POST',
          token: 'token-patient-a-valid-1234567890',
          body: {},
        }
      );
      assert.equal(patQueueStart.status, 403);
    });

    // -----------------------------------------------------------------------
    // MODULE 1, 3, 4, 5, 10 ENTERPRISE SECURITY TESTS
    // -----------------------------------------------------------------------
    await runTest('Module 1: Server-side revoked session token rejected with 401 AUTH_SESSION_REVOKED', async () => {
      const res = await reqJson('/api/auth/me', {
        token: 'token-revoked-session-1234567890',
      });
      assert.equal(res.status, 401);
      assert.equal(res.json?.code, 'AUTH_SESSION_REVOKED');
    });

    await runTest('Module 5: Control Center rejects non-owner (403), missing MFA (403), and stale >30m session (401)', async () => {
      // Non-owner Hospital Admin denied 403
      const nonOwner = await reqJson('/api/control-center/overview', {
        token: 'token-admin-hosp-a-valid-1234567890',
      });
      assert.equal(nonOwner.status, 403);
      assert.equal(nonOwner.json?.code, 'FORBIDDEN_CONTROL_CENTER_OWNER_ONLY');

      // Owner without MFA denied 403
      const noMfa = await reqJson('/api/control-center/overview', {
        token: 'token-owner-no-mfa-1234567890',
      });
      assert.equal(noMfa.status, 403);
      assert.equal(noMfa.json?.code, 'CONTROL_CENTER_MFA_REQUIRED');

      // Owner with MFA but stale (>30m) session rejected 401
      const stale = await reqJson('/api/control-center/overview', {
        token: 'token-owner-mfa-stale-1234567890',
      });
      assert.equal(stale.status, 401);
      assert.equal(stale.json?.code, 'CONTROL_CENTER_REAUTH_REQUIRED');

      // Owner with MFA and fresh session passes authorization (503 only because unit test has no live DB, or 200 if DB configured)
      const fresh = await reqJson('/api/control-center/health', {
        token: 'token-owner-mfa-fresh-1234567890',
      });
      assert.equal(fresh.status, 200);
      assert.equal((fresh.json?.api as Record<string, unknown>)?.status, 'healthy');
    });

    await runTest('Module 4: Hospital Admin Analytics denies cross-hospital & non-admin access (403)', async () => {
      const crossHosp = await reqJson(`/api/hospitals/${HOSP_B}/analytics?period=monthly`, {
        token: 'token-admin-hosp-a-valid-1234567890',
      });
      assert.equal(crossHosp.status, 403);

      const recDenied = await reqJson(`/api/hospitals/${HOSP_A}/analytics?period=monthly`, {
        token: 'token-receptionist-a1-valid-1234567890',
      });
      assert.equal(recDenied.status, 403);
    });

    await runTest('Module 10 (Cases 1–10): Multi-Hospital, Multi-Branch Context Switching, Dual Roles, Suspension & Realtime Scope', async () => {
      // Case 1: Hospital A only -> Hospital B switch denied (403)
      const c1 = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-admin-hosp-a-valid-1234567890',
        body: { hospitalId: HOSP_B, branchId: BRANCH_B1 },
      });
      assert.equal(c1.status, 403);

      // Case 2 & 6: User with Hospital A (Doctor) & Hospital B (Receptionist) accesses both with distinct roles
      const c2A = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-multi-hosp-dualrole-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A1 },
      });
      assert.equal(c2A.status, 200);
      assert.equal(c2A.json?.effectiveRole, 'doctor');

      const c2B = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-multi-hosp-dualrole-1234567890',
        body: { hospitalId: HOSP_B, branchId: BRANCH_B1 },
      });
      assert.equal(c2B.status, 200);
      assert.equal(c2B.json?.effectiveRole, 'receptionist');

      // Dual-role user cannot invoke Doctor-only queue start in Hospital B where they are only Receptionist
      const c6RoleCheck = await reqJson(
        `/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/queues/s1/start`,
        {
          method: 'POST',
          token: 'token-multi-hosp-dualrole-1234567890',
          body: {},
        }
      );
      assert.equal(c6RoleCheck.status, 403);

      // Case 3 & 4: User granted Branch A1 & A2 allowed on A1/A2, strictly DENIED Branch A3 (403)
      const c3A1 = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-multi-branch-doc-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A1 },
      });
      const c3A2 = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-multi-branch-doc-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A2 },
      });
      const c4A3 = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-multi-branch-doc-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A3 },
      });
      assert.equal(c3A1.status, 200);
      assert.equal(c3A2.status, 200);
      assert.equal(c4A3.status, 403);

      // Case 5: Suspended in Hospital A (denied 403), Active in Hospital B (allowed 200)
      const c5A = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-suspended-a-active-b-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A1 },
      });
      const c5B = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-suspended-a-active-b-1234567890',
        body: { hospitalId: HOSP_B, branchId: BRANCH_B1 },
      });
      assert.equal(c5A.status, 403);
      assert.equal(c5B.status, 200);

      // Case 7 & 8: Realtime token request for unauthorized hospital/branch rejected 403
      const c8Rt = await reqJson('/api/auth/realtime-token', {
        method: 'POST',
        token: 'token-multi-branch-doc-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A3 },
      });
      assert.equal(c8Rt.status, 403);
      assert.equal(c8Rt.json?.code, 'FORBIDDEN_REALTIME_SCOPE');

      // Case 9: Unauthorized medical document upload into Hospital B rejected 403
      const c9Doc = await reqJson('/api/medical-records/upload', {
        method: 'POST',
        token: 'token-multi-branch-doc-1234567890',
        body: {
          hospitalId: HOSP_B,
          branchId: BRANCH_B1,
          patientId: PATIENT_A_ID,
          category: 'LAB_REPORT',
          title: 'Cross Hospital Attack',
          fileName: 'x.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n').toString('base64'),
        },
      });
      assert.equal(c9Doc.status, 403);

      // Case 10: Revoked hospital admin loses access immediately (403)
      const c10Revoked = await reqJson('/api/auth/switch-context', {
        method: 'POST',
        token: 'token-admin-revoked-valid-1234567890',
        body: { hospitalId: HOSP_A, branchId: BRANCH_A1 },
      });
      assert.equal(c10Revoked.status, 403);
    });

    await runTest('Clinical Privacy: Pharmacist cannot request medical records or revoke patient consent (403)', async () => {
      const pharmReq = await reqJson('/api/medical-records/requests', {
        method: 'POST',
        token: 'token-pharmacist-a1-valid-1234567890',
        body: {
          hospitalId: HOSP_A,
          branchId: BRANCH_A1,
          patientId: PATIENT_A_ID,
          doctorId: DOCTOR_A1_ID,
          departmentId: 'd1',
          requestedCategories: ['Lab Report'],
          reason: 'Unauthorized snooping',
        },
      });
      assert.equal(pharmReq.status, 403);

      const pharmRevoke = await reqJson('/api/medical-records/sessions/sess-1/revoke', {
        method: 'POST',
        token: 'token-pharmacist-a1-valid-1234567890',
        body: {},
      });
      assert.equal(pharmRevoke.status, 403);
    });

    // -----------------------------------------------------------------------
    // AREA D: PATIENT HOSPITAL REGISTRATION APPROVAL, REVOCATION & ISOLATION
    // -----------------------------------------------------------------------
    await runTest('Area D: Unregistered, Pending, Rejected, Suspended & Revoked patients strictly denied hospital access (403)', async () => {
      const deniedCases: Array<[string, string]> = [
        ['token-patient-unregistered-1234567890', 'FORBIDDEN_PATIENT_NOT_REGISTERED'],
        ['token-patient-pending-1234567890', 'FORBIDDEN_PATIENT_REGISTRATION_PENDING'],
        ['token-patient-rejected-1234567890', 'FORBIDDEN_PATIENT_REGISTRATION_REJECTED'],
        ['token-patient-suspended-1234567890', 'FORBIDDEN_PATIENT_REGISTRATION_SUSPENDED'],
        ['token-patient-revoked-1234567890', 'FORBIDDEN_PATIENT_REGISTRATION_REVOKED'],
      ];

      for (const [token, expectedCode] of deniedCases) {
        const apptList = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments`, {
          token,
        });
        assert.equal(apptList.status, 403, `Expected 403 for ${expectedCode} on appointments GET`);
        assert.equal(apptList.json?.code, expectedCode);

        const apptCreate = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/appointments`, {
          method: 'POST',
          token,
          body: {
            departmentId: 'd1',
            doctorId: DOCTOR_A1_ID,
            patientId: PATIENT_A_ID,
            date: '2026-12-15',
            timeSlot: '10:00',
          },
        });
        assert.equal(apptCreate.status, 403, `Expected 403 for ${expectedCode} on appointments POST`);
        assert.equal(apptCreate.json?.code, expectedCode);

        const orderCreate = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/pharmacy/orders`, {
          method: 'POST',
          token,
          body: {
            pharmacyStoreId: 'store-1',
            patientId: PATIENT_A_ID,
            items: [],
          },
        });
        assert.equal(orderCreate.status, 403, `Expected 403 for ${expectedCode} on pharmacy orders POST`);
        assert.equal(orderCreate.json?.code, expectedCode);

        const navGraph = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/navigation/graph`, {
          token,
        });
        assert.equal(navGraph.status, 403, `Expected 403 for ${expectedCode} on navigation graph GET`);
        assert.equal(navGraph.json?.code, expectedCode);

        const promoList = await reqJson(`/api/hospitals/${HOSP_A}/promotions`, { token });
        assert.equal(promoList.status, 403, `Expected 403 for ${expectedCode} on promotions GET`);
        assert.equal(promoList.json?.code, expectedCode);

        const rtScoped = await reqJson('/api/auth/realtime-token', {
          method: 'POST',
          token,
          body: { hospitalId: HOSP_A },
        });
        assert.equal(rtScoped.status, 403, `Expected 403 for ${expectedCode} on hospital-scoped realtime token`);
        assert.equal(rtScoped.json?.code, 'FORBIDDEN_REALTIME_SCOPE');
      }
    });

    await runTest('Area D: Patient approved at Hospital A passes Hospital A guard, denied Hospital B (403), cannot self-approve or access staff routes', async () => {
      // Approved at Hospital A -> passes auth guard (reaches DB layer -> 503 because unit test has no live DB, NOT 403)
      const hospAGraph = await reqJson(`/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/navigation/graph`, {
        token: 'token-patient-a-valid-1234567890',
      });
      assert.notEqual(hospAGraph.status, 403);

      // Approved at Hospital A MUST NOT grant access to Hospital B!
      const hospBAppts = await reqJson(`/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/appointments`, {
        token: 'token-patient-a-valid-1234567890',
      });
      assert.equal(hospBAppts.status, 403);
      assert.equal(hospBAppts.json?.code, 'FORBIDDEN_PATIENT_NOT_REGISTERED');

      const hospBRxUpload = await reqJson(
        `/api/hospitals/${HOSP_B}/branches/${BRANCH_B1}/pharmacy/prescriptions/upload`,
        {
          method: 'POST',
          token: 'token-patient-a-valid-1234567890',
          body: {
            patientId: PATIENT_A_ID,
            fileName: 'rx.pdf',
            mimeType: 'application/pdf',
            base64Data: Buffer.from('%PDF-1.4\n%Rx\n').toString('base64'),
          },
        }
      );
      assert.equal(hospBRxUpload.status, 403);
      assert.equal(hospBRxUpload.json?.code, 'FORBIDDEN_PATIENT_NOT_APPROVED');

      const hospBMedUpload = await reqJson('/api/medical-records/upload', {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: {
          hospitalId: HOSP_B,
          branchId: BRANCH_B1,
          patientId: PATIENT_A_ID,
          category: 'LAB_REPORT',
          title: 'Cross Hospital Upload',
          fileName: 'lab.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n%Lab\n').toString('base64'),
        },
      });
      assert.equal(hospBMedUpload.status, 403);
      assert.equal(hospBMedUpload.json?.code, 'FORBIDDEN_PATIENT_NOT_APPROVED');

      // Patient CANNOT self-approve their own or any hospital registration (403)
      const selfApprove = await reqJson(
        `/api/hospitals/${HOSP_A}/patient-registrations/${HOSP_A}/decision`,
        {
          method: 'POST',
          token: 'token-patient-a-valid-1234567890',
          body: { status: 'APPROVED' },
        }
      );
      assert.equal(selfApprove.status, 403);

      // Hospital A Admin CANNOT list or approve Hospital B patient registrations (403)
      const crossAdminList = await reqJson(`/api/hospitals/${HOSP_B}/patient-registrations`, {
        token: 'token-admin-hosp-a-valid-1234567890',
      });
      assert.equal(crossAdminList.status, 403);

      const crossAdminDecision = await reqJson(
        `/api/hospitals/${HOSP_B}/patient-registrations/${HOSP_B}/decision`,
        {
          method: 'POST',
          token: 'token-admin-hosp-a-valid-1234567890',
          body: { status: 'APPROVED' },
        }
      );
      assert.equal(crossAdminDecision.status, 403);

      // Patient approval at Hospital A NEVER grants staff membership privileges
      const staffAnalytics = await reqJson(`/api/hospitals/${HOSP_A}/analytics`, {
        token: 'token-patient-a-valid-1234567890',
      });
      assert.equal(staffAnalytics.status, 403);

      const staffBranchCreate = await reqJson(`/api/hospitals/${HOSP_A}/branches`, {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
        body: { name: 'Unauthorized Branch', code: 'UNAUTH' },
      });
      assert.equal(staffBranchCreate.status, 403);

      // /api/auth/me returns patientRegistrations separately from staff memberships
      const meRes = await reqJson('/api/auth/me', {
        token: 'token-patient-a-valid-1234567890',
      });
      assert.equal(meRes.status, 200);
      assert.deepEqual(meRes.json?.memberships, []);
      assert.ok(Array.isArray(meRes.json?.patientRegistrations));
      assert.equal((meRes.json?.patientRegistrations as unknown[]).length, 1);
    });

    await runTest('Area C & F: Independent branch membership management, Analytics CSV export & Storage floor-plan RBAC enforced', async () => {
      // The shared in-process app has issued >200 requests this minute; start this block with a fresh global window.
      setRateLimitStore(new MemoryRateLimitStore());
      // Cross-hospital admin cannot manage Hospital B branch memberships
      const crossBranchAssign = await reqJson(`/api/hospitals/${HOSP_B}/branch-memberships`, {
        method: 'POST',
        token: 'token-admin-hosp-a-valid-1234567890',
        body: { userUid: 'uid-doc-a1', branchId: BRANCH_B1, role: 'doctor' },
      });
      assert.equal(crossBranchAssign.status, 403);

      // Doctor cannot manage branch memberships in own hospital
      const docBranchAssign = await reqJson(`/api/hospitals/${HOSP_A}/branch-memberships`, {
        method: 'POST',
        token: 'token-doctor-a1-valid-1234567890',
        body: { userUid: 'uid-doc-a1', branchId: BRANCH_A2, role: 'doctor' },
      });
      assert.equal(docBranchAssign.status, 403);

      // Analytics CSV export denies cross-hospital admin and non-admin staff
      const crossExport = await reqJson(`/api/hospitals/${HOSP_B}/analytics/export`, {
        token: 'token-admin-hosp-a-valid-1234567890',
      });
      assert.equal(crossExport.status, 403);

      const pharmExport = await reqJson(`/api/hospitals/${HOSP_A}/analytics/export`, {
        token: 'token-pharmacist-a1-valid-1234567890',
      });
      assert.equal(pharmExport.status, 403);

      // Non-admin cannot upload indoor floor plan assets
      const docFloorPlan = await reqJson(
        `/api/hospitals/${HOSP_A}/branches/${BRANCH_A1}/navigation/floors`,
        {
          method: 'POST',
          token: 'token-doctor-a1-valid-1234567890',
          body: {
            floorNumber: 1,
            floorName: 'Ground Floor',
            floorPlanFileName: 'floor1.png',
            floorPlanMimeType: 'image/png',
            floorPlanBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64'),
          },
        }
      );
      assert.equal(docFloorPlan.status, 403);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // -------------------------------------------------------------------------
  // 3. LIVE STATE & DOMAIN ENGINE VERIFICATION
  // -------------------------------------------------------------------------
  await runTest('Live Mode State: createEmptyLiveState() contains zero demo records', () => {
    const live = createEmptyLiveState();
    assert.equal(live.hospitals.length, 0);
    assert.equal(live.patients.length, 0);
    assert.equal(live.doctors.length, 0);
    assert.equal(live.appointments.length, 0);
    assert.equal(live.queueEntries.length, 0);
    assert.equal(live.pharmacyInventory.length, 0);
    assert.equal(live.hospitalApplications.length, 0);
  });

  await runTest('Domain: Queue completion never auto-calls next patient (explicit Call -> Start -> Complete)', () => {
    const seed = createSeedData();
    const appt = seed.appointments.find((a) => a.status === 'confirmed');
    assert.ok(appt, 'Seed should contain a confirmed appointment for domain engine unit check');
    const doc = seed.doctors.find((d) => d.id === appt.doctorId)!;
    const docId = doc.id;

    const receptionSession = {
      role: 'receptionist' as const,
      userId: 'rec-test',
      name: 'Reception Desk',
      email: 'rec@test.org',
      hospitalId: doc.hospitalId,
      branchId: doc.branchId,
      loggedInAt: new Date().toISOString(),
      mode: 'firebase-auth' as const,
    };
    const doctorSession = {
      role: 'doctor' as const,
      userId: doc.id,
      name: doc.name,
      email: doc.email,
      hospitalId: doc.hospitalId,
      branchId: doc.branchId,
      loggedInAt: new Date().toISOString(),
      mode: 'firebase-auth' as const,
    };

    const checkedIn = engineCheckInAppointment(seed, receptionSession, appt.id);
    assert.equal(checkedIn.ok, true);

    let current = checkedIn.nextState;
    const activeEntry = current.queueEntries.find(
      (q) => q.doctorId === docId && q.status === 'in-consultation'
    );
    if (activeEntry) {
      const comp = engineCompleteConsultation(current, doctorSession, docId);
      assert.equal(comp.ok, true);
      current = comp.nextState;
      const autoCalled = current.queueEntries.find(
        (q) =>
          q.doctorId === docId &&
          (q.status === 'in-consultation' || q.extendedStatus === 'CALLED')
      );
      assert.equal(autoCalled, undefined, 'Completing consultation must NOT auto-call next patient');
    }

    const called = engineCallNextPatient(current, doctorSession, docId);
    assert.equal(called.ok, true);
    const started = engineStartConsultation(called.nextState, doctorSession, docId);
    assert.equal(started.ok, true);
    const completed = engineCompleteConsultation(started.nextState, doctorSession, docId);
    assert.equal(completed.ok, true);
  });

  await runTest('Domain: Pharmacy inventory adjustment strictly blocks negative stock', () => {
    const seed = createSeedData();
    const item = seed.pharmacyInventory[0];
    assert.ok(item);
    const store = seed.pharmacyStores.find((s) => s.id === item.pharmacyId)!;
    const res = engineAdjustPharmacyInventory(seed, {
      actor: {
        userId: `pharm-user-${store.branchId}`,
        name: store.pharmacistName,
        role: 'pharmacist',
        hospitalId: store.hospitalId,
        branchId: store.branchId,
      },
      inventoryItemId: item.id,
      quantityDelta: -(item.availableQuantity + 50),
      reason: 'Attempt over-deduction',
    });
    assert.equal(res.ok, false);
  });

  await runTest('Domain: Medical records authorization code is hashed and single-use', async () => {
    const seed = createSeedData();
    const doc = seed.doctors[0];
    const pat = seed.patients[0];

    const reqRes = engineRequestDocumentAccess(seed, {
      actor: {
        userId: doc.id,
        name: doc.name,
        role: 'doctor',
        hospitalId: doc.hospitalId,
        branchId: doc.branchId,
      },
      patientId: pat.id,
      requestedCategories: ['Laboratory Reports'],
      reason: 'Pre-consultation review',
    });
    assert.equal(reqRes.ok, true);
    assert.ok(reqRes.data);

    const approveRes = await engineApproveDocumentAccess(reqRes.state, {
      actor: {
        userId: pat.id,
        name: pat.name,
        role: 'patient',
        hospitalId: doc.hospitalId,
        branchId: doc.branchId,
      },
      requestId: reqRes.data.id,
      approvedCategories: ['Laboratory Reports'],
    });
    assert.equal(approveRes.ok, true);
    assert.ok(approveRes.data?.oneTimeAuthorizationCode);

    // Code must be stored hashed (never plaintext)
    const codeRecord = approveRes.state.documentAuthCodes[0];
    assert.notEqual(codeRecord.codeHash, approveRes.data.oneTimeAuthorizationCode);

    // First verification succeeds
    const verify1 = await engineVerifyAuthorizationCode(approveRes.state, {
      actor: {
        userId: doc.id,
        name: doc.name,
        role: 'doctor',
        hospitalId: doc.hospitalId,
        branchId: doc.branchId,
      },
      patientId: pat.id,
      rawCode: approveRes.data.oneTimeAuthorizationCode,
    });
    assert.equal(verify1.ok, true);

    // Reusing the exact same code fails (one-time use)
    const verify2 = await engineVerifyAuthorizationCode(verify1.state, {
      actor: {
        userId: doc.id,
        name: doc.name,
        role: 'doctor',
        hospitalId: doc.hospitalId,
        branchId: doc.branchId,
      },
      patientId: pat.id,
      rawCode: approveRes.data.oneTimeAuthorizationCode,
    });
    assert.equal(verify2.ok, false);
  });

  await runTest('Realtime Scoping: buildScopedRealtimeSubscriptions enforces strict patient/role isolation', () => {
    // Patient without patientId must subscribe to NOTHING
    assert.deepEqual(buildScopedRealtimeSubscriptions({ role: 'patient' }), []);

    // Patient with patientId gets ONLY patient_id=eq.<ownId> filters on clinical/private tables (plus public active promotions)
    const patSubs = buildScopedRealtimeSubscriptions({
      role: 'patient',
      patientId: PATIENT_A_ID,
      hospitalId: HOSP_A,
    });
    assert.ok(patSubs.length > 0);
    assert.ok(patSubs.some((s) => s.table === 'appointments' && s.filter === `patient_id=eq.${PATIENT_A_ID}`));
    assert.equal(
      patSubs
        .filter((s) => s.table !== 'hospital_promotions')
        .every((s) => s.filter === `patient_id=eq.${PATIENT_A_ID}`),
      true,
      'Every patient clinical subscription must filter strictly by own patient_id'
    );

    // Receptionist & Pharmacist NEVER subscribe to medical document consent tables
    const recSubs = buildScopedRealtimeSubscriptions({
      role: 'receptionist',
      hospitalId: HOSP_A,
      branchId: BRANCH_A1,
    });
    assert.equal(
      recSubs.some((s) => s.table === 'document_access_requests' || s.table === 'document_access_sessions'),
      false
    );
    assert.equal(recSubs.every((s) => s.filter === `branch_id=eq.${BRANCH_A1}`), true);

    const pharmSubs = buildScopedRealtimeSubscriptions({
      role: 'pharmacist',
      hospitalId: HOSP_A,
      branchId: BRANCH_A1,
    });
    assert.equal(
      pharmSubs.some((s) => s.table === 'document_access_requests' || s.table === 'document_access_sessions'),
      false
    );
    assert.equal(pharmSubs.every((s) => s.filter === `branch_id=eq.${BRANCH_A1}`), true);

    // Doctor subscribes strictly to own doctor_id
    const docSubs = buildScopedRealtimeSubscriptions({
      role: 'doctor',
      hospitalId: HOSP_A,
      branchId: BRANCH_A1,
      doctorId: DOCTOR_A1_ID,
    });
    assert.ok(docSubs.length > 0);
    assert.equal(docSubs.every((s) => s.filter === `doctor_id=eq.${DOCTOR_A1_ID}`), true);
  });

  await runTest('Workspace Mapper: Reconciles PostgreSQL rows into MediFlowState without clobbering unrelated slices', () => {
    const empty = createEmptyLiveState();
    const hydrated = applyWorkspaceTables(empty, {
      hospitals: [
        {
          id: HOSP_A,
          mediflow_reg_number: 'MFH-2026-100001',
          legal_name: 'Apollo Legal',
          display_name: 'Apollo Care',
          hospital_type: 'Multi-Specialty',
          address: '10 Health Rd',
          district: 'Hyderabad',
          official_phone: '+911234567890',
          official_email: 'info@apollo.test',
          onboarding_status: 'APPROVED',
          operational_active: true,
        },
      ],
      hospital_branches: [
        {
          id: BRANCH_A1,
          hospital_id: HOSP_A,
          branch_code: 'HYD-01',
          name: 'Jubilee Branch',
          address: '10 Health Rd',
          city: 'Hyderabad',
          phone: '+911234567890',
          active: true,
        },
      ],
      patients: [
        {
          id: PATIENT_A_ID,
          full_name: 'Aarav Sharma',
          phone: '+919999999999',
          email: 'aarav@test.org',
          active: true,
        },
      ],
    });

    assert.equal(hydrated.hospitals.length, 1);
    assert.equal(hydrated.hospitals[0].branches.length, 1);
    assert.equal(hydrated.patients.length, 1);

    // Partial reconcile of only notifications must preserve hospitals & patients
    const reconciled = applyWorkspaceTables(hydrated, {
      notifications: [
        {
          id: 'notif-pg-1',
          hospital_id: HOSP_A,
          branch_id: BRANCH_A1,
          patient_id: PATIENT_A_ID,
          recipient_role: 'patient',
          category: 'queue',
          notification_type: 'your-turn',
          title: 'Your Turn',
          message: 'Please enter Room 201',
          is_read: false,
          created_at: new Date().toISOString(),
        },
      ],
    });
    assert.equal(reconciled.hospitals.length, 1, 'Untouched hospitals slice must be preserved');
    assert.equal(reconciled.patients.length, 1, 'Untouched patients slice must be preserved');
    assert.equal(reconciled.notifications.length, 1);
    assert.equal(reconciled.notifications[0].id, 'notif-pg-1');
  });

  await runTest('Live Mode Context Audit: No live localStorage clinical persistence & no local role fallbacks', async () => {
    const ctxSource = await fs.readFile(path.resolve('src/context/MediFlowContext.tsx'), 'utf8');
    // Live mode must never trust local arrays inside resolveFirebaseProfileToSession
    const fnStart = ctxSource.indexOf('const resolveFirebaseProfileToSession');
    const fnEnd = ctxSource.indexOf('}, [', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'resolveFirebaseProfileToSession should exist');
    const fnBody = ctxSource.slice(fnStart, fnEnd);
    assert.doesNotMatch(fnBody, /state\.doctors\.find|state\.staff\.find|state\.patients\.find/);
    assert.doesNotMatch(fnBody, /role\s*===\s*'hospital_admin'.*state\.hospitals\[0\]/);
    // Must handle SUPABASE_TABLE_CHANGE by reconciling from PostgreSQL
    assert.match(ctxSource, /SUPABASE_TABLE_CHANGE/);
    assert.match(ctxSource, /reconcileWorkspaceTables/);
    // Must use UI_PREFS_KEY for non-sensitive UI preferences only
    assert.match(ctxSource, /UI_PREFS_KEY/);
  });

  await runTest('Module 3: Audit redaction strips passwords, OTPs, JWTs, secrets & raw base64 payloads', () => {
    const redacted = redactAuditDetails({
      password: 'SuperSecretPassword!',
      otp: '482910',
      rawCode: 'AUTH-9988',
      idToken: 'eyJhbGciOiJSUzI1NiJ9.payload.sig',
      nested: {
        authorization: 'Bearer eyJ12345',
        base64Data: 'data:application/pdf;base64,JVBERi0xLjQ=',
        safeField: 'Hospital A',
      },
    }) as Record<string, any>;

    assert.equal(redacted.password, '[REDACTED]');
    assert.equal(redacted.otp, '[REDACTED]');
    assert.equal(redacted.rawCode, '[REDACTED]');
    assert.equal(redacted.idToken, '[REDACTED]');
    assert.equal(redacted.nested.authorization, '[REDACTED]');
    assert.equal(redacted.nested.base64Data, '[REDACTED]');
    assert.equal(redacted.nested.safeField, 'Hospital A');
  });

  await runTest('Module 6: Indoor Navigation A*/Dijkstra routes across floors and avoids stairs in wheelchair mode', () => {
    const graph = createDemoIndoorGraph(HOSP_A, BRANCH_A1);
    const startId = `${BRANCH_A1}-entrance`;
    const orthoId = `${BRANCH_A1}-orthopedics`;
    const cardioId = `${BRANCH_A1}-cardiology`;

    // Standard route from Main Entrance -> Cardiology (Floor 2)
    const cardioRoute = computeIndoorRoute(graph, startId, cardioId, {
      wheelchairOnly: false,
      algorithm: 'A_STAR',
    });
    assert.equal(cardioRoute.reachable, true);
    assert.ok(cardioRoute.totalDistanceMeters > 0);
    assert.ok(cardioRoute.estimatedDurationSeconds > 0);
    assert.ok(cardioRoute.floorsTraversed.length >= 2);
    assert.ok(cardioRoute.steps.some((s) => /Cardiology/i.test(s.instruction)));

    // Wheelchair-only route from Main Entrance -> Orthopedics MUST avoid stairs and use elevators
    const wheelchairRoute = computeIndoorRoute(graph, startId, orthoId, {
      wheelchairOnly: true,
      algorithm: 'DIJKSTRA',
    });
    assert.equal(wheelchairRoute.reachable, true);
    assert.equal(wheelchairRoute.wheelchairAccessible, true);
    assert.equal(
      wheelchairRoute.nodes.some((n) => n.locationType === 'STAIRS'),
      false,
      'Wheelchair route must never traverse stairs'
    );
    assert.equal(
      wheelchairRoute.steps.some((s) => s.maneuver === 'ELEVATOR'),
      true,
      'Wheelchair multi-floor route must use elevator'
    );
  });

  await runTest('Firebase Multi-Platform: Web & Backend prioritize env vars over applet-config and zero literal API keys exist in source', async () => {
    const resolvedEnv = resolveFirebaseWebConfig({
      VITE_FIREBASE_API_KEY: 'test-env-web-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'medflow-ai-d2e10.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'medflow-ai-d2e10',
      VITE_FIREBASE_STORAGE_BUCKET: 'medflow-ai-d2e10.firebasestorage.app',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '74785167043',
      VITE_FIREBASE_APP_ID: '1:74785167043:web:d9b5645cb768414ebbf476',
      VITE_FIREBASE_MEASUREMENT_ID: 'G-84MR7B9XFV',
    });
    assert.equal(resolvedEnv.source, 'env');
    assert.equal(resolvedEnv.options.projectId, 'medflow-ai-d2e10');
    assert.equal(resolvedEnv.options.authDomain, 'medflow-ai-d2e10.firebaseapp.com');
    assert.equal(resolvedEnv.options.measurementId, 'G-84MR7B9XFV');

    const prevServerId = process.env.FIREBASE_PROJECT_ID;
    const prevViteId = process.env.VITE_FIREBASE_PROJECT_ID;
    try {
      process.env.FIREBASE_PROJECT_ID = 'medflow-ai-d2e10';
      assert.equal(getActiveFirebaseProjectId(), 'medflow-ai-d2e10');
      assert.equal(getFirebaseConfigSource(), 'env');

      delete process.env.FIREBASE_PROJECT_ID;
      process.env.VITE_FIREBASE_PROJECT_ID = 'medflow-ai-d2e10';
      assert.equal(getActiveFirebaseProjectId(), 'medflow-ai-d2e10');
      assert.equal(getFirebaseConfigSource(), 'env');
    } finally {
      if (prevServerId === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = prevServerId;
      if (prevViteId === undefined) delete process.env.VITE_FIREBASE_PROJECT_ID;
      else process.env.VITE_FIREBASE_PROJECT_ID = prevViteId;
    }

    // Verify no hardcoded Firebase API keys (`AIza...`) in TypeScript source files or .env.example
    const fbClientSrc = await fs.readFile(path.resolve('src/lib/firebaseClient.ts'), 'utf8');
    const envTsSrc = await fs.readFile(path.resolve('server/config/env.ts'), 'utf8');
    const envExampleSrc = await fs.readFile(path.resolve('.env.example'), 'utf8');
    assert.doesNotMatch(fbClientSrc, /AIza[0-9A-Za-z_-]{20,}/);
    assert.doesNotMatch(envTsSrc, /AIza[0-9A-Za-z_-]{20,}/);
    assert.doesNotMatch(envExampleSrc, /AIza[0-9A-Za-z_-]{20,}/);
    assert.match(envExampleSrc, /^VITE_FIREBASE_API_KEY=""$/m);
    assert.match(envExampleSrc, /^FIREBASE_PROJECT_ID=""$/m);
  });

  await runTest('Firebase Multi-Platform: Attached Android & iOS config files share medflow-ai-d2e10 project and sender ID', async () => {
    // google-services.json is intentionally untracked (keep it out of Git; supply it at mobile build time).
    const androidJsonRaw = await fs
      .readFile(path.resolve('mobile-config/google-services.json'), 'utf8')
      .catch(() => null);
    if (androidJsonRaw === null) {
      const plist = await fs.readFile(path.resolve('mobile-config/GoogleService-Info.plist'), 'utf8');
      assert.match(plist, /medflow-ai-d2e10/);
      return;
    }
    const androidJson = JSON.parse(androidJsonRaw) as {
      project_info: { project_id: string; project_number: string };
      client: Array<{
        client_info: { android_client_info: { package_name: string } };
        oauth_client?: Array<{ client_id: string; client_type: number }>;
        services?: {
          appinvite_service?: {
            other_platform_oauth_client?: Array<{ client_id: string; client_type: number }>;
          };
        };
      }>;
    };
    const iosPlist = await fs.readFile(
      path.resolve('mobile-config/GoogleService-Info.plist'),
      'utf8'
    );

    assert.equal(androidJson.project_info.project_id, 'medflow-ai-d2e10');
    assert.equal(androidJson.project_info.project_number, '74785167043');
    assert.equal(androidJson.client[0]?.client_info.android_client_info.package_name, 'com.Mediflow');
    // NOTE: oauth_client stays empty until the Android app's SHA-1/SHA-256 fingerprints are registered in
    // Firebase Console and google-services.json is re-downloaded (required for Google Sign-In on Android).
    // That is a console step, not a code defect, so it is documented in docs/OWNER_HANDBOOK.md rather than asserted here.
    assert.match(iosPlist, /<key>PROJECT_ID<\/key>\s*<string>medflow-ai-d2e10<\/string>/);
    assert.match(iosPlist, /<key>GCM_SENDER_ID<\/key>\s*<string>74785167043<\/string>/);
    assert.match(iosPlist, /<key>BUNDLE_ID<\/key>\s*<string>com\.mediflow<\/string>/);
    assert.match(iosPlist, /<key>CLIENT_ID<\/key>\s*<string>74785167043-[^<]+\.apps\.googleusercontent\.com<\/string>/);
    assert.match(iosPlist, /<key>REVERSED_CLIENT_ID<\/key>\s*<string>com\.googleusercontent\.apps\.74785167043-[^<]+<\/string>/);

    const publicAssets = await fs.readdir(path.resolve('public/assets/aistudio')).catch(() => []);
    assert.equal(
      publicAssets.some((name) => name.endsWith('.plist') || name.startsWith('google-services')),
      false,
      'Mobile Firebase config files must live under mobile-config/, never public/'
    );
  });

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passed} passed, ${failed} failed (total ${results.length})\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
