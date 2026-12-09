import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../server';
import { assertProductionSecurityConfig } from '../server/config/env';
import type { AuthenticatedUser, DecodedFirebaseToken } from '../server/middleware/auth';
import {
  decryptSensitiveField,
  encryptSensitiveField,
  isEncryptedEnvelope,
  parseFieldEncryptionKey,
} from '../server/utils/fieldEncryption';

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

async function withEnv(
  patch: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    previous[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main(): Promise<void> {
  console.log('\n=== Waitless Turn — Phase 5 Infrastructure, Secrets & Database Hardening Suite ===\n');

  await runTest('Phase 5.1 Fail-Closed Production Config: Rejects weak secrets, HTTP URLs, localhost APP_URL, bad encryption key, and demo mode', async () => {
    const validProdEnv = {
      NODE_ENV: 'production',
      DOCUMENT_SIGNING_SECRET: 'b'.repeat(48),
      SUPABASE_SERVICE_ROLE_KEY: 's'.repeat(40),
      SUPABASE_URL: 'https://mediflowprod.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_prod_123456789',
      PLATFORM_SUPER_ADMIN_EMAIL: 'owner@mediflow.example',
      FIREBASE_PROJECT_ID: 'medflow-ai-d2e10',
      APP_URL: 'https://app.mediflow.example',
      FIELD_ENCRYPTION_KEY: 'a'.repeat(64),
      VITE_ENABLE_DEMO_MODE: 'false',
    };

    // Valid config passes cleanly
    await withEnv(validProdEnv, () => {
      assert.doesNotThrow(() => assertProductionSecurityConfig());
    });

    // Reject weak DOCUMENT_SIGNING_SECRET (< 32 chars)
    await withEnv({ ...validProdEnv, DOCUMENT_SIGNING_SECRET: 'short-secret-16c' }, () => {
      assert.throws(() => assertProductionSecurityConfig(), /DOCUMENT_SIGNING_SECRET/);
    });

    // Reject signing secret equal to service role key
    await withEnv(
      {
        ...validProdEnv,
        DOCUMENT_SIGNING_SECRET: validProdEnv.SUPABASE_SERVICE_ROLE_KEY,
      },
      () => {
        assert.throws(() => assertProductionSecurityConfig(), /distinct/);
      }
    );

    // Reject VITE_ENABLE_DEMO_MODE='true'
    await withEnv({ ...validProdEnv, VITE_ENABLE_DEMO_MODE: 'true' }, () => {
      assert.throws(() => assertProductionSecurityConfig(), /VITE_ENABLE_DEMO_MODE/);
    });

    // Reject non-HTTPS / localhost APP_URL
    await withEnv({ ...validProdEnv, APP_URL: 'http://localhost:3000' }, () => {
      assert.throws(() => assertProductionSecurityConfig(), /APP_URL/);
    });

    // Reject malformed FIELD_ENCRYPTION_KEY
    await withEnv({ ...validProdEnv, FIELD_ENCRYPTION_KEY: 'not-a-32-byte-key' }, () => {
      assert.throws(() => assertProductionSecurityConfig(), /FIELD_ENCRYPTION_KEY/);
    });
  });

  await runTest('Phase 5.2 Field Envelope Encryption: AES-256-GCM round-trip, AAD row binding, and tamper rejection', () => {
    const keyHex = crypto.randomBytes(32).toString('hex');
    const keyB64 = crypto.randomBytes(32).toString('base64');
    assert.equal(parseFieldEncryptionKey(keyHex)?.length, 32);
    assert.equal(parseFieldEncryptionKey(keyB64)?.length, 32);
    assert.equal(parseFieldEncryptionKey('YOUR_KEY_PLACEHOLDER'), null);

    const secretPhone = '+1-555-867-5309';
    const aad = 'patients:pat-123:phone';
    const envelope = encryptSensitiveField(secretPhone, aad, keyHex);
    assert.equal(isEncryptedEnvelope(envelope), true);
    assert.equal(envelope.includes(secretPhone), false);
    assert.equal(envelope.includes(keyHex), false);

    // Exact key + AAD decrypts cleanly
    assert.equal(decryptSensitiveField(envelope, aad, keyHex), secretPhone);

    // Cross-record ciphertext transplantation with different AAD MUST fail
    assert.throws(() => decryptSensitiveField(envelope, 'patients:pat-999:phone', keyHex));

    // Tampered auth tag MUST fail
    const parts = envelope.split(':');
    parts[2] = Buffer.from(crypto.randomBytes(16)).toString('base64');
    assert.throws(() => decryptSensitiveField(parts.join(':'), aad, keyHex));
  });

  await runTest('Phase 5.3 Production Headers & CORS: Enforces CSP, HSTS, X-Frame-Options, no-store, and rejects wildcard origins', async () => {
    await withEnv(
      {
        NODE_ENV: 'production',
        APP_URL: 'https://portal.mediflow.example',
        ALLOWED_ORIGINS: 'https://*.run.app,*,https://admin.mediflow.example',
        SUPABASE_URL: 'https://mediflowprod.supabase.co',
      },
      async () => {
        const app = createApp({
          verifyToken: async (): Promise<DecodedFirebaseToken> => {
            throw new Error('Not needed');
          },
          resolveProfile: async (): Promise<AuthenticatedUser | null> => null,
        });
        const server = http.createServer(app);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
        const addr = server.address();
        assert(addr && typeof addr !== 'string');
        const baseUrl = `http://127.0.0.1:${addr.port}`;

        try {
          // 1. Approved exact origin + security headers check
          const okRes = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'https://admin.mediflow.example' },
          });
          assert.equal(okRes.status, 200);
          assert.equal(okRes.headers.get('access-control-allow-origin'), 'https://admin.mediflow.example');
          assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
          assert.equal(okRes.headers.get('x-frame-options'), 'DENY');
          assert.equal(okRes.headers.get('cross-origin-resource-policy'), 'same-origin');
          assert.match(okRes.headers.get('strict-transport-security') || '', /max-age=31536000/);
          assert.match(okRes.headers.get('cache-control') || '', /no-store/);
          const csp = okRes.headers.get('content-security-policy') || '';
          assert.match(csp, /frame-ancestors 'none'/);
          assert.match(csp, /object-src 'none'/);
          assert.match(csp, /base-uri 'none'/);
          assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);

          // 2. Wildcard/hosting-domain origin MUST NOT receive Access-Control-Allow-Origin
          const evilRes = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'https://attacker.run.app' },
          });
          assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

          // 3. Localhost origin MUST NOT be trusted in production
          const localRes = await fetch(`${baseUrl}/api/health`, {
            headers: { Origin: 'http://localhost:3000' },
          });
          assert.equal(localRes.headers.get('access-control-allow-origin'), null);
        } finally {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }
    );
  });

  await runTest('Phase 5.4 Split JSON Body Limits: Regular routes block >100KB with 413 while asset upload routes permit images', async () => {
    const HOSP_A = '11111111-1111-4111-8111-111111111111';
    const PAT_A = 'pppppppp-pppp-4ppp-8ppp-ppppppppppp1';
    const app = createApp({
      verifyToken: async (): Promise<DecodedFirebaseToken> => ({
        uid: 'uid-admin-a',
        email: 'admin-a@hosp-a.org',
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 3600,
        auth_time: Math.floor(Date.now() / 1000) - 10,
        firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
      }),
      resolveProfile: async (): Promise<AuthenticatedUser> => ({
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
            id: 'mem-a',
            hospitalId: HOSP_A,
            branchId: null,
            role: 'hospital_admin',
            active: true,
            allBranchesAccess: true,
            hospitalStatus: 'APPROVED',
            hospitalOperationalActive: true,
          },
        ],
        authSource: 'firebase-id-token',
      }),
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const oversizedStandardPayload = JSON.stringify({ message: 'x'.repeat(150 * 1024) });
      const stdRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fake-token',
          'Content-Type': 'application/json',
        },
        body: oversizedStandardPayload,
      });
      assert.equal(stdRes.status, 413, 'Standard JSON endpoints MUST reject >100KB payloads with 413');

      // Image upload endpoint (/api/patients/:id/avatar) permits >100KB payloads (up to 8MB cap; rejects here with 403/400 instead of 413)
      const assetPayload = JSON.stringify({
        fileName: 'avatar.png',
        mimeType: 'image/png',
        base64Data: 'A'.repeat(160 * 1024),
      });
      const avatarRes = await fetch(`${baseUrl}/api/patients/${PAT_A}/avatar`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fake-token',
          'Content-Type': 'application/json',
        },
        body: assetPayload,
      });
      assert.notEqual(avatarRes.status, 413, 'Image upload route must accept >100KB payloads under 8MB limit');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  await runTest('Phase 5.5 Static Build, Env Hygiene, SQL Audit Script & CI Gates Verified', async () => {
    const viteCfg = await fs.readFile(path.resolve('vite.config.ts'), 'utf8');
    assert.match(viteCfg, /sourcemap:\s*false/, 'Production Vite bundle MUST disable source maps');

    const envExample = await fs.readFile(path.resolve('.env.example'), 'utf8');
    assert.match(envExample, /^FIELD_ENCRYPTION_KEY=""$/m);
    assert.match(envExample, /^VITE_ENABLE_DEMO_MODE="false"$/m);
    assert.doesNotMatch(envExample, /AIza[0-9A-Za-z_-]{20,}/);

    const ciYml = await fs.readFile(path.resolve('.github/workflows/ci.yml'), 'utf8');
    assert.match(ciYml, /npm run lint/);
    assert.match(ciYml, /npm test/);
    assert.match(ciYml, /npm run build/);
    assert.match(ciYml, /bun audit/);

    const securityAuditSql = await fs.readFile(path.resolve('supabase/scripts/security_audit.sql'), 'utf8');
    assert.match(securityAuditSql, /role_table_grants/);
    assert.match(securityAuditSql, /not c\.relrowsecurity/);

    const mig009 = await fs.readFile(
      path.resolve('supabase/migrations/009_mediflow_audit_hash_chain_encryption_and_retention.sql'),
      'utf8'
    );
    assert.match(mig009, /trg_audit_logs_hash_chain/);
    assert.match(mig009, /verify_audit_log_chain/);
    assert.match(mig009, /phone_encrypted/);
    assert.match(mig009, /retention_until/);
  });

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nPhase 5 Summary: ${passed} passed, ${failed} failed (total ${results.length})\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Phase 5 test runner fatal error:', err);
  process.exit(1);
});
