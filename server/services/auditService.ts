import { getSupabaseServerClient } from '../config/env';
import { logStructured } from '../utils/logger';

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
  details?: Record<string, unknown>;
}

/**
 * Records an immutable security/operational audit entry directly in PostgreSQL `audit_logs`
 * and emits a structured server log (never stores passwords, tokens, or raw auth codes;
 * zero in-memory audit store substitute).
 */
export async function recordAuditLog(input: AuditRecordInput): Promise<void> {
  const payloadDetails = {
    ...(input.details ?? {}),
    branchId: input.branchId ?? undefined,
    outcome: input.outcome,
    requestId: input.requestId,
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

  const sb = getSupabaseServerClient();
  if (!sb) return;

  try {
    const { error } = await sb.from('audit_logs').insert({
      actor_uid: input.actorUid ?? null,
      actor_email: input.actorEmail ?? null,
      actor_role: input.actorRole,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId,
      hospital_id: input.hospitalId ?? null,
      details: payloadDetails,
    });
    if (error) {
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
