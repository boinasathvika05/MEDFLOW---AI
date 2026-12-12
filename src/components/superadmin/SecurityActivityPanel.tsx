import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, RefreshCw, LogOut, KeyRound } from 'lucide-react';
import { Button, Card, ConfirmDialog } from '../shared/UIPrimitives';
import { getSecurityActivityApi, revokeAllSessionsApi, SecurityActivityEvent } from '../../services/apiClient';
import { t } from '../../i18n';

const LABELS: Record<string, { label: string; risk: 'ok' | 'watch' | 'alert' }> = {
  AUTH_NEW_DEVICE_LOGIN: { label: t("Sign-in from a new device"), risk: 'watch' },
  AUTH_LOGIN_FAILURE_RECORDED: { label: t("Failed login attempt"), risk: 'watch' },
  AUTH_SESSIONS_REVOKED: { label: t("Sessions signed out everywhere"), risk: 'ok' },
  SUPER_ADMIN_ACTION: { label: t("Super admin action"), risk: 'ok' },
  CONTROL_CENTER_ACCESS: { label: t("Control center opened"), risk: 'ok' },
  SUPER_ADMIN_IP_DENIED: { label: t("Blocked: IP not allow-listed"), risk: 'alert' },
  SUPER_ADMIN_MFA_REQUIRED: { label: t("Blocked: MFA missing"), risk: 'alert' },
  SUPER_ADMIN_HARDWARE_KEY_REQUIRED: { label: t("Blocked: hardware key missing"), risk: 'alert' },
  SUPER_ADMIN_PROMOTION_BLOCKED: { label: t("Blocked: super admin promotion attempt"), risk: 'alert' },
  UNAUTHORIZED_SUPER_ADMIN_ACCESS: { label: t("Blocked: non-owner on super admin routes"), risk: 'alert' },
  FORBIDDEN_SUPER_ADMIN_ONLY: { label: t("Blocked: super-admin-only route"), risk: 'alert' },
  ASSIGN_HOSPITAL_ADMIN: { label: t("Hospital admin assigned"), risk: 'watch' },
  REVOKE_HOSPITAL_ADMIN: { label: t("Hospital admin revoked"), risk: 'watch' },
  AUDIT_CHAIN_VERIFIED: { label: t("Audit log integrity check"), risk: 'ok' },
};

const RISK_STYLE = {
  ok: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  watch: 'bg-amber-50 text-amber-700 border-amber-200',
  alert: 'bg-rose-50 text-rose-700 border-rose-200',
} as const;

/** Owner-facing feed of recent sign-ins, blocked attacks and privileged changes. */
export const SecurityActivityPanel: React.FC = () => {
  const [events, setEvents] = useState<SecurityActivityEvent[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await getSecurityActivityApi();
    setLoading(false);
    if (res.ok && res.data) setEvents(res.data.events);
    else setError(res.error || 'Unable to load security activity.');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const alerts = (events ?? []).filter(
    (e) => LABELS[e.action]?.risk === 'alert' || (e.action === 'AUDIT_CHAIN_VERIFIED' && e.outcome !== 'SUCCESS')
  ).length;

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <span
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              alerts ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'
            }`}
          >
            {alerts ? <ShieldAlert className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">{t("Security activity")}</h2>
            <p className="text-xs text-[#64748B]">
              {events === null
                ? 'Loading…'
                : alerts
                  ? `${alerts} blocked or suspicious event(s) in the latest activity. Review below.`
                  : 'No blocked or suspicious events in the latest activity.'}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t("Refresh")}
          </Button>
          <Button variant="danger" size="sm" onClick={() => setConfirmOpen(true)}>
            <LogOut className="w-3.5 h-3.5" />
            {t("Sign out everywhere")}
          </Button>
        </div>
      </div>

      {notice && <p role="status" className="text-xs font-medium text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="text-xs font-medium text-rose-600">{error}</p>}

      <div className="divide-y divide-[#EDF2EF] border border-[#E2E8F0] rounded-xl overflow-hidden max-h-80 overflow-y-auto">
        {(events ?? []).length === 0 && events !== null && (
          <p className="p-4 text-xs text-[#64748B]">{t("No recent security events.")}</p>
        )}
        {(events ?? []).map((e) => {
          const meta = LABELS[e.action] ?? { label: e.action, risk: 'watch' as const };
          const risk = e.action === 'AUDIT_CHAIN_VERIFIED' && e.outcome !== 'SUCCESS' ? 'alert' : meta.risk;
          return (
            <div key={e.id} className="flex items-center gap-3 px-3 py-2.5 text-xs">
              <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${RISK_STYLE[risk]}`}>
                {risk === 'alert' ? 'Blocked' : risk === 'watch' ? 'Watch' : 'OK'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-[#0F172A] truncate">{meta.label}</p>
                <p className="text-[11px] text-[#64748B] truncate">
                  {e.actorEmail || 'unknown account'}
                  {e.userAgent ? ` · ${e.userAgent.slice(0, 48)}` : ''}
                  {e.ipHash ? ` · ip ${e.ipHash.slice(0, 8)}` : ''}
                </p>
              </div>
              <time className="text-[11px] text-[#64748B] tabular-nums shrink-0">
                {new Date(e.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
            </div>
          );
        })}
      </div>

      <p className="flex items-start gap-1.5 text-[11px] text-[#64748B]">
        <KeyRound className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        {t("Alerts for these events are also emailed to you in real time. If you see a sign-in you do not recognize, use “Sign out everywhere” and change your password.")}
      </p>

      <ConfirmDialog
        open={confirmOpen}
        title={t("Sign out everywhere?")}
        description={t("This revokes every active session for your account on all devices, including this one. You will need to sign in again with MFA.")}
        confirmLabel="Sign out"
        destructive
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async () => {
          setConfirmOpen(false);
          const res = await revokeAllSessionsApi('OWNER_SIGN_OUT_EVERYWHERE');
          setNotice(res.ok ? 'All sessions revoked. You will be signed out.' : res.error || 'Could not revoke sessions.');
        }}
      />
    </Card>
  );
};
