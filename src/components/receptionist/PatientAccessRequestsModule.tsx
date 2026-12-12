import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import {
  decidePatientRegistrationApi,
  fetchPatientRegistrationRequestsApi,
  type PatientRegistrationRequest,
} from '../../services/apiClient';
import { useMediFlow } from '../../context/MediFlowContext';
import { t } from '../../i18n';

interface Props {
  hospitalId: string;
  /** Hospital admins may also see decided requests and suspend/revoke; receptionists only approve/reject new requests. */
  isAdmin?: boolean;
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

/**
 * Front-desk verification queue. New patients pick this hospital in their app; each request lands here as PENDING.
 * The receptionist (or hospital admin) checks the patient is genuine (photo ID, phone, details) and approves or rejects.
 * Only approved patients can open the hospital's portal; the server enforces branch scope and blocks self-approval.
 */
export const PatientAccessRequestsModule: React.FC<Props> = ({ hospitalId, isAdmin = false }) => {
  const { session } = useMediFlow();
  const [rows, setRows] = useState<PatientRegistrationRequest[]>([]);
  const [filter, setFilter] = useState<'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const res = await fetchPatientRegistrationRequestsApi(hospitalId, filter);
    if (res.ok && res.data) {
      setRows(res.data.registrations ?? []);
      setError('');
    } else {
      setError(res.error || 'Could not load patient requests.');
    }
    setLoading(false);
  }, [hospitalId, filter]);

  useEffect(() => {
    setLoading(true);
    void load();
    const t = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  if (session?.mode !== 'firebase-auth') {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        {t("Patient access requests are available with live sign-in. Demo sessions use seeded patients.")}
      </div>
    );
  }

  const decide = async (row: PatientRegistrationRequest, status: 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED', why?: string) => {
    setBusyId(row.id);
    setError('');
    const res = await decidePatientRegistrationApi(hospitalId, row.id, {
      status,
      reason: why,
      identityVerified: status === 'APPROVED' ? verified[row.id] === true : undefined,
    });
    setBusyId(null);
    if (!res.ok) {
      setError(res.error || 'Decision failed.');
      return;
    }
    setRejecting(null);
    setReason('');
    await load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" /> {t("Patient access requests")}
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            {t("Verify each new patient is genuine (photo ID, phone, details) before approving. Approved patients can then sign in to this hospital.")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(['PENDING', 'APPROVED', 'REJECTED'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                filter === f ? 'bg-[#2563EB] text-white border-[#2563EB]' : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {f === 'PENDING' ? 'Pending' : f === 'APPROVED' ? 'Approved' : 'Rejected'}
            </button>
          ))}
          <button type="button" onClick={() => void load()} aria-label={t("Refresh")} className="p-1.5 rounded-lg border border-slate-200 bg-white">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <p className="text-xs text-rose-700 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin" /> {t("Loading…")}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600 flex items-center gap-2">
          <Clock className="w-4 h-4" /> {t("No")}{' '} {filter.toLowerCase()} {t("requests.")}
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[#0F172A]">{r.patients?.full_name ?? 'Patient'}</p>
                  <p className="text-xs text-slate-600">
                    {r.patients?.phone ?? 'No phone'} · {r.patients?.email ?? 'No email'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {t("Requested")}{' '} {fmt(r.requested_at)} · {r.hospital_mrn ?? ''}
                  </p>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">{r.registration_status}</span>
              </div>

              {r.registration_status === 'PENDING' && (
                <div className="space-y-2">
                  <label className="flex items-start gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={verified[r.id] === true}
                      onChange={(e) => setVerified((v) => ({ ...v, [r.id]: e.target.checked }))}
                      className="mt-0.5"
                    />
                    {t("I checked this person's identity (photo ID / phone) and they are a genuine patient.")}
                  </label>
                  {rejecting === r.id ? (
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={300}
                        placeholder={t("Reason shown to the patient")}
                        className="flex-1 min-w-[180px] rounded-xl border border-slate-200 px-3 py-1.5 text-sm"
                      />
                      <button
                        type="button"
                        disabled={busyId === r.id || reason.trim().length < 3}
                        onClick={() => void decide(r, 'REJECTED', reason.trim())}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-rose-600 disabled:opacity-50"
                      >
                        {t("Confirm reject")}
                      </button>
                      <button type="button" onClick={() => setRejecting(null)} className="px-3 py-1.5 rounded-xl text-xs border border-slate-200">
                        {t("Cancel")}
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyId === r.id || verified[r.id] !== true}
                        onClick={() => void decide(r, 'APPROVED')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white mf-btn-primary disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> {t("Approve")}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => setRejecting(r.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-700 border border-rose-200 bg-rose-50"
                      >
                        <XCircle className="w-3.5 h-3.5" /> {t("Reject")}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {r.registration_status === 'APPROVED' && isAdmin && (
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => void decide(r, 'REVOKED', 'Access revoked by hospital administration')}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-700 border border-rose-200 bg-rose-50"
                >
                  {t("Revoke access")}
                </button>
              )}
              {r.registration_status === 'REJECTED' && r.decision_reason && (
                <p className="text-xs text-slate-600">{t("Reason:")}{' '} {r.decision_reason}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
