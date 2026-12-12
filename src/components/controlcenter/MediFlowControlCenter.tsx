import React, { useCallback, useEffect, useState } from 'react';
import type { MultiFactorResolver, TotpSecret } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Database,
  FileCheck2,
  HardDrive,
  Hash,
  History,
  KeyRound,
  Lock,
  LogOut,
  Power,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  finalizeTotpMfaEnrollment,
  getEnrolledMfaFactors,
  getFirebaseAuthDiagnostics,
  resolveTotpMfaSignIn,
  signInWithEmail,
  signInWithGoogle,
  signOutFirebaseClient,
  startTotpMfaEnrollment,
} from '../../lib/firebaseClient';
import {
  decideHospitalApplicationApi,
  fetchControlCenterAuditLogsApi,
  fetchControlCenterHealthApi,
  fetchControlCenterOverviewApi,
  generateHospitalIdsApi,
  revokeAllSessionsApi,
  setHospitalStatusApi,
  updateHospitalSubscriptionApi,
} from '../../services/apiClient';
import { t } from '../../i18n';

type ControlCenterModuleId =
  | 'hospital-management'
  | 'registration-applications'
  | 'hospital-approval'
  | 'unique-id-management'
  | 'hospital-documents'
  | 'hospital-status'
  | 'usage-analytics'
  | 'hospital-users'
  | 'subscriptions'
  | 'security-center'
  | 'audit-center'
  | 'database-health'
  | 'storage-health'
  | 'api-health'
  | 'realtime-health'
  | 'platform-analytics';

const CONTROL_CENTER_MODULES: Array<{
  id: ControlCenterModuleId;
  group: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'hospital-management', group: 'Hospital Governance', label: t("1. Hospital Management"), icon: Building2 },
  { id: 'registration-applications', group: 'Hospital Governance', label: t("2. Registration Applications"), icon: ClipboardCheck },
  { id: 'hospital-approval', group: 'Hospital Governance', label: t("3. Hospital Approval"), icon: CheckCircle2 },
  { id: 'unique-id-management', group: 'Hospital Governance', label: t("4. Unique ID Management"), icon: Hash },
  { id: 'hospital-documents', group: 'Hospital Governance', label: t("5. Hospital Documents"), icon: FileCheck2 },
  { id: 'hospital-status', group: 'Hospital Governance', label: t("6. Hospital Status Mgmt"), icon: Power },
  { id: 'usage-analytics', group: 'Operations & Commercial', label: t("7. Hospital Usage Analytics"), icon: BarChart3 },
  { id: 'hospital-users', group: 'Operations & Commercial', label: t("8. Hospital User Mgmt"), icon: Users },
  { id: 'subscriptions', group: 'Operations & Commercial', label: t("9. Subscription Management"), icon: CreditCard },
  { id: 'security-center', group: 'Security & Audit', label: t("10. Security Center"), icon: ShieldCheck },
  { id: 'audit-center', group: 'Security & Audit', label: t("11. Audit Center"), icon: History },
  { id: 'database-health', group: 'Infrastructure Telemetry', label: t("12. Database Health"), icon: Database },
  { id: 'storage-health', group: 'Infrastructure Telemetry', label: t("13. Storage Health"), icon: HardDrive },
  { id: 'api-health', group: 'Infrastructure Telemetry', label: t("14. API Health"), icon: Server },
  { id: 'realtime-health', group: 'Infrastructure Telemetry', label: t("15. Realtime Health"), icon: Radio },
  { id: 'platform-analytics', group: 'Executive Overview', label: t("16. Platform-Wide Analytics"), icon: Activity },
];

const PRIVILEGED_SESSION_LIMIT_SEC = 30 * 60;

