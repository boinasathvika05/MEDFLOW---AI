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

const recentAuditBuffer: Array<AuditRecordInput & { createdAt: string }> = [];

/**
 * Records an immutable security/operational audit entry.
 * Persists to PostgreSQL `audit_logs` whenever Supabase is configured,
 * and always emits a structured log without passwords, tokens, or raw auth codes.
 */
export async function recordAuditLog(input: AuditRecordInput): Promise<void> {
  const createdAt = new Date().toISOString();
  const payloadDetails = {
    ...(input.details ?? {}),
    branchId: input.branchId ?? undefined,
    outcome: input.outcome,
    requestId: input.requestId,
  };

  recentAuditBuffer.unshift({ ...input, createdAt });
  if (recentAuditBuffer.length > 500) {
    recentAuditBuffer.length = 500;
  }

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
    await sb.from('audit_logs').insert({
      actor_uid: input.actorUid ?? null,
      actor_email: input.actorEmail ?? null,
      actor_role: input.actorRole,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId,
      hospital_id: input.hospitalId ?? null,
      details: payloadDetails,
    });
  } catch (err) {
    logStructured('error', 'audit:persist_failed', {
      action: input.action,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}

export function getInMemoryAuditSnapshot(limit = 100) {
  return recentAuditBuffer.slice(0, Math.min(200, Math.max(1, limit)));
}
