# MediFlow AI: Security Changes (copy and paste)

How to use this file (no git needed):
1. Open your project in Google AI Studio.
2. Paste the **AI Studio instruction** below into the chat, then paste the code sections that follow it.
3. Run `npm run lint` and `npm test` after applying.
4. Lines starting with `+` are added, lines starting with `-` are removed (do not type the `+`/`-` characters).

## AI Studio instruction (paste first)

Apply the exact code changes in this document to my repo. Do not change anything else and do not rename APIs. Where a change says "delete file", delete it. Where it says "move file", move it. After applying, run lint and tests and show me the results. If any change does not apply cleanly, tell me instead of guessing.

## File operations

- Delete file: `public/assets/aistudio/Paste_December_03__2026_-_1_52PM_0504b273`
- Move: `public/assets/aistudio/google-services_d019d939.json` -> `mobile-config/google-services.json`
- Move: `public/assets/aistudio/GoogleService-Info_b87c6c35.plist` -> `mobile-config/GoogleService-Info.plist`
- `bun install` after the package.json change (tsx moves from devDependencies to dependencies)

## Code changes (unified diff, per file)

### `.env.example`

```diff
@@ -21,5 +21,5 @@ SUPABASE_JWT_SECRET=""
 
 # PLATFORM SUPER ADMIN & PRIVATE DOCUMENT SIGNING (Server-only — never commit secrets)
-PLATFORM_SUPER_ADMIN_EMAIL="boinasathvika05@gmail.com"
+PLATFORM_SUPER_ADMIN_EMAIL="your-admin@example.com"
 DOCUMENT_SIGNING_SECRET=""
 
```

### `vite.config.ts`

```diff
@@ -35,4 +35,5 @@ export default defineConfig(() => {
     },
     build: {
+      sourcemap: false,
       rollupOptions: {
         input: {
```

### `package.json`

```diff
@@ -6,9 +6,11 @@
   "scripts": {
     "dev": "tsx server.ts",
-    "start": "node server.ts",
+    "start": "tsx server.ts",
     "build": "vite build",
     "preview": "vite preview",
     "clean": "rm -rf dist server.js",
-    "lint": "tsc --noEmit"
+    "lint": "tsc --noEmit",
+    "test": "tsx tests/security-and-domain.test.ts",
+    "audit:prod": "npm audit --omit=dev --audit-level=high"
   },
   "dependencies": {
@@ -28,4 +30,5 @@
     "react-dom": "^19.0.1",
     "recharts": "^3.11.2",
+    "tsx": "^4.21.0",
     "vite": "^8.3.0"
   },
@@ -39,5 +42,4 @@
     "esbuild": "^0.25.0",
     "tailwindcss": "^4.3.3",
-    "tsx": "^4.21.0",
     "typescript": "^7.0.2"
   }
```

### `server.ts`

```diff
@@ -4,5 +4,5 @@ import fs from 'fs';
 import path from 'path';
 import { fileURLToPath } from 'url';
-import { ENV } from './server/config/env';
+import { ENV, assertProductionSecurityConfig } from './server/config/env';
 import {
   createAuthMiddleware,
@@ -42,5 +42,11 @@ export function createApp(authDeps?: AuthMiddlewareDeps): Express {
   app.use(securityHeadersMiddleware);
   app.use(corsMiddleware);
-  app.use(express.json({ limit: '15mb' }));
+  // Small default body limit; only the base64 document-upload route gets a larger cap.
+  const smallJson = express.json({ limit: '100kb' });
+  const uploadJson = express.json({ limit: '15mb' });
+  const UPLOAD_PATH = new RegExp(
+    '^/api/(platform/documents/upload|medical-records/upload|hospitals/[^/]+/branches/[^/]+/(pharmacy/prescriptions/upload|navigation/(floors|nodes)))/?$'
+  );
+  app.use((req, res, next) => (UPLOAD_PATH.test(req.path) ? uploadJson(req, res, next) : smallJson(req, res, next)));
 
   // Global sliding-window rate limit for API endpoints
@@ -55,5 +61,5 @@ export function createApp(authDeps?: AuthMiddlewareDeps): Express {
 
   // Mount domain routers
-  app.use(createHealthRouter());
+  app.use(createHealthRouter(auth));
   app.use(createAuthRouter(auth));
   app.use(createWorkspaceRouter(auth));
@@ -77,4 +83,5 @@ export function createApp(authDeps?: AuthMiddlewareDeps): Express {
 
 async function startServer(): Promise<void> {
+  assertProductionSecurityConfig();
   const app = createApp();
   const port = ENV.PORT;
```

