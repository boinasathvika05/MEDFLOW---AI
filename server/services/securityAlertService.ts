import type { AuditRecordInput } from './auditService';
import { logStructured } from '../utils/logger';

/**
 * Owner security alerts. Turns selected audit events into an email (Resend) and/or a
 * webhook/push (ntfy, Slack, Discord) so the platform owner learns about attacks and
 * super-admin activity in real time instead of by reading logs.
 *
 * Design rules:
 *  - NEVER throws and never delays the request (callers `void` it).
 *  - Alerts contain no secrets/tokens/medical data: action, role, email, time, IP, user agent.
 *  - De-duplicated: the same alert key is sent at most once per cool-down window.
 *  - Transport is injectable so tests never touch the network.
 */

export type AlertSeverity = 'CRITICAL' | 'HIGH' | 'INFO';

export interface SecurityAlert {
  key: string;
  severity: AlertSeverity;
  title: string;
  lines: string[];
}

export type AlertTransport = (alert: SecurityAlert) => Promise<void>;

const COOLDOWN_MS = 10 * 60 * 1000;
const SESSION_SEEN_MS = 12 * 60 * 60 * 1000;
const BRUTE_WINDOW_MS = 10 * 60 * 1000;
const BRUTE_THRESHOLD = 5;

const MAX_ALERT_MAP_ENTRIES = 5_000;

const lastSent = new Map<string, number>();
const seenSuperAdminSessions = new Map<string, number>();
const failureBuckets = new Map<string, number[]>();
let transportOverride: AlertTransport | null = null;

