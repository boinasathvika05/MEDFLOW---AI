import { PatientHospitalHero } from '../careops/EngagementModules';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Building2, CheckCircle2, Clock, Loader2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import {
  fetchHospitalDirectoryApi,
  fetchMyHospitalRegistrationsApi,
  requestHospitalRegistrationApi,
  type HospitalDirectoryEntry,
  type MyHospitalRegistration,
} from '../../services/apiClient';
import { useMediFlow } from '../../context/MediFlowContext';
import { careApi } from '../../services/careApi';
import { t } from '../../i18n';

/**
 * Patient "hospital login": a new patient account can't see any hospital's data until the hospital's front desk
 * verifies them. The patient picks a hospital + branch, a PENDING request is created (never auto-approved), the
 * receptionist / hospital admin verifies identity, and only then does the portal open. Enforced server-side too.
 */

const STATUS_STYLE: Record<MyHospitalRegistration['registration_status'], { label: string; cls: string }> = {
  PENDING: { label: t("Waiting for front-desk verification"), cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  APPROVED: { label: t("Approved"), cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  REJECTED: { label: t("Not approved"), cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  SUSPENDED: { label: t("Suspended"), cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  REVOKED: { label: t("Access revoked"), cls: 'bg-rose-50 text-rose-800 border-rose-200' },
};

export function usePatientHospitalAccess() {
  const [registrations, setRegistrations] = useState<MyHospitalRegistration[] | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    const res = await fetchMyHospitalRegistrationsApi();
    if (res.ok && res.data) {
      setRegistrations(res.data.registrations ?? []);
      setError('');
    } else {
      setError(res.error || 'Could not load your hospital access.');
      setRegistrations((prev) => prev ?? []);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { registrations, error, refresh };
}

const RequestForm: React.FC<{ onRequested: () => void; existing: MyHospitalRegistration[] }> = ({ onRequested, existing }) => {
  const [hospitals, setHospitals] = useState<HospitalDirectoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [hospitalId, setHospitalId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [looking, setLooking] = useState(false);

  const findByCode = async () => {
    setError('');
    setLooking(true);
    const res = await careApi.lookupHospital(code.trim());
    setLooking(false);
    if (!res.ok || !res.data) return setError(res.error || 'No hospital matches that code.');
    const found = res.data.hospital;
    setHospitals((list) => (list.some((h) => h.id === found.id) ? list : [...list, found]));
    setHospitalId(found.id);
    setBranchId(found.branches.length === 1 ? found.branches[0].id : '');
    setCode('');
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetchHospitalDirectoryApi();
      if (cancelled) return;
      if (res.ok && res.data) setHospitals(res.data.hospitals ?? []);
      else setError(res.error || 'Could not load hospitals.');
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = useMemo(() => hospitals.find((h) => h.id === hospitalId), [hospitals, hospitalId]);
  const alreadyHere = existing.some(
    (r) => r.hospital_id === hospitalId && (r.registration_status === 'PENDING' || r.registration_status === 'APPROVED')
  );

  const submit = async () => {
    if (!hospitalId || !branchId) return;
    setBusy(true);
    setError('');
    const res = await requestHospitalRegistrationApi({ hospitalId, branchId });
    setBusy(false);
    if (res.ok) onRequested();
    else setError(res.error || 'Could not send your request.');
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin" /> {t("Loading hospitals…")}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-[#10211B]" htmlFor="hospital-code">
          {t("Have a hospital code? (from the QR at the front desk)")}
        </label>
        <div className="flex gap-2">
          <input
            id="hospital-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={12}
            placeholder={t("ABCD2345")}
            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono uppercase"
          />
          <button
            type="button"
            disabled={looking || code.trim().length < 8}
            onClick={() => void findByCode()}
            className="px-3 py-2 rounded-xl text-sm font-semibold border border-slate-200 bg-white disabled:opacity-50"
          >
            {looking ? 'Finding…' : 'Find'}
          </button>
        </div>
      </div>
      {hospitals.length === 0 ? (
        <p className="text-sm text-slate-600">{t("No hospitals are listed publicly. Enter your hospital's code above.")}</p>
      ) : (
        <>
          <label className="block text-xs font-semibold text-[#10211B]">
            {t("Hospital")}
            <select
              value={hospitalId}
              onChange={(e) => {
                setHospitalId(e.target.value);
                setBranchId('');
              }}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              <option value="">{t("Select a hospital…")}</option>
              {hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          {selected && <PatientHospitalHero hospitalId={selected.id} hospitalName={selected.name} height="h-36" />}
          {selected && (
            <label className="block text-xs font-semibold text-[#10211B]">
              {t("Branch you will visit")}
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <option value="">{t("Select a branch…")}</option>
                {selected.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {alreadyHere && <p className="text-xs text-amber-700">{t("You already have a request or access at this hospital.")}</p>}
          {error && (
            <p className="text-xs text-rose-700 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {error}
            </p>
          )}
          <button
            type="button"
            disabled={busy || !hospitalId || !branchId || alreadyHere}
            onClick={() => void submit()}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-white mf-btn-primary disabled:opacity-50"
          >
            {busy ? 'Sending…' : 'Request access'}
          </button>
          <p className="text-[11px] text-slate-500">
            {t("Hospital staff will check that you are a genuine patient. Please keep your phone and a photo ID handy for the front desk.")}
          </p>
        </>
      )}
    </div>
  );
};

const RequestList: React.FC<{ registrations: MyHospitalRegistration[] }> = ({ registrations }) => (
  <ul className="space-y-2">
    {registrations.map((r) => {
      const st = STATUS_STYLE[r.registration_status];
      return (
        <li key={r.id} className={`rounded-xl border px-3 py-2 text-sm ${st.cls}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">{r.hospitals?.display_name ?? 'Hospital'}</span>
            <span className="text-[11px] font-semibold">{st.label}</span>
          </div>
          {r.registration_status === 'REJECTED' && r.decision_reason && (
            <p className="text-xs mt-1">{t("Reason:")}{' '} {r.decision_reason}</p>
          )}
        </li>
      );
    })}
  </ul>
);

/** Full-screen gate shown in place of the patient portal until at least one hospital has approved this patient. */
export const PatientHospitalAccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, logout } = useMediFlow();
  const { registrations, error, refresh } = usePatientHospitalAccess();
  const [checking, setChecking] = useState(false);
  // True once this visit has shown the "choose hospital" screen; approval found afterwards needs a workspace reload.
  const wasGated = useRef(false);

  // Demo / simulated sessions use seeded data and skip the gate.
  if (!session || session.mode !== 'firebase-auth') return <>{children}</>;

  if (registrations === null) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin mr-2" /> {t("Checking your hospital access…")}
      </div>
    );
  }

  const approved = registrations.some((r) => r.registration_status === 'APPROVED' && r.active);
  if (approved && !wasGated.current) return <>{children}</>;
  if (!approved) wasGated.current = true;

  const pending = registrations.filter((r) => r.registration_status === 'PENDING');

  const checkNow = async () => {
    setChecking(true);
    await refresh();
    setChecking(false);
  };

  // Once approved, reload so the workspace is bootstrapped with that hospital's data.
  if (approved && wasGated.current) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-emerald-200 bg-white p-6 text-center space-y-3">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
          <h1 className="text-lg font-display font-bold text-[#0F172A]">{t("You're approved")}</h1>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-white mf-btn-primary"
          >
            {t("Enter hospital portal")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen mf-aurora flex items-center justify-center p-4">
      <div className="max-w-lg w-full rounded-2xl border border-slate-200 bg-white/90 backdrop-blur p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5 text-[#2563EB]" />
          </div>
          <div>
            <h1 className="text-lg font-display font-bold text-[#0F172A]">{t("Choose your hospital")}</h1>
            <p className="text-xs text-slate-600 mt-0.5">
              {t("Your account is ready. Pick the hospital you want to use; its front desk will verify you before you can sign in to that hospital.")}
            </p>
          </div>
        </div>

        {registrations.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#10211B] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" /> {t("Your requests")}
            </p>
            <RequestList registrations={registrations} />
            {pending.length > 0 && (
              <button
                type="button"
                onClick={() => void checkNow()}
                disabled={checking}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} /> {t("Check status")}
              </button>
            )}
          </div>
        )}

        {registrations.some((r) => r.registration_status === 'REJECTED' || r.registration_status === 'REVOKED') && (
          <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {t("If a request was not approved, contact that hospital's front desk or choose a different hospital.")}
          </p>
        )}

        <div className="border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold text-[#10211B] flex items-center gap-1.5 mb-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" /> {t("Request access to a hospital")}
          </p>
          <RequestForm existing={registrations} onRequested={() => void refresh()} />
        </div>

        {error && <p className="text-xs text-rose-700">{error}</p>}

        <button type="button" onClick={() => void logout()} className="text-xs text-slate-500 hover:text-slate-800">
          {t("Sign out")}
        </button>
      </div>
    </div>
  );
};
