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
