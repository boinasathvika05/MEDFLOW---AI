import { WhatsAppCard } from './EngagementModules';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, BadgeCheck, Bell, Clock, Download, FileText, FlaskConical, Loader2, LogIn, LogOut, Plus, Printer, Receipt, RefreshCw, Trash2 } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { buildInvoiceHtml, buildPrescriptionHtml, buildReportHtml, printHtml, type PrintSeller } from '../../utils/printDocs';
import {
  careApi, hm, istDate, money,
  type AbhaLink, type AttendanceDoctorRow, type AttendanceSession, type DiagReport, type DocRequest, type InvoiceRecord, type RxItem, type RxRecord,
} from '../../services/careApi';
import { t } from '../../i18n';

const card = 'rounded-2xl border border-slate-200 bg-white p-5';
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const btn = 'inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

const Head: React.FC<{ icon: React.ReactNode; title: string; sub: string; onRefresh?: () => void }> = ({ icon, title, sub, onRefresh }) => (
  <div className="flex items-start justify-between gap-2">
    <div>
      <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2">{icon} {title}</h2>
      <p className="text-xs text-slate-600 mt-0.5">{sub}</p>
    </div>
    {onRefresh && (
      <button type="button" onClick={onRefresh} aria-label={t("Refresh")} className="p-1.5 rounded-lg border border-slate-200 bg-white">
        <RefreshCw className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
);
const Err: React.FC<{ msg: string }> = ({ msg }) =>
  msg ? <p className="text-xs text-rose-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {msg}</p> : null;

/** Live-sign-in guard: these modules call the secured API, so demo sessions get a notice instead. */
function useLiveScope(): { live: boolean; hospitalId: string; branchId: string } {
  const { session, activeHospital, activeBranch } = useMediFlow();
  return {
    live: session?.mode === 'firebase-auth',
    hospitalId: session?.hospitalId ?? activeHospital.id,
    branchId: session?.branchId ?? activeBranch.id,
  };
}
const DemoNotice: React.FC<{ what: string }> = ({ what }) => (
  <div className={`${card} text-sm text-slate-600`}>{what} {t("is available with live sign-in. Demo sessions use seeded data.")}</div>
);

function useSeller(live: boolean, hospitalId: string, branchId: string): PrintSeller | null {
  const [seller, setSeller] = useState<PrintSeller | null>(null);
  useEffect(() => {
    if (!live) return;
    void careApi.billingProfile(hospitalId, branchId).then((r) => { if (r.ok && r.data) setSeller(r.data.seller); });
  }, [live, hospitalId, branchId]);
  return seller;
}
const PrintBtn: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className={btnGhost} onClick={onClick}><Printer className="w-3.5 h-3.5" /> {t("Print / PDF")}</button>
);

function usePatients() {
  const { state } = useMediFlow();
  return useMemo(() => [...state.patients].sort((a, b) => a.name.localeCompare(b.name)), [state.patients]);
}
const PatientSelect: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const patients = usePatients();
  return (
    <select className={input} value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("Patient")}>
      <option value="">{t("Select patient…")}</option>
      {patients.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.mrn}</option>)}
    </select>
  );
};