### `server/config/env.ts`

```diff
@@ -131,2 +131,19 @@ export function getSupabaseServerClient(): SupabaseClient | null {
   return cachedServiceClient;
 }
+
+/**
+ * Fail fast in production when critical secrets are missing/placeholder or demo mode is on.
+ */
+export function assertProductionSecurityConfig(): void {
+  if (!ENV.IS_PRODUCTION) return;
+  const problems: string[] = [];
+  const bad = (v: string | undefined) => !v || v.trim().length < 16 || /YOUR_|MY_|changeme|example/i.test(v);
+  if (bad(process.env.DOCUMENT_SIGNING_SECRET)) problems.push('DOCUMENT_SIGNING_SECRET');
+  if (bad(process.env.SUPABASE_SERVICE_ROLE_KEY)) problems.push('SUPABASE_SERVICE_ROLE_KEY');
+  if (!process.env.PLATFORM_SUPER_ADMIN_EMAIL?.trim()) problems.push('PLATFORM_SUPER_ADMIN_EMAIL');
+  if (!process.env.APP_URL?.trim()) problems.push('APP_URL');
+  if (process.env.VITE_ENABLE_DEMO_MODE === 'true') problems.push('VITE_ENABLE_DEMO_MODE must be "false"');
+  if (problems.length > 0) {
+    throw new Error(`Refusing to start in production. Fix configuration: ${problems.join(', ')}`);
+  }
+}
```

### `server/routes/healthRoutes.ts`

```diff
@@ -12,7 +12,8 @@ import {
   isSupabaseJwtBridgeConfigured,
 } from '../config/env';
+import type { createAuthMiddleware } from '../middleware/auth';
 import { REQUIRED_STORAGE_BUCKETS } from '../services/storageService';
 
-export function createHealthRouter(): Router {
+export function createHealthRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
   const router = Router();
 
@@ -125,6 +126,11 @@ export function createHealthRouter(): Router {
   };
 
-  // Comprehensive honest readiness report (never exposes keys, URLs, or internal secrets)
-  router.get('/api/health', async (_req: Request, res: Response) => {
+  // Public liveness probe: reveals nothing about configuration.
+  router.get('/api/health', (_req: Request, res: Response) => {
+    res.json({ status: 'ok', applicationRunning: true, checkedAt: new Date().toISOString() });
+  });
+
+  // Detailed readiness report (Super Admin only; never exposes keys, URLs, or internal secrets)
+  router.get('/api/health/details', auth.authenticateFirebaseUser, auth.requirePlatformSuperAdmin, async (_req: Request, res: Response) => {
     const db = await probeSupabase();
     res.json({
```

### `server/utils/security.ts`

