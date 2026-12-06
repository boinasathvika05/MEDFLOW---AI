# MediFlow AI — Production Deployment & Operations Guide

## 1. Architecture Overview
- **Frontend**: React + TypeScript + Vite SPA serving 6 isolated portals (`/super-admin`, `/admin`, `/receptionist`, `/doctor`, `/pharmacist`, `/patient`) plus `/hospital/register`.
- **Authentication**: Firebase Authentication (`firebase-applet-config.json`) supporting Google Sign-In, Email/Password, Password Reset, Email Verification, and real Phone SMS OTP (with reCAPTCHA). Backend verifies every `Authorization: Bearer <Firebase ID Token>` via Firebase Admin SDK (`verifyIdToken`) and resolves authoritative roles and tenant memberships from PostgreSQL.
- **Database & Realtime**: Supabase PostgreSQL with migrations `001`–`004` (34 tables, composite tenant foreign keys, complete row-level security policies, transactional `SELECT ... FOR UPDATE` RPCs, and `supabase_realtime` publication).
- **Private Storage**: Private Supabase Storage buckets (`hospital-verification-docs` and `private-medical-records`, `public = false`, 10 MB limit, PDF/JPEG/PNG with server-side magic-byte validation and short-lived signed URLs).

---

## 2. Firebase Console Setup (Unified Web, Android & iOS — `medflow-ai-d2e10`)
Open Firebase Console for your Firebase project (e.g., `medflow-ai-d2e10`):
1. **Authentication → Sign-in method**:
   - Enable **Google** (for Platform Super Admin & staff/patient SSO).
   - Enable **Email/Password** (for Hospital Admin, Receptionist, Doctor, Pharmacist, and Patient accounts).
   - Enable **Phone** (for real Patient SMS OTP via reCAPTCHA). Note: Real SMS delivery requires Blaze billing quota; Firebase also lets you configure test phone numbers for QA under Phone → Phone numbers for testing.
2. **Authentication → Settings → Authorized domains**:
   - Add your deployed production domain(s) and AI Studio preview host(s) (`*.run.app`) alongside `localhost`.
3. **Mobile Apps (when Android/iOS native builds are added)**:
   - See `FIREBASE_MULTIPLATFORM.md` for exact `android/app/google-services.json`, `GoogleService-Info.plist`, SHA-1/SHA-256 fingerprints, APNs key, Gradle BoM `35.2.0`, and Swift Package Manager setup.

---

## 3. Supabase Database & Storage Setup
Run the SQL migrations in exact order inside **Supabase SQL Editor**:
1. `supabase/migrations/001_mediflow_phase1_schema.sql`
2. `supabase/migrations/002_mediflow_clinical_operations_schema.sql`
3. `supabase/migrations/003_mediflow_pharmacy_and_medical_records_schema.sql`
4. `supabase/migrations/004_mediflow_rls_and_transactional_ops.sql`
5. `supabase/migrations/005_mediflow_enterprise_expansion.sql`
6. `supabase/migrations/006_mediflow_patient_registration_approval.sql`
7. `supabase/migrations/007_mediflow_rls_fk_and_schema_hardening.sql`
8. `supabase/migrations/008_mediflow_anon_lockdown.sql`
9. `supabase/migrations/009_mediflow_audit_hash_chain_encryption_and_retention.sql`

Then run the read-only verification and audit scripts:
- `supabase/scripts/verify_migrations.sql`
- `supabase/scripts/security_audit.sql` (queries 1–3 and 5–7 must return zero rows)
Confirm:
- All 42 public tables exist with `rowsecurity = true` and policies applied; `anon` and `PUBLIC` have zero privileges.
- Composite tenant foreign keys exist across branches, departments, doctors, appointments, visits, queue sessions/entries/events, pharmacy, medical records, and indoor navigation.
- All 5 private storage buckets (`hospital-verification-docs`, `private-medical-records`, `private-prescriptions`, `hospital-assets`, `patient-avatars`) exist with `public = false`.
- `supabase_realtime` publication includes `appointments`, `queue_sessions`, `queue_entries`, `notifications`, `pharmacy_orders`, `document_access_requests`, `document_access_sessions`, and `patient_hospital_registrations`.

