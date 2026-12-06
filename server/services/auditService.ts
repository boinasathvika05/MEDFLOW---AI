import crypto from 'crypto';
import { getSupabaseServerClient } from '../config/env';
import { logStructured } from '../utils/logger';
import { notifySecurityEvent } from './securityAlertService';

export interface AuditRecordInput {
  actorUid?: string | null;
  actorEmail?: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  hospitalId?: string | null;
  branchId?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  requestId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN =
  /pass(word|phrase)?|otp|sms.?code|raw.?code|auth.?code|token|authorization|secret|private.?key|api.?key|base64|file.?content|document.?content|medical.?payload|cookie/i;

/**
 * Recursively strips sensitive secrets, credentials, OTPs, auth tokens, and raw
 * clinical document contents before writing any audit record or structured log.
 */
export function redactAuditDetails(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    if (value.startsWith('Bearer ') || value.startsWith('eyJ') || value.startsWith('data:')) {
      return '[REDACTED]';
    }
    return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactAuditDetails(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactAuditDetails(val, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export function hashIpAddress(ip?: string | null): string | null {
  if (!ip) return null;
  return crypto.createHash('sha256').update(ip.trim()).digest('hex').slice(0, 24);
}

/**
 * Records an immutable, redacted security/operational audit entry directly in PostgreSQL
 * `audit_logs` and emits a structured server log.
 */
export async function recordAuditLog(input: AuditRecordInput): Promise<void> {
  const sanitizedDetails = redactAuditDetails(input.details ?? {}) as Record<string, unknown>;
  const ipHash = hashIpAddress(input.ipAddress);
  const safeUserAgent = input.userAgent ? input.userAgent.slice(0, 180) : null;

  const payloadDetails = {
    ...sanitizedDetails,
    branchId: input.branchId ?? undefined,
    outcome: input.outcome,
    requestId: input.requestId,
    ipHash: ipHash ?? undefined,
  };

  logStructured(input.outcome === 'DENIED' ? 'warn' : 'info', `audit:${input.action}`, {
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    targetType: input.targetType,
    targetId: input.targetId,
    hospitalId: input.hospitalId,
    branchId: input.branchId,
    outcome: input.outcome,
    requestId: input.requestId,
  });

  // Owner alerting is fire-and-forget and can never fail or delay the audit write.
  void notifySecurityEvent(input);

  const sb = getSupabaseServerClient();
  if (!sb) return;

  try {
    const baseInsert: Record<string, unknown> = {
      actor_uid: input.actorUid ?? null,
      actor_email: input.actorEmail ?? null,
      actor_role: input.actorRole,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId,
      hospital_id: input.hospitalId ?? null,
      details: payloadDetails,
    };

    // Attempt insert with Migration 005 extended columns; gracefully fall back to 001 columns
    // if Migration 005 has not been executed on the database yet.
    const extendedInsert = {
      ...baseInsert,
      branch_id: input.branchId ?? null,
      outcome: input.outcome,
      request_id: input.requestId ?? null,
      ip_hash: ipHash,
      user_agent: safeUserAgent,
    };

    const { error } = await sb.from('audit_logs').insert(extendedInsert);
    if (error && (error.code === '42703' || /column/i.test(error.message))) {
      const { error: fallbackErr } = await sb.from('audit_logs').insert(baseInsert);
      if (fallbackErr) {
        logStructured('error', 'audit:persist_failed', {
          action: input.action,
          code: fallbackErr.code,
          error: fallbackErr.message,
        });
      }
    } else if (error) {
      logStructured('error', 'audit:persist_failed', {
        action: input.action,
        code: error.code,
        error: error.message,
      });
    }
  } catch (err) {
    logStructured('error', 'audit:persist_failed', {
      action: input.action,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}