```diff
@@ -4,6 +4,37 @@ import { ENV } from '../config/env';
 
 /**
- * Secure HTTP headers without breaking AI Studio iframe embedding.
+ * Secure HTTP headers.
+ * In production a strict CSP, clickjacking protection and cross-origin isolation are enforced.
+ * In development they are skipped so the Vite dev server / AI Studio preview iframe keep working.
+ * Set CSP_REPORT_ONLY=true to trial the policy without enforcing it.
  */
+function buildContentSecurityPolicy(): string {
+  const supabaseOrigin = ENV.SUPABASE_URL ? new URL(ENV.SUPABASE_URL).origin : '';
+  const supabaseWs = supabaseOrigin.replace(/^http/, 'ws');
+  const connect = [
+    "'self'",
+    'https://*.googleapis.com',
+    'https://*.firebaseio.com',
+    'https://*.firebaseapp.com',
+    'https://*.gstatic.com',
+    supabaseOrigin,
+    supabaseWs,
+  ].filter(Boolean);
+  return [
+    "default-src 'self'",
+    "script-src 'self'",
+    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
+    "font-src 'self' https://fonts.gstatic.com data:",
+    "img-src 'self' data: blob: https:",
+    `connect-src ${connect.join(' ')}`,
+    "frame-src https://*.firebaseapp.com https://accounts.google.com",
+    "object-src 'none'",
+    "base-uri 'none'",
+    "form-action 'self'",
+    "frame-ancestors 'none'",
+    'upgrade-insecure-requests',
+  ].join('; ');
+}
+
 export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
   res.setHeader('X-Content-Type-Options', 'nosniff');
@@ -12,13 +43,29 @@ export function securityHeadersMiddleware(_req: Request, res: Response, next: Ne
   res.setHeader('X-XSS-Protection', '0');
   res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
+  if (ENV.IS_PRODUCTION) {
+    const reportOnly = process.env.CSP_REPORT_ONLY === 'true';
+    res.setHeader(
+      reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy',
+      buildContentSecurityPolicy()
+    );
+    res.setHeader('X-Frame-Options', 'DENY');
+    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
+    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
+  }
   next();
 }
 
 /**
- * Approved-origin CORS middleware (never uses wildcard `*` on authenticated endpoints).
+ * Approved-origin CORS middleware (never uses wildcard `*`, never trusts hosting-provider
+ * wildcard domains). Only exact origins from APP_URL / ALLOWED_ORIGINS are accepted;
+ * localhost origins are allowed outside production only.
  */
 export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
   const origin = req.headers.origin;
-  const allowedOrigins = new Set<string>(['http://localhost:3000', 'http://127.0.0.1:3000']);
+  const allowedOrigins = new Set<string>();
+  if (!ENV.IS_PRODUCTION) {
+    allowedOrigins.add('http://localhost:3000');
+    allowedOrigins.add('http://127.0.0.1:3000');
+  }
   if (ENV.APP_URL) {
     try {
@@ -34,5 +81,5 @@ export function corsMiddleware(req: Request, res: Response, next: NextFunction):
   for (const o of extraOrigins) allowedOrigins.add(o);
 
-  if (origin && (allowedOrigins.has(origin) || origin.endsWith('.run.app'))) {
+  if (origin && allowedOrigins.has(origin)) {
     res.setHeader('Access-Control-Allow-Origin', origin);
     res.setHeader('Vary', 'Origin');
@@ -54,4 +101,5 @@ export function corsMiddleware(req: Request, res: Response, next: NextFunction):
 /**
  * Sliding-window in-memory rate limiter keyed by authenticated UID or client IP.
+ * NOTE: state is per server instance; use a shared store (Redis/Upstash) when running >1 instance.
  */
 interface Bucket {
@@ -69,8 +117,6 @@ export function createRateLimiter(opts: {
     const now = Date.now();
     const uid = (req as Request & { authUser?: { uid?: string } }).authUser?.uid;
-    const ip =
-      (typeof req.headers['x-forwarded-for'] === 'string'
-        ? req.headers['x-forwarded-for'].split(',')[0].trim()
-        : req.socket.remoteAddress) || 'unknown';
+    // req.ip honours the `trust proxy` setting; never read X-Forwarded-For directly (spoofable).
+    const ip = req.ip || req.socket.remoteAddress || 'unknown';
     const key = `${opts.keyPrefix}:${uid || ip}`;
 
```

### `server/routes/medicalRecordsRoutes.ts`