// ───────────────────────── Doctor: working hours ─────────────────────────
export const DoctorAttendanceModule: React.FC = () => {
  const { live, hospitalId, branchId } = useLiveScope();
  const [open, setOpen] = useState<AttendanceSession | null>(null);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    const r = await careApi.myAttendance(hospitalId, branchId);
    if (r.ok && r.data) { setOpen(r.data.open); setSessions(r.data.sessions); setError(''); }
    else setError(r.error || 'Could not load working hours.');
  }, [hospitalId, branchId]);
  useEffect(() => { if (live) void load(); }, [live, load]);
  useEffect(() => { const t = window.setInterval(() => setTick((x) => x + 1), 30_000); return () => window.clearInterval(t); }, []);

  if (!live) return <DemoNotice what="Working-hours tracking" />;
  const act = async (fn: typeof careApi.clockIn) => {
    setBusy(true);
    const r = await fn(hospitalId, branchId);
    setBusy(false);
    if (!r.ok) setError(r.error || 'Action failed.'); else await load();
  };
  void tick;
  const runningMin = open ? Math.max(0, Math.round((Date.now() - new Date(open.clock_in_at).getTime()) / 60000)) : 0;
  const weekAgo = Date.now() - 7 * 86400000;
  const weekMin = sessions.filter((s) => new Date(s.clock_in_at).getTime() >= weekAgo).reduce(
    (m, s) => m + Math.round(((s.clock_out_at ? new Date(s.clock_out_at).getTime() : Date.now()) - new Date(s.clock_in_at).getTime()) / 60000), 0);

  return (
    <div className="space-y-4">
      <Head icon={<Clock className="w-4 h-4 text-[#2563EB]" />} title={t("My working hours")} sub="Clock in when you start and clock out when you finish. Your hospital admin sees the totals." onRefresh={() => void load()} />
      <div className={`${card} flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">{open ? 'On duty since' : 'Off duty'}</p>
          <p className="text-2xl font-bold text-[#0F172A]">{open ? when(open.clock_in_at) : 'Not clocked in'}</p>
          {open && <p className="text-sm text-slate-600">{t("Running:")}{' '} {hm(runningMin)}</p>}
        </div>
        {open ? (
          <button type="button" className={btn} disabled={busy} onClick={() => void act(careApi.clockOut)}><LogOut className="w-4 h-4" /> {t("Clock out")}</button>
        ) : (
          <button type="button" className={btn} disabled={busy} onClick={() => void act(careApi.clockIn)}><LogIn className="w-4 h-4" /> {t("Clock in")}</button>
        )}
      </div>
      <Err msg={error} />
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Last 7 days:")}{' '} {hm(weekMin)}</p>
        <ul className="divide-y divide-slate-100 text-sm">
          {sessions.length === 0 && <li className="py-2 text-slate-500">{t("No sessions yet.")}</li>}
          {sessions.slice(0, 14).map((s) => (
            <li key={s.id} className="py-2 flex justify-between gap-2">
              <span>{when(s.clock_in_at)} → {s.clock_out_at ? when(s.clock_out_at) : 'now'}</span>
              <span className="text-slate-600">{hm(Math.round(((s.clock_out_at ? new Date(s.clock_out_at).getTime() : Date.now()) - new Date(s.clock_in_at).getTime()) / 60000))}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

// ───────────────────────── Admin: hours report ─────────────────────────
export const DoctorHoursReportModule: React.FC = () => {
  const { live, hospitalId, branchId } = useLiveScope();
  const [rows, setRows] = useState<AttendanceDoctorRow[]>([]);
  const [days, setDays] = useState(7);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    const to = new Date();
    const from = new Date(to.getTime() - days * 86400000);
    const r = await careApi.attendanceReport(hospitalId, branchId, istDate(from), istDate(to));
    if (r.ok && r.data) { setRows(r.data.doctors); setError(''); } else setError(r.error || 'Could not load the report.');
    setLoading(false);
  }, [hospitalId, branchId, days]);
  useEffect(() => { if (live) { setLoading(true); void load(); } }, [live, load]);
  if (!live) return <DemoNotice what="The doctor hours report" />;
  return (
    <div className="space-y-4">
      <Head icon={<Clock className="w-4 h-4 text-[#2563EB]" />} title={t("Doctor working hours")} sub="Hours doctors were clocked in at this branch." onRefresh={() => void load()} />
      <div className="flex gap-2">
        {[7, 30, 90].map((d) => (
          <button key={d} type="button" onClick={() => setDays(d)} className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${days === d ? 'bg-[#2563EB] text-white border-[#2563EB]' : 'bg-white text-slate-700 border-slate-200'}`}>{t("Last")}{' '} {d} {t("days")}</button>
        ))}
      </div>
      <Err msg={error} />
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-slate-500"><th className="py-2">{t("Doctor")}</th><th>{t("Specialization")}</th><th>{t("Sessions")}</th><th>{t("Total hours")}</th><th>{t("Avg / session")}</th><th>{t("Now")}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.doctorId} className="border-t border-slate-100">
                  <td className="py-2 font-semibold">{r.name}</td><td>{r.specialization}</td><td>{r.sessions}</td>
                  <td>{hm(r.minutes)}</td><td>{r.sessions ? hm(Math.round(r.minutes / r.sessions)) : '—'}</td>
                  <td>{r.clockedIn ? <span className="text-emerald-700 font-semibold">{t("On duty")}</span> : <span className="text-slate-500">{t("Off")}</span>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="py-3 text-slate-500">{t("No doctors at this branch.")}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ───────────────────────── Doctor: e-prescriptions ─────────────────────────
const blankItem = (): RxItem => ({ medicineName: '', dosage: '', frequency: '', durationDays: 5, instructions: '' });

export const DoctorPrescriptionsModule: React.FC = () => {
  const { live, hospitalId, branchId } = useLiveScope();
  const [patientId, setPatientId] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [advice, setAdvice] = useState('');
  const [items, setItems] = useState<RxItem[]>([blankItem()]);
  const [list, setList] = useState<RxRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const patients = usePatients();
  const seller = useSeller(live, hospitalId, branchId);
  const nameOf = (id: string) => patients.find((p) => p.id === id)?.name ?? 'Patient';

  const load = useCallback(async () => {
    const r = await careApi.listRx(hospitalId, branchId);
    if (r.ok && r.data) setList(r.data.prescriptions);
  }, [hospitalId, branchId]);
  useEffect(() => { if (live) void load(); }, [live, load]);
  if (!live) return <DemoNotice what="Digital prescriptions" />;

  const setItem = (i: number, patch: Partial<RxItem>) => setItems((arr) => arr.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  const valid = patientId && items.every((i) => i.medicineName.trim() && i.dosage.trim() && i.frequency.trim() && i.durationDays >= 1);

  const issue = async () => {
    setBusy(true); setError(''); setNotice('');
    const r = await careApi.issueRx(hospitalId, branchId, {
      patientId, diagnosis: diagnosis.trim() || undefined, advice: advice.trim() || undefined,
      items: items.map((i) => ({ ...i, instructions: i.instructions?.trim() || undefined })),
    });
    setBusy(false);
    if (!r.ok) { setError(r.error || 'Could not issue prescription.'); return; }
    setNotice(`Prescription ${r.data?.prescription.rx_code} signed and issued.`);
    setItems([blankItem()]); setDiagnosis(''); setAdvice('');
    await load();
  };
  const voidRx = async (id: string) => {
    const reason = window.prompt('Reason for voiding this prescription?');
    if (!reason?.trim()) return;
    const r = await careApi.voidRx(hospitalId, branchId, id, reason.trim());
    if (!r.ok) setError(r.error || 'Could not void.'); else await load();
  };

  return (
    <div className="space-y-4">
      <Head icon={<FileText className="w-4 h-4 text-[#2563EB]" />} title={t("E-prescriptions")} sub="Issued prescriptions are digitally signed with your licence number and cannot be edited, only voided." onRefresh={() => void load()} />
      <div className={`${card} space-y-3`}>
        <PatientSelect value={patientId} onChange={setPatientId} />
        <input className={input} placeholder={t("Diagnosis (optional)")} maxLength={500} value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
        {items.map((it, i) => (
          <div key={i} className="grid grid-cols-2 md:grid-cols-6 gap-2 items-center">
            <input className={`${input} md:col-span-2`} placeholder={t("Medicine")} maxLength={120} value={it.medicineName} onChange={(e) => setItem(i, { medicineName: e.target.value })} />
            <input className={input} placeholder={t("Dosage (500mg)")} maxLength={60} value={it.dosage} onChange={(e) => setItem(i, { dosage: e.target.value })} />
            <input className={input} placeholder={t("Frequency (twice daily)")} maxLength={60} value={it.frequency} onChange={(e) => setItem(i, { frequency: e.target.value })} />
            <input className={input} type="number" min={1} max={365} aria-label={t("Days")} value={it.durationDays} onChange={(e) => setItem(i, { durationDays: Math.max(1, Math.min(365, Number(e.target.value) || 1)) })} />
            <button type="button" aria-label={t("Remove medicine")} className={btnGhost} disabled={items.length === 1} onClick={() => setItems((a) => a.filter((_, x) => x !== i))}><Trash2 className="w-3.5 h-3.5" /></button>
            <input className={`${input} col-span-2 md:col-span-6`} placeholder={t("Instructions (after food…)")} maxLength={200} value={it.instructions ?? ''} onChange={(e) => setItem(i, { instructions: e.target.value })} />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhost} disabled={items.length >= 20} onClick={() => setItems((a) => [...a, blankItem()])}><Plus className="w-3.5 h-3.5" /> {t("Add medicine")}</button>
        </div>
        <textarea className={input} rows={2} placeholder={t("Advice (optional)")} maxLength={1000} value={advice} onChange={(e) => setAdvice(e.target.value)} />
        <Err msg={error} />
        {notice && <p className="text-xs text-emerald-700 flex items-center gap-1.5"><BadgeCheck className="w-3.5 h-3.5" /> {notice}</p>}
        <button type="button" className={btn} disabled={!valid || busy} onClick={() => void issue()}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BadgeCheck className="w-4 h-4" />} {t("Sign & issue")}</button>
      </div>
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Recently issued")}</p>
        <ul className="divide-y divide-slate-100 text-sm">
          {list.length === 0 && <li className="py-2 text-slate-500">{t("Nothing issued yet.")}</li>}
          {list.map((r) => (
            <li key={r.id} className="py-2 flex flex-wrap justify-between gap-2">
              <span><b>{r.rx_code}</b> · {nameOf(r.patient_id)} · {when(r.signed_at)}</span>
              <span className="flex items-center gap-2">
                <span className={r.status === 'ISSUED' ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>{r.status}</span>
                <PrintBtn onClick={() => printHtml(buildPrescriptionHtml(r, nameOf(r.patient_id), seller))} />
                {r.status === 'ISSUED' && <button type="button" className={btnGhost} onClick={() => void voidRx(r.id)}>{t("Void")}</button>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

// ───────────────────────── Staff: document requests ─────────────────────────
export const DocumentRequestsModule: React.FC = () => {
  const { live, hospitalId, branchId } = useLiveScope();
  const [rows, setRows] = useState<DocRequest[]>([]);
  const [patientId, setPatientId] = useState('');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const patients = usePatients();
  const nameOf = (id: string) => patients.find((p) => p.id === id)?.name ?? 'Patient';

  const load = useCallback(async () => {
    const r = await careApi.listDocRequests(hospitalId, branchId);
    if (r.ok && r.data) { setRows(r.data.requests); setError(''); } else setError(r.error || 'Could not load requests.');
  }, [hospitalId, branchId]);
  useEffect(() => { if (live) void load(); }, [live, load]);
  if (!live) return <DemoNotice what="Document reminders" />;

  const create = async () => {
    setBusy(true); setError('');
    const r = await careApi.createDocRequest(hospitalId, branchId, { patientId, documentLabel: label.trim(), note: note.trim() || undefined, dueDate: due || undefined });
    setBusy(false);
    if (!r.ok) { setError(r.error || 'Could not create request.'); return; }
    setLabel(''); setNote(''); setDue(''); await load();
  };
  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    const r = await fn();
    if (!r.ok) setError(r.error || 'Action failed.'); else await load();
  };

  return (
    <div className="space-y-4">
      <Head icon={<Bell className="w-4 h-4 text-[#2563EB]" />} title={t("Missing-document reminders")} sub="Ask a patient for a document before their visit. They see it in their portal until it is submitted." onRefresh={() => void load()} />
      <div className={`${card} grid md:grid-cols-2 gap-2`}>
        <PatientSelect value={patientId} onChange={setPatientId} />
        <input className={input} placeholder={t("Document (e.g. Previous X-ray report)")} maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} />
        <input className={input} placeholder={t("Note (optional)")} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        <input className={input} type="date" aria-label={t("Due date")} value={due} onChange={(e) => setDue(e.target.value)} />
        <div><button type="button" className={btn} disabled={busy || !patientId || label.trim().length < 2} onClick={() => void create()}><Plus className="w-4 h-4" /> {t("Request document")}</button></div>
      </div>
      <Err msg={error} />
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Open requests (")}{rows.length})</p>
        <ul className="divide-y divide-slate-100 text-sm">
          {rows.length === 0 && <li className="py-2 text-slate-500">{t("Nothing outstanding.")}</li>}
          {rows.map((r) => (
            <li key={r.id} className="py-2 flex flex-wrap justify-between gap-2">
              <span><b>{r.document_label}</b> · {nameOf(r.patient_id)}{r.due_date ? ` · due ${r.due_date}` : ''}{r.overdue && <span className="ml-1 text-rose-700 font-semibold">{t("OVERDUE")}</span>} {t("· reminded")}{' '} {r.reminder_count ?? 0}×</span>
              <span className="flex gap-1.5">
                <button type="button" className={btnGhost} onClick={() => void act(() => careApi.remindDocRequest(hospitalId, branchId, r.id))}>{t("Remind")}</button>
                <button type="button" className={btnGhost} onClick={() => void act(() => careApi.resolveDocRequest(hospitalId, branchId, r.id, 'SUBMITTED'))}>{t("Received")}</button>
                <button type="button" className={btnGhost} onClick={() => void act(() => careApi.resolveDocRequest(hospitalId, branchId, r.id, 'WAIVED'))}>{t("Waive")}</button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

// ───────────────────────── Staff: billing ─────────────────────────
interface Line { description: string; quantity: number; unitPrice: string }
export const BillingModule: React.FC<{ isAdmin?: boolean }> = ({ isAdmin = false }) => {
  const { live, hospitalId, branchId } = useLiveScope();
  const [list, setList] = useState<InvoiceRecord[]>([]);
  const [summary, setSummary] = useState<{ paidCents: number; unpaidCents: number; invoiceCount: number } | null>(null);
  const [patientId, setPatientId] = useState('');
  const [lines, setLines] = useState<Line[]>([{ description: t("Consultation"), quantity: 1, unitPrice: '' }]);
  const [tax, setTax] = useState(0);
  const [discount, setDiscount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const patients = usePatients();
  const seller = useSeller(live, hospitalId, branchId);
  const [gstin, setGstin] = useState('');
  const [footer, setFooter] = useState('');
  const [profileMsg, setProfileMsg] = useState('');
  useEffect(() => { setGstin(seller?.gstin ?? ''); setFooter(seller?.footer ?? ''); }, [seller]);
  const nameOf = (id: string) => patients.find((p) => p.id === id)?.name ?? 'Patient';

  const load = useCallback(async () => {
    const r = await careApi.listInvoices(hospitalId, branchId);
    if (r.ok && r.data) { setList(r.data.invoices); setError(''); } else setError(r.error || 'Could not load invoices.');
    if (isAdmin) { const s = await careApi.billingSummary(hospitalId, branchId); if (s.ok && s.data) setSummary(s.data); }
  }, [hospitalId, branchId, isAdmin]);
  useEffect(() => { if (live) void load(); }, [live, load]);
  if (!live) return <DemoNotice what="Billing" />;

  const toCents = (v: string) => Math.round((Number(v) || 0) * 100);
  const sub = lines.reduce((s, l) => s + l.quantity * toCents(l.unitPrice), 0);
  const taxC = Math.round((sub * tax) / 100);
  const total = sub + taxC - toCents(discount);
  const valid = patientId && lines.every((l) => l.description.trim() && l.quantity >= 1 && toCents(l.unitPrice) >= 0) && total >= 0 && sub > 0;

  const create = async () => {
    setBusy(true); setError('');
    const r = await careApi.createInvoice(hospitalId, branchId, {
      patientId, taxPercent: tax, discountCents: toCents(discount),
      items: lines.map((l) => ({ description: l.description.trim(), quantity: l.quantity, unitPriceCents: toCents(l.unitPrice) })),
    });
    setBusy(false);
    if (!r.ok) { setError(r.error || 'Could not create invoice.'); return; }
    setLines([{ description: t("Consultation"), quantity: 1, unitPrice: '' }]); setDiscount(''); await load();
  };
  const saveProfile = async () => {
    setProfileMsg('');
    const r = await careApi.saveBillingProfile(hospitalId, branchId, { gstin: gstin.trim().toUpperCase() || null, invoiceFooter: footer.trim() || null });
    setProfileMsg(r.ok ? 'Saved. New invoices will carry these details.' : r.error || 'Could not save.');
  };
  const pay = async (id: string) => {
    const method = window.prompt('Payment method: CASH, CARD, UPI, INSURANCE or OTHER', 'CASH')?.trim().toUpperCase();
    if (!method) return;
    const r = await careApi.payInvoice(hospitalId, branchId, id, method);
    if (!r.ok) setError(r.error || 'Could not mark paid.'); else await load();
  };
  const voidIt = async (id: string) => {
    const reason = window.prompt('Reason for voiding this invoice?');
    if (!reason?.trim()) return;
    const r = await careApi.voidInvoice(hospitalId, branchId, id, reason.trim());
    if (!r.ok) setError(r.error || 'Could not void.'); else await load();
  };

  return (
    <div className="space-y-4">
      <Head icon={<Receipt className="w-4 h-4 text-[#2563EB]" />} title={t("Billing & invoices")} sub="Create consultation invoices and record payment. Amounts are locked once issued." onRefresh={() => void load()} />
      {summary && (
        <div className="grid grid-cols-3 gap-3">
          {[['Collected (30 days)', money(summary.paidCents)], ['Outstanding', money(summary.unpaidCents)], ['Invoices', String(summary.invoiceCount)]].map(([k, v]) => (
            <div key={k} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-bold text-[#0F172A]">{v}</p></div>
          ))}
        </div>
      )}
      {isAdmin && (
        <div className={`${card} space-y-2`}>
          <p className="text-sm font-semibold text-[#0F172A]">{t("Invoice details (printed on every invoice)")}</p>
          <p className="text-xs text-slate-600">{t("Hospital name and address come from your registration. Add your tax number (GSTIN) only if you are registered; confirm with your accountant whether your services are taxable.")}</p>
          <div className="grid md:grid-cols-2 gap-2">
            <input className={input} placeholder={t("GSTIN (optional, 15 characters)")} maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
            <input className={input} placeholder={t("Footer note (optional)")} maxLength={300} value={footer} onChange={(e) => setFooter(e.target.value)} />
          </div>
          <div className="flex items-center gap-3"><button type="button" className={btnGhost} onClick={() => void saveProfile()}>{t("Save invoice details")}</button>{profileMsg && <span className="text-xs text-slate-600">{profileMsg}</span>}</div>
        </div>
      )}
      <div className={`${card} space-y-2`}>
        <PatientSelect value={patientId} onChange={setPatientId} />
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-6 gap-2">
            <input className={`${input} col-span-3`} placeholder={t("Description")} maxLength={160} value={l.description} onChange={(e) => setLines((a) => a.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)))} />
            <input className={input} type="number" min={1} aria-label={t("Quantity")} value={l.quantity} onChange={(e) => setLines((a) => a.map((x, k) => (k === i ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x)))} />
            <input className={input} type="number" min={0} step="0.01" placeholder={t("Price ₹")} value={l.unitPrice} onChange={(e) => setLines((a) => a.map((x, k) => (k === i ? { ...x, unitPrice: e.target.value } : x)))} />
            <button type="button" aria-label={t("Remove line")} className={btnGhost} disabled={lines.length === 1} onClick={() => setLines((a) => a.filter((_, k) => k !== i))}><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnGhost} disabled={lines.length >= 50} onClick={() => setLines((a) => [...a, { description: '', quantity: 1, unitPrice: '' }])}><Plus className="w-3.5 h-3.5" /> {t("Add line")}</button>
          <label className="text-xs text-slate-600">{t("Tax %")}{' '} <input className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-sm" type="number" min={0} max={28} value={tax} onChange={(e) => setTax(Math.max(0, Math.min(28, Number(e.target.value) || 0)))} /></label>
          <label className="text-xs text-slate-600">{t("Discount ₹")}{' '} <input className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-sm" type="number" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label>
          <span className="ml-auto text-sm font-bold text-[#0F172A]">{t("Total")}{' '} {money(Math.max(0, total))}</span>
        </div>
        <Err msg={error} />
        <button type="button" className={btn} disabled={!valid || busy} onClick={() => void create()}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Receipt className="w-4 h-4" />} {t("Create invoice")}</button>
      </div>
      <div className={card}>
        <ul className="divide-y divide-slate-100 text-sm">
          {list.length === 0 && <li className="py-2 text-slate-500">{t("No invoices yet.")}</li>}
          {list.map((i) => (
            <li key={i.id} className="py-2 flex flex-wrap justify-between gap-2">
              <span><b>{i.invoice_number}</b> · {nameOf(i.patient_id)} · {money(i.total_cents, i.currency)} · {when(i.created_at)}</span>
              <span className="flex items-center gap-2">
                <span className={i.status === 'PAID' ? 'text-emerald-700 font-semibold' : i.status === 'VOID' ? 'text-slate-500' : 'text-amber-700 font-semibold'}>{i.status}</span>
                <PrintBtn onClick={() => printHtml(buildInvoiceHtml(i, nameOf(i.patient_id), seller))} />
                {i.status === 'UNPAID' && <button type="button" className={btnGhost} onClick={() => void pay(i.id)}>{t("Mark paid")}</button>}
                {i.status === 'UNPAID' && isAdmin && <button type="button" className={btnGhost} onClick={() => void voidIt(i.id)}>{t("Void")}</button>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

// ───────────────────────── Patient: prescriptions, reminders, bills ─────────────────────────
function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const ReportRow: React.FC<{ r: DiagReport; patientName: string; seller?: PrintSeller | null; fhir: () => Promise<Record<string, unknown> | null>; extra?: React.ReactNode }> = ({ r, patientName, seller, fhir, extra }) => (
  <div className="border-t border-slate-100 py-3 text-sm">
    <p className="flex flex-wrap items-center gap-2">
      <b>{r.test_name}</b> <span className="text-slate-500">{r.report_code} · {when(r.issued_at)}{r.hospital_name ? ` · ${r.hospital_name}` : ''}</span>
      {r.status === 'RETRACTED' && <span className="text-rose-700 font-semibold">{t("Retracted")}</span>}
    </p>
    {r.results.length > 0 && (
      <table className="mt-1 w-full text-xs">
        <tbody>
          {r.results.map((o, k) => (
            <tr key={k} className="border-t border-slate-50">
              <td className="py-1 pr-2 text-slate-600">{o.parameter}</td>
              <td className={`py-1 pr-2 font-semibold ${o.flag === 'HIGH' || o.flag === 'LOW' ? 'text-rose-700' : ''}`}>{String(o.value)} {o.unit ?? ''} {o.flag === 'HIGH' ? '▲ High' : o.flag === 'LOW' ? '▼ Low' : ''}</td>
              <td className="py-1 text-slate-500">{o.refLow != null || o.refHigh != null ? `${o.refLow ?? ''} – ${o.refHigh ?? ''}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
    {r.conclusion && <p className="mt-1 text-slate-600">{t("Conclusion:")}{' '} {r.conclusion}</p>}
    <div className="mt-2 flex flex-wrap gap-2">
      <PrintBtn onClick={() => printHtml(buildReportHtml(r, patientName, seller ?? null))} />
      <button type="button" className={btnGhost} onClick={async () => { const f = await fhir(); if (f) downloadJson(`${r.report_code}.fhir.json`, f); }}><Download className="w-3.5 h-3.5" /> {t("Health record (FHIR)")}</button>
      {extra}
    </div>
  </div>
);

export const DiagnosticsModule: React.FC = () => {
  const { live, hospitalId, branchId } = useLiveScope();
  const { session } = useMediFlow();
  const patients = usePatients();
  const seller = useSeller(live, hospitalId, branchId);
  const isAdmin = session?.role === 'admin';
  const [reports, setReports] = useState<DiagReport[]>([]);
  const [patientId, setPatientId] = useState('');
  const [testName, setTestName] = useState('');
  const [category, setCategory] = useState('PATHOLOGY');
  const [rows, setRows] = useState([{ parameter: '', value: '', unit: '', refLow: '', refHigh: '' }]);
  const [conclusion, setConclusion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await careApi.listReports(hospitalId, branchId);
    if (r.ok && r.data) setReports(r.data.reports); else setError(r.error || 'Could not load reports.');
  }, [hospitalId, branchId]);
  useEffect(() => { if (live) void load(); }, [live, load]);
  if (!live) return <DemoNotice what="Diagnostic reports" />;
  const nameOf = (id: string) => patients.find((p) => p.id === id)?.name ?? 'Patient';
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!patientId) return setError('Choose a patient.');
    const results = rows.filter((x) => x.parameter.trim() && x.value.trim()).map((x) => ({
      parameter: x.parameter.trim(), value: x.value.trim(), ...(x.unit.trim() ? { unit: x.unit.trim() } : {}),
      ...(num(x.refLow) !== undefined && Number.isFinite(num(x.refLow)) ? { refLow: num(x.refLow) } : {}),
      ...(num(x.refHigh) !== undefined && Number.isFinite(num(x.refHigh)) ? { refHigh: num(x.refHigh) } : {}),
    }));
    setBusy(true);
    const r = await careApi.issueReport(hospitalId, branchId, { patientId, testName, category, results, ...(conclusion.trim() ? { conclusion: conclusion.trim() } : {}) });
    setBusy(false);
    if (!r.ok) return setError(r.error || 'Could not issue the report.');
    setTestName(''); setConclusion(''); setRows([{ parameter: '', value: '', unit: '', refLow: '', refHigh: '' }]);
    await load();
  };
  const setRow = (i: number, k: string, v: string) => setRows((rs) => rs.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  return (
    <div className="space-y-4">
      <Head icon={<FlaskConical className="w-4 h-4 text-[#2563EB]" />} title={t("Diagnostic reports")} sub="Issue a report and it appears in the patient's profile straight away." onRefresh={() => void load()} />
      <Err msg={error} />
      <form onSubmit={submit} className={`${card} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-3">
          <select className={input} value={patientId} onChange={(e) => setPatientId(e.target.value)} aria-label={t("Patient")}>
            <option value="">{t("Select patient")}</option>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input className={input} placeholder={t("Test name, e.g. Complete blood count")} value={testName} onChange={(e) => setTestName(e.target.value)} required minLength={2} maxLength={120} />
          <select className={input} value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("Category")}>
            {['PATHOLOGY', 'RADIOLOGY', 'CARDIOLOGY', 'OTHER'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        {rows.map((x, i) => (
          <div key={i} className="grid gap-2 grid-cols-2 sm:grid-cols-6">
            <input className={`${input} sm:col-span-2`} placeholder={t("Parameter")} value={x.parameter} onChange={(e) => setRow(i, 'parameter', e.target.value)} />
            <input className={input} placeholder={t("Result")} value={x.value} onChange={(e) => setRow(i, 'value', e.target.value)} />
            <input className={input} placeholder={t("Unit")} value={x.unit} onChange={(e) => setRow(i, 'unit', e.target.value)} />
            <input className={input} placeholder={t("Low")} inputMode="decimal" value={x.refLow} onChange={(e) => setRow(i, 'refLow', e.target.value)} />
            <input className={input} placeholder={t("High")} inputMode="decimal" value={x.refHigh} onChange={(e) => setRow(i, 'refHigh', e.target.value)} />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={() => setRows((r) => (r.length < 30 ? [...r, { parameter: '', value: '', unit: '', refLow: '', refHigh: '' }] : r))}><Plus className="w-3.5 h-3.5" /> {t("Add result")}</button>
        </div>
        <textarea className={input} rows={2} placeholder={t("Conclusion (optional)")} maxLength={2000} value={conclusion} onChange={(e) => setConclusion(e.target.value)} />
        <button type="submit" className={btn} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4" />} {t("Issue report")}</button>
      </form>
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Recent reports")}</p>
        {reports.length === 0 && <p className="text-sm text-slate-500">{t("No reports yet.")}</p>}
        {reports.map((r) => (
          <ReportRow key={r.id} r={r} patientName={nameOf(r.patient_id)} seller={seller}
            fhir={async () => { const x = await careApi.reportFhir(hospitalId, branchId, r.id); return x.ok && x.data ? x.data : null; }}
            extra={isAdmin && r.status === 'FINAL' ? (
              <button type="button" className={btnGhost} onClick={async () => { const why = window.prompt('Reason for retracting this report'); if (why && why.trim().length >= 3) { const x = await careApi.retractReport(hospitalId, branchId, r.id, why.trim()); if (x.ok) await load(); else setError(x.error || 'Could not retract.'); } }}><Trash2 className="w-3.5 h-3.5" /> {t("Retract")}</button>
            ) : null} />
        ))}
      </div>
    </div>
  );
};

const AbhaCard: React.FC<{ abha: AbhaLink | null; onSave: (n: string, a: string) => Promise<string> }> = ({ abha, onSave }) => {
  const [num, setNum] = useState(abha?.abha_number ?? '');
  const [addr, setAddr] = useState(abha?.abha_address ?? '');
  const [msg, setMsg] = useState('');
  useEffect(() => { setNum(abha?.abha_number ?? ''); setAddr(abha?.abha_address ?? ''); }, [abha]);
  return (
    <div className={card}>
      <p className="text-sm font-semibold text-[#0F172A]">{t("Your ABHA (Ayushman Bharat Health Account)")}</p>
      <p className="text-xs text-slate-600 mt-0.5">{t("Add it so your reports can be linked to your national health record.")}{' '} {abha ? (abha.verified ? 'Verified.' : 'Saved, not yet verified with ABDM.') : ''}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <input className={input} placeholder={t("ABHA number 12-3456-7890-1234")} value={num} onChange={(e) => setNum(e.target.value)} />
        <input className={input} placeholder={t("ABHA address name@abdm")} value={addr} onChange={(e) => setAddr(e.target.value)} />
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" className={btn} onClick={async () => setMsg(await onSave(num.trim(), addr.trim()))}>{t("Save ABHA")}</button>
        {msg && <span className="text-xs text-slate-600">{msg}</span>}
      </div>
    </div>
  );
};

export const PatientCareModule: React.FC = () => {
  const { session } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const [rx, setRx] = useState<RxRecord[]>([]);
  const [reqs, setReqs] = useState<DocRequest[]>([]);
  const [inv, setInv] = useState<InvoiceRecord[]>([]);
  const [reports, setReports] = useState<DiagReport[]>([]);
  const [abha, setAbha] = useState<AbhaLink | null>(null);
  const [error, setError] = useState('');
  const myName = session?.name ?? 'Patient';
  const load = useCallback(async () => {
    const [a, b, c, d, e] = await Promise.all([careApi.myPrescriptions(), careApi.myDocRequests(), careApi.myInvoices(), careApi.myReports(), careApi.myAbha()]);
    if (d.ok && d.data) setReports(d.data.reports);
    if (e.ok && e.data) setAbha(e.data.abha);
    if (a.ok && a.data) setRx(a.data.prescriptions);
    if (b.ok && b.data) setReqs(b.data.requests);
    if (c.ok && c.data) setInv(c.data.invoices);
    setError(a.ok && b.ok && c.ok && d.ok ? '' : 'Some information could not be loaded.');
  }, []);
  useEffect(() => { if (live) void load(); }, [live, load]);
  if (!live) return <DemoNotice what="Prescriptions and bills" />;
  const submit = async (id: string) => { const r = await careApi.submitMyDocRequest(id); if (r.ok) await load(); else setError(r.error || 'Could not update.'); };

  return (
    <div className="space-y-4">
      <Head icon={<FileText className="w-4 h-4 text-[#2563EB]" />} title={t("My prescriptions, documents & bills")} sub="Everything your doctors and the front desk have issued or asked for." onRefresh={() => void load()} />
      <Err msg={error} />
      {reqs.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-sm font-semibold text-amber-900 flex items-center gap-2"><Bell className="w-4 h-4" /> {t("Documents we still need from you")}</p>
          <ul className="mt-2 space-y-2 text-sm">
            {reqs.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2">
                <span><b>{r.document_label}</b>{r.note ? ` — ${r.note}` : ''}{r.due_date ? ` (by ${r.due_date})` : ''}{r.overdue && <b className="ml-1 text-rose-700">{t("Overdue")}</b>}</span>
                <button type="button" className={btnGhost} onClick={() => void submit(r.id)}>{t("I have submitted it")}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Lab and diagnostic reports")}</p>
        {reports.length === 0 && <p className="text-sm text-slate-500">{t("No reports yet. New results appear here as soon as the lab issues them.")}</p>}
        {reports.map((r) => (
          <ReportRow key={r.id} r={r} patientName={myName}
            fhir={async () => { const x = await careApi.myReportFhir(r.id); return x.ok && x.data ? x.data : null; }} />
        ))}
      </div>
      <WhatsAppCard />
      <AbhaCard abha={abha} onSave={async (n, a) => {
        const r = await careApi.saveMyAbha({ abhaNumber: n || null, abhaAddress: a || null });
        if (r.ok && r.data) { setAbha(r.data.abha); return 'Saved.'; }
        return r.error || 'Could not save.';
      }} />
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Prescriptions")}</p>
        {rx.length === 0 && <p className="text-sm text-slate-500">{t("No prescriptions yet.")}</p>}
        {rx.map((r) => (
          <div key={r.id} className="border-t border-slate-100 py-3 text-sm">
            <p className="flex flex-wrap items-center gap-2"><b>{r.rx_code}</b> · {when(r.signed_at)} {t("· Dr.")}{' '} {r.signer_name}
              {r.status === 'VOID' ? <span className="text-rose-700 font-semibold">{t("VOID")}</span> : r.signatureIntact ? <span className="text-emerald-700 font-semibold inline-flex items-center gap-1"><BadgeCheck className="w-3.5 h-3.5" /> {t("Signature verified")}</span> : <span className="text-rose-700 font-semibold">{t("Signature could not be verified")}</span>}
            </p>
            {r.diagnosis && <p className="text-slate-600">{t("Diagnosis:")}{' '} {r.diagnosis}</p>}
            <ul className="mt-1 list-disc pl-5 text-slate-700">
              {(r.items ?? []).map((i, k) => <li key={k}>{i.medicine_name} {i.dosage} · {i.frequency} · {i.duration_days} {t("days")}{i.instructions ? ` · ${i.instructions}` : ''}</li>)}
            </ul>
            {r.advice && <p className="mt-1 text-slate-600">{t("Advice:")}{' '} {r.advice}</p>}
            <div className="mt-2"><PrintBtn onClick={() => printHtml(buildPrescriptionHtml(r, myName, null))} /></div>
          </div>
        ))}
      </div>
      <div className={card}>
        <p className="text-sm font-semibold text-[#0F172A] mb-2">{t("Bills")}</p>
        {inv.length === 0 && <p className="text-sm text-slate-500">{t("No bills yet.")}</p>}
        {inv.map((i) => (
          <div key={i.id} className="border-t border-slate-100 py-3 text-sm">
            <p className="flex flex-wrap justify-between gap-2"><span><b>{i.invoice_number}</b> · {when(i.created_at)}</span><span className="font-semibold">{money(i.total_cents, i.currency)} · {i.status}{i.payment_method ? ` (${i.payment_method})` : ''}</span></p>
            <ul className="mt-1 text-slate-600">
              {(i.items ?? []).map((x, k) => <li key={k}>{x.description} × {x.quantity} — {money(x.line_total_cents, i.currency)}</li>)}
              {i.tax_cents > 0 && <li>{t("Tax —")}{' '} {money(i.tax_cents, i.currency)}</li>}
              {i.discount_cents > 0 && <li>{t("Discount — −")}{money(i.discount_cents, i.currency)}</li>}
            </ul>
            <div className="mt-2"><PrintBtn onClick={() => printHtml(buildInvoiceHtml(i, myName, null))} /></div>
          </div>
        ))}
      </div>
    </div>
  );
};