---

## 4. Environment Variables (Runtime Secrets)
Configure these in your hosting environment (never commit secrets to git):

| Variable | Scope | Purpose |
| --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | Client-safe | Firebase Web SDK API key (`medflow-ai-d2e10`) |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client-safe | Firebase Auth domain (`medflow-ai-d2e10.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | Client-safe | Firebase Project ID (`medflow-ai-d2e10`) |
| `VITE_FIREBASE_STORAGE_BUCKET` | Client-safe | Firebase Storage bucket (`medflow-ai-d2e10.firebasestorage.app`) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Client-safe | Firebase Sender ID (`74785167043`) |
| `VITE_FIREBASE_APP_ID` | Client-safe | Firebase Web App ID |
| `VITE_FIREBASE_MEASUREMENT_ID` | Client-safe | Optional Firebase Analytics Measurement ID |
| `VITE_FIREBASE_APP_CHECK_SITE_KEY` | Client-safe | Optional Firebase App Check reCAPTCHA v3 site key |
| `FIREBASE_PROJECT_ID` | Server-only | Firebase Project ID verified by Express `firebase-admin` (`medflow-ai-d2e10`) |
| `SUPABASE_URL` | Server-only | Supabase project origin (`https://<ref>.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Server-only | Supabase publishable/anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | Trusted server-side database & private storage signed URLs |
| `SUPABASE_JWT_SECRET` | Server-only | Optional JWT secret for minting short-lived Firebase-to-Supabase Realtime bridge tokens (`POST /api/auth/realtime-token`) |
| `VITE_SUPABASE_URL` | Client-safe | Enables browser Supabase Realtime subscriptions |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Client-safe | Browser Realtime client key (never service role!) |
| `PLATFORM_SUPER_ADMIN_EMAIL` | Server-only | Single owner email allowed Platform Super Admin access |
| `DOCUMENT_SIGNING_SECRET` | Server-only | 32+ byte random hex string for HMAC stream tokens |
| `FIELD_ENCRYPTION_KEY` | Server-only | Optional 64-char hex (or 32-byte base64) AES-256-GCM key for sensitive field envelope encryption |
| `GEMINI_API_KEY` | Server-only | Enables live Gemini operational AI assistant (`/api/ai/chat`) |
| `APP_URL` / `ALLOWED_ORIGINS` | Server-only | Trusted origins for CORS allowlist |
| `TEST_DATABASE_URL` | Test/CI only | Disposable PostgreSQL test database URL for running `tests/postgres-rls-integration.test.ts` (never production) |
| `VITE_ENABLE_DEMO_MODE` | Client | Must remain `"false"` in production |

---

## 5. Build, Health Check & Backup / Recovery
- **Install & Build**: `npm install && npm run build`
- **Run API & Domain Regression Tests**: `npx tsx tests/security-and-domain.test.ts`
- **Run Real PostgreSQL RLS Integration Tests** (disposable test DB only): `TEST_DATABASE_URL="postgresql://..." npx tsx tests/postgres-rls-integration.test.ts`
- **Start Production**: `NODE_ENV=production npm start` (runs via tsx)
- **Health Probes**:
  - `GET /api/health` — verifies `applicationRunning`, `databaseReachable`, `databaseSchemaReady`, `authenticationConfigured`, `storageConfigured`, `realtimeConfigured`, `aiConfigured`, and `productionReady`.
  - `GET /api/supabase/health` — read-only Supabase connectivity check.
- **Backup & Recovery**:
  - Enable automated daily Point-in-Time Recovery (PITR) backups in Supabase Pro/Team for PostgreSQL.
  - Retain `audit_logs`, `queue_events`, `pharmacy_inventory_logs`, and `document_access_events` as immutable append-only audit trails.
  - Rotate `DOCUMENT_SIGNING_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` immediately if a credential leak is suspected; previously issued signed URLs expire automatically within 5 minutes.
