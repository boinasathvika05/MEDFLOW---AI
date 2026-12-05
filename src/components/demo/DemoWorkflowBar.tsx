import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Lock,
  Pill,
  Play,
  RotateCcw,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  X,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  DEMO_ACCOUNTS,
  DemoAccountCredential,
} from '../../data/demoAccounts';
import {
  demoBookAppointmentApi,
  demoCallNextApi,
  demoCheckInAppointmentApi,
  demoCompleteQueueApi,
  demoCreateFollowUpApi,
  demoDecideRegistrationApi,
  demoFetchSignedDocContent,
  demoMarkNotificationReadApi,
  demoRecordConsultationApi,
  demoRequestSignedDocUrlApi,
  demoRespondFollowUpApi,
  demoSubmitRegistrationApi,
  demoUpdatePharmacyOrderStatusApi,
  demoUploadDocumentApi,
  demoVerifyPaymentApi,
  type DemoAccountKey,
} from '../../services/demoApiClient';
import { UserRole } from '../../types/mediflow';

const PORTAL_SWITCH_ACCOUNTS: Array<{
  accountKey: DemoAccountKey;
  label: string;
  name: string;
  role: UserRole;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { accountKey: 'super-admin', label: 'Super Admin', name: 'Demo Platform Owner', role: 'super-admin', icon: Lock },
  { accountKey: 'hospital-admin', label: 'Hospital Admin', name: 'Dr. Arjun Rao', role: 'admin', icon: ShieldCheck },
  { accountKey: 'receptionist', label: 'Receptionist', name: 'Priya Sharma', role: 'receptionist', icon: ClipboardList },
  { accountKey: 'doctor', label: 'Doctor', name: 'Dr. Ananya Reddy', role: 'doctor', icon: Stethoscope },
  { accountKey: 'pharmacist', label: 'Pharmacist', name: 'Rahul Verma', role: 'pharmacist', icon: Pill },
  { accountKey: 'patient', label: 'Patient', name: 'Kiran Kumar', role: 'patient', icon: UserCheck },
];

export function useDemoAccountLogin() {
  const {
    enterDemoPortal,
    loginAsSuperAdmin,
    loginAsAdmin,
    loginAsReceptionist,
    loginAsDoctor,
    loginAsPharmacist,
    loginAsPatientDemo,
    notifyToast,
  } = useMediFlow();

  return (account: DemoAccountCredential) => {
    const mapRoleToKey: Record<UserRole, DemoAccountKey> = {
      'super-admin': 'super-admin',
      admin: 'hospital-admin',
      receptionist: 'receptionist',
      doctor: 'doctor',
      pharmacist: 'pharmacist',
      patient: 'patient',
    };
    const key = mapRoleToKey[account.role];
    if (key) {
      void enterDemoPortal(key);
      return { ok: true, message: 'Signing into server-backed Demo Mode…' };
    }
    let res;
    switch (account.role) {
      case 'super-admin':
        res = loginAsSuperAdmin({
          email: account.email,
          name: account.name,
          passphrase: account.password,
          mode: 'simulated-demo',
        });
        break;
      case 'admin':
        res = loginAsAdmin(account.email, account.password);
        break;
      case 'receptionist':
        res = loginAsReceptionist(account.email, account.password);
        break;
      case 'doctor':
        res = loginAsDoctor(account.email, account.password);
        break;
      case 'pharmacist':
        res = loginAsPharmacist(account.email, account.password);
        break;
      case 'patient':
        res = loginAsPatientDemo(account.email);
        break;
    }
    if (res && !res.ok) notifyToast(res.message, 'error');
    return res;
  };
}

