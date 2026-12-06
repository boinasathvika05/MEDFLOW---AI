/**
 * Migration chain test: proves 001..010 apply cleanly (a) fresh, (b) a second time
 * (idempotent re-run), and (c) in two phases (001-003 first, then 004-010) like a
 * database that was only partly migrated.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const DIR = path.resolve('supabase/migrations');

const PREREQ = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create or replace function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;
  grant usage on schema auth to authenticated, anon, service_role;
  grant execute on function auth.jwt() to authenticated, anon, service_role;
  grant usage on schema public to authenticated, anon, service_role;
  create schema if not exists storage;
  create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
  create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null, created_at timestamptz not null default now());
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
  grant select on storage.buckets to anon, authenticated, service_role;
  do $$ begin if not exists (select 1 from pg_publication where pubname='supabase_realtime') then create publication supabase_realtime; end if; end $$;
`;

let failed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); console.log(`  PASS ${name}`); }
  catch (e) { failed++; console.error(`  FAIL ${name}\n    ${(e as Error).message}`); }
}

async function fresh(): Promise<PGlite> {
  const pg = new PGlite({ extensions: { pgcrypto } });
  await pg.waitReady;
  await pg.exec(PREREQ);
  return pg;
}

async function apply(pg: PGlite, file: string) {
  const sql = await fs.readFile(path.join(DIR, file), 'utf8');
  try { await pg.exec(sql); }
  catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
}

async function main() {
  const files = (await fs.readdir(DIR)).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
  assert.equal(files.length, 10, 'expected migrations 001..010');

  await test('fresh apply 001..010 succeeds in order', async () => {
    const pg = await fresh();
    for (const f of files) await apply(pg, f);
    const r = await pg.query<{ n: number }>(`select count(*)::int n from pg_proc where proname in ('verify_audit_log_chain','compute_audit_log_hash')`);
    assert.equal(r.rows[0].n, 2, '009 audit chain functions missing');
    await pg.close();
  });

  await test('re-running every migration a second time is idempotent', async () => {
    const pg = await fresh();
    for (const f of files) await apply(pg, f);
    for (const f of files) await apply(pg, f);
    await pg.close();
  });

  await test('partial database: 001-003 first, 004-010 afterwards', async () => {
    const pg = await fresh();
    for (const f of files.slice(0, 3)) await apply(pg, f);
    for (const f of files.slice(3)) await apply(pg, f);
    const r = await pg.query<{ c: number }>(`select count(*)::int c from information_schema.columns where table_name='audit_logs' and column_name in ('chain_seq','prev_hash','entry_hash')`);
    assert.equal(r.rows[0].c, 3);
    await pg.close();
  });

  await test('010 can be applied alone on top of 001-009 (already-deployed DB)', async () => {
    const pg = await fresh();
    for (const f of files.slice(0, 9)) await apply(pg, f);
    await apply(pg, files[9]);
    await pg.close();
  });

  await test('all-in-one bundle equals concatenation of migrations (no drift)', async () => {
    const bundle = await fs.readFile(path.resolve('supabase/ALL_MIGRATIONS_001_to_010.sql'), 'utf8');
    for (const f of files) {
      const body = (await fs.readFile(path.join(DIR, f), 'utf8')).trim();
      assert.ok(bundle.includes(body), `bundle is stale: ${f} differs; run npm run build:migrations-bundle`);
    }
  });

  if (failed) { console.error(`\nmigration-chain: ${failed} failed`); process.exit(1); }
  console.log('\nmigration-chain: all passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
