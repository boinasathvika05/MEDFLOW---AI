import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { AddressInfo } from 'node:net';
import { createOwnerEntryGate, getOwnerLoginPath, withOwnerFlags } from '../server/middleware/ownerEntry';

let passed = 0;
let failed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`  PASS  ${name}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${(e as Error).message}`); }
}

const HTML = '<html><head><title>x</title></head><body>app</body></html>';
const SECRET = '/ops-k8f2x9q1m7/login';

async function serve(secret: string | undefined) {
  const app = express();
  app.use(createOwnerEntryGate(async () => HTML, secret ?? ''));
  app.get('*', (_req, res) => res.status(200).end(withOwnerFlags(HTML, false, Boolean(getOwnerLoginPath(secret ?? '')))));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const get = (url: string) => fetch(url, { redirect: 'manual' });

async function main() {
  console.log('\nOwner entrance suite\n');

  await t('Validates secret paths and normalizes bare secrets missing a leading slash', () => {
    assert.equal(getOwnerLoginPath('/short'), null);
    assert.equal(getOwnerLoginPath('short'), null);
    assert.equal(getOwnerLoginPath('/has space and ?chars'), null);
    assert.equal(getOwnerLoginPath('/super-admin/login'), null);
    assert.equal(getOwnerLoginPath('none'), null);
    assert.equal(getOwnerLoginPath(''), null);
    assert.equal(getOwnerLoginPath('no-slash-prefix-123456'), '/no-slash-prefix-123456');
    assert.equal(getOwnerLoginPath(SECRET), SECRET);
  });

  const on = await serve(SECRET);
  await t('Secret path serves the app with CSP-safe meta owner-entry flag and no-store/noindex', async () => {
    const r = await get(on.base + SECRET);
    const body = await r.text();
    assert.equal(r.status, 200);
    assert.ok(body.includes('<meta name="mf-owner-entry" content="1">'));
    assert.ok(body.includes('<meta name="mf-hide-owner" content="1">'));
    assert.ok(!body.includes('<script>'));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
  });
  await t('Trailing slash on the secret path also works', async () => {
    const r = await get(on.base + SECRET + '/');
    assert.ok((await r.text()).includes('<meta name="mf-owner-entry" content="1">'));
  });
  await t('Default /super-admin/login redirects to the landing page (any case)', async () => {
    for (const p of ['/super-admin/login', '/Super-Admin/Login/']) {
      const r = await get(on.base + p);
      assert.equal(r.status, 302);
      assert.equal(r.headers.get('location'), '/');
    }
  });
  await t('Normal pages get the hide flag but NEVER the owner-entry flag or the secret', async () => {
    const body = await (await get(on.base + '/doctor/login')).text();
    assert.ok(body.includes('<meta name="mf-hide-owner" content="1">'));
    assert.ok(!body.includes('mf-owner-entry'));
    assert.ok(!body.includes('<script>'));
    assert.ok(!body.includes('ops-k8f2x9q1m7'));
  });
  await t('A near-miss path does not open the owner login', async () => {
    const body = await (await get(on.base + '/ops-k8f2x9q1m7/logins')).text();
    assert.ok(!body.includes('mf-owner-entry'));
  });
  await on.close();

  const off = await serve(undefined);
  await t('Without a secret configured nothing changes (no flags, no redirect)', async () => {
    const r = await get(off.base + '/super-admin/login');
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(!body.includes('mf-hide-owner'));
    assert.ok(!body.includes('mf-owner-entry'));
  });
  await off.close();

  console.log(`\nOwner entrance suite: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}
main();