export const MediFlowControlCenter: React.FC = () => {
  const [activeModule, setActiveModule] = useState<ControlCenterModuleId>('platform-analytics');

  // Strict Owner Authentication & Mandatory MFA State (NO public signup, NO backdoors)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [needsMfaEnrollment, setNeedsMfaEnrollment] = useState(false);
  const [enrollSecret, setEnrollSecret] = useState<TotpSecret | null>(null);
  const [enrollKey, setEnrollKey] = useState<string | null>(null);
  const [enrollCode, setEnrollCode] = useState('');

  // Verified Control Center Data
  const [authenticatedOwner, setAuthenticatedOwner] = useState<{
    uid: string;
    email: string;
    mfaVerified: boolean;
    authTimeSec: number | null;
  } | null>(null);
  const [overview, setOverview] = useState<Record<string, any> | null>(null);
  const [health, setHealth] = useState<Record<string, any> | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, any>>>([]);
  const [auditFilter, setAuditFilter] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [generatedIdResult, setGeneratedIdResult] = useState<Record<string, unknown> | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(PRIVILEGED_SESSION_LIMIT_SEC);

  const loadControlCenterData = useCallback(async (idTokenOverride?: string) => {
    setAuthError(null);
    const res = await fetchControlCenterOverviewApi(idTokenOverride);
    if (!res.ok) {
      if (res.code === 'CONTROL_CENTER_MFA_REQUIRED') {
        setNeedsMfaEnrollment(true);
        setAuthError(
          'Mandatory MFA required: enroll and verify your TOTP authenticator before accessing Control Center.'
        );
        return false;
      }
      if (res.code === 'CONTROL_CENTER_REAUTH_REQUIRED') {
        setAuthenticatedOwner(null);
        setAuthError('Privileged 30-minute session expired. Please re-authenticate.');
        return false;
      }
      setAuthError(res.error || 'Access denied by Control Center authorization server.');
      return false;
    }

    const data = res.data as Record<string, any>;
    setOverview(data);
    setAuthenticatedOwner(data.owner);
    setNeedsMfaEnrollment(false);

    const [healthRes, logsRes] = await Promise.all([
      fetchControlCenterHealthApi(),
      fetchControlCenterAuditLogsApi(100),
    ]);
    if (healthRes.ok && healthRes.data) setHealth(healthRes.data);
    if (logsRes.ok && logsRes.data?.logs) setAuditLogs(logsRes.data.logs);
    return true;
  }, []);

  // Enforce 30-minute short privileged session countdown on client matching backend enforcement
  useEffect(() => {
    if (!authenticatedOwner?.authTimeSec) return;
    const tick = () => {
      const elapsed = Math.floor(Date.now() / 1000) - (authenticatedOwner.authTimeSec || 0);
      const left = Math.max(0, PRIVILEGED_SESSION_LIMIT_SEC - elapsed);
      setRemainingSec(left);
      if (left === 0) {
        signOutFirebaseClient().finally(() => {
          setAuthenticatedOwner(null);
          setOverview(null);
          setAuthError('30-minute privileged session expired. Re-authenticate with MFA.');
        });
      }
    };
    tick();
    const id = window.setInterval(tick, 5000);
    return () => window.clearInterval(id);
  }, [authenticatedOwner]);

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    const result = await signInWithEmail(email, password);
    setAuthLoading(false);

    if (result.mfaRequired && result.mfaResolver) {
      setMfaResolver(result.mfaResolver);
      return;
    }
    if (!result.ok) {
      setAuthError(result.error || 'Owner authentication failed.');
      return;
    }
    await loadControlCenterData(result.idToken);
  };

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    const result = await signInWithGoogle();
    setAuthLoading(false);

    if (result.mfaRequired && result.mfaResolver) {
      setMfaResolver(result.mfaResolver);
      return;
    }
    if (!result.ok) {
      setAuthError(result.error || 'Google owner sign-in failed.');
      return;
    }
    await loadControlCenterData(result.idToken);
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaResolver) return;
    setAuthLoading(true);
    const res = await resolveTotpMfaSignIn(mfaResolver, mfaCode);
    setAuthLoading(false);
    if (!res.ok) {
      setAuthError(res.error || 'Invalid MFA verification code.');
      return;
    }
    setMfaResolver(null);
    setMfaCode('');
    await loadControlCenterData(res.idToken);
  };

  const handleBeginMfaEnroll = async () => {
    const res = await startTotpMfaEnrollment();
    if (!res.ok || !res.secret) {
      setAuthError(res.error || 'Unable to begin TOTP MFA enrollment.');
      return;
    }
    setEnrollSecret(res.secret);
    setEnrollKey(res.manualKey || null);
  };

  const handleFinishMfaEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollSecret) return;
    const res = await finalizeTotpMfaEnrollment(enrollSecret, enrollCode);
    if (!res.ok) {
      setAuthError(res.error || 'Invalid authenticator code.');
      return;
    }
    setStatusMessage('MFA enrolled successfully. Please sign in fresh so your token includes MFA verification.');
    await signOutFirebaseClient();
    setEnrollSecret(null);
    setEnrollKey(null);
    setEnrollCode('');
    setNeedsMfaEnrollment(false);
  };

  const handleLogout = async () => {
    await signOutFirebaseClient();
    setAuthenticatedOwner(null);
    setOverview(null);
  };

  // Unauthenticated / MFA Gate Screen
  if (!authenticatedOwner || !overview) {
    const diagnostics = getFirebaseAuthDiagnostics();
    return (
      <div className="min-h-screen mf-canvas text-[#0F172A] flex items-center justify-center p-6">
        <div className="w-full max-w-md mf-glass-modal rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-sm">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-wider text-[#2563EB] font-semibold">
                {t("Restricted Platform Surface")}
              </p>
              <h1 className="text-lg font-display font-bold text-[#0F172A]">
                {t("WAITLESS TURN CONTROL CENTER")}
              </h1>
            </div>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {t("Single Platform Owner governance console. Public registration is disabled. Server-enforced MFA and 30-minute privileged sessions are mandatory.")}
          </p>

          {authError && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{authError}</span>
            </div>
          )}

          {statusMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {statusMessage}
            </div>
          )}

          {mfaResolver ? (
            <form onSubmit={handleVerifyMfa} className="space-y-3">
              <label className="block text-xs font-semibold text-[#0F172A]">
                {t("6-Digit Authenticator Code (MFA)")}
                <input
                  type="text"
                  inputMode="numeric"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="000000"
                  className="mt-1.5 w-full px-3 py-2.5 rounded-xl border border-slate-200 font-mono text-sm tracking-widest"
                  required
                />
              </label>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl mf-btn-primary text-white text-xs font-semibold"
              >
                {t("Verify MFA & Enter Control Center")}
              </button>
            </form>
          ) : needsMfaEnrollment ? (
            <div className="space-y-3">
              {!enrollSecret ? (
                <button
                  type="button"
                  onClick={handleBeginMfaEnroll}
                  className="w-full py-2.5 rounded-xl mf-btn-primary text-white text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  {t("Enroll TOTP Authenticator App")}
                </button>
              ) : (
                <form onSubmit={handleFinishMfaEnroll} className="space-y-3">
                  <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs space-y-1">
                    <p className="text-slate-600">{t("Manual Authenticator Setup Key:")}</p>
                    <p className="font-mono text-[#1D4ED8] font-semibold break-all">{enrollKey}</p>
                  </div>
                  <input
                    type="text"
                    value={enrollCode}
                    onChange={(e) => setEnrollCode(e.target.value)}
                    placeholder={t("Enter 6-digit code from Authenticator")}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono text-sm"
                    required
                  />
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    {t("Finalize MFA Enrollment")}
                  </button>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleEmailSignIn} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">
                  {t("Platform Owner Email")}
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("owner@mediflow.ai")}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-blue-500"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">
                  {t("Password")}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-blue-500"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl mf-btn-primary text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" />
                {authLoading ? 'Verifying Owner Identity...' : 'Authenticate as Platform Owner'}
              </button>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl mf-btn-ghost-dark text-xs font-semibold"
              >
                {t("Sign in with Owner Google Account")}
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-slate-200 text-[11px] text-slate-600 space-y-1">
            <p>{t("Project:")}{' '} {diagnostics.projectId} {t("· App Check:")}{' '} {diagnostics.appCheckInitialized ? 'Active' : diagnostics.recaptchaSiteKeyConfigured ? 'Configured (preview-safe)' : 'Site key pending'}</p>
            <p>{t("All login attempts and privileged actions are recorded in immutable audit logs.")}</p>
          </div>
        </div>
      </div>
    );
  }

  const kpis = overview.kpis || {};
  const hospitals: Array<Record<string, any>> = overview.hospitals || [];
  const applications: Array<Record<string, any>> = overview.applications || [];
  const documents: Array<Record<string, any>> = overview.documents || [];
  const users: Array<Record<string, any>> = overview.users || [];
  const subscriptions: Array<Record<string, any>> = overview.subscriptions || [];

  const handleDecision = async (
    appId: string,
    decision: 'APPROVED' | 'REJECTED' | 'ADDITIONAL_DOCUMENTS_REQUIRED'
  ) => {
    const res = await decideHospitalApplicationApi(appId, decision, `Control Center ${decision}`);
    if (res.ok) {
      setStatusMessage(`Application ${appId.slice(0, 8)} marked ${decision}.`);
      await loadControlCenterData();
    } else {
      setStatusMessage(res.error || 'Decision failed.');
    }
  };

  const handleStatusChange = async (
    hospitalId: string,
    action: 'ACTIVATE' | 'SUSPEND' | 'DEACTIVATE'
  ) => {
    const res = await setHospitalStatusApi(hospitalId, action, `Control Center ${action}`);
    if (res.ok) {
      setStatusMessage(`Hospital status updated (${action}).`);
      await loadControlCenterData();
    } else {
      setStatusMessage(res.error || 'Status update failed.');
    }
  };

  const handleGenerateId = async () => {
    const res = await generateHospitalIdsApi();
    if (res.ok && res.data) {
      setGeneratedIdResult(res.data);
      setStatusMessage(`Issued unique ID ${res.data.mediflowRegNumber}.`);
    } else {
      setStatusMessage(res.error || 'Unable to generate hospital ID.');
    }
  };

  const handleSaveSubscription = async (hospitalId: string, planTier: string) => {
    const res = await updateHospitalSubscriptionApi(hospitalId, {
      planTier,
      status: 'ACTIVE',
      seatLimit: planTier === 'ENTERPRISE' ? 250 : 50,
      branchLimit: planTier === 'ENTERPRISE' ? 25 : 5,
      monthlyPriceCents: planTier === 'ENTERPRISE' ? 49900 : 14900,
    });
    if (res.ok) {
      setStatusMessage(`Subscription updated to ${planTier}.`);
      await loadControlCenterData();
    } else {
      setStatusMessage(res.error || 'Failed to update subscription.');
    }
  };

  const handleRevokeAll = async () => {
    const res = await revokeAllSessionsApi('CONTROL_CENTER_EMERGENCY_REVOCATION');
    if (res.ok) {
      setStatusMessage('All prior sessions revoked server-side. Sign in again to continue.');
      await handleLogout();
    }
  };

  const minsLeft = Math.floor(remainingSec / 60);
  const secsLeft = remainingSec % 60;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Frosted Executive Sidebar — 16 Control Center Modules */}
      <aside className="w-72 mf-glass-sidebar border-r flex flex-col shrink-0 sticky top-0 h-screen">
        <div className="px-4 py-4 border-b border-slate-200">
          <p className="text-[10px] font-mono uppercase tracking-widest text-[#2563EB] font-semibold">
            {t("Platform Governance")}
          </p>
          <p className="text-sm font-display font-bold text-[#0F172A] mt-0.5">
            {t("WAITLESS TURN CONTROL CENTER")}
          </p>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1">
          {CONTROL_CENTER_MODULES.map((m) => {
            const Icon = m.icon;
            const active = activeModule === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveModule(m.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-left transition-colors ${
                  active
                    ? 'mf-btn-primary text-white font-semibold'
                    : 'text-slate-600 hover:bg-sky-100/70 hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2 text-xs">
          <div className="px-1">
            <p className="font-semibold text-[#0F172A] truncate">{authenticatedOwner.email}</p>
            <p className="text-[11px] font-mono text-emerald-700 font-medium">
              {t("MFA Verified · Session")}{' '} {minsLeft}m {secsLeft}s
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/80 border border-slate-200 hover:bg-red-50 hover:border-red-200 text-slate-700 hover:text-red-700 font-semibold transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t("End Privileged Session")}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-semibold text-[#0F172A]">
              {t("Owner Session Active (")}{authenticatedOwner.email})
            </span>
            <span className="text-slate-300">|</span>
            <span className="font-mono text-slate-500">
              {t("MFA Enforced · Max 30m Window (")}{minsLeft}:{String(secsLeft).padStart(2, '0')} {t("left)")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => loadControlCenterData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t("Sync Live Data")}
          </button>
        </header>

        <main className="p-6 max-w-6xl w-full mx-auto space-y-6">
          {statusMessage && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center justify-between">
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                className="text-blue-600 font-semibold"
              >
                {t("Dismiss")}
              </button>
            </div>
          )}

          {/* Platform-Wide KPIs (Always visible on analytics/usage/management) */}
          {(activeModule === 'platform-analytics' ||
            activeModule === 'usage-analytics' ||
            activeModule === 'hospital-management') && (
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: t("Registered Hospitals"), value: kpis.totalHospitals ?? 0, sub: `${kpis.approvedHospitals ?? 0} approved` },
                { label: t("Pending Applications"), value: kpis.pendingApplications ?? 0, sub: 'Awaiting owner decision' },
                { label: t("Platform Users / Patients"), value: `${kpis.totalUsers ?? 0} / ${kpis.totalPatients ?? 0}`, sub: `${kpis.totalAppointments ?? 0} total appointments` },
                { label: t("Settled Platform Revenue"), value: `₹${Number(kpis.totalPlatformRevenue ?? 0).toLocaleString()}`, sub: 'PostgreSQL payment ledger' },
              ].map((card) => (
                <div key={card.label} className="bg-white border border-slate-200 rounded-2xl p-4">
                  <p className="text-xs text-slate-500">{card.label}</p>
                  <p className="text-2xl font-mono font-bold tabular-nums text-[#0F172A] mt-1">
                    {card.value}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{card.sub}</p>
                </div>
              ))}
            </section>
          )}

          {/* Modules 1, 6, 7: Hospitals Table & Status Controls */}
          {(activeModule === 'hospital-management' ||
            activeModule === 'hospital-status' ||
            activeModule === 'usage-analytics' ||
            activeModule === 'platform-analytics') && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Registered Hospitals (")}{hospitals.length})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">{t("Unique ID")}</th>
                      <th className="px-4 py-3 font-semibold">{t("Hospital Name")}</th>
                      <th className="px-4 py-3 font-semibold">{t("City")}</th>
                      <th className="px-4 py-3 font-semibold">{t("Onboarding")}</th>
                      <th className="px-4 py-3 font-semibold">{t("Operational")}</th>
                      <th className="px-4 py-3 font-semibold text-right">{t("Status Actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {hospitals.map((h) => (
                      <tr key={h.id}>
                        <td className="px-4 py-3 font-mono font-semibold text-[#2563EB]">
                          {h.hospital_code}
                        </td>
                        <td className="px-4 py-3 font-semibold text-[#0F172A]">{h.name}</td>
                        <td className="px-4 py-3 text-slate-600">{h.city || '—'}</td>
                        <td className="px-4 py-3 font-mono">{h.onboarding_status}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-semibold ${
                              h.operational_active ? 'text-emerald-600' : 'text-red-600'
                            }`}
                          >
                            {h.operational_active ? 'ACTIVE' : 'SUSPENDED'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => handleStatusChange(h.id, 'ACTIVATE')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100"
                          >
                            {t("Activate")}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStatusChange(h.id, 'SUSPEND')}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 font-semibold hover:bg-amber-100"
                          >
                            {t("Suspend")}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {hospitals.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          {t("No hospitals persisted in PostgreSQL yet.")}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Modules 2 & 3: Registration Applications & Approval */}
          {(activeModule === 'registration-applications' ||
            activeModule === 'hospital-approval') && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Hospital Registration Applications (")}{applications.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100">
                {applications.map((app) => (
                  <div
                    key={app.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">{app.hospital_name}</p>
                      <p className="text-slate-500">
                        {t("Applicant:")}{' '} {app.applicant_email} {t("· Official:")}{' '} {app.official_email} {t("· Status:")}{' '}
                        <span className="font-mono font-semibold">{app.status}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDecision(app.id, 'APPROVED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> {t("Approve")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(app.id, 'ADDITIONAL_DOCUMENTS_REQUIRED')}
                        className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 font-semibold"
                      >
                        {t("Request Docs")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(app.id, 'REJECTED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700"
                      >
                        <XCircle className="w-3.5 h-3.5" /> {t("Reject")}
                      </button>
                    </div>
                  </div>
                ))}
                {applications.length === 0 && (
                  <p className="p-6 text-center text-xs text-slate-500">{t("No applications found.")}</p>
                )}
              </div>
            </section>
          )}

          {/* Module 4: Hospital Unique ID Management */}
          {activeModule === 'unique-id-management' && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Hospital Unique ID Sequence (MFH-YYYY-XXXXXX)")}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t("Server-generated atomic hospital registration identifiers backed by PostgreSQL sequence.")}
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateId}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-blue-700"
              >
                {t("Issue Next Hospital Unique ID")}
              </button>
              {generatedIdResult && (
                <pre className="p-3 rounded-xl mf-glass text-[#0F172A] text-xs font-mono overflow-x-auto">
                  {JSON.stringify(generatedIdResult, null, 2)}
                </pre>
              )}
            </section>
          )}

          {/* Module 5: Hospital Verification Documents */}
          {activeModule === 'hospital-documents' && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Hospital Verification Documents (")}{documents.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {documents.map((doc) => (
                  <div key={doc.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-[#0F172A]">{doc.file_name}</p>
                      <p className="text-slate-500">
                        {doc.document_type} {t("· Uploaded")}{' '} {doc.uploaded_at}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-slate-700">
                      {doc.verification_status}
                    </span>
                  </div>
                ))}
                {documents.length === 0 && (
                  <p className="p-6 text-center text-slate-500">{t("No verification documents uploaded yet.")}</p>
                )}
              </div>
            </section>
          )}

          {/* Module 8: Hospital User Management */}
          {activeModule === 'hospital-users' && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Platform Identity Directory (")}{users.length} {t("accounts)")}
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-3">{t("User")}</th>
                      <th className="px-4 py-3">{t("Email")}</th>
                      <th className="px-4 py-3">{t("Platform Role")}</th>
                      <th className="px-4 py-3">{t("Status")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => (
                      <tr key={u.firebase_uid}>
                        <td className="px-4 py-3 font-semibold text-[#0F172A]">{u.full_name}</td>
                        <td className="px-4 py-3 text-slate-600">{u.email}</td>
                        <td className="px-4 py-3 font-mono">{u.platform_role}</td>
                        <td className="px-4 py-3">
                          {u.active ? 'Active' : 'Suspended'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Module 9: Subscription Management */}
          {activeModule === 'subscriptions' && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Hospital Subscriptions (")}{subscriptions.length} {t("active plans)")}
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {hospitals.map((h) => {
                  const sub = subscriptions.find((s) => s.hospital_id === h.id);
                  return (
                    <div key={h.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-[#0F172A]">{h.name}</p>
                        <p className="text-slate-500">
                          {t("Plan:")}{' '} <span className="font-mono font-semibold">{sub?.plan_tier || 'STANDARD'}</span> {t("· Status:")}{' '}
                          {sub?.status || 'ACTIVE'} {t("· Seats:")}{' '} {sub?.seat_limit || 50}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveSubscription(h.id, 'STANDARD')}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold hover:bg-slate-50"
                        >
                          {t("Set Standard")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveSubscription(h.id, 'ENTERPRISE')}
                          className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-blue-700"
                        >
                          {t("Upgrade Enterprise")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Module 10: Security Center */}
          {activeModule === 'security-center' && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-[#0F172A]">{t("Platform Security Center")}</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
                  <p className="font-semibold text-[#0F172A]">{t("Enrolled MFA Factors")}</p>
                  <p className="text-slate-600">
                    {getEnrolledMfaFactors().length} {t("factor(s) active on current Firebase owner identity.")}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                  <p className="font-semibold text-[#0F172A]">{t("Emergency Session Revocation")}</p>
                  <p className="text-slate-600">
                    {t("Invalidates all active JWT tokens issued prior to now in PostgreSQL `user_session_revocations`.")}
                  </p>
                  <button
                    type="button"
                    onClick={handleRevokeAll}
                    className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700"
                  >
                    {t("Revoke All Owner Sessions Now")}
                  </button>
                </div>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                <p className="font-semibold text-[#0F172A]">{t("Firebase Configuration Audit")}</p>
                {getFirebaseAuthDiagnostics().warnings.map((w, idx) => (
                  <p key={idx} className="text-slate-600">• {w}</p>
                ))}
              </div>
            </section>
          )}

          {/* Module 11: Audit Center */}
          {activeModule === 'audit-center' && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {t("Immutable Audit Trail (")}{auditLogs.length} {t("entries)")}
                </h2>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={auditFilter}
                    onChange={(e) => setAuditFilter(e.target.value)}
                    placeholder={t("Filter by action (e.g. DENIED, AUTH)")}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetchControlCenterAuditLogsApi(100, auditFilter || undefined);
                      if (res.ok && res.data?.logs) setAuditLogs(res.data.logs);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                  >
                    {t("Filter")}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">{t("Timestamp")}</th>
                      <th className="px-4 py-2.5">{t("Actor")}</th>
                      <th className="px-4 py-2.5">{t("Action")}</th>
                      <th className="px-4 py-2.5">{t("Target")}</th>
                      <th className="px-4 py-2.5">{t("Outcome")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {log.created_at}
                        </td>
                        <td className="px-4 py-2.5">
                          {log.actor_email || log.actor_uid || 'system'} ({log.actor_role})
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">
                          {log.action}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {log.target_type}:{String(log.target_id || '').slice(0, 14)}
                        </td>
                        <td className="px-4 py-2.5 font-mono">
                          {(log.details as any)?.outcome || 'RECORDED'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Modules 12, 13, 14, 15: Infrastructure Health */}
          {(activeModule === 'database-health' ||
            activeModule === 'storage-health' ||
            activeModule === 'api-health' ||
            activeModule === 'realtime-health') && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
                <h3 className="font-bold text-[#0F172A] flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#2563EB]" /> {t("12. Database Health")}
                </h3>
                <p>{t("Configured:")}{' '} {String(health?.database?.configured ?? false)}</p>
                <p>{t("Connected:")}{' '} {String(health?.database?.connected ?? false)}</p>
                <p className="font-mono">{t("Latency:")}{' '} {health?.database?.latencyMs ?? '—'} {t("ms")}</p>
                {health?.database?.error && (
                  <p className="text-red-600">{health.database.error}</p>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
                <h3 className="font-bold text-[#0F172A] flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#2563EB]" /> {t("13. Storage Health")}
                </h3>
                <p>{t("Buckets:")}{' '} {health?.storage?.bucketCount ?? 0} {t("(All Private:")}{' '} {String(health?.storage?.allPrivate ?? false)})</p>
                <ul className="font-mono text-[11px] text-slate-600 space-y-0.5">
                  {(health?.storage?.buckets || []).map((b: any) => (
                    <li key={b.id}>• {b.id} ({b.public ? 'PUBLIC!' : 'private'})</li>
                  ))}
                </ul>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
                <h3 className="font-bold text-[#0F172A] flex items-center gap-2">
                  <Server className="w-4 h-4 text-[#2563EB]" /> {t("14. API Health")}
                </h3>
                <p>{t("Status:")}{' '} {health?.api?.status || 'unknown'}</p>
                <p className="font-mono">{t("Uptime:")}{' '} {health?.api?.uptimeSeconds ?? 0}s</p>
                <p className="font-mono">{t("Response:")}{' '} {health?.api?.responseTimeMs ?? 0} {t("ms")}</p>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
                <h3 className="font-bold text-[#0F172A] flex items-center gap-2">
                  <Radio className="w-4 h-4 text-[#2563EB]" /> {t("15. Realtime Health")}
                </h3>
                <p>{t("Mode:")}{' '} {health?.realtime?.mode || 'firebase-third-party-auth'}</p>
                <p>{t("JWT Bridge Active:")}{' '} {String(health?.realtime?.jwtBridgeConfigured ?? false)}</p>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
};
