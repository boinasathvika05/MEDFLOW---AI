import assert from 'node:assert/strict';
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
const BRANCH_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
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
    memberships: [],
    authSource: 'firebase-id-token',
  },
  'token-admin-hosp-a-valid-1234567890': {
    uid: 'uid-admin-a',
    email: 'admin-a@hosp-a.org',
    emailVerified: true,
    fullName: 'Hospital A Admin',
    platformRole: 'hospital_admin',
    active: true,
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
  },
  'token-admin-revoked-valid-1234567890': {
    uid: 'uid-admin-revoked',
    email: 'revoked@hosp-a.org',
    emailVerified: true,
    fullName: 'Revoked Admin',
    platformRole: 'hospital_admin',
    active: true,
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
  },
  'token-admin-suspended-valid-1234567890': {
    uid: 'uid-admin-suspended',
    email: 'admin@suspended-hosp.org',
    emailVerified: true,
    fullName: 'Suspended Hospital Admin',
    platformRole: 'hospital_admin',
    active: true,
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
  },
  'token-receptionist-a1-valid-1234567890': {
    uid: 'uid-rec-a1',
    email: 'rec-a1@hosp-a.org',
    emailVerified: true,
    fullName: 'Branch A1 Receptionist',
    platformRole: 'receptionist',
    active: true,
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
  },
  'token-pharmacist-a1-valid-1234567890': {
    uid: 'uid-pharm-a1',
    email: 'pharm-a1@hosp-a.org',
    emailVerified: true,
    fullName: 'Branch A1 Pharmacist',
    platformRole: 'pharmacist',
    active: true,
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
    authSource: 'firebase-id-token',
  },
};

async function main() {
  console.log('\n=== MediFlow AI — Security, Migration, API & Domain Verification ===\n');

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
    assert.match(sql004, /supabase_realtime/i);
    assert.doesNotMatch(sql004, /drop table|truncate\s+table/i);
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
      assert.equal(res.json?.authenticationConfigured, true);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('strict-transport-security'));
      assert.ok(res.headers.get('x-request-id'));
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

    await runTest('Storage Security: Rejects spoofed PDF magic bytes (400) & validates HMAC signed URLs', async () => {
      const spoofed = await reqJson('/api/platform/documents/upload', {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
        body: {
          applicationId: 'app-test-01',
          fileName: 'evil.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('<script>alert(1)</script>').toString('base64'),
        },
      });
      assert.equal(spoofed.status, 400);

      const validPdf = await reqJson('/api/platform/documents/upload', {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
        body: {
          applicationId: 'app-test-01',
          fileName: 'licence.pdf',
          mimeType: 'application/pdf',
          base64Data: Buffer.from('%PDF-1.4\n%MediFlow Test\n').toString('base64'),
        },
      });
      assert.equal(validPdf.status, 201);
      const docId = String(validPdf.json?.docId || '');
      assert.ok(docId);

      // Patient cannot obtain signed URL for hospital verification docs
      const deniedSign = await reqJson(`/api/platform/documents/${docId}/signed-url`, {
        method: 'POST',
        token: 'token-patient-a-valid-1234567890',
      });
      assert.equal(deniedSign.status, 403);

      // Super Admin obtains short-lived signed URL
      const signed = await reqJson(`/api/platform/documents/${docId}/signed-url`, {
        method: 'POST',
        token: 'token-super-admin-valid-1234567890',
      });
      assert.equal(signed.status, 200);
      const signedUrl = String(signed.json?.signedUrl || '');
      assert.ok(signedUrl.startsWith('/api/platform/documents/stream/'));

      // Tampered URL is rejected (403)
      const tampered = await reqJson(`${signedUrl}tampered`);
      assert.equal(tampered.status, 403);

      // Valid signed URL streams with no-store & nosniff headers
      const okStream = await reqJson(signedUrl);
      assert.equal(okStream.status, 200);
      assert.equal(okStream.headers.get('cache-control'), 'no-store, private');
      assert.equal(okStream.headers.get('x-content-type-options'), 'nosniff');
    });

    await runTest('Concurrency: 15 parallel hospital ID generations produce 15 unique MFH IDs & UUIDs', async () => {
      const batch = await Promise.all(
        Array.from({ length: 15 }, () =>
          reqJson('/api/platform/hospitals/generate-id', {
            method: 'POST',
            token: 'token-super-admin-valid-1234567890',
            body: {},
          })
        )
      );
      const mfhSet = new Set<string>();
      const uuidSet = new Set<string>();
      for (const r of batch) {
        assert.equal(r.status, 200);
        mfhSet.add(String(r.json?.mediflowRegNumber));
        uuidSet.add(String(r.json?.hospitalUuid));
      }
      assert.equal(mfhSet.size, 15);
      assert.equal(uuidSet.size, 15);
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
