import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../server';
import { normalizeSupabaseOriginUrl, setSupabaseServerClientForTest } from '../server/config/env';
import type { AuthMiddlewareDeps, DecodedFirebaseToken } from '../server/middleware/auth';
import { resetSessionSecurityState } from '../server/services/sessionSecurityService';
import {
  escapeSqlLikePattern,
  inspectJsonComplexity,
  isPrivateOrReservedIp,
  safeServerFetch,
  validateOutboundUrl,
} from '../server/utils/security';
import {
  escapeHtmlText,
  neutralizeSpreadsheetFormula,
  sanitizeCsvCell,
  sanitizeDisplayUrl,
  sanitizePrintableDocumentHtml,
  sanitizeRichTextHtml,
} from '../src/utils/sanitization';

const HOSP_A = '11111111-1111-4111-8111-111111111111';
const BRANCH_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const PAT_A = '44444444-4444-4444-8444-444444444401';
const SUPER_ADMIN_EMAIL = 'phase3-owner@mediflow.test';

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
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, error: msg });
    console.error(`  FAIL  ${name}: ${msg}`);
  }
}

function createPhase3MockSupabase() {
  const ilikeCalls: Array<{ table: string; column: string; pattern: string }> = [];

  const tables: Record<string, Record<string, unknown>[]> = {
    user_profiles: [
      {
        firebase_uid: 'uid-sa',
        email: SUPER_ADMIN_EMAIL,
        full_name: 'Owner',
        platform_role: 'platform_super_admin',
        email_verified: true,
        mfa_enrolled: true,
        active: true,
        tokens_valid_after_sec: null,
      },
      {
        firebase_uid: 'uid-admin-a',
        email: 'admin-a@hosp.test',
        full_name: 'Admin A',
        platform_role: 'hospital_admin',
        email_verified: true,
        mfa_enrolled: true,
        active: true,
        tokens_valid_after_sec: null,
      },
    ],
    // CSV export is a paid add-on; this hospital has it switched on
    hospital_features: [{ hospital_id: HOSP_A, analytics_addon: true, whatsapp_reminders: false }],
    hospital_memberships: [
      {
        id: '55555555-5555-4555-8555-555555555501',
        user_uid: 'uid-admin-a',
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        role: 'hospital_admin',
        all_branches_access: true,
        membership_status: 'APPROVED',
        active: true,
        hospitals: {
          display_name: '=CMD() Hospital',
          mediflow_reg_number: 'MFH-2026-000001',
          onboarding_status: 'APPROVED',
          operational_active: true,
        },
      },
    ],
    user_branch_memberships: [],
    user_session_revocations: [],
    patient_hospital_registrations: [],
    hospitals: [
      {
        id: HOSP_A,
        mediflow_reg_number: 'MFH-2026-000001',
        display_name: '=CMD() Hospital',
        legal_name: 'Hospital A',
        onboarding_status: 'APPROVED',
        operational_active: true,
      },
    ],
    hospital_branches: [{ id: BRANCH_A1, hospital_id: HOSP_A, name: 'Main Branch' }],
    appointments: [
      {
        id: '77777777-7777-4777-8777-777777777701',
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        patient_id: PAT_A,
        booking_code: '=HYPERLINK("http://evil.test","Click")',
        appointment_date: '2026-12-21',
        time_slot: '+1+1',
        status: '-2+3',
        created_at: '@SUM(A1:A2)',
      },
      {
        id: '77777777-7777-4777-8777-777777777702',
        hospital_id: HOSP_A,
        branch_id: BRANCH_A1,
        patient_id: PAT_A,
        booking_code: '  =1+2',
        appointment_date: '2026-12-22',
        time_slot: '\t=cmd',
        status: 'confirmed',
        created_at: '2026-12-20T09:00:00.000Z',
      },
    ],
    audit_logs: [
      {
        id: '99999999-9999-4999-8999-999999999901',
        actor_uid: 'uid-sa',
        actor_email: SUPER_ADMIN_EMAIL,
        actor_role: 'platform_super_admin',
        action: 'SUPER_ADMIN_ACTION',
        target_type: 'hospital',
        target_id: HOSP_A,
        hospital_id: HOSP_A,
        details: {},
        created_at: '2026-12-20T09:00:00.000Z',
      },
    ],
  };

  class QueryBuilder {
    private filters: Array<(row: Record<string, unknown>) => boolean> = [];
    private rowLimit: number | null = null;
    private rangeBounds: [number, number] | null = null;

    constructor(private readonly tableName: string) {}

    select() {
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
    is(col: string, val: unknown) {
      this.filters.push((r) => (r[col] ?? null) === val);
      return this;
    }
    gt(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== undefined && String(r[col]) > String(val));
      return this;
    }
    lt(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== undefined && String(r[col]) < String(val));
      return this;
    }
    gte(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== undefined && String(r[col]) >= String(val));
      return this;
    }
    lte(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== undefined && String(r[col]) <= String(val));
      return this;
    }
    in(col: string, vals: unknown[]) {
      this.filters.push((r) => vals.includes(r[col]));
      return this;
    }
    ilike(col: string, pattern: string) {
      ilikeCalls.push({ table: this.tableName, column: col, pattern });
      return this;
    }
    order() {
      return this;
    }
    range(from: number, to: number) {
      this.rangeBounds = [from, to];
      return this;
    }
    limit(n: number) {
      this.rowLimit = n;
      return this;
    }
    insert(payload: Record<string, unknown>) {
      const rows = tables[this.tableName] || (tables[this.tableName] = []);
      rows.push({ ...payload });
      return this;
    }
    update(patch: Record<string, unknown>) {
      const rows = (tables[this.tableName] || []).filter((r) => this.filters.every((fn) => fn(r)));
      for (const r of rows) Object.assign(r, patch);
      return this;
    }
    single() {
      const matched = (tables[this.tableName] || []).filter((r) => this.filters.every((fn) => fn(r)));
      return Promise.resolve({
        data: matched[0] ?? null,
        error: matched[0] ? null : { message: 'Not found' },
      });
    }
    maybeSingle() {
      const matched = (tables[this.tableName] || []).filter((r) => this.filters.every((fn) => fn(r)));
      return Promise.resolve({ data: matched[0] ?? null, error: null });
    }
    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: { data: Record<string, unknown>[]; count: number; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      let matched = (tables[this.tableName] || []).filter((r) => this.filters.every((fn) => fn(r)));
      const total = matched.length;
      if (this.rangeBounds) matched = matched.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
      else if (this.rowLimit !== null) matched = matched.slice(0, this.rowLimit);
      return Promise.resolve({ data: matched, count: total, error: null }).then(
        onfulfilled,
        onrejected
      );
    }
  }

  return {
    ilikeCalls,
    tables,
    client: {
      from: (table: string) => new QueryBuilder(table),
    } as unknown as SupabaseClient,
  };
}

