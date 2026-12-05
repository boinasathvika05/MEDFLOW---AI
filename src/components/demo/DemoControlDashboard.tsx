import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  Lock,
  MapPin,
  Pill,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  X,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import type { DemoAccountKey, DemoRole } from '../../services/demoApiClient';

const ROLE_ICON: Record<DemoRole, React.ComponentType<{ className?: string }>> = {
  platform_super_admin: Lock,
  hospital_admin: ShieldCheck,
  receptionist: ClipboardList,
  doctor: Stethoscope,
  pharmacist: Pill,
  patient: UserCheck,
};

const WORKFLOW_PRIMARY_ACCOUNT: Record<number, DemoAccountKey> = {
  1: 'hospital-admin',
  2: 'patient',
  3: 'receptionist',
  4: 'doctor',
  5: 'doctor',
  6: 'pharmacist',
  7: 'doctor',
  8: 'patient',
  9: 'super-admin',
};

export const DemoControlDashboard: React.FC = () => {
  const {
    demoOverview,
    enterDemoPortal,
    closeDemoDashboard,
    refreshDemoServerState,
    resetServerDemoEnvironment,
    isLiveDemoSession,
  } = useMediFlow();

  const [loadingAccount, setLoadingAccount] = useState<DemoAccountKey | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    void refreshDemoServerState();
  }, []);

  const handleOpenPortal = async (accountKey: DemoAccountKey) => {
    setLoadingAccount(accountKey);
    try {
      await enterDemoPortal(accountKey);
    } finally {
      setLoadingAccount(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshDemoServerState();
    } finally {
      setRefreshing(false);
    }
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await resetServerDemoEnvironment();
      setResetModalOpen(false);
    } finally {
      setResetting(false);
    }
  };

  const hospital = demoOverview?.hospital;
  const metrics = demoOverview?.metrics;
  const workflows = demoOverview?.workflows ?? [];
  const accounts = demoOverview?.accounts ?? [];
  const liveQueue = demoOverview?.liveQueue ?? [];

  const kpiItems = metrics
    ? [
        { label: 'Registered Patients', value: metrics.registeredPatients },
        { label: 'Appointments Today', value: metrics.appointmentsToday },
        { label: 'Waiting Patients', value: metrics.waitingPatients },
        { label: 'In Consultation', value: metrics.inConsultation },
        { label: 'Completed Consults', value: metrics.completedConsultations },
        { label: 'Pending Prescriptions', value: metrics.pendingPrescriptions },
        { label: 'Pharmacy Orders', value: metrics.pharmacyOrders },
        { label: 'Pending Approvals', value: metrics.pendingRegistrations },
        { label: 'Notifications', value: metrics.notificationsGenerated },
      ]
    : [];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={closeDemoDashboard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-[#0F172A] border border-slate-200 hover:border-slate-300 rounded-lg transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {isLiveDemoSession ? 'Return to Portal' : 'Back to Login'}
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-300 rounded-md shrink-0">
                  DEMO MODE
                </span>
                <h1 className="text-sm sm:text-base font-display font-bold text-[#0F172A] truncate">
                  WaitLessTurn Live Demo Control Center
                </h1>
              </div>
              <p className="text-[11px] text-slate-500 truncate hidden sm:block">
                Isolated server-authenticated demo tenant · Zero production auth bypass · Live workflow verification
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setResetModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Demo Environment
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-8">
        {/* Hospital Identity Strip */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
                <Building2 className="w-4 h-4" />
                <span>Dedicated Isolated Demo Hospital</span>
                <span className="text-slate-300">·</span>
                <span className="font-mono text-slate-600">
                  {hospital?.registrationNumber ?? 'MFH-2026-000001'}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-display font-bold text-[#0F172A] tracking-tight">
                {hospital?.name ?? 'Sunrise Multispeciality Hospital'}
              </h2>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  {hospital?.branchName ?? 'Hyderabad Main Branch'} — {hospital?.address ?? 'Hyderabad, Telangana, India'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  Operating Hours: {hospital?.operatingHours ?? '9:00 AM – 8:00 PM'}
                </span>
              </div>
            </div>

            <div className="text-xs text-slate-600 lg:text-right space-y-1">
              <div className="font-semibold text-[#0F172A]">
                Departments ({hospital?.departments.length ?? 6})
              </div>
              <p className="text-[11px] text-slate-500 max-w-md">
                {hospital?.departments.map((d) => d.name).join(' · ') ??
                  'General Medicine · Cardiology · Orthopaedics · Dermatology · Paediatrics · Pharmacy'}
              </p>
            </div>
          </div>
        </section>

        {/* Live Server-Backed Metrics */}
        <section aria-labelledby="demo-metrics-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="demo-metrics-heading"
              className="text-xs font-bold uppercase tracking-wider text-slate-500"
            >
              Live Demo Tenant Counts (Server State)
            </h2>
            {demoOverview && (
              <span className="text-[11px] font-mono text-slate-500">
                Resets: {demoOverview.resetCount} · Last updated {new Date(demoOverview.lastResetAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-3">
            {kpiItems.map((item) => (
              <div
                key={item.label}
                className="bg-white border border-slate-200 rounded-xl px-3.5 py-3"
              >
                <div className="text-2xl font-display font-bold text-[#0F172A] tabular-nums">
                  {item.value}
                </div>
                <div className="text-[11px] font-medium text-slate-500 mt-0.5 leading-tight">
                  {item.label}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Six One-Click Demo Portal Accounts */}
        <section aria-labelledby="demo-accounts-heading" className="space-y-3">
          <div>
            <h2
              id="demo-accounts-heading"
              className="text-base font-display font-bold text-[#0F172A]"
            >
              One-Click Portal Access (6 Demo Accounts)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Each login issues a signed server-side demo session token scoped exclusively to Sunrise Multispeciality Hospital — no email verification or OTP required in Demo Mode.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {accounts.map((acct) => {
              const Icon = ROLE_ICON[acct.role] ?? UserCheck;
              const isLoading = loadingAccount === acct.accountKey;
              return (
                <div
                  key={acct.accountKey}
                  className="bg-white border border-slate-200 hover:border-[#2563EB] rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[#2563EB]">
                            {acct.portalLabel}
                          </div>
                          <h3 className="text-sm font-display font-bold text-[#0F172A] truncate">
                            {acct.name}
                          </h3>
                        </div>
                      </div>
                      {acct.patientCode && (
                        <span className="text-[11px] font-mono font-semibold text-slate-500 shrink-0">
                          {acct.patientCode}
                        </span>
                      )}
                    </div>

                    <div className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 space-y-0.5">
                      <div className="truncate">{acct.email}</div>
                      {acct.phone && <div className="text-[11px] text-slate-500">Phone: {acct.phone}</div>}
                      {acct.department && (
                        <div className="text-[11px] text-slate-500">Dept: {acct.department}</div>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{acct.description}</p>
                  </div>

                  <button
                    type="button"
                    disabled={loadingAccount !== null}
                    onClick={() => handleOpenPortal(acct.accountKey)}
                    className="w-full py-2.5 px-3.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    {isLoading ? 'Signing in…' : `Open ${acct.portalLabel}`}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Two-Column Operational View: Live Queue Snapshot + 9-Workflow Verification Tracker */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Workflow Test Status Panel (WF1–WF9) */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-bold text-[#0F172A]">
                  Workflow Verification Status (1–9)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Computed directly from live backend state transitions — open any portal and use the Demo Workflow Workbench to test end-to-end.
                </p>
              </div>
              <CalendarCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
            </div>

            <div className="divide-y divide-slate-100">
              {workflows.map((wf) => {
                const statusColor =
                  wf.status === 'Passed'
                    ? 'text-[#15803D]'
                    : wf.status === 'In Progress'
                      ? 'text-[#1D4ED8]'
                      : wf.status === 'Failed'
                        ? 'text-[#DC2626]'
                        : 'text-slate-500';
                const targetAccount = WORKFLOW_PRIMARY_ACCOUNT[wf.number] ?? 'hospital-admin';

                return (
                  <div
                    key={wf.id}
                    className="px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-400">
                          {String(wf.number).padStart(2, '0')}
                        </span>
                        <span className="text-xs font-semibold text-[#0F172A]">{wf.title}</span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">{wf.summary}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold whitespace-nowrap ${statusColor}`}
                      >
                        {wf.status === 'Passed' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {wf.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenPortal(targetAccount)}
                        className="text-[11px] font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                      >
                        Test →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Live Waiting List Table (Calculated Wait Times) */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-bold text-[#0F172A]">
                  Live Queue Snapshot
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dynamic positions &amp; calculated wait estimates (never hardcoded)
                </p>
              </div>
              <Activity className="w-4 h-4 text-[#2563EB] shrink-0" />
            </div>

            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-4">Token</th>
                    <th className="py-2.5 px-3">Patient</th>
                    <th className="py-2.5 px-3">Doctor</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4 text-right">Est. Wait</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {liveQueue.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-4 font-mono font-bold text-[#0F172A]">
                        {entry.token}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#0F172A]">
                        {entry.patientName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{entry.doctorName}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`text-[11px] font-semibold ${
                            entry.status === 'In Consultation'
                              ? 'text-[#2563EB]'
                              : entry.status === 'Completed'
                                ? 'text-[#15803D]'
                                : 'text-amber-700'
                          }`}
                        >
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {entry.status === 'Waiting'
                          ? `${entry.estimatedWaitMinutes}m (#${entry.queuePosition})`
                          : entry.status === 'In Consultation'
                            ? 'Now'
                            : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>

      {/* Safe Demo Environment Reset Confirmation Modal */}
      {resetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-demo-modal-title"
          className="fixed inset-0 z-50 bg-[#0F172A]/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                <h3 id="reset-demo-modal-title" className="text-sm font-display font-bold text-[#0F172A]">
                  Confirm Demo Environment Reset
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                aria-label="Close confirmation"
                className="p-1 text-slate-400 hover:text-[#0F172A] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-600 leading-relaxed">
              <p>
                This will safely reset <strong>Sunrise Multispeciality Hospital (MFH-2026-000001)</strong> back to its initial preloaded demo dataset:
              </p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Restores the 4 demo doctors, 5 patients (PAT-1001..PAT-1005), 4 appointments, and queue tokens A001–A005</li>
                <li>Restores the 5 pharmacy inventory items and clears demo prescriptions/orders</li>
                <li>Clears demo notifications, follow-ups, uploaded demo documents, and demo audit logs</li>
              </ul>
              <p className="text-[#15803D] font-medium">
                Production hospitals, production Firebase accounts, migrations, and system settings are never affected.
              </p>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                disabled={resetting}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-[#0F172A] bg-white border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                disabled={resetting}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {resetting ? 'Resetting…' : 'Confirm Reset Demo Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
