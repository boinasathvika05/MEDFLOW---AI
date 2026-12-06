import crypto from 'crypto';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getSupabaseServerClient } from '../config/env';
import { recordAuditLog } from './auditService';
import { logStructured } from '../utils/logger';

export type SessionRoleClass =
  | 'platform_super_admin'
  | 'hospital_admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

/** Staff idle timeout: 15 minutes */
export const STAFF_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
/** Patient idle timeout: 30 minutes */
export const PATIENT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

/** Staff absolute session lifetime: 8 hours */
export const STAFF_ABSOLUTE_LIFETIME_SEC = 8 * 60 * 60;
/** Patient absolute session lifetime: 12 hours */
export const PATIENT_ABSOLUTE_LIFETIME_SEC = 12 * 60 * 60;

/** Maximum auth_time age for sensitive actions (5 minutes) */
export const SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC = 5 * 60;

export function isStaffRole(role: SessionRoleClass): boolean {
  return role !== 'patient';
}

export function getIdleTimeoutMsForRole(role: SessionRoleClass): number {
  return isStaffRole(role) ? STAFF_IDLE_TIMEOUT_MS : PATIENT_IDLE_TIMEOUT_MS;
}

export function getAbsoluteLifetimeSecForRole(role: SessionRoleClass): number {
  return isStaffRole(role) ? STAFF_ABSOLUTE_LIFETIME_SEC : PATIENT_ABSOLUTE_LIFETIME_SEC;
}

// Server-side revocation cutoff cache (uid -> revokedBeforeMs)
const revokedBeforeByUid = new Map<string, number>();

// Server-side session idle tracker (`${uid}:${authTimeSec}` -> lastActivityMs)
const sessionLastActivity = new Map<string, number>();

// Known device fingerprints per user (`uid` -> Set<fingerprint>)
const knownDevicesByUid = new Map<string, Set<string>>();

const MAX_SESSION_ACTIVITY_ENTRIES = 10_000;
const MAX_KNOWN_DEVICE_USERS = 10_000;
const MAX_DEVICES_PER_USER = 50;

