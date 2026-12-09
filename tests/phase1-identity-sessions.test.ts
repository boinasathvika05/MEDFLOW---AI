/**
 * Phase 1: Identity & Sessions Security Attack Suite
 *
 * Every test simulates a realistic attack against Waitless Turn's identity,
 * session, MFA, brute-force, storage, and Super Admin controls and verifies
 * that the attack FAILS cleanly.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../server';
import type { AuthenticatedUser, DecodedFirebaseToken } from '../server/middleware/auth';
import {
  evaluateAuthAttempt,
  GENERIC_AUTH_ERROR,
  recordAuthFailure,
  resetBruteForceState,
  setAppCheckVerifierForTest,
} from '../server/services/authBruteForceService';
import {
  isIpAllowedForSuperAdmin,
  PATIENT_ABSOLUTE_LIFETIME_SEC,
  PATIENT_IDLE_TIMEOUT_MS,
  resetSessionSecurityState,
  revokeUserSessions,
  setFirebaseRevokeOverrideForTest,
  setSessionLastActivityForTest,
  STAFF_ABSOLUTE_LIFETIME_SEC,
  STAFF_IDLE_TIMEOUT_MS,
} from '../server/services/sessionSecurityService';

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

const HOSP_A = '11111111-1111-4111-8111-111111111111';
const BRANCH_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const REQ_ID = '22222222-2222-4222-8222-222222222222';
const PATIENT_ID = '33333333-3333-4333-8333-333333333333';
const SUPER_ADMIN_EMAIL = 'owner.security@mediflow.test';

interface MockTokenEntry {
  decoded: DecodedFirebaseToken;
  user: AuthenticatedUser;
  revokedError?: boolean;
}

function makeFreshAuthTime(offsetSec = -30): number {
  return Math.floor(Date.now() / 1000) + offsetSec;
}

function buildTokenFixture(): Record<string, MockTokenEntry> {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + 3600;

  return {
    'tok-revoked-firebase-1234567890': {
      revokedError: true,
      decoded: { uid: 'uid-revoked-fb', email: 'revoked@hosp-a.test', email_verified: true, exp },
      user: {
        uid: 'uid-revoked-fb',
        email: 'revoked@hosp-a.test',
        emailVerified: true,
        fullName: 'Revoked Token User',
        platformRole: 'patient',
        active: true,
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-unverified-email-1234567890': {
      decoded: {
        uid: 'uid-unverified-email',
        email: 'unverified@example.test',
        email_verified: false,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-unverified-email',
        email: 'unverified@example.test',
        emailVerified: false,
        fullName: 'Unverified Email User',
        platformRole: 'patient',
        active: true,
        memberships: [],
        patientId: PATIENT_ID,
        authSource: 'firebase-id-token',
      },
    },
    'tok-phone-only-patient-1234567890': {
      decoded: {
        uid: 'uid-phone-only',
        phone_number: '+919876543210',
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'phone' },
      },
      user: {
        uid: 'uid-phone-only',
        email: 'uid-phone-only@phone.mediflow.local',
        emailVerified: false,
        fullName: 'Phone OTP Patient',
        phone: '+919876543210',
        platformRole: 'patient',
        active: true,
        memberships: [],
        patientId: PATIENT_ID,
        signInProvider: 'phone',
        authSource: 'firebase-id-token',
      },
    },
    'tok-patient-no-mfa-fresh-1234567890': {
      decoded: {
        uid: 'uid-patient-fresh',
        email: 'patient.fresh@example.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-30),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-patient-fresh',
        email: 'patient.fresh@example.test',
        emailVerified: true,
        fullName: 'Patient Fresh',
        platformRole: 'patient',
        active: true,
        memberships: [],
        patientId: PATIENT_ID,
        authTimeSec: makeFreshAuthTime(-30),
        authSource: 'firebase-id-token',
      },
    },
    'tok-patient-stale-reauth-1234567890': {
      decoded: {
        uid: 'uid-patient-stale',
        email: 'patient.stale@example.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-600), // 10 min ago (> 5 min reauth limit)
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-patient-stale',
        email: 'patient.stale@example.test',
        emailVerified: true,
        fullName: 'Patient Stale Reauth',
        platformRole: 'patient',
        active: true,
        memberships: [],
        patientId: PATIENT_ID,
        authTimeSec: makeFreshAuthTime(-600),
        authSource: 'firebase-id-token',
      },
    },
    'tok-patient-absolute-expired-1234567890': {
      decoded: {
        uid: 'uid-patient-abs-exp',
        email: 'patient.absexp@example.test',
        email_verified: true,
        exp,
        auth_time: nowSec - PATIENT_ABSOLUTE_LIFETIME_SEC - 300,
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-patient-abs-exp',
        email: 'patient.absexp@example.test',
        emailVerified: true,
        fullName: 'Patient Absolute Expired',
        platformRole: 'patient',
        active: true,
        memberships: [],
        patientId: PATIENT_ID,
        authTimeSec: nowSec - PATIENT_ABSOLUTE_LIFETIME_SEC - 300,
        authSource: 'firebase-id-token',
      },
    },
    'tok-admin-no-mfa-1234567890': {
      decoded: {
        uid: 'uid-admin-no-mfa',
        email: 'admin.nomfa@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-admin-no-mfa',
        email: 'admin.nomfa@hosp-a.test',
        emailVerified: true,
        fullName: 'Admin Without MFA',
        platformRole: 'hospital_admin',
        active: true,
        mfaVerified: false,
        memberships: [
          {
            id: 'm-1',
            hospitalId: HOSP_A,
            branchId: BRANCH_A1,
            role: 'hospital_admin',
            active: true,
            membershipStatus: 'APPROVED',
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      },
    },
    'tok-doctor-no-mfa-1234567890': {
      decoded: {
        uid: 'uid-doctor-no-mfa',
        email: 'doctor.nomfa@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-doctor-no-mfa',
        email: 'doctor.nomfa@hosp-a.test',
        emailVerified: true,
        fullName: 'Doctor Without MFA',
        platformRole: 'doctor',
        active: true,
        mfaVerified: false,
        memberships: [
          {
            id: 'm-2',
            hospitalId: HOSP_A,
            branchId: BRANCH_A1,
            role: 'doctor',
            active: true,
            membershipStatus: 'APPROVED',
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      },
    },
    'tok-pharmacist-no-mfa-1234567890': {
      decoded: {
        uid: 'uid-pharm-no-mfa',
        email: 'pharm.nomfa@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-pharm-no-mfa',
        email: 'pharm.nomfa@hosp-a.test',
        emailVerified: true,
        fullName: 'Pharmacist Without MFA',
        platformRole: 'pharmacist',
        active: true,
        mfaVerified: false,
        memberships: [
          {
            id: 'm-3',
            hospitalId: HOSP_A,
            branchId: BRANCH_A1,
            role: 'pharmacist',
            active: true,
            membershipStatus: 'APPROVED',
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      },
    },
    'tok-receptionist-no-mfa-1234567890': {
      decoded: {
        uid: 'uid-rec-no-mfa',
        email: 'rec.nomfa@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-rec-no-mfa',
        email: 'rec.nomfa@hosp-a.test',
        emailVerified: true,
        fullName: 'Receptionist Without MFA',
        platformRole: 'receptionist',
        active: true,
        mfaVerified: false,
        memberships: [
          {
            id: 'm-4',
            hospitalId: HOSP_A,
            branchId: BRANCH_A1,
            role: 'receptionist',
            active: true,
            membershipStatus: 'APPROVED',
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      },
    },
    'tok-super-admin-no-mfa-1234567890': {
      decoded: {
        uid: 'uid-sa-no-mfa',
        email: SUPER_ADMIN_EMAIL,
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password' },
      },
      user: {
        uid: 'uid-sa-no-mfa',
        email: SUPER_ADMIN_EMAIL,
        emailVerified: true,
        fullName: 'Super Admin Without MFA',
        platformRole: 'platform_super_admin',
        active: true,
        mfaVerified: false,
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-admin-mfa-fresh-1234567890': {
      decoded: {
        uid: 'uid-admin-mfa-fresh',
        email: 'admin.mfa@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-admin-mfa-fresh',
        email: 'admin.mfa@hosp-a.test',
        emailVerified: true,
        fullName: 'Admin With MFA',
        platformRole: 'hospital_admin',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: makeFreshAuthTime(-20),
        memberships: [
          {
            id: 'm-5',
            hospitalId: HOSP_A,
            branchId: BRANCH_A1,
            role: 'hospital_admin',
            active: true,
            membershipStatus: 'APPROVED',
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      },
    },
    'tok-admin-mfa-stale-reauth-1234567890': {
      decoded: {
        uid: 'uid-admin-mfa-stale',
        email: 'admin.stale@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-600),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-admin-mfa-stale',
        email: 'admin.stale@hosp-a.test',
        emailVerified: true,
        fullName: 'Admin Stale Reauth',
        platformRole: 'hospital_admin',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: makeFreshAuthTime(-600),
        memberships: [
          {
            id: 'm-6',
            hospitalId: HOSP_A,
            branchId: BRANCH_A1,
            role: 'hospital_admin',
            active: true,
            membershipStatus: 'APPROVED',
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      },
    },
    'tok-staff-absolute-expired-1234567890': {
      decoded: {
        uid: 'uid-staff-abs-exp',
        email: 'doctor.absexp@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: nowSec - STAFF_ABSOLUTE_LIFETIME_SEC - 300,
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-staff-abs-exp',
        email: 'doctor.absexp@hosp-a.test',
        emailVerified: true,
        fullName: 'Staff Absolute Expired',
        platformRole: 'doctor',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: nowSec - STAFF_ABSOLUTE_LIFETIME_SEC - 300,
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-super-admin-totp-fresh-1234567890': {
      decoded: {
        uid: 'uid-sa-totp',
        email: SUPER_ADMIN_EMAIL,
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-sa-totp',
        email: SUPER_ADMIN_EMAIL,
        emailVerified: true,
        fullName: 'Platform Owner TOTP',
        platformRole: 'platform_super_admin',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: makeFreshAuthTime(-20),
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-super-admin-totp-stale-1234567890': {
      decoded: {
        uid: 'uid-sa-totp-stale',
        email: SUPER_ADMIN_EMAIL,
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-600),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-sa-totp-stale',
        email: SUPER_ADMIN_EMAIL,
        emailVerified: true,
        fullName: 'Platform Owner Stale',
        platformRole: 'platform_super_admin',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: makeFreshAuthTime(-600),
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-super-admin-webauthn-fresh-1234567890': {
      decoded: {
        uid: 'uid-sa-webauthn',
        email: SUPER_ADMIN_EMAIL,
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-20),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'webauthn' },
      },
      user: {
        uid: 'uid-sa-webauthn',
        email: SUPER_ADMIN_EMAIL,
        emailVerified: true,
        fullName: 'Platform Owner Hardware Key',
        platformRole: 'platform_super_admin',
        active: true,
        mfaVerified: true,
        mfaFactor: 'webauthn',
        authTimeSec: makeFreshAuthTime(-20),
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-relogin-target-old-1234567890': {
      decoded: {
        uid: 'uid-relogin-target',
        email: 'target.staff@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(-120),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-relogin-target',
        email: 'target.staff@hosp-a.test',
        emailVerified: true,
        fullName: 'Target Staff Old Token',
        platformRole: 'doctor',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: makeFreshAuthTime(-120),
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
    'tok-relogin-target-new-1234567890': {
      decoded: {
        uid: 'uid-relogin-target',
        email: 'target.staff@hosp-a.test',
        email_verified: true,
        exp,
        auth_time: makeFreshAuthTime(+10),
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      },
      user: {
        uid: 'uid-relogin-target',
        email: 'target.staff@hosp-a.test',
        emailVerified: true,
        fullName: 'Target Staff Fresh Re-Login Token',
        platformRole: 'doctor',
        active: true,
        mfaVerified: true,
        mfaFactor: 'totp',
        authTimeSec: makeFreshAuthTime(+10),
        memberships: [],
        authSource: 'firebase-id-token',
      },
    },
  };
}

async function main() {
  console.log('\n=== Phase 1: Identity & Sessions Hardening — Attack Suite ===\n');

  const originalOwnerEnv = process.env.PLATFORM_SUPER_ADMIN_EMAIL;
  const originalIpsEnv = process.env.SUPER_ADMIN_ALLOWED_IPS;
  const originalHwKeyEnv = process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;

  process.env.PLATFORM_SUPER_ADMIN_EMAIL = SUPER_ADMIN_EMAIL;
  delete process.env.SUPER_ADMIN_ALLOWED_IPS;
  delete process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;

  const tokens = buildTokenFixture();
  const observedCheckRevokedArgs: boolean[] = [];

  const app = createApp({
    verifyToken: async (idToken: string, checkRevoked?: boolean): Promise<DecodedFirebaseToken> => {
      observedCheckRevokedArgs.push(Boolean(checkRevoked));
      const entry = tokens[idToken];
      if (!entry) {
        throw new Error('Invalid Firebase ID token');
      }
      if (entry.revokedError) {
        const err = new Error('Firebase ID token has been revoked.');
        (err as { code?: string }).code = 'auth/id-token-revoked';
        throw err;
      }
      return entry.decoded;
    },
    resolveProfile: async (decoded: DecodedFirebaseToken): Promise<AuthenticatedUser | null> => {
      const match = Object.values(tokens).find(
        (entry) =>
          entry.decoded.uid === decoded.uid &&
          entry.decoded.auth_time === decoded.auth_time
      );
      return match?.user ?? null;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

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

  try {
    // -----------------------------------------------------------------------
    // 1. Token revocation check (checkRevoked=true) & unverified emails
    // -----------------------------------------------------------------------
    await runTest('Attack 1a: Revoked Firebase ID token rejected (401 AUTH_TOKEN_REVOKED) with checkRevoked=true enforced', async () => {
      observedCheckRevokedArgs.length = 0;
      const res = await reqJson('/api/auth/me', { token: 'tok-revoked-firebase-1234567890' });
      assert.equal(res.status, 401);
      assert.equal(res.json?.code, 'AUTH_TOKEN_REVOKED');
      assert.equal(observedCheckRevokedArgs.length, 1);
      assert.equal(observedCheckRevokedArgs[0], true, 'verifyToken MUST be called with checkRevoked=true');
    });

    await runTest('Attack 1b: Unverified email account rejected (403 EMAIL_NOT_VERIFIED) while phone-only OTP patient allowed', async () => {
      const blocked = await reqJson('/api/auth/me', { token: 'tok-unverified-email-1234567890' });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json?.code, 'EMAIL_NOT_VERIFIED');

      const phoneOk = await reqJson('/api/auth/me', { token: 'tok-phone-only-patient-1234567890' });
      assert.equal(phoneOk.status, 200);
      assert.equal(phoneOk.json?.platformRole, 'patient');
    });

    await runTest('Attack 1c: Role/membership change forces re-login by revoking Firebase refresh tokens and blocking prior tokens immediately', async () => {
      resetSessionSecurityState();
      const revokedUids: string[] = [];
      setFirebaseRevokeOverrideForTest(async (uid) => {
        revokedUids.push(uid);
      });

      // Before membership change: token works
      const before = await reqJson('/api/auth/contexts', { token: 'tok-relogin-target-old-1234567890' });
      assert.equal(before.status, 200);

      // Simulate membership/role change calling revokeUserSessions
      const revResult = await revokeUserSessions({
        targetUid: 'uid-relogin-target',
        actorUid: 'uid-admin-mfa-fresh',
        actorEmail: 'admin.mfa@hosp-a.test',
        actorRole: 'hospital_admin',
        reason: 'HOSPITAL_MEMBERSHIP_REVOKED',
      });
      assert.equal(revResult.firebaseTokensRevoked, true);
      assert.deepEqual(revokedUids, ['uid-relogin-target']);

      // Replay of old token MUST fail immediately
      const replay = await reqJson('/api/auth/contexts', { token: 'tok-relogin-target-old-1234567890' });
      assert.equal(replay.status, 401);
      assert.equal(replay.json?.code, 'AUTH_SESSION_REVOKED');

      // Re-authenticated token (newer auth_time) succeeds
      const fresh = await reqJson('/api/auth/contexts', { token: 'tok-relogin-target-new-1234567890' });
      assert.equal(fresh.status, 200);
      resetSessionSecurityState();
    });

    // -----------------------------------------------------------------------
    // 2. Mandatory MFA for staff & Super Admin; patient optional + sensitive re-auth
    // -----------------------------------------------------------------------
    await runTest('Attack 2a: All staff roles & Super Admin WITHOUT MFA are blocked (403 MFA_REQUIRED) on operational routes', async () => {
      resetSessionSecurityState();
      const staffWithoutMfa = [
        { role: 'hospital_admin', token: 'tok-admin-no-mfa-1234567890', path: '/api/auth/contexts' },
        { role: 'doctor', token: 'tok-doctor-no-mfa-1234567890', path: '/api/auth/contexts' },
        { role: 'pharmacist', token: 'tok-pharmacist-no-mfa-1234567890', path: '/api/auth/contexts' },
        { role: 'receptionist', token: 'tok-receptionist-no-mfa-1234567890', path: '/api/auth/contexts' },
        { role: 'platform_super_admin', token: 'tok-super-admin-no-mfa-1234567890', path: '/api/platform/hospitals' },
      ];

      for (const item of staffWithoutMfa) {
        const res = await reqJson(item.path, { token: item.token });
        assert.equal(res.status, 403, `${item.role} without MFA must be rejected with 403`);
        assert.equal(res.json?.code, 'MFA_REQUIRED', `${item.role} must return MFA_REQUIRED`);
      }

      // Staff with MFA passes operational route
      const withMfa = await reqJson('/api/auth/contexts', { token: 'tok-admin-mfa-fresh-1234567890' });
      assert.equal(withMfa.status, 200);
    });

    await runTest('Attack 2b: Patient without MFA allowed on normal routes (mfaRecommended=true), but blocked on sensitive approval without recent re-auth', async () => {
      resetSessionSecurityState();
      const me = await reqJson('/api/auth/me', { token: 'tok-patient-no-mfa-fresh-1234567890' });
      assert.equal(me.status, 200);
      assert.equal(me.json?.mfaRequired, false);
      assert.equal(me.json?.mfaRecommended, true);
      assert.equal(me.json?.idleTimeoutMinutes, 30);
      assert.equal(me.json?.absoluteSessionMaxHours, 12);

      const staleApprove = await reqJson(`/api/medical-records/requests/${REQ_ID}/approve`, {
        method: 'POST',
        token: 'tok-patient-stale-reauth-1234567890',
        body: { approvedCategories: ['Lab Reports'] },
      });
      assert.equal(staleApprove.status, 403);
      assert.equal(staleApprove.json?.code, 'REAUTH_REQUIRED');
    });

    // -----------------------------------------------------------------------
    // 3. Brute-force defence: progressive lockout (account + IP), generic errors, CAPTCHA/App Check
    // -----------------------------------------------------------------------
    await runTest('Attack 3a: Generic errors prevent account enumeration; 3 failures require verified App Check / CAPTCHA; 5 failures trigger lockout', async () => {
      resetBruteForceState();
      const victimEmail = 'doctor.victim@hosp-a.test';
      const nonexistentEmail = 'does-not-exist-999@nowhere.test';

      // Compare error messages for existing vs non-existent accounts (must be identical)
      const f1 = await reqJson('/api/auth/login-failure', {
        method: 'POST',
        body: { email: victimEmail, channel: 'email-login' },
      });
      const fOther = await reqJson('/api/auth/login-failure', {
        method: 'POST',
        body: { email: nonexistentEmail, channel: 'email-login' },
      });
      assert.equal(f1.json?.error, GENERIC_AUTH_ERROR);
      assert.equal(fOther.json?.error, GENERIC_AUTH_ERROR);
      assert.equal(f1.json?.error, fOther.json?.error);

      // Reset and run 3 clean failures on victimEmail
      resetBruteForceState();
      for (let i = 0; i < 3; i++) {
        const failRes = await reqJson('/api/auth/login-failure', {
          method: 'POST',
          body: { email: victimEmail, channel: 'email-login' },
        });
        assert.equal(failRes.status, 200);
        assert.equal(failRes.json?.error, GENERIC_AUTH_ERROR);
      }

      // After 3 failures: preflight WITHOUT App Check token MUST be blocked (403 AUTH_CAPTCHA_REQUIRED)
      const noCaptcha = await reqJson('/api/auth/login-preflight', {
        method: 'POST',
        body: { email: victimEmail, channel: 'email-login' },
      });
      assert.equal(noCaptcha.status, 403);
      assert.equal(noCaptcha.json?.code, 'AUTH_CAPTCHA_REQUIRED');
      assert.equal(noCaptcha.json?.captchaRequired, true);

      // OTP preflight also demands CAPTCHA/App Check
      const otpNoCaptcha = await reqJson('/api/auth/otp-preflight', {
        method: 'POST',
        body: { email: victimEmail, channel: 'phone-otp' },
      });
      assert.equal(otpNoCaptcha.status, 403);
      assert.equal(otpNoCaptcha.json?.code, 'AUTH_CAPTCHA_REQUIRED');

      // Forged App Check token MUST fail
      setAppCheckVerifierForTest(async (tok) => tok === 'valid-appcheck-attestation');
      const badCaptcha = await reqJson('/api/auth/login-preflight', {
        method: 'POST',
        headers: { 'X-Firebase-AppCheck': 'forged-token' },
        body: { email: victimEmail, channel: 'email-login' },
      });
      assert.equal(badCaptcha.status, 403);
      assert.equal(badCaptcha.json?.code, 'AUTH_CAPTCHA_REQUIRED');

      // Verified App Check token allows retry before lockout threshold
      const validCaptcha = await reqJson('/api/auth/login-preflight', {
        method: 'POST',
        headers: { 'X-Firebase-AppCheck': 'valid-appcheck-attestation' },
        body: { email: victimEmail, channel: 'email-login' },
      });
      assert.equal(validCaptcha.status, 200);
      assert.equal(validCaptcha.json?.allowed, true);

      // 4th and 5th failures trigger progressive lockout (429 + Retry-After)
      await reqJson('/api/auth/login-failure', {
        method: 'POST',
        body: { email: victimEmail, channel: 'email-login' },
      });
      const fifth = await reqJson('/api/auth/login-failure', {
        method: 'POST',
        body: { email: victimEmail, channel: 'email-login' },
      });
      assert.equal(fifth.status, 429);
      assert.equal(fifth.json?.code, 'AUTH_LOCKED_OUT');
      assert.ok(Number(fifth.headers.get('retry-after')) >= 60);

      // Locked out even WITH valid App Check token
      const lockedPreflight = await reqJson('/api/auth/login-preflight', {
        method: 'POST',
        headers: { 'X-Firebase-AppCheck': 'valid-appcheck-attestation' },
        body: { email: victimEmail, channel: 'email-login' },
      });
      assert.equal(lockedPreflight.status, 429);
      assert.equal(lockedPreflight.json?.code, 'AUTH_LOCKED_OUT');
      resetBruteForceState();
    });

    await runTest('Attack 3b: Lockout is enforced independently BOTH per-account (across rotating IPs) AND per-IP (across password-sprayed accounts)', async () => {
      resetBruteForceState();
      const now = Date.now();
      for (let i = 0; i < 5; i++) {
        recordAuthFailure({ accountIdentifier: 'target@hosp-a.test', ip: '198.51.100.10', nowMs: now });
      }

      // Attacker rotates to a fresh IP targeting same account -> MUST still be locked out
      const rotatingIpAttempt = await evaluateAuthAttempt({
        accountIdentifier: 'target@hosp-a.test',
        ip: '203.0.113.77',
        nowMs: now + 1000,
      });
      assert.equal(rotatingIpAttempt.allowed, false);
      assert.equal(rotatingIpAttempt.status, 429);
      assert.equal(rotatingIpAttempt.code, 'AUTH_LOCKED_OUT');

      // Attacker sprays a different account from the locked-out IP -> MUST still be locked out
      const sprayingAccountAttempt = await evaluateAuthAttempt({
        accountIdentifier: 'different.user@hosp-a.test',
        ip: '198.51.100.10',
        nowMs: now + 1000,
      });
      assert.equal(sprayingAccountAttempt.allowed, false);
      assert.equal(sprayingAccountAttempt.status, 429);
      assert.equal(sprayingAccountAttempt.code, 'AUTH_LOCKED_OUT');
      resetBruteForceState();
    });

    // -----------------------------------------------------------------------
    // 4. Session safety: idle timeout, absolute lifetime, logout-everywhere, re-auth, new device alert
    // -----------------------------------------------------------------------
    await runTest('Attack 4a: Idle timeout enforced (15m staff, 30m patient) and absolute session lifetime enforced (8h staff, 12h patient)', async () => {
      resetSessionSecurityState();

      // Seed staff session activity, then simulate 16 minutes idle
      const staffOk = await reqJson('/api/auth/contexts', { token: 'tok-admin-mfa-fresh-1234567890' });
      assert.equal(staffOk.status, 200);
      setSessionLastActivityForTest(
        'uid-admin-mfa-fresh',
        tokens['tok-admin-mfa-fresh-1234567890'].user.authTimeSec,
        Date.now() - STAFF_IDLE_TIMEOUT_MS - 60_000
      );
      const staffIdle = await reqJson('/api/auth/contexts', { token: 'tok-admin-mfa-fresh-1234567890' });
      assert.equal(staffIdle.status, 401);
      assert.equal(staffIdle.json?.code, 'AUTH_SESSION_IDLE_EXPIRED');

      // Patient idle 20m -> allowed; idle 31m -> rejected
      const patOk = await reqJson('/api/auth/me', { token: 'tok-patient-no-mfa-fresh-1234567890' });
      assert.equal(patOk.status, 200);
      setSessionLastActivityForTest(
        'uid-patient-fresh',
        tokens['tok-patient-no-mfa-fresh-1234567890'].user.authTimeSec,
        Date.now() - 20 * 60 * 1000
      );
      const patStillOk = await reqJson('/api/auth/me', { token: 'tok-patient-no-mfa-fresh-1234567890' });
      assert.equal(patStillOk.status, 200);

      setSessionLastActivityForTest(
        'uid-patient-fresh',
        tokens['tok-patient-no-mfa-fresh-1234567890'].user.authTimeSec,
        Date.now() - PATIENT_IDLE_TIMEOUT_MS - 60_000
      );
      const patIdle = await reqJson('/api/auth/me', { token: 'tok-patient-no-mfa-fresh-1234567890' });
      assert.equal(patIdle.status, 401);
      assert.equal(patIdle.json?.code, 'AUTH_SESSION_IDLE_EXPIRED');

      // Absolute session lifetime exceeded (>8h staff, >12h patient)
      const staffAbs = await reqJson('/api/auth/me', { token: 'tok-staff-absolute-expired-1234567890' });
      assert.equal(staffAbs.status, 401);
      assert.equal(staffAbs.json?.code, 'AUTH_SESSION_ABSOLUTE_EXPIRED');

      const patAbs = await reqJson('/api/auth/me', { token: 'tok-patient-absolute-expired-1234567890' });
      assert.equal(patAbs.status, 401);
      assert.equal(patAbs.json?.code, 'AUTH_SESSION_ABSOLUTE_EXPIRED');
      resetSessionSecurityState();
    });

    await runTest('Attack 4b: Logout-everywhere endpoint revokes Firebase refresh tokens and immediately invalidates active sessions', async () => {
      resetSessionSecurityState();
      const revokedUids: string[] = [];
      setFirebaseRevokeOverrideForTest(async (uid) => {
        revokedUids.push(uid);
      });

      const logoutAll = await reqJson('/api/auth/revoke-sessions', {
        method: 'POST',
        token: 'tok-admin-mfa-fresh-1234567890',
        body: { reason: 'LOST_LAPTOP' },
      });
      assert.equal(logoutAll.status, 200);
      assert.equal(logoutAll.json?.ok, true);
      assert.equal(logoutAll.json?.firebaseTokensRevoked, true);
      assert.deepEqual(revokedUids, ['uid-admin-mfa-fresh']);

      // Reusing the same token after logout-everywhere MUST fail
      const replay = await reqJson('/api/auth/contexts', { token: 'tok-admin-mfa-fresh-1234567890' });
      assert.equal(replay.status, 401);
      assert.equal(replay.json?.code, 'AUTH_SESSION_REVOKED');
      resetSessionSecurityState();
    });

    await runTest('Attack 4c: Re-auth required (403 REAUTH_REQUIRED) for sensitive membership & platform mutations when auth_time > 5m old', async () => {
      resetSessionSecurityState();

      // Hospital admin with stale auth_time tries to create membership
      const staleMembership = await reqJson(`/api/hospitals/${HOSP_A}/memberships`, {
        method: 'POST',
        token: 'tok-admin-mfa-stale-reauth-1234567890',
        body: { userUid: 'uid-target', role: 'doctor', branchId: BRANCH_A1 },
      });
      assert.equal(staleMembership.status, 403);
      assert.equal(staleMembership.json?.code, 'REAUTH_REQUIRED');

      // Super Admin with stale auth_time tries to suspend a hospital
      const staleHospitalStatus = await reqJson(`/api/platform/hospitals/${HOSP_A}/status`, {
        method: 'PATCH',
        token: 'tok-super-admin-totp-stale-1234567890',
        body: { action: 'SUSPEND', reason: 'audit' },
      });
      assert.equal(staleHospitalStatus.status, 403);
      assert.equal(staleHospitalStatus.json?.code, 'REAUTH_REQUIRED');

      // Super Admin with stale auth_time tries to revoke ANOTHER user's sessions
      const staleAdminRevoke = await reqJson('/api/auth/revoke-sessions', {
        method: 'POST',
        token: 'tok-super-admin-totp-stale-1234567890',
        body: { targetUid: 'uid-patient-fresh' },
      });
      assert.equal(staleAdminRevoke.status, 403);
      assert.equal(staleAdminRevoke.json?.code, 'REAUTH_REQUIRED');
    });

    await runTest('Attack 4d: New unrecognized device login triggers newDeviceAlert on /api/auth/me', async () => {
      resetSessionSecurityState();
      const firstDevice = await reqJson('/api/auth/me', {
        token: 'tok-admin-mfa-fresh-1234567890',
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/130.0' },
      });
      assert.equal(firstDevice.status, 200);
      assert.equal(firstDevice.json?.newDeviceAlert, null);

      const secondDevice = await reqJson('/api/auth/me', {
        token: 'tok-admin-mfa-fresh-1234567890',
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/132.0' },
      });
      assert.equal(secondDevice.status, 200);
      const alert = secondDevice.json?.newDeviceAlert as Record<string, unknown> | null;
      assert.ok(alert && alert.detected === true, 'New device login must emit newDeviceAlert');
    });

    // -----------------------------------------------------------------------
    // 5. Super Admin hardening: fail-closed env, IP allow-list, hardware key
    // -----------------------------------------------------------------------
    await runTest('Attack 5a: Super Admin fails CLOSED when PLATFORM_SUPER_ADMIN_EMAIL is unset (no hardcoded email fallback)', async () => {
      resetSessionSecurityState();
      delete process.env.PLATFORM_SUPER_ADMIN_EMAIL;
      try {
        const res = await reqJson('/api/control-center/health', {
          token: 'tok-super-admin-totp-fresh-1234567890',
        });
        assert.equal(res.status, 403);
        assert.equal(res.json?.code, 'FORBIDDEN_CONTROL_CENTER_OWNER_ONLY');
      } finally {
        process.env.PLATFORM_SUPER_ADMIN_EMAIL = SUPER_ADMIN_EMAIL;
      }
    });

    await runTest('Attack 5b: Super Admin IP allow-list denies unauthorized IPs (403 FORBIDDEN_SUPER_ADMIN_IP) and supports CIDR matching', async () => {
      resetSessionSecurityState();
      process.env.SUPER_ADMIN_ALLOWED_IPS = '203.0.113.10,10.20.0.0/16';
      try {
        // Request comes from 127.0.0.1 -> MUST be denied
        const denied = await reqJson('/api/control-center/health', {
          token: 'tok-super-admin-totp-fresh-1234567890',
        });
        assert.equal(denied.status, 403);
        assert.equal(denied.json?.code, 'FORBIDDEN_SUPER_ADMIN_IP');

        // Verify IP/CIDR matcher behavior
        assert.equal(isIpAllowedForSuperAdmin('203.0.113.10', ['203.0.113.10', '10.20.0.0/16']), true);
        assert.equal(isIpAllowedForSuperAdmin('::ffff:10.20.42.9', ['203.0.113.10', '10.20.0.0/16']), true);
        assert.equal(isIpAllowedForSuperAdmin('10.21.0.1', ['203.0.113.10', '10.20.0.0/16']), false);

        // Allow 127.0.0.1 -> passes
        process.env.SUPER_ADMIN_ALLOWED_IPS = '127.0.0.1,::1';
        const allowed = await reqJson('/api/control-center/health', {
          token: 'tok-super-admin-totp-fresh-1234567890',
        });
        assert.equal(allowed.status, 200);
      } finally {
        delete process.env.SUPER_ADMIN_ALLOWED_IPS;
      }
    });

    await runTest('Attack 5c: Super Admin hardware key enforcement rejects TOTP (403 HARDWARE_KEY_REQUIRED) and allows WebAuthn/passkey', async () => {
      resetSessionSecurityState();
      process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY = 'true';
      try {
        const totpDenied = await reqJson('/api/control-center/health', {
          token: 'tok-super-admin-totp-fresh-1234567890',
        });
        assert.equal(totpDenied.status, 403);
        assert.equal(totpDenied.json?.code, 'HARDWARE_KEY_REQUIRED');

        const hwAllowed = await reqJson('/api/control-center/health', {
          token: 'tok-super-admin-webauthn-fresh-1234567890',
        });
        assert.equal(hwAllowed.status, 200);
      } finally {
        delete process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;
      }
    });

    // -----------------------------------------------------------------------
    // 6. Static source audits: no hardcoded owner email, no tokens/PHI in localStorage/sessionStorage
    // -----------------------------------------------------------------------
    await runTest('Attack 6: Static audit — zero hardcoded owner email fallback & zero auth tokens/PHI persisted in browser storage', async () => {
      const [envSrc, rbacSrc, dotEnvExample, authFlowSrc, fbClientSrc, ctxSrc] = await Promise.all([
        fs.readFile(path.resolve('server/config/env.ts'), 'utf8'),
        fs.readFile(path.resolve('src/services/rbacPolicy.ts'), 'utf8'),
        fs.readFile(path.resolve('.env.example'), 'utf8'),
        fs.readFile(path.resolve('src/components/auth/AuthFlow.tsx'), 'utf8'),
        fs.readFile(path.resolve('src/lib/firebaseClient.ts'), 'utf8'),
        fs.readFile(path.resolve('src/context/MediFlowContext.tsx'), 'utf8'),
      ]);

      for (const [label, src] of [
        ['server/config/env.ts', envSrc],
        ['src/services/rbacPolicy.ts', rbacSrc],
        ['.env.example', dotEnvExample],
        ['src/components/auth/AuthFlow.tsx', authFlowSrc],
      ] as const) {
        assert.doesNotMatch(
          src,
          /boinasathvika05@gmail\.com/i,
          `${label} must NOT contain a hardcoded personal Super Admin email`
        );
      }

      // Firebase client MUST enforce inMemoryPersistence (zero tokens in localStorage/sessionStorage)
      assert.match(fbClientSrc, /inMemoryPersistence/);
      assert.doesNotMatch(fbClientSrc, /browserLocalPersistence/);
      assert.doesNotMatch(fbClientSrc, /browserSessionPersistence/);

      // MediFlowContext MUST NOT persist clinical state or auth objects in localStorage/sessionStorage
      assert.doesNotMatch(ctxSrc, /localStorage\.setItem\(\s*STORAGE_KEY/);
      assert.doesNotMatch(ctxSrc, /localStorage\.setItem\(\s*AUTH_STORAGE_KEY/);
      assert.doesNotMatch(ctxSrc, /sessionStorage\.setItem\(/);
      assert.match(ctxSrc, /purgeSensitiveBrowserStorage/);
    });
  } finally {
    server.close();
    resetSessionSecurityState();
    resetBruteForceState();
    if (originalOwnerEnv === undefined) delete process.env.PLATFORM_SUPER_ADMIN_EMAIL;
    else process.env.PLATFORM_SUPER_ADMIN_EMAIL = originalOwnerEnv;
    if (originalIpsEnv === undefined) delete process.env.SUPER_ADMIN_ALLOWED_IPS;
    else process.env.SUPER_ADMIN_ALLOWED_IPS = originalIpsEnv;
    if (originalHwKeyEnv === undefined) delete process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;
    else process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY = originalHwKeyEnv;
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nPhase 1 Security Suite Summary: ${passed}/${results.length} passed, ${failed} failed.\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Unhandled error in Phase 1 security suite:', err);
  process.exit(1);
});
