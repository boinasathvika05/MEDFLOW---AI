// Concatenates supabase/migrations/*.sql into one paste-able file for the Supabase SQL editor.
import fs from 'node:fs';
import path from 'node:path';
const dir = path.resolve('supabase/migrations');
const files = fs.readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
let out = '-- MediFlow AI: ALL MIGRATIONS 001..010 (generated; do not edit by hand)\n-- Run `supabase/scripts/migration_status.sql` first to see which are already applied.\n-- BACK UP FIRST. Safe to re-run: every migration is idempotent.\n\n';
for (const f of files) out += `-- ===== ${f} =====\n${fs.readFileSync(path.join(dir, f), 'utf8').trim()}\n\n`;
fs.writeFileSync(path.resolve('supabase/ALL_MIGRATIONS_001_to_010.sql'), out);
console.log(`bundle written (${files.length} files)`);