```diff
@@ -23,4 +23,15 @@ import {
 export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
   const router = Router();
+  const ALLOWED_RECORD_CATEGORIES = [
+    'Prescription',
+    'Lab Report',
+    'Radiology / Imaging',
+    'Discharge Summary',
+    'Vaccination Record',
+    'Insurance / Referral',
+    'Previous Clinical Summary',
+    'Other',
+  ];
+
   const verifyCodeLimiter = createRateLimiter({
     windowMs: 15 * 60 * 1000,
@@ -210,4 +221,11 @@ export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMid
         return;
       }
+      if (
+        approvedCategories.length > ALLOWED_RECORD_CATEGORIES.length ||
+        !approvedCategories.every((c) => typeof c === 'string' && ALLOWED_RECORD_CATEGORIES.includes(c))
+      ) {
+        res.status(400).json({ error: 'approvedCategories contains an unsupported record category.' });
+        return;
+      }
 
       const sb = getSupabaseServerClient();
@@ -227,4 +245,16 @@ export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMid
         return;
       }
+      // Only a request still awaiting the patient's decision may be approved
+      // (blocks re-opening denied / revoked / expired / already-active requests).
+      if (reqRow.status !== 'PENDING_PATIENT_APPROVAL') {
+        res.status(409).json({ error: 'This access request is no longer awaiting approval.' });
+        return;
+      }
+      // Never leave an older ACTIVE code alive for the same request.
+      await sb
+        .from('document_auth_codes')
+        .update({ status: 'REVOKED', revoked_at: new Date().toISOString() })
+        .eq('request_id', requestId)
+        .eq('status', 'ACTIVE');
 
       const rawCode = `MF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
@@ -335,10 +365,33 @@ export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMid
       }
 
+      // Atomically CLAIM one attempt before checking the code (compare-and-set on attempt_count).
+      // Parallel guesses cannot exceed max_attempts because each must win this update.
+      const { data: claimed } = await sb
+        .from('document_auth_codes')
+        .update({ attempt_count: (codeRow.attempt_count ?? 0) + 1 })
+        .eq('id', codeRow.id)
+        .eq('status', 'ACTIVE')
+        .eq('attempt_count', codeRow.attempt_count ?? 0)
+        .select('id')
+        .maybeSingle();
+      if (!claimed) {
+        res.status(409).json({ error: 'Concurrent verification detected. Please retry once.' });
+        return;
+      }
+
       const matched = verifyOneTimeCodeHash(rawCode, codeRow.code_hash, codeRow.code_salt);
       if (!matched) {
-        await sb
-          .from('document_auth_codes')
-          .update({ attempt_count: (codeRow.attempt_count ?? 0) + 1 })
-          .eq('id', codeRow.id);
+        await recordAuditLog({
+          actorUid: user.uid,
+          actorEmail: user.email,
+          actorRole: user.platformRole,
+          action: 'MEDICAL_RECORD_CODE_VERIFY_FAILED',
+          targetType: 'document_access_requests',
+          targetId: requestId,
+          hospitalId: codeRow.hospital_id,
+          branchId: codeRow.branch_id,
+          outcome: 'DENIED',
+          requestId: req.requestId,
+        });
         res.status(403).json({ error: 'Invalid authorization code.' });
         return;
@@ -348,5 +401,16 @@ export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMid
       const sessionExpiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
 
-      await sb.from('document_auth_codes').update({ status: 'USED', used_at: nowIso }).eq('id', codeRow.id);
+      // Atomically CONSUME the code: only one concurrent request can flip ACTIVE -> USED.
+      const { data: consumed } = await sb
+        .from('document_auth_codes')
+        .update({ status: 'USED', used_at: nowIso })
+        .eq('id', codeRow.id)
+        .eq('status', 'ACTIVE')
+        .select('id')
+        .maybeSingle();
+      if (!consumed) {
+        res.status(409).json({ error: 'Authorization code was already used.' });
+        return;
+      }
 
       const { data: approvalRow } = await sb
@@ -376,4 +440,17 @@ export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMid
       await sb.from('document_access_requests').update({ status: 'ACTIVE' }).eq('id', requestId);
 
+      await recordAuditLog({
+        actorUid: user.uid,
+        actorEmail: user.email,
+        actorRole: user.platformRole,
+        action: 'MEDICAL_RECORD_ACCESS_SESSION_OPENED',
+        targetType: 'document_access_sessions',
+        targetId: accessSession?.id ?? requestId,
+        hospitalId: codeRow.hospital_id,
+        branchId: codeRow.branch_id,
+        outcome: 'SUCCESS',
+        requestId: req.requestId,
+      });
+
       res.json({ session: accessSession });
     }
```

### `tests/security-and-domain.test.ts`

```diff
@@ -624,5 +624,6 @@ async function main() {
       assert.equal(res.status, 200);
       assert.equal(res.json?.applicationRunning, true);
-      assert.equal(res.json?.authenticationConfigured, true);
+      assert.equal(res.json?.authenticationConfigured, undefined, 'public health must not leak config');
+      assert.equal(res.json?.firebaseProjectId, undefined);
       assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
       assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
@@ -631,4 +632,50 @@ async function main() {
     });
 
