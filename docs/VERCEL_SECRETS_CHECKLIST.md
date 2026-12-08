# MediFlow AI — Production Secrets & Vercel Deployment Checklist

> **Security Notice:** This document intentionally contains **placeholders only — never commit real secret values to Git.**
> Fill in your real values only inside a password manager (e.g., 1Password / Bitwarden) and in **Vercel → Project Settings → Environment Variables** (or a local gitignored `.env.production.local` file for one-time Vercel import, then delete the local file).

---

## 1. Generate Fresh Cryptographic Secrets Locally

Run these commands on your own machine to generate strong, unique random secrets (never reuse the same key for two variables):

```bash
# 1. DOCUMENT_SIGNING_SECRET (required — 64 hex chars / 32 bytes)
openssl rand -hex 32

# 2. FIELD_ENCRYPTION_KEY (recommended — 64 hex chars for AES-256-GCM PHI encryption)
openssl rand -hex 32

# 3. OWNER_COOKIE_SECRET (optional — if using owner stealth entry / knock phrase)
openssl rand -hex 32

# 4. DEMO_SESSION_SECRET (only needed if ENABLE_DEMO_ENVIRONMENT="true")
openssl rand -hex 32
```

---

## 2. Where to Retrieve Each Secret

### Supabase (`https://supabase.com/dashboard` → Project → **Settings → API**)
| Variable | Scope | Where to find it |
|---|---|---|
| `SUPABASE_URL` | Server | Project URL (`https://<project-ref>.supabase.co`) |
| `VITE_SUPABASE_URL` | Client (public) | Same Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Server | Publishable / `anon` public key (`sb_publishable_...`) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Client (public) | Same Publishable / `anon` public key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server ONLY** | Secret / `service_role` key (`sb_secret_...` or service_role JWT) — **NEVER put in `VITE_*`** |
| `SUPABASE_JWT_SECRET` | **Server ONLY** | Optional — Project Settings → API → JWT Secret (for Realtime bridge tokens) |

### Firebase (`https://console.firebase.google.com` → Project → **Project Settings → General → Your apps**)
| Variable | Scope | Where to find it |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Server | Project ID |
| `VITE_FIREBASE_API_KEY` | Client (public) | Web app config `apiKey` |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client (public) | Web app config `authDomain` |
| `VITE_FIREBASE_PROJECT_ID` | Client (public) | Web app config `projectId` |
| `VITE_FIREBASE_STORAGE_BUCKET` | Client (public) | Web app config `storageBucket` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Client (public) | Web app config `messagingSenderId` |
| `VITE_FIREBASE_APP_ID` | Client (public) | Web app config `appId` |
| `VITE_FIREBASE_MEASUREMENT_ID` | Client (public) | Optional — Web app config `measurementId` |
| `VITE_FIREBASE_ENABLE_ANALYTICS` | Client (public) | `false` (or `true` if using GA) |

### Platform Owner & Core App Config
| Variable | Scope | Requirement |
|---|---|---|
| `NODE_ENV` | Server | `production` |
| `APP_URL` | Server | Canonical public HTTPS URL (e.g. `https://your-app.vercel.app`, no `*`, no `localhost`) |
| `ALLOWED_ORIGINS` | Server | Comma-separated trusted HTTPS origins (include `APP_URL`) |
| `PLATFORM_SUPER_ADMIN_EMAIL` | **Server ONLY** | Verified email address of the single Platform Super Admin owner |
| `DOCUMENT_SIGNING_SECRET` | **Server ONLY** | 32+ chars from `openssl rand -hex 32` (must differ from `SUPABASE_SERVICE_ROLE_KEY`) |
| `FIELD_ENCRYPTION_KEY` | **Server ONLY** | 64-char hex or 32-byte base64 key from `openssl rand -hex 32` |
| `VITE_ENABLE_DEMO_MODE` | Client (public) | **Must be `false` in production** (server refuses to start if `true`) |
| `ENABLE_DEMO_ENVIRONMENT` | Server | `false` in production (`DISABLE_DEMO_ENVIRONMENT="true"` forces it off everywhere) |

### Optional Production Services & Security Controls
| Variable | Scope | Where to find it / Notes |
|---|---|---|
| `GEMINI_API_KEY` | **Server ONLY** | Google AI Studio API key (for AI Operational Assistant) |
| `UPSTASH_REDIS_REST_URL` | **Server ONLY** | Upstash Console → Redis DB → REST URL (distributed rate limiting) |
| `UPSTASH_REDIS_REST_TOKEN` | **Server ONLY** | Upstash Console → Redis DB → REST Token |
| `RESEND_API_KEY` | **Server ONLY** | Resend Dashboard → API Keys (security alert emails) |
| `SECURITY_ALERT_EMAIL` | **Server ONLY** | Email address to receive owner security alerts |
| `SECURITY_ALERT_FROM` | **Server ONLY** | Verified Resend sender (e.g. `MediFlow Security <security@yourdomain.com>`) |
| `SECURITY_ALERT_WEBHOOK_URL` | **Server ONLY** | Optional Slack / Discord / ntfy.sh webhook URL |
| `SUPER_ADMIN_ALLOWED_IPS` | **Server ONLY** | Optional comma-separated IPv4/IPv6/CIDR allowlist |
| `SUPER_ADMIN_REQUIRE_HARDWARE_KEY` | **Server ONLY** | `false` (set `true` to require WebAuthn/passkey MFA) |
| `SUPER_ADMIN_LOGIN_PATH` | **Server ONLY** | Optional secret owner URL path (12+ chars of letters/digits/`-`/`_`) |
| `SUPER_ADMIN_KNOCK_PHRASE` | **Server ONLY** | Optional secret 12+ char unlock phrase typed on landing page |
| `OWNER_COOKIE_SECRET` | **Server ONLY** | Optional 64-char hex secret from `openssl rand -hex 32` |
| `VITE_FIREBASE_ENABLE_APP_CHECK` | Client (public) | `false` (if `true`, also set `VITE_FIREBASE_APP_CHECK_SITE_KEY`, `VITE_FIREBASE_APP_CHECK_ALLOWED_HOSTS`, and server `APP_CHECK_ENFORCE="true"`) |