export const DemoWorkflowBar: React.FC = () => {
  const {
    isDemoMode,
    isLiveDemoSession,
    demoDashboardOpen,
    demoServerState,
    session,
    openDemoDashboard,
    enterDemoPortal,
    refreshDemoServerState,
    resetServerDemoEnvironment,
    notifyToast,
  } = useMediFlow();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'actions' | 'notifications' | 'portals'>('actions');
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Interactive form state for WF1, WF2, WF5, WF7, WF8
  const [regName, setRegName] = useState('Meera Nair');
  const [regEmail, setRegEmail] = useState('meera.nair@waitlessturn.test');
  const [regPhone, setRegPhone] = useState('9000000018');
  const [bookDoctorId, setBookDoctorId] = useState('demo-doc-ananya');
  const [bookSlot, setBookSlot] = useState('11:30 AM');
  const [bookReason, setBookReason] = useState('Routine outpatient consultation');
  const [consultPatientId, setConsultPatientId] = useState('demo-pat-kiran');
  const [consultDiagnosis, setConsultDiagnosis] = useState('Acute viral upper respiratory infection');
  const [consultNotes, setConsultNotes] = useState('Afebrile today, mild cough; rest, hydration, and symptomatic relief advised.');
  const [rxMedId, setRxMedId] = useState('demo-inv-para');
  const [rxQty, setRxQty] = useState(10);
  const [fuSlot, setFuSlot] = useState('11:00 AM');
  const [fuReason, setFuReason] = useState('7-day post-medication review');
  const [docTitle, setDocTitle] = useState('Blood Sugar & CBC Report (Demo)');
  const [docPreviewText, setDocPreviewText] = useState<string | null>(null);

  const unreadNotifications = useMemo(() => {
    if (!demoServerState) return 0;
    const uid = demoServerState.session.uid;
    return demoServerState.notifications.filter((n) => !n.readByUids.includes(uid)).length;
  }, [demoServerState]);

  if ((!isDemoMode && !isLiveDemoSession) || !session || demoDashboardOpen) return null;

  const role = demoServerState?.session.role;

  const runAction = async (fn: () => Promise<{ ok: boolean; error?: string }>, successMsg: string) => {
    setBusy(true);
    try {
      const res = await fn();
      if (!res.ok) {
        notifyToast(res.error || 'Action failed.', 'error');
        return;
      }
      await refreshDemoServerState();
      notifyToast(successMsg, 'success');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSignedDoc = async (docId: string) => {
    setBusy(true);
    try {
      const urlRes = await demoRequestSignedDocUrlApi(docId);
      if (!urlRes.ok || !urlRes.data) {
        notifyToast(urlRes.error || 'Access denied.', 'error');
        await refreshDemoServerState();
        return;
      }
      const contentRes = await demoFetchSignedDocContent(urlRes.data.signedUrl);
      if (!contentRes.ok || !contentRes.data) {
        notifyToast(contentRes.error || 'Failed to download signed document.', 'error');
        return;
      }
      setDocPreviewText(contentRes.data);
      await refreshDemoServerState();
      notifyToast(`Signed URL verified & audit logged (${urlRes.data.fileName})`, 'success');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Persistent Top-Right / Bottom-Left DEMO MODE Control Bar */}
      <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 flex flex-col items-start gap-2 max-w-[calc(100vw-2rem)]">
        {drawerOpen && isLiveDemoSession && demoServerState && (
          <div className="w-[400px] sm:w-[480px] max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden">
            {/* Drawer Header */}
            <div className="px-4 py-3 bg-[#0F172A] text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-[#0F172A] rounded">
                    DEMO MODE
                  </span>
                  <span className="text-xs font-display font-bold truncate">
                    {demoServerState.session.name} · {demoServerState.session.portalLabel}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                  {demoServerState.hospital.name} ({demoServerState.hospital.registrationNumber})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close workflow workbench"
                className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
              <div className="inline-flex p-0.5 bg-slate-200/80 rounded-lg text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveTab('actions')}
                  className={`px-2.5 py-1 rounded-md ${
                    activeTab === 'actions' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Live Workflows
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('notifications')}
                  className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 ${
                    activeTab === 'notifications' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <Bell className="w-3 h-3" />
                  Alerts ({unreadNotifications})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('portals')}
                  className={`px-2.5 py-1 rounded-md ${
                    activeTab === 'portals' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Switch Portal
                </button>
              </div>
              <button
                type="button"
                onClick={() => setResetModalOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-[#DC2626] rounded-md"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>

            {/* Body */}
            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-4 text-xs">
              {activeTab === 'portals' && (
                <div className="space-y-2">
                  {PORTAL_SWITCH_ACCOUNTS.map((acct) => {
                    const Icon = acct.icon;
                    const active = demoServerState.session.accountKey === acct.accountKey;
                    return (
                      <button
                        key={acct.accountKey}
                        type="button"
                        disabled={busy}
                        onClick={() => void enterDemoPortal(acct.accountKey)}
                        className={`w-full text-left p-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'border-[#2563EB] bg-[#EFF6FF]'
                            : 'border-slate-200 hover:border-[#2563EB] hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#2563EB] shrink-0">
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-[#0F172A] truncate">
                              {acct.label} · {acct.name}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-[#2563EB] shrink-0">
                          {active ? 'Active' : 'Open →'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeTab === 'notifications' && (
                <div className="space-y-2">
                  {demoServerState.notifications.length === 0 ? (
                    <p className="text-slate-500 text-center py-6">No notifications for this portal yet.</p>
                  ) : (
                    demoServerState.notifications.slice(0, 15).map((n) => {
                      const isRead = n.readByUids.includes(demoServerState.session.uid);
                      return (
                        <div
                          key={n.id}
                          className={`p-3 rounded-lg border ${
                            isRead ? 'border-slate-100 bg-slate-50/50' : 'border-blue-200 bg-[#EFF6FF]/40'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-semibold text-[#0F172A]">{n.title}</div>
                            {!isRead && (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(
                                    () => demoMarkNotificationReadApi(n.id),
                                    'Notification marked read.'
                                  )
                                }
                                className="text-[10px] font-semibold text-[#2563EB] shrink-0 hover:underline"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">{n.message}</p>
                          <div className="text-[10px] font-mono text-slate-400 mt-1">
                            {n.eventType} · {new Date(n.createdAt).toLocaleTimeString()}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {activeTab === 'actions' && (
                <div className="space-y-4">
                  {/* HOSPITAL ADMIN & SUPER ADMIN ACTIONS (WF1 + Audit) */}
                  {(role === 'hospital_admin' || role === 'platform_super_admin') && (
                    <div className="space-y-3">
                      <div className="font-bold text-[#0F172A]">
                        WF1 · Patient Registration Approvals ({demoServerState.patients.length} patients)
                      </div>
                      <div className="space-y-2">
                        {demoServerState.patients.map((p) => (
                          <div
                            key={p.id}
                            className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F172A] truncate">
                                {p.name} <span className="font-mono text-slate-500">({p.code})</span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Status: <strong>{p.approvalStatus}</strong>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {p.approvalStatus !== 'Approved' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => demoDecideRegistrationApi(p.id, 'Approved'),
                                      `Approved ${p.name} (${p.code})`
                                    )
                                  }
                                  className="px-2 py-1 text-[10px] font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded"
                                >
                                  Approve
                                </button>
                              )}
                              {p.approvalStatus !== 'Rejected' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => demoDecideRegistrationApi(p.id, 'Rejected'),
                                      `Rejected ${p.name}`
                                    )
                                  }
                                  className="px-2 py-1 text-[10px] font-semibold text-[#DC2626] bg-red-50 hover:bg-red-100 rounded"
                                >
                                  Reject
                                </button>
                              )}
                              {p.approvalStatus !== 'Suspended' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      () => demoDecideRegistrationApi(p.id, 'Suspended'),
                                      `Suspended ${p.name}`
                                    )
                                  }
                                  className="px-2 py-1 text-[10px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded"
                                >
                                  Suspend
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <div className="font-bold text-[#0F172A]">
                          Recent Isolated Demo Audit Logs ({demoServerState.auditLogs.length})
                        </div>
                        {demoServerState.auditLogs.slice(0, 5).map((log) => (
                          <div key={log.id} className="text-[11px] p-2 bg-slate-50 rounded border border-slate-100">
                            <span className="font-mono font-semibold text-[#0F172A]">{log.action}</span>{' '}
                            <span className={log.outcome === 'DENIED' ? 'text-red-600 font-bold' : 'text-emerald-700'}>
                              [{log.outcome}]
                            </span>
                            <div className="text-slate-600">{log.summary}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* RECEPTIONIST ACTIONS (WF1 Register Pending + WF3 Verify Payment & Check-In) */}
                  {role === 'receptionist' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF3 · Verify Payment &amp; Check In Appointments
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Unverified appointments are blocked from check-in until Reception explicitly verifies demo payment.
                        </p>
                        {demoServerState.appointments
                          .filter((a) => a.status !== 'Cancelled' && a.status !== 'Completed')
                          .map((appt) => (
                            <div
                              key={appt.id}
                              className="p-2.5 rounded-lg border border-slate-200 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <div className="font-semibold text-[#0F172A]">
                                    {appt.patientName}{' '}
                                    <span className="font-mono text-slate-500">({appt.bookingCode})</span>
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {appt.doctorName} · {appt.timeSlot} · Status: <strong>{appt.status}</strong>
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-bold ${
                                    appt.paymentStatus === 'VERIFIED' ? 'text-[#15803D]' : 'text-amber-700'
                                  }`}
                                >
                                  {appt.paymentStatus}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                {appt.paymentStatus !== 'VERIFIED' && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () => demoVerifyPaymentApi(appt.id),
                                        `Payment verified for ${appt.bookingCode}`
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded"
                                  >
                                    1. Verify Payment
                                  </button>
                                )}
                                {appt.status !== 'Checked In' && appt.status !== 'In Consultation' && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () => demoCheckInAppointmentApi(appt.id),
                                        `Checked in ${appt.patientName}`
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded"
                                  >
                                    2. Check In &amp; Issue Token
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF1 · Register Walk-In Patient (Always Created as Pending)
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          <input
                            type="text"
                            value={regName}
                            onChange={(e) => setRegName(e.target.value)}
                            placeholder="Patient name"
                            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="email"
                              value={regEmail}
                              onChange={(e) => setRegEmail(e.target.value)}
                              placeholder="Email"
                              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                            />
                            <input
                              type="text"
                              value={regPhone}
                              onChange={(e) => setRegPhone(e.target.value)}
                              placeholder="Phone"
                              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () =>
                                  demoSubmitRegistrationApi({
                                    name: regName,
                                    email: regEmail,
                                    phone: regPhone,
                                  }),
                                `Submitted Pending registration for ${regName}`
                              )
                            }
                            className="py-2 text-xs font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg"
                          >
                            Submit Pending Registration
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* DOCTOR ACTIONS (WF4 Queue + WF5 Consult/Rx + WF7 Follow-Up + WF8 Signed Doc) */}
                  {role === 'doctor' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF4 · Live Queue Controls ({demoServerState.session.name})
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () => demoCallNextApi(demoServerState.session.doctorId),
                                'Called next patient into consultation.'
                              )
                            }
                            className="flex-1 py-2 px-3 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                          >
                            Call Next Patient
                          </button>
                          {demoServerState.queueEntries
                            .filter(
                              (q) =>
                                q.doctorId === demoServerState.session.doctorId &&
                                q.status === 'In Consultation'
                            )
                            .map((activeQ) => (
                              <button
                                key={activeQ.id}
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () => demoCompleteQueueApi(activeQ.id),
                                    `Completed Token ${activeQ.token}`
                                  )
                                }
                                className="flex-1 py-2 px-3 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg"
                              >
                                Complete {activeQ.token}
                              </button>
                            ))}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF5 · Record Consultation &amp; Prescription (Routes to Pharmacy)
                        </div>
                        <select
                          value={consultPatientId}
                          onChange={(e) => setConsultPatientId(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                        >
                          {demoServerState.patients
                            .filter((p) => p.approvalStatus === 'Approved')
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.code})
                              </option>
                            ))}
                        </select>
                        <input
                          type="text"
                          value={consultDiagnosis}
                          onChange={(e) => setConsultDiagnosis(e.target.value)}
                          placeholder="Diagnosis"
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                        />
                        <textarea
                          rows={2}
                          value={consultNotes}
                          onChange={(e) => setConsultNotes(e.target.value)}
                          placeholder="Clinical notes"
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                        />
                        <div className="grid grid-cols-3 gap-2">
                          <select
                            value={rxMedId}
                            onChange={(e) => setRxMedId(e.target.value)}
                            className="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg text-xs"
                          >
                            {demoServerState.pharmacyInventory.map((inv) => (
                              <option key={inv.id} value={inv.id}>
                                {inv.name} (Stock: {inv.stock}, ₹{inv.priceInr})
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={rxQty}
                            onChange={(e) => setRxQty(Number(e.target.value))}
                            className="px-2 py-1.5 border border-slate-200 rounded-lg text-xs font-mono"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () =>
                                demoRecordConsultationApi({
                                  patientId: consultPatientId,
                                  diagnosis: consultDiagnosis,
                                  clinicalNotes: consultNotes,
                                  prescriptionItems: [
                                    {
                                      inventoryItemId: rxMedId,
                                      dosage: '1 tablet twice daily after meals',
                                      quantity: rxQty,
                                    },
                                  ],
                                }),
                              'Consultation saved & prescription sent to Sunrise Pharmacy.'
                            )
                          }
                          className="w-full py-2 text-xs font-semibold text-white bg-[#0F766E] hover:bg-[#0B5D43] rounded-lg"
                        >
                          Save Consultation &amp; Issue Prescription
                        </button>
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <div className="font-bold text-[#0F172A]">WF7 · Create Follow-Up Request</div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={fuSlot}
                            onChange={(e) => setFuSlot(e.target.value)}
                            placeholder="Slot (e.g. 11:00 AM)"
                            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                          />
                          <input
                            type="text"
                            value={fuReason}
                            onChange={(e) => setFuReason(e.target.value)}
                            placeholder="Follow-up reason"
                            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () =>
                                demoCreateFollowUpApi({
                                  patientId: consultPatientId,
                                  recommendedSlot: fuSlot,
                                  reason: fuReason,
                                }),
                              'Follow-up request sent to patient.'
                            )
                          }
                          className="w-full py-2 text-xs font-semibold text-[#2563EB] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg"
                        >
                          Send Follow-Up Request to Patient
                        </button>
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF8 · Authorized Patient Documents (Signed URL)
                        </div>
                        {demoServerState.documents.map((doc) => (
                          <div
                            key={doc.id}
                            className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F172A] truncate">{doc.title}</div>
                              <div className="text-[11px] text-slate-500">{doc.patientName}</div>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleOpenSignedDoc(doc.id)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] bg-[#EFF6FF] rounded shrink-0"
                            >
                              View Signed
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* PHARMACIST ACTIONS (WF6 Review, Prepare, Dispense + Inventory) */}
                  {role === 'pharmacist' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF6 · Incoming Prescription Orders ({demoServerState.pharmacyOrders.length})
                        </div>
                        {demoServerState.pharmacyOrders.length === 0 ? (
                          <p className="text-[11px] text-slate-500 p-3 bg-slate-50 rounded-lg border border-slate-100">
                            No prescriptions yet — switch to Doctor (Dr. Ananya Reddy) and save a consultation with prescription items first!
                          </p>
                        ) : (
                          demoServerState.pharmacyOrders.map((ord) => (
                            <div key={ord.id} className="p-3 rounded-lg border border-slate-200 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-[#0F172A]">
                                  {ord.orderCode} ({ord.rxNumber}) · {ord.patientName}
                                </span>
                                <span className="font-mono font-bold text-[#2563EB]">
                                  ₹{ord.totalAmountInr} · {ord.status}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600">
                                {ord.items.map((i) => `${i.medicineName} ×${i.quantity}`).join(', ')}
                              </div>
                              {ord.status !== 'Dispensed' && (
                                <div className="flex items-center gap-2">
                                  {ord.status === 'Pending' && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void runAction(
                                          () => demoUpdatePharmacyOrderStatusApi(ord.id, 'Preparing'),
                                          `Order ${ord.orderCode} marked Preparing`
                                        )
                                      }
                                      className="px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] bg-[#EFF6FF] rounded"
                                    >
                                      Prepare Order
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () => demoUpdatePharmacyOrderStatusApi(ord.id, 'Dispensed'),
                                        `Dispensed ${ord.orderCode} & updated inventory`
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded"
                                  >
                                    Dispense &amp; Deduct Stock
                                  </button>
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <div className="font-bold text-[#0F172A]">Live Pharmacy Inventory (₹)</div>
                        {demoServerState.pharmacyInventory.map((inv) => (
                          <div
                            key={inv.id}
                            className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0 text-[11px]"
                          >
                            <span className="font-medium text-[#0F172A]">{inv.name}</span>
                            <span className="font-mono tabular-nums text-slate-700">
                              Stock: <strong>{inv.stock}</strong> · ₹{inv.priceInr}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* PATIENT ACTIONS (WF2 Book + WF7 Respond Follow-Up + WF8 Upload & View Doc) */}
                  {role === 'patient' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <div className="font-bold text-[#0F172A]">WF2 · Book Verified Appointment</div>
                        <select
                          value={bookDoctorId}
                          onChange={(e) => setBookDoctorId(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                        >
                          {demoServerState.doctors.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name} — {d.departmentName} (₹{d.consultationFeeInr})
                            </option>
                          ))}
                        </select>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={bookSlot}
                            onChange={(e) => setBookSlot(e.target.value)}
                            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                          >
                            {['11:30 AM', '12:00 PM', '02:00 PM', '02:30 PM', '03:00 PM', '04:00 PM'].map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={bookReason}
                            onChange={(e) => setBookReason(e.target.value)}
                            placeholder="Reason"
                            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () =>
                                demoBookAppointmentApi({
                                  doctorId: bookDoctorId,
                                  timeSlot: bookSlot,
                                  reason: bookReason,
                                }),
                              `Appointment booked for ${bookSlot}`
                            )
                          }
                          className="w-full py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                        >
                          Book Appointment
                        </button>
                      </div>

                      {demoServerState.followUps.length > 0 && (
                        <div className="pt-3 border-t border-slate-100 space-y-2">
                          <div className="font-bold text-[#0F172A]">WF7 · Doctor Follow-Up Requests</div>
                          {demoServerState.followUps.map((fu) => (
                            <div key={fu.id} className="p-2.5 rounded-lg border border-slate-200 space-y-2">
                              <div>
                                <div className="font-semibold text-[#0F172A]">
                                  {fu.doctorName} · {fu.recommendedDate} at {fu.recommendedSlot}
                                </div>
                                <div className="text-[11px] text-slate-600">
                                  {fu.reason} · Status: <strong>{fu.status}</strong>
                                </div>
                              </div>
                              {fu.status === 'Pending' && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () => demoRespondFollowUpApi(fu.id, { action: 'accept' }),
                                        'Follow-up accepted & appointment created!'
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#15803D] rounded"
                                  >
                                    Accept &amp; Book
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () =>
                                          demoRespondFollowUpApi(fu.id, {
                                            action: 'reschedule',
                                            preferredSlot: '04:00 PM',
                                          }),
                                        'Reschedule request sent to doctor.'
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] bg-[#EFF6FF] rounded"
                                  >
                                    Reschedule
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () => demoRespondFollowUpApi(fu.id, { action: 'decline' }),
                                        'Follow-up declined.'
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-semibold text-[#DC2626] bg-red-50 rounded"
                                  >
                                    Decline
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <div className="font-bold text-[#0F172A]">
                          WF8 · Upload Private Medical Document
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={docTitle}
                            onChange={(e) => setDocTitle(e.target.value)}
                            className="flex-1 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () =>
                                  demoUploadDocumentApi({
                                    title: docTitle,
                                    category: 'Laboratory Reports',
                                    authorizedDoctorIds: ['demo-doc-ananya'],
                                  }),
                                'Private medical document uploaded & authorized for Dr. Ananya Reddy.'
                              )
                            }
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg shrink-0"
                          >
                            Upload
                          </button>
                        </div>
                        {demoServerState.documents.map((doc) => (
                          <div
                            key={doc.id}
                            className="p-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                          >
                            <span className="truncate font-medium text-[#0F172A]">{doc.title}</span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleOpenSignedDoc(doc.id)}
                              className="text-[11px] font-semibold text-[#2563EB] hover:underline shrink-0"
                            >
                              Signed View
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {docPreviewText && (
                    <div className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-emerald-400 font-semibold inline-flex items-center gap-1">
                          <FileText className="w-3 h-3" /> Signed Private Document Content
                        </span>
                        <button
                          type="button"
                          onClick={() => setDocPreviewText(null)}
                          className="text-slate-400 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <pre className="whitespace-pre-wrap leading-relaxed">{docPreviewText}</pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Persistent Compact DEMO MODE Pill Bar */}
        <div className="flex flex-wrap items-center gap-1.5 bg-[#0F172A] text-white pl-2.5 pr-1.5 py-1.5 rounded-xl shadow-lg border border-slate-700/80">
          <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-[#0F172A] rounded">
            DEMO MODE
          </span>

          {isLiveDemoSession ? (
            <button
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-semibold hover:text-blue-300 transition-colors"
            >
              <Play className="w-3 h-3 text-emerald-400 fill-emerald-400" />
              <span>Workflow Workbench</span>
              {unreadNotifications > 0 && (
                <span className="font-mono text-[10px] text-amber-300">({unreadNotifications})</span>
              )}
            </button>
          ) : null}

          <span className="w-px h-4 bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => void openDemoDashboard()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Return to Demo Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setResetModalOpen(true)}
            title="Reset Demo Data"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
      </div>

      {/* In-App Confirmation Modal for Reset Demo Data */}
      {resetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-[#0F172A]/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                <h3 className="text-sm font-display font-bold text-[#0F172A]">
                  Reset Demo Environment?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="p-1 text-slate-400 hover:text-[#0F172A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 text-xs text-slate-600 space-y-2 leading-relaxed">
              <p>
                Restores <strong>Sunrise Multispeciality Hospital</strong> demo data (users, appointments, live queue tokens A001–A005, 5 pharmacy stock items) and clears demo notifications &amp; audit logs.
              </p>
              <p className="text-[#15803D] font-medium">
                Production hospitals, accounts, and settings are completely isolated and untouched.
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await resetServerDemoEnvironment();
                    setResetModalOpen(false);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-lg inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