function pruneMapOldest<K, V>(map: Map<K, V>, maxSize: number): void {
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export type FirebaseRevokeFn = (uid: string) => Promise<void>;

let firebaseRevokeOverride: FirebaseRevokeFn | null = null;

export function setFirebaseRevokeOverrideForTest(fn: FirebaseRevokeFn | null): void {
  firebaseRevokeOverride = fn;
}

export function resetSessionSecurityState(): void {
  revokedBeforeByUid.clear();
  sessionLastActivity.clear();
  knownDevicesByUid.clear();
  firebaseRevokeOverride = null;
}

export function setSessionLastActivityForTest(
  uid: string,
  authTimeSec: number | undefined,
  lastActivityMs: number
): void {
  pruneMapOldest(sessionLastActivity, MAX_SESSION_ACTIVITY_ENTRIES);
  const key = `${uid}:${authTimeSec ?? 0}`;
  sessionLastActivity.set(key, lastActivityMs);
}

export function clearSessionActivityForUser(uid: string): void {
  for (const key of sessionLastActivity.keys()) {
    if (key.startsWith(`${uid}:`)) {
      sessionLastActivity.delete(key);
    }
  }
}

export interface RevokeUserSessionsInput {
  targetUid: string;
  actorUid?: string | null;
  actorEmail?: string | null;
  actorRole: string;
  reason: string;
  requestId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  hospitalId?: string | null;
}

export interface RevokeUserSessionsResult {
  revokedBefore: string;
  firebaseTokensRevoked: boolean;
  persisted: boolean;
}

/**
 * Forces immediate re-login for `targetUid` across all devices by:
 *  1. Recording an immediate server-side revocation cutoff in memory.
 *  2. Calling Firebase Admin `revokeRefreshTokens(targetUid)` so `verifyIdToken(..., true)` rejects all prior ID tokens.
 *  3. Persisting `user_session_revocations` in PostgreSQL (durable across restarts/instances).
 *  4. Clearing idle session activity entries and writing an immutable audit log.
 */
export async function revokeUserSessions(
  input: RevokeUserSessionsInput
): Promise<RevokeUserSessionsResult> {
  const nowMs = Date.now();
  const revokedBefore = new Date(nowMs).toISOString();

  // Immediately enforce cutoff in-process so existing tokens fail on the very next request
  revokedBeforeByUid.set(input.targetUid, nowMs);
  clearSessionActivityForUser(input.targetUid);

  let firebaseTokensRevoked = false;
  try {
    if (firebaseRevokeOverride) {
      await firebaseRevokeOverride(input.targetUid);
      firebaseTokensRevoked = true;
    } else if (getApps().length > 0) {
      await getAuth().revokeRefreshTokens(input.targetUid);
      firebaseTokensRevoked = true;
    }
  } catch (err) {
    // Non-fatal on starter environments without Firebase service account IAM:
    // user_session_revocations + in-process cutoff still block prior tokens immediately.
    logStructured('warn', 'auth:firebase_revoke_refresh_tokens_unavailable', {
      targetUid: input.targetUid,
      reason: err instanceof Error ? err.message : 'unknown',
    });
  }

  let persisted = false;
  const sb = getSupabaseServerClient();
  if (sb) {
    try {
      const { error } = await sb.from('user_session_revocations').upsert({
        user_uid: input.targetUid,
        revoked_before: revokedBefore,
        reason: input.reason.slice(0, 120),
        revoked_by_uid: input.actorUid ?? input.targetUid,
        updated_at: revokedBefore,
      });
      persisted = !error;
    } catch {
      persisted = false;
    }
  }

  await recordAuditLog({
    actorUid: input.actorUid,
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: 'AUTH_SESSIONS_REVOKED',
    targetType: 'user_profiles',
    targetId: input.targetUid,
    hospitalId: input.hospitalId,
    outcome: 'SUCCESS',
    requestId: input.requestId,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    details: {
      reason: input.reason,
      revokedBefore,
      firebaseTokensRevoked,
      persisted,
    },
  });

  return { revokedBefore, firebaseTokensRevoked, persisted };
}

/**
 * Checks whether a token's `auth_time` predates either the database `user_session_revocations`
 * cutoff or the in-process revocation cache.
 */
export function isSessionRevoked(
  uid: string,
  authTimeSec?: number,
  dbRevokedBeforeIso?: string | null
): boolean {
  const memCutoffMs = revokedBeforeByUid.get(uid) ?? 0;
  const dbCutoffMs = dbRevokedBeforeIso ? Date.parse(dbRevokedBeforeIso) : 0;
  const effectiveCutoffMs = Math.max(memCutoffMs, Number.isNaN(dbCutoffMs) ? 0 : dbCutoffMs);
  if (effectiveCutoffMs <= 0) return false;

  const tokenAuthMs = (authTimeSec ?? 0) * 1000;
  return tokenAuthMs === 0 || tokenAuthMs < effectiveCutoffMs;
}

export interface SessionActivityCheckResult {
  ok: boolean;
  code?: 'AUTH_SESSION_IDLE_EXPIRED' | 'AUTH_SESSION_ABSOLUTE_EXPIRED';
  error?: string;
}

/**
 * Enforces both:
 *  - Absolute session lifetime (8h staff, 12h patient) based on Firebase `auth_time`.
 *  - Idle session timeout (15m staff, 30m patient) based on last authenticated request.
 */
export function checkAndTouchSessionActivity(
  uid: string,
  role: SessionRoleClass,
  authTimeSec?: number,
  nowMs: number = Date.now()
): SessionActivityCheckResult {
  const nowSec = Math.floor(nowMs / 1000);
  const maxAbsoluteSec = getAbsoluteLifetimeSecForRole(role);

  if (typeof authTimeSec === 'number' && authTimeSec > 0) {
    const sessionAgeSec = nowSec - authTimeSec;
    if (sessionAgeSec > maxAbsoluteSec) {
      clearSessionActivityForUser(uid);
      return {
        ok: false,
        code: 'AUTH_SESSION_ABSOLUTE_EXPIRED',
        error: `Session exceeded maximum lifetime (${Math.round(maxAbsoluteSec / 3600)} hours). Please sign in again.`,
      };
    }
  }

  const idleLimitMs = getIdleTimeoutMsForRole(role);
  const sessionKey = `${uid}:${authTimeSec ?? 0}`;
  const lastSeenMs = sessionLastActivity.get(sessionKey);

  if (lastSeenMs !== undefined && nowMs - lastSeenMs > idleLimitMs) {
    sessionLastActivity.delete(sessionKey);
    return {
      ok: false,
      code: 'AUTH_SESSION_IDLE_EXPIRED',
      error: `Session expired after ${Math.round(idleLimitMs / 60000)} minutes of inactivity. Please sign in again.`,
    };
  }

  if (lastSeenMs === undefined) {
    pruneMapOldest(sessionLastActivity, MAX_SESSION_ACTIVITY_ENTRIES);
  }
  sessionLastActivity.set(sessionKey, nowMs);
  return { ok: true };
}

export function computeDeviceFingerprint(
  userAgent?: string | null,
  acceptLanguage?: string | null,
  platform?: string | null
): string {
  const raw = `${(userAgent || 'unknown').trim().slice(0, 200)}|${(acceptLanguage || '').trim().slice(0, 40)}|${(platform || '').trim().slice(0, 40)}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export interface NewDeviceAlert {
  detected: boolean;
  deviceFingerprint: string;
  detectedAt: string;
  userAgentSummary: string;
  message?: string;
}

/**
 * Tracks known devices per user UID and triggers an audit event + alert whenever
 * a previously unseen device signs into the account.
 */
export async function detectAndRecordDeviceLogin(params: {
  uid: string;
  email: string;
  role: string;
  userAgent?: string | null;
  acceptLanguage?: string | null;
  platform?: string | null;
  ipAddress?: string | null;
  requestId?: string;
}): Promise<NewDeviceAlert> {
  const fingerprint = computeDeviceFingerprint(
    params.userAgent,
    params.acceptLanguage,
    params.platform
  );
  const userAgentSummary = (params.userAgent || 'Unknown browser/device').slice(0, 120);
  const detectedAt = new Date().toISOString();

  let known = knownDevicesByUid.get(params.uid);
  if (!known) {
    known = new Set<string>();
    // Hydrate prior known devices from user_login_history if database is configured
    const sb = getSupabaseServerClient();
    if (sb) {
      try {
        const { data } = await sb
          .from('user_login_history')
          .select('user_agent')
          .eq('user_uid', params.uid)
          .eq('outcome', 'SUCCESS')
          .order('created_at', { ascending: false })
          .limit(20);
        if (data) {
          for (const row of data as Array<{ user_agent?: string | null }>) {
            if (row.user_agent) {
              known.add(computeDeviceFingerprint(row.user_agent, null, null));
            }
          }
        }
      } catch {
        // Non-fatal if table unavailable
      }
    }
    pruneMapOldest(knownDevicesByUid, MAX_KNOWN_DEVICE_USERS);
    knownDevicesByUid.set(params.uid, known);
  }

  // Also check UA-only baseline fingerprint for DB-hydrated entries
  const uaOnlyFingerprint = computeDeviceFingerprint(params.userAgent, null, null);
  const isRecognized = known.has(fingerprint) || known.has(uaOnlyFingerprint);
  const isNewDevice = known.size > 0 && !isRecognized;

  if (known.size >= MAX_DEVICES_PER_USER) {
    const first = known.values().next().value;
    if (first !== undefined) known.delete(first);
  }
  known.add(fingerprint);
  known.add(uaOnlyFingerprint);

  if (isNewDevice) {
    await recordAuditLog({
      actorUid: params.uid,
      actorEmail: params.email,
      actorRole: params.role,
      action: 'AUTH_NEW_DEVICE_LOGIN',
      targetType: 'session',
      targetId: params.uid,
      outcome: 'SUCCESS',
      requestId: params.requestId,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      details: {
        deviceFingerprint: fingerprint,
        userAgentSummary,
        alertSent: true,
      },
    });

    return {
      detected: true,
      deviceFingerprint: fingerprint,
      detectedAt,
      userAgentSummary,
      message:
        'New device sign-in detected on your MediFlow account. If this was not you, revoke all sessions immediately.',
    };
  }

  return {
    detected: false,
    deviceFingerprint: fingerprint,
    detectedAt,
    userAgentSummary,
  };
}

export function normalizeClientIp(rawIp?: string | null): string {
  if (!rawIp) return '';
  let ip = rawIp.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = ((value << 8) | num) >>> 0;
  }
  return value;
}

function matchesCidrOrIp(clientIp: string, rule: string): boolean {
  const cleanRule = normalizeClientIp(rule);
  if (!cleanRule) return false;

  if (!cleanRule.includes('/')) {
    return clientIp === cleanRule;
  }

  const [networkStr, prefixStr] = cleanRule.split('/');
  const prefix = Number(prefixStr);
  const clientNum = ipv4ToUint32(clientIp);
  const networkNum = ipv4ToUint32(networkStr);

  if (
    clientNum === null ||
    networkNum === null ||
    !Number.isInteger(prefix) ||
    prefix < 0 ||
    prefix > 32
  ) {
    return false;
  }

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (clientNum & mask) === (networkNum & mask);
}

/**
 * Evaluates optional Super Admin IP allow-list (exact IPv4/IPv6 or IPv4 CIDR).
 * Returns true when no allow-list is configured; denies by default when configured and unmatched.
 */
export function isIpAllowedForSuperAdmin(rawClientIp: string | undefined | null, allowList: string[]): boolean {
  if (!allowList || allowList.length === 0) return true;
  const normalizedIp = normalizeClientIp(rawClientIp);
  if (!normalizedIp) return false;
  return allowList.some((rule) => matchesCidrOrIp(normalizedIp, rule));
}
