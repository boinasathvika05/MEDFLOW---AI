import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, BadgeCheck, Copy, Link2, Loader2, RefreshCw, ShieldCheck, UserPlus, X } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { careApi, type CheckinSummary, type InviteRow } from '../../services/careApi';
import { t } from '../../i18n';

const card = 'rounded-2xl border border-slate-200 bg-white p-5';
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const btn = 'inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

const Err: React.FC<{ msg: string }> = ({ msg }) =>
  msg ? <p className="text-xs text-rose-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {msg}</p> : null;

const ROLE_LABEL: Record<string, string> = {
  hospital_admin: 'Hospital admin', receptionist: 'Receptionist', doctor: 'Doctor', pharmacist: 'Pharmacist',
};
const STATUS_CLS: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  ACCEPTED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REVOKED: 'bg-slate-100 text-slate-700 border-slate-200',
  EXPIRED: 'bg-slate-100 text-slate-700 border-slate-200',
};

function copy(text: string) {
  try { void navigator.clipboard?.writeText(text); } catch { /* clipboard unavailable */ }
}

// ───────────────────────── Admin: staff invites + patient join settings ─────────────────────────
export const StaffInvitesModule: React.FC = () => {
  const { session, activeHospital } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const hospitalId = session?.hospitalId ?? activeHospital.id;
  const branches = activeHospital.branches;
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [role, setRole] = useState('receptionist');
  const [branchId, setBranchId] = useState('');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [issued, setIssued] = useState<{ code: string; name: string } | null>(null);
  const [visible, setVisible] = useState(true);
  const [joinCode, setJoinCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [i, j] = await Promise.all([careApi.listInvites(hospitalId), careApi.joinSettings(hospitalId)]);
    if (i.ok && i.data) setInvites(i.data.invitations); else setError(i.error || 'Could not load invitations.');
    if (j.ok && j.data) { setVisible(j.data.directoryVisible); setJoinCode(j.data.joinCode); }
  }, [hospitalId]);
  useEffect(() => { if (live) void load(); }, [live, load]);

  if (!live) return <div className={`${card} text-sm text-slate-600`}>{t("Staff invitations are available with live sign-in. Demo sessions use seeded data.")}</div>;

  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? 'All branches';
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    const r = await careApi.createInvite(hospitalId, {
      role, inviteeName: name,
      ...(branchId ? { branchId } : {}),
      ...(contact.trim() ? { inviteeContact: contact.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok || !r.data) return setError(r.error || 'Could not create the invitation.');
    setIssued({ code: r.data.code, name });
    setName(''); setContact('');
    await load();
  };
  const revoke = async (id: string) => {
    setError('');
    const r = await careApi.revokeInvite(hospitalId, id);
    if (!r.ok) setError(r.error || 'Could not revoke.'); else await load();
  };
  const saveJoin = async (body: { directoryVisible?: boolean; regenerateCode?: boolean }) => {
    setError('');
    const r = await careApi.saveJoinSettings(hospitalId, body);
    if (!r.ok || !r.data) return setError(r.error || 'Could not save.');
    setVisible(r.data.directoryVisible); setJoinCode(r.data.joinCode);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2"><UserPlus className="w-4 h-4 text-[#2563EB]" /> {t("Staff invites")}</h2>
          <p className="text-xs text-slate-600 mt-0.5">{t("Each person gets a single-use code that expires in 7 days. Share it on WhatsApp or SMS; they enter it when they sign in.")}</p>
        </div>
        <button type="button" onClick={() => void load()} aria-label={t("Refresh")} className="p-1.5 rounded-lg border border-slate-200 bg-white"><RefreshCw className="w-3.5 h-3.5" /></button>
      </div>
      <Err msg={error} />

      <form onSubmit={create} className={`${card} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <input className={input} placeholder={t("Person's name")} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} />
          <select className={input} value={role} onChange={(e) => setRole(e.target.value)} aria-label={t("Role")}>
            <option value="receptionist">{t("Receptionist")}</option>
            <option value="doctor">{t("Doctor")}</option>
            <option value="pharmacist">{t("Pharmacist")}</option>
            {session?.role === 'super-admin' && <option value="hospital_admin">{t("Hospital admin")}</option>}
          </select>
          {role !== 'hospital_admin' && (
            <select className={input} value={branchId} onChange={(e) => setBranchId(e.target.value)} required aria-label={t("Branch")}>
              <option value="">{t("Select branch…")}</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <input className={input} placeholder={t("Lock to their email or phone (optional)")} value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} />
        </div>
        <button className={btn} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {t("Create invite code")}</button>
      </form>

      {issued && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
          <p className="text-xs font-semibold text-emerald-900">{t("Invite for")}{' '} {issued.name} {t("— this code is shown only once.")}</p>
          <div className="flex items-center gap-2">
            <code className="text-lg font-mono font-bold tracking-wider text-emerald-950">{issued.code}</code>
            <button type="button" className={btnGhost} onClick={() => copy(issued.code)}><Copy className="w-3.5 h-3.5" /> {t("Copy")}</button>
            <button type="button" className={btnGhost} onClick={() => setIssued(null)}><X className="w-3.5 h-3.5" /> {t("Done")}</button>
          </div>
          <p className="text-[11px] text-emerald-900">{t("They sign in to the staff portal, enter this code, and verify with MFA. It works once.")}</p>
        </div>
      )}

      <div className={card}>
        <h3 className="text-sm font-bold text-[#0F172A] mb-2">{t("Invitation history")}</h3>
        {invites.length === 0 ? <p className="text-xs text-slate-600">{t("No invitations yet.")}</p> : (
          <ul className="divide-y divide-slate-100">
            {invites.map((i) => (
              <li key={i.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <span className="font-semibold text-[#0F172A]">{i.inviteeName}</span>
                  <span className="text-xs text-slate-600"> · {ROLE_LABEL[i.role]} · {branchName(i.branchId)}{i.contactLocked ? ' · locked to contact' : ''}</span>
                  <p className="text-[11px] text-slate-500">{t("Sent")}{' '} {when(i.createdAt)}{i.status === 'PENDING' ? ` · expires ${when(i.expiresAt)}` : ''}{i.acceptedAt ? ` · joined ${when(i.acceptedAt)}` : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLS[i.status]}`}>{i.status.toLowerCase()}</span>
                  {i.status === 'PENDING' && <button type="button" className={btnGhost} onClick={() => void revoke(i.id)}>{t("Revoke")}</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[#2563EB]" /> {t("How patients find your hospital")}</h3>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={visible} onChange={(e) => void saveJoin({ directoryVisible: e.target.checked })} />
          {t("Show this hospital in the public list for new patients")}
        </label>
        <p className="text-xs text-slate-600">{t("Turn this off to be invisible in the list. Patients then join with your hospital code (print it as a QR at the front desk). Reception still approves every patient.")}</p>
        {joinCode ? (
          <div className="flex items-center gap-2">
            <code className="text-lg font-mono font-bold tracking-wider">{joinCode}</code>
            <button type="button" className={btnGhost} onClick={() => copy(joinCode)}><Copy className="w-3.5 h-3.5" /> {t("Copy")}</button>
            <button type="button" className={btnGhost} onClick={() => void saveJoin({ regenerateCode: true })}>{t("New code")}</button>
          </div>
        ) : (
          <button type="button" className={btnGhost} onClick={() => void saveJoin({ regenerateCode: true })}>{t("Create hospital code")}</button>
        )}
      </div>
    </div>
  );
};

// ───────────────────────── Reception: verify before check-in ─────────────────────────
export const CheckinVerifyModal: React.FC<{
  appointmentId: string;
  hospitalId: string;
  branchId: string;
  live: boolean;
  /** Demo-only summary shown when there is no server to ask. */
  fallback: { patientName: string; doctorName: string; timeLabel: string; bookingCode: string };
  onApproved: () => void;
  onClose: () => void;
}> = ({ appointmentId, hospitalId, branchId, live, fallback, onApproved, onClose }) => {
  const [summary, setSummary] = useState<CheckinSummary | null>(null);
  const [idOk, setIdOk] = useState(false);
  const [detailsOk, setDetailsOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!live) return;
    void careApi.checkinSummary(hospitalId, branchId, appointmentId).then((r) => {
      if (r.ok && r.data) setSummary(r.data); else setError(r.error || 'Could not load the appointment.');
    });
  }, [live, hospitalId, branchId, appointmentId]);

  const a = summary?.appointment;
  const payment = summary?.paymentStatus ?? 'NOT_REQUIRED';
  const submit = async (decision: 'APPROVED' | 'REJECTED') => {
    setError('');
    if (live) {
      setBusy(true);
      const r = await careApi.saveCheckin(hospitalId, branchId, appointmentId, { idVerified: idOk, detailsVerified: detailsOk, decision });
      setBusy(false);
      if (!r.ok) return setError(r.error || 'Could not save the verification.');
    }
    if (decision === 'APPROVED') onApproved(); else onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={t("Verify patient before check-in")}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 space-y-4">
        <div className="flex items-start justify-between">
          <h3 className="text-base font-bold text-[#0F172A] flex items-center gap-2"><BadgeCheck className="w-4 h-4 text-[#2563EB]" /> {t("Verify before check-in")}</h3>
          <button type="button" onClick={onClose} aria-label={t("Close")} className="p-1 rounded-lg border border-slate-200"><X className="w-4 h-4" /></button>
        </div>
        <dl className="grid grid-cols-3 gap-y-1 text-sm">
          <dt className="text-slate-500">{t("Patient")}</dt><dd className="col-span-2 font-semibold">{a?.patientName ?? fallback.patientName}</dd>
          <dt className="text-slate-500">{t("Doctor")}</dt><dd className="col-span-2">{a?.doctorName ?? fallback.doctorName}</dd>
          <dt className="text-slate-500">{t("Slot")}</dt><dd className="col-span-2">{a ? `${a.date} · ${a.timeSlot}` : fallback.timeLabel}</dd>
          <dt className="text-slate-500">{t("Booking")}</dt><dd className="col-span-2 font-mono">{a?.bookingCode ?? fallback.bookingCode}</dd>
          {a?.patientPhone && (<><dt className="text-slate-500">{t("Phone")}</dt><dd className="col-span-2">{a.patientPhone}</dd></>)}
          <dt className="text-slate-500">{t("Payment")}</dt>
          <dd className="col-span-2">{payment === 'PAID' ? 'Paid' : payment === 'UNPAID' ? 'Unpaid — collect at counter' : 'Nothing to collect through the app'}</dd>
        </dl>
        <label className="flex items-start gap-2 text-sm text-slate-800">
          <input type="checkbox" className="mt-1" checked={idOk} onChange={(e) => setIdOk(e.target.checked)} />
          {t("The photo ID shows the same person and name as the patient above.")}
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-800">
          <input type="checkbox" className="mt-1" checked={detailsOk} onChange={(e) => setDetailsOk(e.target.checked)} />
          {t("Doctor, date and time match what the patient says they booked.")}
        </label>
        <Err msg={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} disabled={busy} onClick={() => void submit('REJECTED')}>{t("Reject")}</button>
          <button type="button" className={btn} disabled={busy || !idOk || !detailsOk} onClick={() => void submit('APPROVED')}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BadgeCheck className="w-4 h-4" />} {t("Approve & check in")}
          </button>
        </div>
      </div>
    </div>
  );
};
