# Supabase migrations 001–010

1. **Back up** (Supabase Dashboard → Database → Backups, or `pg_dump`).
2. SQL Editor → run `supabase/scripts/migration_status.sql`. Rows with `applied = false` are missing.
3. Easiest: paste the whole `supabase/ALL_MIGRATIONS_001_to_010.sql` and run. Every migration is
   idempotent (tested: fresh, re-run, and 001–003-then-004–010 in `tests/migration-chain.test.ts`).
   Or run the files one at a time, strictly in order 001 → 010.
4. If 006 or 007 stops with a data error, run `supabase/scripts/preflight_migration_006.sql` /
   `preflight_migration_007.sql`, fix the listed rows, rerun.
5. Run `supabase/scripts/verify_migrations.sql` and `migration_status.sql` again; all must pass.
6. If any statement errors, copy the exact error text + file name and report it; do not skip ahead.

Regenerate the bundle after editing any migration: `npm run build:migrations-bundle`
(CI fails if it is stale).
