# MediFlow AI — Production Deployment & Operations Guide

## 1. Architecture Overview
- **Frontend**: React + TypeScript + Vite SPA serving 6 isolated portals (`/super-admin`, `/admin`, `/receptionist`, `/doctor`, `/pharmacist`, `/patient`) plus `/hospital/register`.
- **Authentication**: Firebase Authentication (`firebase-applet-config.json`) supporting Google Sign-In, Email/Password, Password Reset, Email Verification, and real Phone SMS OTP (with reCAPTCHA). Backend verifies every `Authorization: Bearer <Firebase ID Token>` via Firebase Admin SDK (`verifyIdToken`) and resolves authoritative roles and tenant memberships from PostgreSQL.
- **Database & Realtime**: Supabase PostgreSQL with migrations `001`–`004` (34 tables, composite tenant foreign keys, complete row-level security policies, transactional `SELECT ... FOR UPDATE` RPCs, and `supabase_realtime` publication).
- **Private Storage**: Private Supabase Storage buckets (`hospital-verification-docs` and `private-medical-records`, `public = false`, 10 MB limit, PDF/JPEG/PNG with server-side magic-byte validation and short-lived signed URLs).

---

## 2. Firebase Console Setup (Required for Real-Time Auth & SMS OTP)
Open Firebase Console for project `gen-lang-client-0513807718`:
1. **Authentication → Sign-in method**:
   - Enable **Google** (for Platform Super Admin & staff/patient SSO).
   - Enable **Email/Password** (for Hospital Admin, Receptionist, Doctor, Pharmacist, and Patient accounts).
   - Enable **Phone** (for real Patient SMS OTP via reCAPTCHA). Note: Real SMS delivery may require Blaze billing quota; Firebase also lets you configure test phone numbers for QA under Phone → Phone numbers for testing.
2. **Authentication → Settings → Authorized domains**:
   - Add your deployed production domain(s) (and AI Studio preview host if different from `localhost`).

---

## 3. Supabase Database & Storage Setup
Run the SQL migrations in exact order inside **Supabase SQL Editor**:
1. `supabase/migrations/001_mediflow_phase1_schema.sql`
2. `supabase/migrations/002_mediflow_clinical_operations_schema.sql`
3. `supabase/migrations/003_mediflow_pharmacy_and_medical_records_schema.sql`
4. `supabase/migrations/004_mediflow_rls_and_transactional_ops.sql`

Then run the read-only verification script:
- `supabase/scripts/verify_migrations.sql`
Confirm:
- All 34 tables exist with `rowsecurity = true` and policies applied.
- Composite tenant foreign keys exist across branches, departments, doctors, appointments, visits, queue sessions/entries/events, pharmacy, and medical records.
- Both storage buckets (`hospital-verification-docs`, `private-medical-records`) exist with `public = false`.
- `supabase_realtime` publication includes `queue_sessions`, `queue_entries`, `notifications`, `pharmacy_orders`, `document_access_requests`, and `document_access_sessions`.

---

## 4. Environment Variables (Runtime Secrets)
Configure these in your hosting environment (never commit secrets to git):

| Variable | Scope | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Server-only | Supabase project origin (`https://<ref>.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Server-only | Supabase publishable/anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | Trusted server-side database & private storage signed URLs |
| `SUPABASE_JWT_SECRET` | Server-only | Optional JWT secret for minting short-lived Firebase-to-Supabase Realtime bridge tokens (`POST /api/auth/realtime-token`) |
| `VITE_SUPABASE_URL` | Client-safe | Enables browser Supabase Realtime subscriptions |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Client-safe | Browser Realtime client key (never service role!) |
| `PLATFORM_SUPER_ADMIN_EMAIL` | Server-only | Single owner email allowed Platform Super Admin access |
| `DOCUMENT_SIGNING_SECRET` | Server-only | 32+ byte random hex string for HMAC stream tokens |
| `GEMINI_API_KEY` | Server-only | Enables live Gemini operational AI assistant (`/api/ai/chat`) |
| `APP_URL` / `ALLOWED_ORIGINS` | Server-only | Trusted origins for CORS allowlist |
| `TEST_DATABASE_URL` | Test/CI only | Disposable PostgreSQL test database URL for running `tests/postgres-rls-integration.test.ts` (never production) |
| `VITE_ENABLE_DEMO_MODE` | Client | Must remain `"false"` in production |

---

## 5. Build, Health Check & Backup / Recovery
- **Install & Build**: `npm install && npm run build`
- **Run API & Domain Regression Tests**: `npx tsx tests/security-and-domain.test.ts`
- **Run Real PostgreSQL RLS Integration Tests** (disposable test DB only): `TEST_DATABASE_URL="postgresql://..." npx tsx tests/postgres-rls-integration.test.ts`
- **Start Production**: `NODE_ENV=production npm start`
- **Health Probes**:
  - `GET /api/health` — verifies `applicationRunning`, `databaseReachable`, `databaseSchemaReady`, `authenticationConfigured`, `storageConfigured`, `realtimeConfigured`, `aiConfigured`, and `productionReady`.
  - `GET /api/supabase/health` — read-only Supabase connectivity check.
- **Backup & Recovery**:
  - Enable automated daily Point-in-Time Recovery (PITR) backups in Supabase Pro/Team for PostgreSQL.
  - Retain `audit_logs`, `queue_events`, `pharmacy_inventory_logs`, and `document_access_events` as immutable append-only audit trails.
  - Rotate `DOCUMENT_SIGNING_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` immediately if a credential leak is suspected; previously issued signed URLs expire automatically within 5 minutes.