function buildTestAuthDeps(): AuthMiddlewareDeps {
  const nowSec = Math.floor(Date.now() / 1000);
  const tokens: Record<string, DecodedFirebaseToken> = {
    'tok-sa-p3-1234567890123456': {
      uid: 'uid-sa',
      email: SUPER_ADMIN_EMAIL,
      email_verified: true,
      auth_time: nowSec - 60,
      firebase: {
        sign_in_provider: 'password',
        sign_in_second_factor: 'totp',
      },
    },
    'tok-admin-a-p3-123456789012': {
      uid: 'uid-admin-a',
      email: 'admin-a@hosp.test',
      email_verified: true,
      auth_time: nowSec - 60,
      firebase: {
        sign_in_provider: 'password',
        sign_in_second_factor: 'totp',
      },
    },
  };

  return {
    verifyToken: async (token: string) => {
      const user = tokens[token];
      if (!user) throw new Error('Invalid token');
      return user;
    },
  };
}

async function main(): Promise<void> {
  console.log('\n=== Waitless Turn — Phase 3 Input Safety & Injection Suite ===\n');

  const prevOwner = process.env.PLATFORM_SUPER_ADMIN_EMAIL;
  const prevHw = process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;
  process.env.PLATFORM_SUPER_ADMIN_EMAIL = SUPER_ADMIN_EMAIL;
  delete process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY;

  const mock = createPhase3MockSupabase();
  setSupabaseServerClientForTest(mock.client);
  resetSessionSecurityState();

  const app = createApp(buildTestAuthDeps());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function reqRaw(
    routePath: string,
    opts: { method?: string; token?: string; rawBody?: string; headers?: Record<string, string> } = {}
  ) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${baseUrl}${routePath}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.rawBody,
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { status: res.status, text, json };
  }

  try {
    // 1. Route Zod Validation Coverage Check
    await runTest('Route Coverage: 100% of Express router endpoints enforce validateRequest()', async () => {
      const routeFiles = await fs.readdir(path.resolve('server/routes'));
      const missing: string[] = [];
      for (const file of routeFiles) {
        const content = await fs.readFile(path.resolve('server/routes', file), 'utf8');
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (/router\.(get|post|put|patch|delete)\(/.test(lines[i])) {
            const window = lines.slice(i, i + 18).join('\n');
            if (!window.includes('validateRequest(')) {
              missing.push(`${file}:${i + 1}`);
            }
          }
        }
      }
      assert.deepEqual(missing, [], `Routes missing validateRequest(): ${missing.join(', ')}`);
    });

    // 2. Deeply Nested JSON & Oversize Body Rejection
    await runTest('JSON Complexity & Size Defense: deeply nested JSON, excess keys & >100kb bodies rejected', async () => {
      let nested: Record<string, unknown> = { leaf: 'x' };
      for (let i = 0; i < 24; i++) {
        nested = { child: nested };
      }
      assert.equal(inspectJsonComplexity(nested, { maxDepth: 16 }).ok, false);

      const wideObj: Record<string, number> = {};
      for (let i = 0; i < 2600; i++) wideObj[`k${i}`] = i;
      assert.equal(inspectJsonComplexity(wideObj, { maxKeys: 2500 }).ok, false);

      // Live HTTP deep-nesting attack
      const deepRes = await reqRaw('/api/ai/chat', {
        method: 'POST',
        token: 'tok-admin-a-p3-123456789012',
        rawBody: JSON.stringify(nested),
      });
      assert.equal(deepRes.status, 400);
      assert.equal(deepRes.json?.code, 'PAYLOAD_TOO_COMPLEX');

      // Live HTTP prototype pollution key in raw JSON
      const protoRes = await reqRaw('/api/ai/chat', {
        method: 'POST',
        token: 'tok-admin-a-p3-123456789012',
        rawBody: '{"message":"hello","__proto__":{"polluted":true}}',
      });
      assert.equal(protoRes.status, 400);

      // Live HTTP >100kb payload on non-upload endpoint rejected with 413
      const hugePayload = JSON.stringify({ message: 'A'.repeat(120 * 1024) });
      const bigRes = await reqRaw('/api/ai/chat', {
        method: 'POST',
        token: 'tok-admin-a-p3-123456789012',
        rawBody: hugePayload,
      });
      assert.equal(bigRes.status, 413);
    });

    // 3. Strict Input Validation + SQL Parameterization + ILIKE Escaping
    await runTest('SQL & Search Safety: zero string-built SQL, rejects malicious filters & escapes LIKE wildcards', async () => {
      // Static audit across server/ and src/
      const dirs = ['server', 'src'];
      const violations: string[] = [];
      async function scanDir(dir: string): Promise<void> {
        const entries = await fs.readdir(path.resolve(dir), { withFileTypes: true });
        for (const entry of entries) {
          const rel = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await scanDir(rel);
          } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
            const code = await fs.readFile(path.resolve(rel), 'utf8');
            if (/`\s*(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{/i.test(code)) {
              violations.push(rel);
            }
          }
        }
      }
      for (const d of dirs) await scanDir(d);
      assert.deepEqual(violations, [], `Found interpolated SQL strings: ${violations.join(', ')}`);

      assert.equal(escapeSqlLikePattern('SUPER_%ADMIN\\LOG'), 'SUPER\\_\\%ADMIN\\\\LOG');

      // Malicious audit-log action filter rejected at Zod layer
      const badFilter = await reqRaw(
        `/api/control-center/audit-logs?action=${encodeURIComponent("'; DROP TABLE audit_logs;--")}`,
        { token: 'tok-sa-p3-1234567890123456' }
      );
      assert.equal(badFilter.status, 400);
      assert.equal(badFilter.json?.code, 'VALIDATION_ERROR');

      // Valid underscore action filter is escaped before .ilike()
      const okFilter = await reqRaw('/api/control-center/audit-logs?action=SUPER_ADMIN', {
        token: 'tok-sa-p3-1234567890123456',
      });
      assert.equal(okFilter.status, 200);
      const lastIlike = mock.ilikeCalls[mock.ilikeCalls.length - 1];
      assert.equal(lastIlike?.pattern, '%SUPER\\_ADMIN%');
    });

    // 4. XSS, DOMPurify, Unsafe Sink Static Audit & URL Validation
    await runTest('XSS & URL Safety: zero dangerous HTML sinks, DOMPurify wired, unsafe URLs blocked', async () => {
      const dangerousPatterns = [
        /dangerouslySetInnerHTML/,
        /\.innerHTML\s*=/,
        /\.outerHTML\s*=/,
        /\bdoc(?:ument)?\.write\s*\(/,
        /\binsertAdjacentHTML\s*\(/,
        /\beval\s*\(/,
        /new\s+Function\s*\(/,
      ];
      const badFiles: string[] = [];
      async function scanClient(dir: string): Promise<void> {
        const entries = await fs.readdir(path.resolve(dir), { withFileTypes: true });
        for (const entry of entries) {
          const rel = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await scanClient(rel);
          } else if (/\.(ts|tsx)$/.test(entry.name)) {
            const code = await fs.readFile(path.resolve(rel), 'utf8');
            for (const pat of dangerousPatterns) {
              if (pat.test(code)) {
                badFiles.push(`${rel} (${pat.source})`);
              }
            }
          }
        }
      }
      await scanClient('src');
      assert.deepEqual(badFiles, [], `Unsafe DOM/eval sinks in src/: ${badFiles.join(', ')}`);

      // Verify DOMPurify import & sanitization rules
      const sanSrc = await fs.readFile(path.resolve('src/utils/sanitization.ts'), 'utf8');
      assert.match(sanSrc, /import DOMPurify from 'dompurify'/);
      assert.match(sanSrc, /DOMPurify\.sanitize\(/);

      // Script tags & event handlers neutralized cleanly
      assert.doesNotMatch(
        sanitizePrintableDocumentHtml('<html><body><script>alert(1)</script><p onload="evil()">ok</p></body></html>'),
        /<script|onload=/i
      );
      assert.equal(escapeHtmlText('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
      assert.equal(sanitizeRichTextHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');

      // Display URL checks
      assert.equal(sanitizeDisplayUrl('javascript:alert(1)'), undefined);
      assert.equal(sanitizeDisplayUrl('vbscript:msgbox(1)'), undefined);
      assert.equal(sanitizeDisplayUrl('data:text/html,<script>alert(1)</script>'), undefined);
      assert.equal(
        sanitizeDisplayUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+', {
          allowDataImage: true,
        }),
        undefined
      );
      assert.equal(sanitizeDisplayUrl('//evil.example/payload.png'), undefined);
      assert.equal(sanitizeDisplayUrl('https://cdn.example.org/logo.png'), 'https://cdn.example.org/logo.png');
      assert.equal(
        sanitizeDisplayUrl('data:image/png;base64,iVBORw0KGgo=', { allowDataImage: true }),
        'data:image/png;base64,iVBORw0KGgo='
      );
    });

    // 5. CSV Formula-Injection Protection (Client & Server)
    await runTest('CSV Injection Defense: = + - @ tab CR and leading-space formulas are single-quote prefixed', async () => {
      const payloads = [
        "=CMD|'/C calc'!A0",
        '+1+1',
        '-2+3',
        '@SUM(1+1)',
        '\t=1+1',
        '\r=1+1',
        '  =HYPERLINK("http://evil.test","x")',
      ];
      for (const p of payloads) {
        const neutralized = neutralizeSpreadsheetFormula(p);
        assert.equal(neutralized.startsWith("'"), true, `Expected leading single-quote for: ${JSON.stringify(p)}`);
        const csvCell = sanitizeCsvCell(p);
        const unwrapped = csvCell.startsWith('"') ? csvCell.slice(1, -1) : csvCell;
        assert.equal(unwrapped.startsWith("'"), true);
      }

      // Server CSV export check
      const exportRes = await reqRaw(`/api/hospitals/${HOSP_A}/analytics/export`, {
        token: 'tok-admin-a-p3-123456789012',
      });
      assert.equal(exportRes.status, 200);
      assert.match(exportRes.text, /"'=HYPERLINK/);
      assert.match(exportRes.text, /"'\+1\+1"/);
      assert.match(exportRes.text, /"'-2\+3"/);
      assert.match(exportRes.text, /"'@SUM\(A1:A2\)"/);
      assert.match(exportRes.text, /"'  =1\+2"/);
      assert.match(exportRes.text, /"'\t=cmd"/);

      // Without the paid Analytics add-on the export is refused (402)
      mock.tables.hospital_features[0].analytics_addon = false;
      const locked = await reqRaw(`/api/hospitals/${HOSP_A}/analytics/export`, { token: 'tok-admin-a-p3-123456789012' });
      mock.tables.hospital_features[0].analytics_addon = true;
      assert.equal(locked.status, 402);
    });

    // 6. Outbound Fetch Allow-List & Private/Loopback/Metadata IP Blocking
    await runTest('Outbound Fetch Defense: blocks loopback, RFC1918, metadata & unallowlisted hosts; permits Supabase/Gemini', async () => {
      const blockedUrls = [
        'http://169.254.169.254/latest/meta-data/',
        'https://169.254.169.254/latest/meta-data/',
        'https://metadata.google.internal/computeMetadata/v1/',
        'https://127.0.0.1:8080/internal',
        'https://localhost:3000/api/health',
        'https://10.0.0.1/admin',
        'https://172.16.0.5/secret',
        'https://192.168.1.1/router',
        'https://[::1]:3000/',
        'https://[::ffff:127.0.0.1]/admin',
        'https://[::ffff:169.254.169.254]/latest/meta-data/',
        'file:///etc/passwd',
        'https://user:pass@myproj.supabase.co/auth/v1/health',
        'https://evil.attacker.example/exfil',
      ];
      for (const bad of blockedUrls) {
        const res = validateOutboundUrl(bad, { allowHttp: true });
        assert.equal(res.ok, false, `Expected outbound block for: ${bad}`);
        await assert.rejects(() => safeServerFetch(bad, {}, { allowHttp: true }));
      }

      assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
      assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
      assert.equal(isPrivateOrReservedIp('10.20.30.40'), true);
      assert.equal(isPrivateOrReservedIp('172.31.255.1'), true);
      assert.equal(isPrivateOrReservedIp('192.168.0.1'), true);
      assert.equal(isPrivateOrReservedIp('::1'), true);
      assert.equal(isPrivateOrReservedIp('fe80::1'), true);
      assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
      assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

      // normalizeSupabaseOriginUrl rejects metadata & internal URLs
      assert.equal(normalizeSupabaseOriginUrl('http://169.254.169.254/latest'), null);
      assert.equal(normalizeSupabaseOriginUrl('http://localhost:54321'), null);
      assert.equal(normalizeSupabaseOriginUrl('https://10.0.0.2'), null);
      assert.equal(normalizeSupabaseOriginUrl('https://xyzproj.supabase.co/rest/v1'), 'https://xyzproj.supabase.co');

      // Allowlisted external hosts pass URL validation
      assert.equal(validateOutboundUrl('https://xyzproj.supabase.co/auth/v1/health').ok, true);
      assert.equal(validateOutboundUrl('https://generativelanguage.googleapis.com/v1beta/models').ok, true);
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
  console.log(`\nPhase 3 Input Safety & Injection Summary: ${passed}/${results.length} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Unhandled error in Phase 3 suite:', err);
  process.exit(1);
});
