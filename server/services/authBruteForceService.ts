import crypto from 'crypto';
import { getApps } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { normalizeClientIp } from './sessionSecurityService';

/** Generic credential error message — never reveals whether an email/phone exists. */
export const GENERIC_AUTH_ERROR =
  'Invalid credentials. Please check your details and try again.';

/** Number of failures before requiring CAPTCHA / Firebase App Check attestation. */
export const CAPTCHA_FAILURE_THRESHOLD = 3;

/** Sliding window after which historical failures decay cleanly (60 minutes). */
const FAILURE_WINDOW_MS = 60 * 60 * 1000;
/** Hard cap on tracked account/IP entries to bound in-memory heap usage under spray attacks. */
const MAX_TRACKED_KEYS = 10_000;

interface FailureRecord {
  failures: number;
  firstFailureAt: number;
  lastFailureAt: number;
  lockedUntil: number;
}

const failuresByAccountHash = new Map<string, FailureRecord>();
const failuresByIp = new Map<string, FailureRecord>();

function pruneFailureMap(map: Map<string, FailureRecord>, nowMs: number): void {
  if (map.size < MAX_TRACKED_KEYS) return;
  for (const [k, rec] of map.entries()) {
    if (nowMs - rec.lastFailureAt > FAILURE_WINDOW_MS && rec.lockedUntil <= nowMs) {
      map.delete(k);
    }
  }
  while (map.size >= MAX_TRACKED_KEYS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export type AppCheckVerifierFn = (token: string) => Promise<boolean>;

let appCheckVerifierOverride: AppCheckVerifierFn | null = null;

export function setAppCheckVerifierForTest(fn: AppCheckVerifierFn | null): void {
  appCheckVerifierOverride = fn;
}

export function resetBruteForceState(): void {
  failuresByAccountHash.clear();
  failuresByIp.clear();
  appCheckVerifierOverride = null;
}

export function hashAccountIdentifier(identifier?: string | null): string | null {
  if (!identifier || !identifier.trim()) return null;
  const normalized = identifier.trim().toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

function computeLockoutDurationMs(failureCount: number): number {
  if (failureCount >= 10) return 60 * 60 * 1000; // 60 minutes
  if (failureCount >= 8) return 15 * 60 * 1000;  // 15 minutes
  if (failureCount >= 5) return 5 * 60 * 1000;   // 5 minutes
  return 0;
}

function getActiveRecord(
  map: Map<string, FailureRecord>,
  key: string,
  nowMs: number
): FailureRecord | null {
  const existing = map.get(key);
  if (!existing) return null;
  if (nowMs - existing.lastFailureAt > FAILURE_WINDOW_MS && existing.lockedUntil <= nowMs) {
    map.delete(key);
    return null;
  }
  return existing;
}

function incrementFailure(
  map: Map<string, FailureRecord>,
  key: string,
  nowMs: number
): FailureRecord {
  const current = getActiveRecord(map, key, nowMs);
  if (!current) {
    pruneFailureMap(map, nowMs);
  }
  const nextFailures = (current?.failures ?? 0) + 1;
  const lockDuration = computeLockoutDurationMs(nextFailures);
  const nextLockedUntil = lockDuration > 0 ? Math.max(current?.lockedUntil ?? 0, nowMs + lockDuration) : (current?.lockedUntil ?? 0);

  const updated: FailureRecord = {
    failures: nextFailures,
    firstFailureAt: current?.firstFailureAt ?? nowMs,
    lastFailureAt: nowMs,
    lockedUntil: nextLockedUntil,
  };
  map.set(key, updated);
  return updated;
}

async function verifyAppCheckOrCaptcha(token?: string | null): Promise<boolean> {
  if (!token || !token.trim()) return false;
  const trimmed = token.trim();

  if (appCheckVerifierOverride) {
    return appCheckVerifierOverride(trimmed);
  }

  try {
    if (getApps().length > 0) {
      await getAppCheck().verifyToken(trimmed);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export interface AuthAttemptEvaluation {
  allowed: boolean;
  status: number;
  code?: 'AUTH_LOCKED_OUT' | 'AUTH_CAPTCHA_REQUIRED';
  error?: string;
  captchaRequired: boolean;
  failureCount: number;
  retryAfterSeconds?: number;
}

/**
 * Evaluates whether a login or OTP request is allowed given progressive lockout
 * state for BOTH the target account identifier AND the caller IP address.
 * After 3 failures, requires valid Firebase App Check / CAPTCHA attestation.
 */
export async function evaluateAuthAttempt(params: {
  accountIdentifier?: string | null;
  ip?: string | null;
  appCheckToken?: string | null;
  nowMs?: number;
}): Promise<AuthAttemptEvaluation> {
  const nowMs = params.nowMs ?? Date.now();
  const accountHash = hashAccountIdentifier(params.accountIdentifier);
  const ipKey = normalizeClientIp(params.ip) || 'unknown';

  const accountRec = accountHash ? getActiveRecord(failuresByAccountHash, accountHash, nowMs) : null;
  const ipRec = getActiveRecord(failuresByIp, ipKey, nowMs);

  const maxFailures = Math.max(accountRec?.failures ?? 0, ipRec?.failures ?? 0);
  const lockedUntil = Math.max(accountRec?.lockedUntil ?? 0, ipRec?.lockedUntil ?? 0);

  if (lockedUntil > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000));
    return {
      allowed: false,
      status: 429,
      code: 'AUTH_LOCKED_OUT',
      error: 'Too many authentication attempts. Please wait before trying again.',
      captchaRequired: true,
      failureCount: maxFailures,
      retryAfterSeconds,
    };
  }

  const captchaRequired = maxFailures >= CAPTCHA_FAILURE_THRESHOLD;
  if (captchaRequired) {
    const attested = await verifyAppCheckOrCaptcha(params.appCheckToken);
    if (!attested) {
      return {
        allowed: false,
        status: 403,
        code: 'AUTH_CAPTCHA_REQUIRED',
        error:
          'Security verification (CAPTCHA / Firebase App Check) is required after multiple failed attempts.',
        captchaRequired: true,
        failureCount: maxFailures,
      };
    }
  }

  return {
    allowed: true,
    status: 200,
    captchaRequired,
    failureCount: maxFailures,
  };
}

/**
 * Records a failed login or OTP attempt against BOTH account and IP buckets,
 * applying progressive lockout thresholds.
 */
export function recordAuthFailure(params: {
  accountIdentifier?: string | null;
  ip?: string | null;
  nowMs?: number;
}): {
  failureCount: number;
  captchaRequired: boolean;
  lockedUntil: number;
  retryAfterSeconds: number;
} {
  const nowMs = params.nowMs ?? Date.now();
  const accountHash = hashAccountIdentifier(params.accountIdentifier);
  const ipKey = normalizeClientIp(params.ip) || 'unknown';

  const accountRec = accountHash ? incrementFailure(failuresByAccountHash, accountHash, nowMs) : null;
  const ipRec = incrementFailure(failuresByIp, ipKey, nowMs);

  const failureCount = Math.max(accountRec?.failures ?? 0, ipRec.failures);
  const lockedUntil = Math.max(accountRec?.lockedUntil ?? 0, ipRec.lockedUntil);
  const retryAfterSeconds =
    lockedUntil > nowMs ? Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000)) : 0;

  return {
    failureCount,
    captchaRequired: failureCount >= CAPTCHA_FAILURE_THRESHOLD,
    lockedUntil,
    retryAfterSeconds,
  };
}

/**
 * Clears account-scoped brute-force failures after a verified successful sign-in.
 */
export function recordAuthSuccess(params: {
  accountIdentifier?: string | null;
  ip?: string | null;
}): void {
  const accountHash = hashAccountIdentifier(params.accountIdentifier);
  if (accountHash) {
    failuresByAccountHash.delete(accountHash);
  }
  const ipKey = normalizeClientIp(params.ip);
  if (ipKey) {
    failuresByIp.delete(ipKey);
  }
}
