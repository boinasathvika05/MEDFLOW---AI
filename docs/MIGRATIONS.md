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

## Known drift: 002 applied from an older variant (fixed)

Symptom: migration 004 failed with `42830 no unique constraint matching given keys for referenced table "hospital_branches"`, so 004–010 never applied.

Cause: some databases had 002 applied from an older variant that lacked the composite tenant `UNIQUE (hospital_id, id)` / `FOREIGN KEY` constraints. `create table if not exists` can't add constraints to an existing table, so re-running 002 changes nothing.

Fix: migration 004 now starts with a self-heal block that adds any missing composite constraints (idempotent). `supabase/scripts/catchup_002_composite_constraints.sql` is the same block, runnable standalone. `tests/migration-chain.test.ts` covers the drifted-database case.

Live project status (Dec 2026): 001–010 all applied and verified (42 public tables, RLS on every table, anon holds no table privileges, audit hash chain verified, all storage buckets private).