---

## 3. Ready-to-Fill Template for Vercel Import

Copy the block below into a temporary local file **outside Git** (or directly into your password manager), fill in the values, and upload via **Vercel → Project Settings → Environment Variables → Import .env**:

```dotenv
# === REQUIRED SERVER CONFIG ===
NODE_ENV="production"
APP_URL="https://YOUR-DOMAIN.vercel.app"
ALLOWED_ORIGINS="https://YOUR-DOMAIN.vercel.app"
PLATFORM_SUPER_ADMIN_EMAIL="owner@yourdomain.com"
DOCUMENT_SIGNING_SECRET="PASTE_OPENSSL_RAND_HEX_32_OUTPUT"
FIELD_ENCRYPTION_KEY="PASTE_SECOND_OPENSSL_RAND_HEX_32_OUTPUT"

# === SUPABASE (SERVER-ONLY) ===
SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
SUPABASE_PUBLISHABLE_KEY="sb_publishable_YOUR_KEY"
SUPABASE_SERVICE_ROLE_KEY="sb_secret_YOUR_SERVICE_ROLE_KEY"
SUPABASE_JWT_SECRET=""

# === SUPABASE (CLIENT PUBLIC) ===
VITE_SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
VITE_SUPABASE_PUBLISHABLE_KEY="sb_publishable_YOUR_KEY"

# === FIREBASE (SERVER + CLIENT PUBLIC) ===
FIREBASE_PROJECT_ID="YOUR_FIREBASE_PROJECT_ID"
VITE_FIREBASE_API_KEY="YOUR_FIREBASE_WEB_API_KEY"
VITE_FIREBASE_AUTH_DOMAIN="YOUR_FIREBASE_PROJECT_ID.firebaseapp.com"
VITE_FIREBASE_PROJECT_ID="YOUR_FIREBASE_PROJECT_ID"
VITE_FIREBASE_STORAGE_BUCKET="YOUR_FIREBASE_PROJECT_ID.firebasestorage.app"
VITE_FIREBASE_MESSAGING_SENDER_ID="YOUR_MESSAGING_SENDER_ID"
VITE_FIREBASE_APP_ID="YOUR_FIREBASE_APP_ID"
VITE_FIREBASE_MEASUREMENT_ID=""
VITE_FIREBASE_ENABLE_ANALYTICS="false"

# === RUNTIME MODE ===
VITE_ENABLE_DEMO_MODE="false"
ENABLE_DEMO_ENVIRONMENT="false"
DISABLE_DEMO_ENVIRONMENT="true"

# === OPTIONAL: AI, RATE LIMITING, ALERTS & OWNER ENTRY ===
GEMINI_API_KEY=""
UPSTASH_REDIS_REST_URL=""
UPSTASH_REDIS_REST_TOKEN=""
RESEND_API_KEY=""
SECURITY_ALERT_EMAIL=""
SECURITY_ALERT_FROM="MediFlow Security <security@yourdomain.com>"
SECURITY_ALERT_WEBHOOK_URL=""
SUPER_ADMIN_ALLOWED_IPS=""
SUPER_ADMIN_REQUIRE_HARDWARE_KEY="false"
SUPER_ADMIN_LOGIN_PATH=""
SUPER_ADMIN_KNOCK_PHRASE=""
OWNER_COOKIE_SECRET=""
VITE_FIREBASE_ENABLE_APP_CHECK="false"
VITE_FIREBASE_APP_CHECK_SITE_KEY=""
VITE_FIREBASE_APP_CHECK_ALLOWED_HOSTS=""
APP_CHECK_ENFORCE="false"
```

---

## 4. Safe Storage & Rotation Checklist

1. Store the filled-in values in a dedicated vault entry in your password manager (1Password, Bitwarden, or Google Secret Manager).
2. Add them to **Vercel → Project Settings → Environment Variables** scoped to **Production** (and Preview if desired, using non-production credentials for Preview).
3. Delete any temporary local `.env.production.local` file after importing into Vercel.
4. Keep `.env` in `.gitignore` and never commit real credentials to Git.
5. If any key is ever exposed, immediately rotate `SUPABASE_SERVICE_ROLE_KEY`, `DOCUMENT_SIGNING_SECRET`, `FIELD_ENCRYPTION_KEY`, and `GEMINI_API_KEY` and use **Super Admin → Security Activity → Sign out everywhere**.
