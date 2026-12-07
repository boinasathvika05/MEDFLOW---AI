import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { AddressInfo } from 'node:net';
import {
  OWNER_COOKIE,
  createControlCenterGate,
  createOwnerEntryGate,
  createOwnerKnockRouter,
  getKnockPhrase,
  getOwnerLoginPath,
  issueOwnerCookieValue,
  phraseMatches,
  verifyOwnerCookieValue,
  withOwnerFlags,
} from '../server/middleware/ownerEntry';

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

  // ---- "Type to unlock" secret phrase ----
  const PHRASE = 'correct horse battery staple 42';
  await t('Phrase config: too short / placeholder values are ignored; withOwnerFlags hides owner when only a phrase is set', () => {
    assert.equal(getKnockPhrase('short'), null);
    assert.equal(getKnockPhrase('none'), null);
    assert.equal(getKnockPhrase(''), null);
    assert.equal(getKnockPhrase(PHRASE), PHRASE);
    process.env.SUPER_ADMIN_KNOCK_PHRASE = PHRASE;
    delete process.env.SUPER_ADMIN_LOGIN_PATH;
    assert.ok(withOwnerFlags(HTML, false).includes('mf-hide-owner'));
  });
  await t('phraseMatches is exact (case, whitespace, type, length)', () => {
    assert.equal(phraseMatches(PHRASE, PHRASE), true);
    assert.equal(phraseMatches(PHRASE.toUpperCase(), PHRASE), false);
    assert.equal(phraseMatches(PHRASE + ' ', PHRASE), false);
    assert.equal(phraseMatches(PHRASE.slice(0, -1), PHRASE), false);
    assert.equal(phraseMatches({ phrase: PHRASE }, PHRASE), false);
    assert.equal(phraseMatches('x'.repeat(5000), PHRASE), false);
    assert.equal(phraseMatches(undefined, PHRASE), false);
  });
  await t('Unlock cookie: valid, expired, tampered, forged and wrong-phrase cookies', () => {
    const now = Date.now();
    const good = issueOwnerCookieValue(PHRASE, now);
    assert.equal(verifyOwnerCookieValue(good, PHRASE, now + 1000), true);
    assert.equal(verifyOwnerCookieValue(good, PHRASE, now + 11 * 60 * 1000), false, 'expires after 10 minutes');
    assert.equal(verifyOwnerCookieValue(good, 'another secret phrase!!', now + 1000), false);
    const [exp, nonce, sig] = good.split('.');
    assert.equal(verifyOwnerCookieValue(`${Number(exp) + 999999999}.${nonce}.${sig}`, PHRASE, now + 1000), false, 'extending expiry breaks the signature');
    assert.equal(verifyOwnerCookieValue(`${exp}.${nonce}.${'0'.repeat(64)}`, PHRASE, now + 1000), false);
    assert.equal(verifyOwnerCookieValue('1.2.3', PHRASE, now), false);
    assert.equal(verifyOwnerCookieValue(undefined, PHRASE, now), false);
    assert.equal(verifyOwnerCookieValue(good, null, now), false);
  });

  async function serveKnock() {
    const app = express();
    app.use(express.json());
    app.use(createOwnerKnockRouter());
    app.get('/control-center', createControlCenterGate(), (_req, res) => res.status(200).end('CONTROL-CENTER'));
    app.get('*', (_req, res) => res.status(200).end('LANDING'));
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
  }
  const knock = serveKnock;
  const k = await knock();
  const post = (phrase: unknown) =>
    fetch(k.base + '/api/owner-entry/knock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phrase }) });

  await t('Wrong phrase: 404, no cookie, same answer as a malformed request (nothing to distinguish)', async () => {
    const r = await post('definitely not the phrase');
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.deepEqual(await r.json(), { ok: false });
  });
  await t('Correct phrase: sets a signed HttpOnly SameSite=Strict cookie that opens /control-center', async () => {
    const r = await post(PHRASE);
    assert.equal(r.status, 200);
    const cookie = r.headers.get('set-cookie') || '';
    assert.ok(cookie.startsWith(OWNER_COOKIE + '='));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    const pair = cookie.split(';')[0];
    assert.equal(await (await fetch(k.base + '/control-center', { headers: { cookie: pair }, redirect: 'manual' })).text(), 'CONTROL-CENTER');
    // status endpoint reports the unlock only for that browser
    assert.deepEqual(await (await fetch(k.base + '/api/owner-entry/status', { headers: { cookie: pair } })).json(), { unlocked: true });
    assert.deepEqual(await (await fetch(k.base + '/api/owner-entry/status')).json(), { unlocked: false });
  });
  await t('/control-center looks nonexistent without a valid cookie (redirects to landing), incl. forged cookies', async () => {
    for (const headers of [{}, { cookie: `${OWNER_COOKIE}=1.2.3` }, { cookie: `${OWNER_COOKIE}=${issueOwnerCookieValue('attacker guessed phrase', Date.now())}` }]) {
      const r = await fetch(k.base + '/control-center', { headers: headers as Record<string, string>, redirect: 'manual' });
      assert.equal(r.status, 302);
      assert.equal(r.headers.get('location'), '/');
    }
  });
  await t('Brute force is throttled: only 5 guesses per 15 minutes per IP, then 429', async () => {
    // 2 knocks used above; allow 3 more, the 6th overall must be refused
    for (let i = 0; i < 3; i++) assert.equal((await post('guess number ' + i + ' of many')).status, 404);
    const blocked = await post(PHRASE);
    assert.equal(blocked.status, 429, 'even the correct phrase is refused while rate limited');
    assert.equal(blocked.headers.get('set-cookie'), null);
  });
  await k.close();

  await t('With no phrase configured the knock endpoint is inert and /control-center is open (unchanged behaviour)', async () => {
    delete process.env.SUPER_ADMIN_KNOCK_PHRASE;
    delete process.env.SUPER_ADMIN_LOGIN_PATH;
    const k2 = await knock();
    const r = await fetch(k2.base + '/api/owner-entry/knock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phrase: PHRASE }) });
    assert.ok(r.status === 404 || r.status === 429);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(await (await fetch(k2.base + '/control-center')).text(), 'CONTROL-CENTER');
    await k2.close();
  });

  console.log(`\nOwner entrance suite: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}
main();
