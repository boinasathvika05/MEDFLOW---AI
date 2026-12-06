import { getSupabaseServerClient } from '../config/env';
import { logStructured } from '../utils/logger';
import { sendSecurityAlert } from './securityAlertService';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Verifies the audit hash chain once; alerts the owner if it is broken. Returns true when intact (or unavailable). */
export async function runAuditChainCheck(): Promise<{ checked: boolean; intact: boolean }> {
  const sb = getSupabaseServerClient();
  if (!sb) return { checked: false, intact: true };
  const { data, error } = await sb.rpc('verify_audit_log_chain');
  if (error || !Array.isArray(data) || data.length === 0) {
    logStructured('warn', 'audit_watchdog_unavailable', { code: error?.code });
    return { checked: false, intact: true };
  }
  const row = data[0] as { ok: boolean; rows_checked: number | string; first_broken_seq: number | string | null };
  if (!row.ok) {
    await sendSecurityAlert({
      key: 'audit-chain-broken-daily',
      severity: 'CRITICAL',
      title: 'AUDIT LOG TAMPERING DETECTED (daily check)',
      lines: [
        `Rows checked: ${row.rows_checked}`,
        `First broken sequence: ${row.first_broken_seq}`,
        `Time: ${new Date().toISOString()}`,
        'Rows may have been edited or deleted. Investigate immediately.',
      ],
    });
  } else {
    logStructured('info', 'audit_watchdog_ok', { rowsChecked: Number(row.rows_checked) });
  }
  return { checked: true, intact: Boolean(row.ok) };
}

/** Starts the daily check (first run 2 minutes after boot). Timers are unref'd so they never block shutdown. */
export function startAuditChainWatchdog(): void {
  const first = setTimeout(() => void runAuditChainCheck().catch(() => undefined), 2 * 60 * 1000);
  const loop = setInterval(() => void runAuditChainCheck().catch(() => undefined), DAY_MS);
  first.unref();
  loop.unref();
}
