import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

let passed = 0;
let failed = 0;
async function t(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`  PASS  ${name}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${(e as Error).message}`); }
}

const db = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  create or replace function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public bool default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid);
  alter table storage.objects enable row level security;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`);
const dir = path.resolve('supabase/migrations');
for (const f of (await fs.readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) {
  await db.exec(await fs.readFile(path.join(dir, f), 'utf8'));
}
const verify = async () =>
  (await db.query<{ ok: boolean; rows_checked: string; first_broken_seq: string | null }>('select * from public.verify_audit_log_chain()')).rows[0];
const insert = async (n: number) => {
  for (let i = 0; i < n; i++) {
    await db.query(
      "insert into public.audit_logs(actor_role, action, target_type, target_id, details) values ('t', 'ACT'||$1::text, 'tt', 'id'||$1::text, $2::jsonb)",
      [i, JSON.stringify({ i })]
    );
  }
};

await t('All migrations 001..009 apply cleanly and 009 is idempotent', async () => {
  await db.exec(await fs.readFile(path.join(dir, '009_mediflow_audit_hash_chain_and_indexes.sql'), 'utf8'));
});

await t('Untouched chain verifies; first row has no prev_hash, later rows link to it', async () => {
  await insert(5);
  const v = await verify();
  assert.equal(v.ok, true);
  assert.equal(Number(v.rows_checked), 5);
  const rows = (await db.query<{ prev_hash: string | null; row_hash: string }>('select prev_hash, row_hash from public.audit_logs order by chain_seq')).rows;
  assert.equal(rows[0].prev_hash, null);
  assert.equal(rows[1].prev_hash, rows[0].row_hash);
});

await t('Rows inserted by a role whose RLS hides old rows still extend ONE unbroken chain', async () => {
  // Test-only policy so `authenticated` may insert; the SELECT policy (super-admin only) still hides every
  // existing row from it, which is exactly the situation that would fork the chain without SECURITY DEFINER.
  await db.exec('create policy test_chain_insert on public.audit_logs for insert to authenticated with check (true)');
  const before = Number((await verify()).rows_checked);
  await db.exec('set role authenticated');
  try {
    const visible = await db.query('select count(*)::int as c from public.audit_logs');
    assert.equal((visible.rows[0] as { c: number }).c, 0, 'precondition: RLS hides existing rows from this role');
    await db.query("insert into public.audit_logs(actor_role, action, target_type, target_id) values ('patient','LOW_PRIV','tt','x')");
    await db.query("insert into public.audit_logs(actor_role, action, target_type, target_id) values ('patient','LOW_PRIV2','tt','y')");
  } finally {
    await db.exec('reset role');
    await db.exec('drop policy test_chain_insert on public.audit_logs');
  }
  const v = await verify();
  assert.equal(v.ok, true, 'chain must stay unbroken when a low-privilege role inserts');
  assert.equal(Number(v.rows_checked), before + 2);
});

await t('Append-only trigger still blocks UPDATE and DELETE', async () => {
  await assert.rejects(() => db.query("update public.audit_logs set action = 'X'"), /append-only/);
  await assert.rejects(() => db.query('delete from public.audit_logs'), /append-only/);
});

await t('Chain detects an edited row (even when an admin bypasses the trigger)', async () => {
  await db.exec('alter table public.audit_logs disable trigger user');
  await db.query("update public.audit_logs set action = 'HACKED' where chain_seq = (select chain_seq from public.audit_logs order by chain_seq offset 2 limit 1)");
  const v = await verify();
  assert.equal(v.ok, false);
  assert.ok(v.first_broken_seq !== null);
  await db.query("update public.audit_logs set action = 'ACT2' where action = 'HACKED'");
  assert.equal((await verify()).ok, true, 'restoring the original value restores the chain');
});

await t('Chain detects a deleted row', async () => {
  await db.query('delete from public.audit_logs where chain_seq = (select chain_seq from public.audit_logs order by chain_seq offset 1 limit 1)');
  assert.equal((await verify()).ok, false);
  await db.exec('alter table public.audit_logs enable trigger user');
});

await t('Only service_role may run verify_audit_log_chain (anon and authenticated refused)', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    try { await assert.rejects(() => db.query('select * from public.verify_audit_log_chain()'), /permission denied/); }
    finally { await db.exec('reset role'); }
  }
});

console.log(`\nAudit chain suite: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
