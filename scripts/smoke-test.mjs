// Post-deploy smoke test: node scripts/smoke-test.mjs https://your-domain [secret-owner-path]
// Read-only. Fails (exit 1) if basic security expectations are not met on the LIVE site.
const base = (process.argv[2] || '').replace(/\/+$/, '');
const secret = process.argv[3] || '';
if (!base) { console.error('usage: node scripts/smoke-test.mjs https://your-domain [secret-path]'); process.exit(2); }
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };
const get = (p, init = {}) => fetch(base + p, { redirect: 'manual', ...init });

const home = await get('/');
const h = (n) => home.headers.get(n) || '';
check('HTTPS site responds 200', home.status === 200, String(home.status));
check('Content-Security-Policy set', !!h('content-security-policy'));
check('X-Frame-Options DENY', h('x-frame-options').toUpperCase() === 'DENY');
check('HSTS set', h('strict-transport-security').includes('max-age'));
check('nosniff set', h('x-content-type-options') === 'nosniff');
check('No X-Powered-By leak', !h('x-powered-by'));

for (const p of ['/api/platform/audit-logs', '/api/platform/security-activity', '/api/health/details']) {
  const r = await get(p);
  check(`Unauthenticated ${p} blocked`, [401, 403].includes(r.status), String(r.status));
}
for (const p of ['/.env', '/server.ts', '/package.json', '/.git/config', '/supabase/migrations/001_mediflow_phase1_schema.sql']) {
  const r = await get(p); const t = r.status === 200 ? await r.text() : '';
  check(`Source/secret file not served: ${p}`, r.status !== 200 || /<!doctype html/i.test(t), String(r.status));
}
const evil = await get('/api/health', { headers: { Origin: 'https://evil.example' } });
check('CORS refuses foreign origin', !evil.headers.get('access-control-allow-origin'));
const sa = await get('/super-admin/login');
check('Public /super-admin/login does not expose owner login', sa.status >= 300 || !/mf-owner-entry/.test(await sa.text()));
if (secret) {
  const s = await get('/' + secret.replace(/^\/+/, ''));
  check('Secret owner path opens', s.status === 200, String(s.status));
}
const knock = await get('/api/owner-entry/knock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phrase: 'smoke-test-wrong-phrase-123' }) });
check('Wrong owner knock returns 404', knock.status === 404 || knock.status === 429, String(knock.status));
const cc = await get('/control-center');
check('/control-center redirects without unlock', cc.status === 302 || cc.status === 404, String(cc.status));
const dir = await get('/api/patients/hospital-directory');
check('Hospital directory requires login', [401, 403].includes(dir.status), String(dir.status));
const hz = await (await get('/api/supabase/health')).text();
check('Public health leaks no internals', !/bucket|key|secret|project/i.test(hz));
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll smoke checks passed');
process.exit(failed ? 1 : 0);
