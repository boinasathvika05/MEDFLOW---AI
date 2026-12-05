import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createRateLimiter } from '../server/utils/security';
import {
  MemoryRateLimitStore,
  UpstashRateLimitStore,
  setRateLimitStore,
  type RateLimitStore,
} from '../server/utils/rateLimitStore';

let passed = 0;
let failed = 0;
async function t(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${(e as Error).message}`);
  }
}

async function callLimited(store: RateLimitStore | null, max: number, times: number): Promise<number[]> {
  setRateLimitStore(store);
  const app = express();
  app.use(createRateLimiter({ windowMs: 60_000, maxRequests: max, keyPrefix: `t${Math.random()}` }));
  app.get('/', (_req, res) => res.json({ ok: true }));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const codes: number[] = [];
  for (let i = 0; i < times; i++) codes.push((await fetch(`http://127.0.0.1:${port}/`)).status);
  await new Promise<void>((r) => server.close(() => r()));
  return codes;
}

await t('Memory store counts hits inside the window and forgets old ones', async () => {
  const s = new MemoryRateLimitStore();
  assert.equal(await s.hit('k', 50), 1);
  assert.equal(await s.hit('k', 50), 2);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(await s.hit('k', 50), 1);
});

await t('Limiter returns 429 after max requests (memory store)', async () => {
  const codes = await callLimited(new MemoryRateLimitStore(), 3, 5);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});

await t('Upstash store sends INCR + PEXPIRE NX with bearer token and parses the count', async () => {
  let seen: { url: string; headers: Record<string, string>; body: string } | null = null;
  const fake = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    seen = { url, headers: init.headers, body: init.body };
    return { ok: true, json: async () => [{ result: 7 }, { result: 1 }] };
  };
  const s = new UpstashRateLimitStore('https://example.upstash.io/', 'secret-token', fake);
  assert.equal(await s.hit('rl:x', 60_000), 7);
  assert.equal(seen!.url, 'https://example.upstash.io/pipeline');
  assert.equal(seen!.headers.Authorization, 'Bearer secret-token');
  assert.deepEqual(JSON.parse(seen!.body), [['INCR', 'rl:x'], ['PEXPIRE', 'rl:x', '60000', 'NX']]);
});

await t('Limiter enforces limits via a shared store', async () => {
  let n = 0;
  const shared: RateLimitStore = { hit: async () => ++n };
  const codes = await callLimited(shared, 2, 4);
  assert.deepEqual(codes, [200, 200, 429, 429]);
});

await t('Shared-store outage falls back to local limiting (never fails open)', async () => {
  const broken: RateLimitStore = { hit: async () => { throw new Error('down'); } };
  const codes = await callLimited(broken, 2, 4);
  assert.deepEqual(codes, [200, 200, 429, 429]);
});

await t('Upstash store rejects bad responses', async () => {
  const bad = new UpstashRateLimitStore('https://x', 't', async () => ({ ok: true, json: async () => [{ result: 'nope' }] }));
  await assert.rejects(() => bad.hit('k', 1000));
  const down = new UpstashRateLimitStore('https://x', 't', async () => ({ ok: false, json: async () => ({}) }));
  await assert.rejects(() => down.hit('k', 1000));
});

setRateLimitStore(null);
console.log(`\nRate-limit store suite: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