+    await runTest('Medical records: role gates, category allowlist and signed-URL role blocking', async () => {
+      const uuid = '11111111-1111-4111-8111-111111111111';
+      const PAT = 'token-patient-a-valid-1234567890';
+      const DOC = 'token-doctor-a1-valid-1234567890';
+      const PHARM = 'token-pharmacist-a1-valid-1234567890';
+      const REC = 'token-receptionist-a1-valid-1234567890';
+      // Only the owning patient may approve; a doctor must be refused
+      const a1 = await reqJson(`/api/medical-records/requests/${uuid}/approve`, {
+        method: 'POST', token: DOC, body: { approvedCategories: ['Lab Report'] },
+      });
+      assert.equal(a1.status, 403);
+      // Unsupported / injected category values are rejected before any DB access
+      const a2 = await reqJson(`/api/medical-records/requests/${uuid}/approve`, {
+        method: 'POST', token: PAT, body: { approvedCategories: ['Lab Report', 'ALL_RECORDS'] },
+      });
+      assert.equal(a2.status, 400);
+      const a3 = await reqJson(`/api/medical-records/requests/${uuid}/approve`, {
+        method: 'POST', token: PAT, body: { approvedCategories: [{ $ne: null }] },
+      });
+      assert.equal(a3.status, 400);
+      // Only the requesting doctor may verify codes
+      const v1 = await reqJson(`/api/medical-records/requests/${uuid}/verify-code`, {
+        method: 'POST', token: PAT, body: { rawCode: 'MF-AAAAAA' },
+      });
+      assert.equal(v1.status, 403);
+      // Pharmacists and receptionists can never fetch private medical documents
+      for (const token of [PHARM, REC]) {
+        const r = await reqJson(`/api/medical-records/${uuid}/signed-url`, { method: 'POST', token });
+        assert.equal(r.status, 403);
+      }
+      // Only patients revoke sessions
+      const rv = await reqJson(`/api/medical-records/sessions/${uuid}/revoke`, { method: 'POST', token: DOC, body: {} });
+      assert.equal(rv.status, 403);
+    });
+
+    await runTest('Security: CORS rejects *.run.app and unknown origins; oversize JSON rejected', async () => {
+      const evil = await reqJson('/api/health', { headers: { Origin: 'https://evil.run.app' } });
+      assert.equal(evil.headers.get('access-control-allow-origin'), null);
+      const big = await fetch(`${baseUrl}/api/auth/otp-preflight`, {
+        method: 'POST',
+        headers: { 'Content-Type': 'application/json' },
+        body: JSON.stringify({ x: 'a'.repeat(200_000) }),
+      });
+      assert.equal(big.status, 413);
+    });
+
     await runTest('Auth: Unauthenticated requests rejected with 401', async () => {
       const r1 = await reqJson('/api/auth/me');
@@ -1738,5 +1785,5 @@ async function main() {
   await runTest('Firebase Multi-Platform: Attached Android & iOS config files share medflow-ai-d2e10 project and sender ID', async () => {
     const androidJsonRaw = await fs.readFile(
-      path.resolve('public/assets/aistudio/google-services_d019d939.json'),
+      path.resolve('mobile-config/google-services.json'),
       'utf8'
     );
@@ -1746,5 +1793,5 @@ async function main() {
     };
     const iosPlist = await fs.readFile(
-      path.resolve('public/assets/aistudio/GoogleService-Info_b87c6c35.plist'),
+      path.resolve('mobile-config/GoogleService-Info.plist'),
       'utf8'
     );
```

### `DEPLOYMENT.md`

```diff
@@ -74,5 +74,5 @@ Configure these in your hosting environment (never commit secrets to git):
 - **Run API & Domain Regression Tests**: `npx tsx tests/security-and-domain.test.ts`
 - **Run Real PostgreSQL RLS Integration Tests** (disposable test DB only): `TEST_DATABASE_URL="postgresql://..." npx tsx tests/postgres-rls-integration.test.ts`
-- **Start Production**: `NODE_ENV=production npm start`
+- **Start Production**: `NODE_ENV=production npm start` (runs via tsx)
 - **Health Probes**:
   - `GET /api/health` — verifies `applicationRunning`, `databaseReachable`, `databaseSchemaReady`, `authenticationConfigured`, `storageConfigured`, `realtimeConfigured`, `aiConfigured`, and `productionReady`.
```

### `FIREBASE_MULTIPLATFORM.md`

```diff
@@ -19,6 +19,6 @@ All three platforms (Web, Android, and iOS) share **one Firebase project (`medfl
 | --- | --- | --- | --- | --- | --- |
 | Web | Firebase Web SDK config | `medflow-ai-d2e10` | `74785167043` | `1:74785167043:web:d9b5645cb768414ebbf476` | Bind via `VITE_FIREBASE_*` env vars (no keys hardcoded in source). |
-| Android | `public/assets/aistudio/google-services_d019d939.json` | `medflow-ai-d2e10` | `74785167043` | `package_name`: **`com.Mediflow`** | `oauth_client` is empty (`[]`) — add debug & release **SHA-1 / SHA-256** fingerprints in Firebase Console and re-download `google-services.json` before testing Google Sign-In or Phone OTP. Note uppercase `M` in `com.Mediflow`. |
-| iOS | `public/assets/aistudio/GoogleService-Info_b87c6c35.plist` | `medflow-ai-d2e10` | `74785167043` | `BUNDLE_ID`: **`com.mediflow`** | Lowercase `m` (`com.mediflow`, differs in casing from Android's `com.Mediflow`). `IS_ANALYTICS_ENABLED` is `false`. |
+| Android | `mobile-config/google-services.json` | `medflow-ai-d2e10` | `74785167043` | `package_name`: **`com.Mediflow`** | `oauth_client` is empty (`[]`) — add debug & release **SHA-1 / SHA-256** fingerprints in Firebase Console and re-download `google-services.json` before testing Google Sign-In or Phone OTP. Note uppercase `M` in `com.Mediflow`. |
+| iOS | `mobile-config/GoogleService-Info.plist` | `medflow-ai-d2e10` | `74785167043` | `BUNDLE_ID`: **`com.mediflow`** | Lowercase `m` (`com.mediflow`, differs in casing from Android's `com.Mediflow`). `IS_ANALYTICS_ENABLED` is `false`. |
 
 ---
```

### New file `.github/workflows/ci.yml`

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: npm run lint
      - run: npm test
      - run: npm run build
      - run: npm run audit:prod
        continue-on-error: true
```

### New file `README.md`

````markdown
# MediFlow AI

Hospital operations platform: queue management, appointments, pharmacy, private medical-record sharing, indoor navigation and a Gemini operational assistant.

**Stack:** React + Vite (client) · Express + TypeScript (API) · Firebase Auth · Supabase PostgreSQL with Row Level Security · Gemini (server-side only).

## Setup
```bash
bun install            # or npm install
cp .env.example .env.local   # fill in values; never commit real secrets
npm run dev            # http://localhost:3000
```

## Scripts
| Script | Purpose |
|---|---|
| `npm run dev` | API + Vite dev server |
| `npm run build` | Production client build (no source maps) |
| `npm start` | Production server (`NODE_ENV=production`) |
| `npm run lint` | Type-check |
| `npm test` | API & domain regression tests |

## Security notes
- All `/api` data routes require a verified Firebase ID token; roles and hospital scope come from the server, never from the request body.
- Production refuses to start if required secrets are missing or demo mode is on (`assertProductionSecurityConfig`).
- CORS allows exact origins only (`APP_URL`, `ALLOWED_ORIGINS`). A strict CSP is enforced in production; set `CSP_REPORT_ONLY=true` to trial changes.
- The rate limiter is per-instance memory; use a shared store when running more than one instance.
- Mobile Firebase configs live in `mobile-config/` (not served publicly). Restrict all Firebase/Google keys in the Cloud Console and enable App Check.
- `/api/health` is minimal and public; `/api/health/details` is Super Admin only.

See `DEPLOYMENT.md` and `FIREBASE_MULTIPLATFORM.md`.
````