function pruneAlertMap<K, V>(map: Map<K, V>): void {
  while (map.size >= MAX_ALERT_MAP_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function setAlertTransport(t: AlertTransport | null): void {
  transportOverride = t;
}
export function resetAlertState(): void {
  lastSent.clear();
  seenSuperAdminSessions.clear();
  failureBuckets.clear();
}

/** Actions that always indicate an attack or a privileged change worth an immediate alert. */
const IMMEDIATE: Record<string, { severity: AlertSeverity; title: string }> = {
  SUPER_ADMIN_IP_DENIED: { severity: 'CRITICAL', title: 'Super admin access from a non-allow-listed IP was blocked' },
  SUPER_ADMIN_MFA_REQUIRED: { severity: 'HIGH', title: 'Super admin access attempted without MFA' },
  CONTROL_CENTER_MFA_REQUIRED: { severity: 'HIGH', title: 'Control center access attempted without MFA' },
  SUPER_ADMIN_HARDWARE_KEY_REQUIRED: { severity: 'HIGH', title: 'Super admin access attempted without a hardware key' },
  SUPER_ADMIN_PROMOTION_BLOCKED: { severity: 'CRITICAL', title: 'Attempt to promote an account to super admin was blocked' },
  UNAUTHORIZED_SUPER_ADMIN_ACCESS: { severity: 'CRITICAL', title: 'Non-owner tried to use super admin endpoints' },
  CONTROL_CENTER_UNAUTHORIZED_ACCESS: { severity: 'CRITICAL', title: 'Non-owner tried to open the control center' },
  FORBIDDEN_SUPER_ADMIN_ONLY: { severity: 'HIGH', title: 'Non-super-admin tried a super-admin-only route' },
  OWNER_KNOCK_SUCCESS: { severity: 'HIGH', title: 'Owner secret phrase was used to unlock the super admin entrance' },
  OWNER_KNOCK_FAILED: { severity: 'INFO', title: 'Someone typed a wrong owner secret phrase' },
  ASSIGN_HOSPITAL_ADMIN: { severity: 'INFO', title: 'A hospital admin was assigned' },
  REVOKE_HOSPITAL_ADMIN: { severity: 'INFO', title: 'A hospital admin was revoked' },
  AUTH_SESSIONS_REVOKED: { severity: 'INFO', title: 'Sessions were revoked (sign out everywhere)' },
};

function describe(input: AuditRecordInput): string[] {
  return [
    `Action: ${input.action}`,
    `Outcome: ${input.outcome}`,
    `Account: ${input.actorEmail || input.actorUid || 'unknown'} (${input.actorRole})`,
    `Target: ${input.targetType} ${input.targetId}`,
    `IP: ${input.ipAddress || 'unknown'}`,
    `Device: ${(input.userAgent || 'unknown').slice(0, 120)}`,
    `Time: ${new Date().toISOString()}`,
    'If this was not you, sign out everywhere from the Super Admin console and rotate your password.',
  ];
}

/** Pure rule engine: returns the alert to send for this audit event, or null. */
export function evaluateAuditEvent(input: AuditRecordInput, now = Date.now()): SecurityAlert | null {
  const immediate = IMMEDIATE[input.action];
  if (immediate) {
    return {
      key: `imm:${input.action}:${input.actorUid || input.ipAddress || 'x'}`,
      severity: immediate.severity,
      title: immediate.title,
      lines: describe(input),
    };
  }

  // Super admin used from a new IP/device (first action per 12h per uid+ip).
  if (input.action === 'SUPER_ADMIN_ACTION' || input.action === 'CONTROL_CENTER_ACCESS') {
    const k = `${input.actorUid}|${input.ipAddress || 'noip'}`;
    const seen = seenSuperAdminSessions.get(k);
    if (!seen) pruneAlertMap(seenSuperAdminSessions);
    seenSuperAdminSessions.set(k, now);
    if (seen && now - seen < SESSION_SEEN_MS) return null;
    return {
      key: `sa-session:${k}`,
      severity: 'HIGH',
      title: 'Super admin session started (new IP or first use in 12 hours)',
      lines: describe(input),
    };
  }

  // Audit chain tamper detection.
  if (input.action === 'AUDIT_CHAIN_VERIFIED' && input.outcome !== 'SUCCESS') {
    return {
      key: 'audit-chain-broken',
      severity: 'CRITICAL',
      title: 'AUDIT LOG TAMPERING DETECTED: hash chain verification failed',
      lines: [...describe(input), 'Investigate immediately: rows may have been edited or deleted.'],
    };
  }

  // Brute force: many failed logins from one IP in a short window.
  if (input.action === 'AUTH_LOGIN_FAILURE_RECORDED') {
    const bucketKey = input.ipAddress || String(input.targetId);
    const arr = (failureBuckets.get(bucketKey) ?? []).filter((ts) => now - ts < BRUTE_WINDOW_MS);
    arr.push(now);
    if (!failureBuckets.has(bucketKey)) pruneAlertMap(failureBuckets);
    failureBuckets.set(bucketKey, arr);
    if (arr.length === BRUTE_THRESHOLD) {
      return {
        key: `brute:${bucketKey}`,
        severity: 'HIGH',
        title: `Possible password attack: ${BRUTE_THRESHOLD} failed logins in 10 minutes`,
        lines: describe(input),
      };
    }
  }
  return null;
}

async function defaultTransport(alert: SecurityAlert): Promise<void> {
  const body = alert.lines.join('\n');
  const tasks: Promise<unknown>[] = [];

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const to = process.env.SECURITY_ALERT_EMAIL?.trim();
  if (apiKey && to) {
    tasks.push(
      fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.SECURITY_ALERT_FROM?.trim() || 'Waitless Turn Security <onboarding@resend.dev>',
          to: to.split(',').map((e) => e.trim()).filter(Boolean),
          subject: `[${alert.severity}] ${alert.title}`,
          text: `${alert.title}\n\n${body}`,
        }),
      }).then((r) => {
        if (!r.ok) throw new Error(`email ${r.status}`);
      })
    );
  }

  const hook = process.env.SECURITY_ALERT_WEBHOOK_URL?.trim();
  if (hook) {
    // ntfy.sh topic URLs take plain text; Slack/Discord accept JSON text/content.
    const isNtfy = /ntfy\./i.test(hook);
    tasks.push(
      fetch(hook, {
        method: 'POST',
        headers: isNtfy
          ? { Title: `[${alert.severity}] ${alert.title}`.slice(0, 200), Priority: alert.severity === 'CRITICAL' ? 'urgent' : 'high' }
          : { 'Content-Type': 'application/json' },
        body: isNtfy ? body : JSON.stringify({ text: `[${alert.severity}] ${alert.title}\n${body}`, content: `[${alert.severity}] ${alert.title}\n${body}` }),
      }).then((r) => {
        if (!r.ok) throw new Error(`webhook ${r.status}`);
      })
    );
  }

  if (tasks.length === 0) {
    logStructured('warn', 'security_alert_no_channel_configured', { title: alert.title });
    return;
  }
  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === 'rejected') {
      logStructured('error', 'security_alert_delivery_failed', { error: String(r.reason).slice(0, 160) });
    }
  }
}

/** Sends an alert immediately, bypassing cool-down (used by the watchdog). */
export async function sendSecurityAlert(alert: SecurityAlert): Promise<void> {
  try {
    await (transportOverride ?? defaultTransport)(alert);
  } catch (err) {
    logStructured('error', 'security_alert_failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

/** Called from recordAuditLog. Fire-and-forget; applies de-duplication. */
export async function notifySecurityEvent(input: AuditRecordInput): Promise<void> {
  try {
    const alert = evaluateAuditEvent(input);
    if (!alert) return;
    const now = Date.now();
    const prev = lastSent.get(alert.key);
    if (prev && now - prev < COOLDOWN_MS && alert.severity !== 'CRITICAL') return;
    if (prev && now - prev < 60_000) return; // hard floor even for CRITICAL
    if (!prev) pruneAlertMap(lastSent);
    lastSent.set(alert.key, now);
    await sendSecurityAlert(alert);
  } catch (err) {
    logStructured('error', 'security_alert_eval_failed', { error: err instanceof Error ? err.message : String(err) });
  }
}
