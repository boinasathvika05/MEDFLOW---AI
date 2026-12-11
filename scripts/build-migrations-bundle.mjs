// Concatenates supabase/migrations/*.sql into one paste-able file for the Supabase SQL editor.
import fs from 'node:fs';
import path from 'node:path';
const dir = path.resolve('supabase/migrations');
const allFiles = fs.readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
const files = allFiles.filter((f) => Number(f.slice(0, 3)) <= 10);
const featureFiles = allFiles.filter((f) => Number(f.slice(0, 3)) >= 11);
let outAll = '-- Waitless Turn: ALL MIGRATIONS 001..010 (generated; do not edit by hand)\n-- Run `supabase/scripts/migration_status.sql` first to see which are already applied.\n-- BACK UP FIRST. Safe to re-run: every migration is idempotent.\n\n';
for (const f of files) outAll += `-- ===== ${f} =====\n${fs.readFileSync(path.join(dir, f), 'utf8').trim()}\n\n`;
fs.writeFileSync(path.resolve('supabase/ALL_MIGRATIONS_001_to_010.sql'), outAll);

const catchupFiles = files.filter((f) => Number(f.slice(0, 3)) >= 4);
let outCatchup = '-- Waitless Turn: CATCH-UP MIGRATIONS 004..010 (generated; do not edit by hand)\n-- Use when Migrations 001..003 are already applied and Migrations 004..010 are missing.\n-- Creates all 8 missing tables (hospital_subscriptions, user_branch_memberships,\n-- user_session_revocations, user_login_history, indoor_floors, indoor_navigation_nodes,\n-- indoor_navigation_edges, indoor_positioning_beacons), RLS, RPCs, hash chain & least-privilege grants.\n-- Preserves 100% of existing rows. Safe to re-run (idempotent).\n\n';
for (const f of catchupFiles) outCatchup += `-- ===== ${f} =====\n${fs.readFileSync(path.join(dir, f), 'utf8').trim()}\n\n`;
fs.writeFileSync(path.resolve('supabase/MIGRATIONS_004_to_010_CATCHUP.sql'), outCatchup);

let outFeat = '-- Waitless Turn: FEATURE MIGRATIONS 011..016 (attendance, e-prescriptions, document reminders, invoices, billing profile, diagnostics, ABHA)\n-- Apply AFTER 001..010. Additive and idempotent. BACK UP FIRST.\n\n';
for (const f of featureFiles) outFeat += `-- ===== ${f} =====\n${fs.readFileSync(path.join(dir, f), 'utf8').trim()}\n\n`;
fs.writeFileSync(path.resolve('supabase/FEATURE_MIGRATIONS_011_to_017.sql'), outFeat);
console.log(`bundles written: ALL (${files.length} files), CATCHUP 004..010 (${catchupFiles.length} files)`);
