# Operations runbook

- **Deploy**: `docker build -t mediflow .` then run with all env vars from `.env.example`
  (production config guard refuses to start if unsafe settings are present).
- **Health**: `/api/health` (public, minimal); details only for super-admin.
- **Incident (suspected breach)**: super-admin → Security activity → "Sign out everywhere";
  rotate Firebase/Supabase service keys; run audit-chain verify (`/api/platform/audit-logs/verify`);
  preserve logs; follow `docs/SECURITY_ALERTS.md`.
- **Backups/restore**: Supabase PITR (paid plan) or scheduled `pg_dump`; test a restore quarterly.
- **Known gaps (honest)**: no formal pentest, no load test, no HIPAA/DPDP legal review,
  no live-account verification of Firebase MFA/App Check. Do not store real patient data until done.
