import assert from 'node:assert/strict';
import {
  evaluateAuditEvent,
  notifySecurityEvent,
  resetAlertState,
  setAlertTransport,
  SecurityAlert,
} from '../server/services/securityAlertService';
import { recordAuditLog, AuditRecordInput } from '../server/services/auditService';

let passed = 0;
let failed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
  resetAlertState();
  try { await fn(); passed++; console.log(`  PASS  ${name}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${(e as Error).message}`); }
}

const base = (over: Partial<AuditRecordInput>): AuditRecordInput => ({
  actorUid: 'owner-uid',
  actorEmail: 'owner@example.org',
  actorRole: 'platform_super_admin',
  action: 'SUPER_ADMIN_ACTION',
  targetType: 'platform',
  targetId: 'GET /x',
  outcome: 'SUCCESS',
  ipAddress: '203.0.113.9',
  userAgent: 'Mozilla/5.0 test',
  ...over,
});

async function main() {
  console.log('\nSecurity alert suite\n');
  const sent: SecurityAlert[] = [];
  setAlertTransport(async (a) => { sent.push(a); });
  const flush = () => new Promise((r) => setTimeout(r, 5));

  await t('Blocked super-admin attempts alert immediately as CRITICAL', async () => {
    const a = evaluateAuditEvent(base({ action: 'SUPER_ADMIN_IP_DENIED', outcome: 'DENIED' }));
    assert.ok(a); assert.equal(a!.severity, 'CRITICAL');
    assert.ok(a!.lines.some((l) => l.includes('203.0.113.9')));
  });

  await t('Ordinary events do not alert', async () => {
    assert.equal(evaluateAuditEvent(base({ action: 'APPOINTMENT_CREATED', actorRole: 'receptionist' })), null);
    assert.equal(evaluateAuditEvent(base({ action: 'AUTH_SESSION_VERIFIED' })), null);
  });

  await t('Super-admin session alerts once per IP, again for a new IP', async () => {
    assert.ok(evaluateAuditEvent(base({})));
    assert.equal(evaluateAuditEvent(base({})), null);
    assert.ok(evaluateAuditEvent(base({ ipAddress: '198.51.100.7' })));
  });

  await t('Brute force alerts exactly at the 5th failure in the window', async () => {
    const f = () => evaluateAuditEvent(base({ action: 'AUTH_LOGIN_FAILURE_RECORDED', actorRole: 'anonymous', outcome: 'DENIED', targetId: 'email-login' }));
    for (let i = 0; i < 4; i++) assert.equal(f(), null);
    assert.ok(f());
    assert.equal(f(), null);
  });

  await t('Failed audit-chain verification is CRITICAL; success is silent', async () => {
    const bad = evaluateAuditEvent(base({ action: 'AUDIT_CHAIN_VERIFIED', outcome: 'DENIED' }));
    assert.equal(bad?.severity, 'CRITICAL');
    assert.equal(evaluateAuditEvent(base({ action: 'AUDIT_CHAIN_VERIFIED', outcome: 'SUCCESS' })), null);
  });

  await t('De-duplicates repeated identical alerts (cool-down)', async () => {
    sent.length = 0;
    const ev = base({ action: 'FORBIDDEN_SUPER_ADMIN_ONLY', outcome: 'DENIED', actorUid: 'x' });
    await notifySecurityEvent(ev); await notifySecurityEvent(ev); await notifySecurityEvent(ev);
    assert.equal(sent.length, 1);
  });

  await t('recordAuditLog triggers the alert even with no database configured', async () => {
    sent.length = 0;
    await recordAuditLog(base({ action: 'SUPER_ADMIN_PROMOTION_BLOCKED', outcome: 'DENIED', actorUid: 'y' }));
    await flush();
    assert.equal(sent.length, 1);
    assert.match(sent[0].title, /promote/i);
  });

  await t('A failing transport never throws or breaks the audit write', async () => {
    setAlertTransport(async () => { throw new Error('smtp down'); });
    await recordAuditLog(base({ action: 'SUPER_ADMIN_IP_DENIED', outcome: 'DENIED', actorUid: 'z' }));
    await flush();
    setAlertTransport(async (a) => { sent.push(a); });
  });

  await t('Alert text never contains tokens or secrets from audit details', async () => {
    sent.length = 0;
    await recordAuditLog(base({
      action: 'SUPER_ADMIN_IP_DENIED', outcome: 'DENIED', actorUid: 'w',
      details: { authorization: 'Bearer eyJsecret', password: 'hunter2' },
    }));
    await flush();
    const text = JSON.stringify(sent);
    assert.ok(!text.includes('eyJsecret') && !text.includes('hunter2'));
  });

  setAlertTransport(null);
  console.log(`\nSecurity alert suite: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}
main();
