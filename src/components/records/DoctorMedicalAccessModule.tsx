import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileKey2,
  FileLock2,
  FilePlus2,
  History,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  Doctor,
  MedicalDocumentCategory,
  PatientDocument,
} from '../../types/mediflow';
import {
  ALL_MEDICAL_DOCUMENT_CATEGORIES,
  buildSafeDemoPdfDataUrl,
  normalizeMedicalCategory,
} from '../../services/cryptoUtils';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import { t } from '../../i18n';

interface DoctorMedicalAccessModuleProps {
  doctor: Doctor;
  mode: 'history' | 'access';
}

export const DoctorMedicalAccessModule: React.FC<DoctorMedicalAccessModuleProps> = ({
  doctor,
  mode,
}) => {
  const {
    state,
    requestDocumentAccess,
    verifyDocumentAuthorizationCode,
    retrieveAuthorizedDocuments,
    revokeDocumentAccess,
  } = useMediFlow();

  // Patients associated with this doctor (appointments/visits/queue or fallback first 8)
  const doctorPatients = useMemo(() => {
    const ids = new Set<string>();
    state.appointments
      .filter((a) => a.doctorId === doctor.id)
      .forEach((a) => ids.add(a.patientId));
    state.visits
      .filter((v) => v.doctorId === doctor.id)
      .forEach((v) => ids.add(v.patientId));
    state.queueEntries
      .filter((q) => q.doctorId === doctor.id)
      .forEach((q) => ids.add(q.patientId));
    const list = state.patients.filter((p) => ids.has(p.id));
    return list.length > 0 ? list : state.patients.slice(0, 6);
  }, [state.appointments, state.visits, state.queueEntries, state.patients, doctor.id]);

  const [selectedPatientId, setSelectedPatientId] = useState<string>(
    () => doctorPatients[0]?.id ?? state.patients[0]?.id ?? ''
  );

  // Request Medical Documents modal state
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqCategories, setReqCategories] = useState<MedicalDocumentCategory[]>([
    'Previous Prescriptions',
    'Laboratory Reports',
  ]);
  const [reqReason, setReqReason] = useState('');
  const [reqAppointmentId, setReqAppointmentId] = useState('');

  // Verify Patient Authorization code input state
  const [codeInput, setCodeInput] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [verifying, setVerifying] = useState(false);

  // Active preview modal (only opened after engine verifies session)
  const [previewDoc, setPreviewDoc] = useState<PatientDocument | null>(null);

  const selectedPatient = state.patients.find((p) => p.id === selectedPatientId) ?? doctorPatients[0];

  const patientVisits = useMemo(
    () =>
      state.visits
        .filter((v) => v.patientId === selectedPatient?.id && v.doctorId === doctor.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.visits, selectedPatient?.id, doctor.id]
  );

  const patientAppointments = useMemo(
    () =>
      state.appointments.filter(
        (a) => a.patientId === selectedPatient?.id && a.doctorId === doctor.id
      ),
    [state.appointments, selectedPatient?.id, doctor.id]
  );

  const myRequests = useMemo(
    () =>
      state.documentAccessRequests
        .filter((r) => r.doctorId === doctor.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.documentAccessRequests, doctor.id]
  );

  const mySessions = useMemo(
    () =>
      state.documentAccessSessions
        .filter((s) => s.doctorId === doctor.id)
        .sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt)),
    [state.documentAccessSessions, doctor.id]
  );

  const activeSessionForPatient = useMemo(
    () =>
      mySessions.find(
        (s) =>
          s.patientId === selectedPatient?.id &&
          s.status === 'ACTIVE' &&
          new Date(s.expiresAt).getTime() > Date.now()
      ) ?? null,
    [mySessions, selectedPatient?.id]
  );

  // Strictly resolve ONLY approved documents through the active verified session!
  const authorizedDocuments = useMemo(() => {
    if (!activeSessionForPatient) return [];
    const allowedIds = new Set(activeSessionForPatient.retrievedDocumentIds);
    return state.documents.filter((d) => {
      if (d.patientId !== activeSessionForPatient.patientId) return false;
      if (!allowedIds.has(d.id)) {
        const norm = d.normalizedCategory ?? normalizeMedicalCategory(d.category);
        return activeSessionForPatient.approvedCategories.includes(norm);
      }
      return true;
    });
  }, [activeSessionForPatient, state.documents]);

  const handleRequestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    const res = requestDocumentAccess({
      patientId: selectedPatient.id,
      requestedCategories: reqCategories,
      reason: reqReason.trim(),
      appointmentId: reqAppointmentId || undefined,
    });
    if (res.ok) {
      setReqReason('');
      setReqAppointmentId('');
      setRequestOpen(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    setVerifyError('');
    setVerifying(true);
    const res = await verifyDocumentAuthorizationCode({
      patientId: selectedPatient.id,
      rawCode: codeInput,
    });
    setVerifying(false);
    if (!res.ok) {
      setVerifyError(res.message);
    } else {
      setCodeInput('');
    }
  };

  const handleViewAuthorizedDoc = (sessionId: string, docId: string) => {
    const res = retrieveAuthorizedDocuments({
      sessionId,
      action: 'VIEW_DOCUMENT',
      documentId: docId,
    });
    if (res.ok && res.data?.document) {
      setPreviewDoc(res.data.document);
    }
  };

  const handleDownloadAuthorizedDoc = (sessionId: string, docId: string) => {
    const res = retrieveAuthorizedDocuments({
      sessionId,
      action: 'DOWNLOAD_DOCUMENT',
      documentId: docId,
    });
    if (res.ok && res.data?.document) {
      const doc = res.data.document;
      const href =
        doc.previewDataUrl ||
        buildSafeDemoPdfDataUrl(doc.title, `Authorized Copy | ${doc.date}`);
      const a = document.createElement('a');
      a.href = href;
      a.download = doc.fileName || `${doc.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Patient Selector */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {mode === 'history' ? 'Clinical History & Consent' : 'Patient-Controlled Document Retrieval'}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {mode === 'history'
              ? 'Patient Medical History'
              : 'Verify Patient Authorization & Retrieved Documents'}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Private patient documents are never exposed by default. Request access and verify the patient’s one-time authorization code.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedPatient?.id ?? ''}
            onChange={(e) => {
              setSelectedPatientId(e.target.value);
              setVerifyError('');
            }}
            aria-label={t("Select patient")}
            className="px-3 py-2 text-xs font-semibold bg-white border border-[#DCE5E0] rounded-lg text-[#10211B]"
          >
            {doctorPatients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.mrn})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setRequestOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg whitespace-nowrap"
          >
            <FilePlus2 className="w-4 h-4" />
            {t("REQUEST MEDICAL DOCUMENTS")}
          </button>
        </div>
      </div>

      {/* MODE 1: PATIENT MEDICAL HISTORY */}
      {mode === 'history' && selectedPatient && (
        <div className="space-y-5">
          {/* Patient Context Summary */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#10211B]">
                {selectedPatient.name} · <span className="font-mono text-[#0F7655]">{selectedPatient.mrn}</span>
              </h2>
              <p className="text-xs text-[#546860] mt-0.5">
                {selectedPatient.age} {t("yrs ·")}{' '} {selectedPatient.gender} {t("· Blood")}{' '} {selectedPatient.bloodGroup} · {selectedPatient.phone}
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {activeSessionForPatient ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F7655]">
                  <ShieldCheck className="w-4 h-4" />
                  {t("Active Verified Session (")}{activeSessionForPatient.approvedCategories.length} {t("categories)")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#546860]">
                  <FileLock2 className="w-4 h-4 text-[#B45309]" />
                  {t("Private Documents Locked (Patient Authorization Required)")}
                </span>
              )}
            </div>
          </div>

          {/* Previous Consultations Timeline */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8]">
              <h3 className="text-sm font-semibold text-[#10211B]">
                {t("Previous Consultations with")}{' '} {doctor.name} ({patientVisits.length})
              </h3>
            </div>
            <div className="divide-y divide-[#EDF2EF]">
              {patientVisits.length === 0 ? (
                <div className="p-6 text-xs text-[#546860]">
                  {t("No prior consultation visits recorded with this doctor.")}
                </div>
              ) : (
                patientVisits.map((v) => (
                  <div key={v.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-mono font-bold text-[#0F7655]">{v.visitCode}</span> ·{' '}
                      <span className="font-semibold text-[#10211B]">{v.reason}</span>
                      <div className="text-[#647870] mt-0.5">
                        {t("Type:")}{' '} {v.visitType} {t("· Created:")}{' '} {new Date(v.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <StatusLabel status={v.consultationStatus} />
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Authorized Medical Documents (ONLY if active verified session exists) */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#10211B]">
                {t("Patient Medical Documents")}
              </h3>
              {!activeSessionForPatient && (
                <button
                  type="button"
                  onClick={() => setRequestOpen(true)}
                  className="text-xs font-semibold text-[#0F7655] hover:underline"
                >
                  {t("Request Document Access →")}
                </button>
              )}
            </div>

            {!activeSessionForPatient ? (
              <div className="p-6 text-xs text-[#546860] space-y-2">
                <p className="font-semibold text-[#10211B] flex items-center gap-2">
                  <FileLock2 className="w-4 h-4 text-[#B45309]" />
                  {t("No active patient document authorization session for")}{' '} {selectedPatient.name}.
                </p>
                <p>
                  {t("To protect patient privacy, Waitless Turn never exposes private medical documents before patient approval and one-time authorization code verification. Click")}{' '} <strong>{t("REQUEST MEDICAL DOCUMENTS")}</strong> {t("above, then verify the code under")}{' '} <strong>{t("Verify & Retrieved Docs")}</strong>.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EDF2EF]">
                {authorizedDocuments.map((doc) => (
                  <div key={doc.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-[#10211B]">{doc.title}</p>
                      <p className="text-xs text-[#0F7655]">
                        {doc.normalizedCategory ?? normalizeMedicalCategory(doc.category)} · {doc.date}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleViewAuthorizedDoc(activeSessionForPatient.id, doc.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] rounded-lg"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {t("View")}
                      </button>
                      {state.documentAccessPolicy.allowDoctorDownload && (
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadAuthorizedDoc(activeSessionForPatient.id, doc.id)
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#3C5048] bg-[#F1F6F3] rounded-lg"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {t("Download")}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Doctor's Document Access Requests List */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8]">
              <h3 className="text-sm font-semibold text-[#10211B]">
                {t("My Document Access Requests (")}{myRequests.length})
              </h3>
            </div>
            <div className="divide-y divide-[#EDF2EF]">
              {myRequests.length === 0 ? (
                <div className="p-6 text-xs text-[#546860]">{t("No document requests submitted yet.")}</div>
              ) : (
                myRequests.map((req) => {
                  const pat = state.patients.find((p) => p.id === req.patientId);
                  return (
                    <div key={req.id} className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                      <div className="space-y-1">
                        <div className="font-bold text-[#10211B]">
                          {pat?.name ?? req.patientId} · <span className="font-mono text-[#0F7655]">{req.id}</span>
                        </div>
                        <div className="text-[#546860]">
                          {t("Requested:")}{' '} {req.requestedCategories.join(', ')}
                          {req.approvedCategories.length > 0 && (
                            <span className="text-[#0F7655] font-semibold">
                              {' '}
                              {t("· Approved:")}{' '} {req.approvedCategories.join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="text-[#647870]">{t("Reason:")}{' '} {req.reason}</div>
                      </div>
                      <StatusLabel status={req.status} />
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODE 2: VERIFY PATIENT AUTHORIZATION + RETRIEVED MEDICAL DOCUMENTS + DOCUMENT ACCESS HISTORY */}
      {mode === 'access' && selectedPatient && (
        <div className="space-y-6">
          {/* VERIFY PATIENT AUTHORIZATION */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F7655]">
                  {t("VERIFY PATIENT AUTHORIZATION")}
                </p>
                <h2 className="text-base font-bold text-[#10211B] mt-0.5">
                  {t("Enter One-Time Authorization Code for")}{' '} {selectedPatient.name}
                </h2>
                <p className="text-xs text-[#546860] mt-0.5">
                  {t("Verified against SHA-256 hash, 5-minute expiry, single-use lock, doctor binding, and rate-limit protection.")}
                </p>
              </div>
              <FileKey2 className="w-5 h-5 text-[#0F7655] shrink-0" />
            </div>

            {verifyError && (
              <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {verifyError}
              </div>
            )}

            <form onSubmit={handleVerifyCode} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                required
                value={codeInput}
                onChange={(e) => {
                  setCodeInput(e.target.value);
                  setVerifyError('');
                }}
                placeholder={t("MF-XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX")}
                className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
              <button
                type="submit"
                disabled={verifying}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                {verifying ? 'Verifying...' : 'Verify & Retrieve Documents'}
              </button>
            </form>
          </div>

          {/* RETRIEVED MEDICAL DOCUMENTS */}
          {activeSessionForPatient && (
            <div className="space-y-4">
              {/* Verification Confirmation Card */}
              <div className="bg-[#0B4F39] text-white rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#A7E6CE]">
                      {t("PATIENT DOCUMENT ACCESS VERIFIED")}
                    </p>
                    <h3 className="text-lg font-bold mt-0.5">
                      {t("RETRIEVED MEDICAL DOCUMENTS —")}{' '} {selectedPatient.name}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      revokeDocumentAccess(
                        activeSessionForPatient.id,
                        `Session ended by ${doctor.name}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {t("End Access Session")}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-white/10 rounded-lg p-3.5">
                  <div>
                    <span className="text-[#A7E6CE] block">{t("Patient")}</span>
                    <span className="font-semibold">{selectedPatient.name}</span>
                  </div>
                  <div>
                    <span className="text-[#A7E6CE] block">{t("Doctor")}</span>
                    <span className="font-semibold">{activeSessionForPatient.doctorName}</span>
                  </div>
                  <div>
                    <span className="text-[#A7E6CE] block">{t("Hospital & Branch")}</span>
                    <span className="font-semibold">
                      {activeSessionForPatient.hospitalName} ({activeSessionForPatient.branchName})
                    </span>
                  </div>
                  <div>
                    <span className="text-[#A7E6CE] block">{t("Authorization")}</span>
                    <span className="font-bold text-[#A7E6CE]">{t("PATIENT APPROVED")}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-[#A7E6CE] block">{t("Approved Documents")}</span>
                    <span className="font-semibold">
                      {activeSessionForPatient.approvedCategories.join(', ')}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#A7E6CE] block">{t("Retrieved At")}</span>
                    <span className="font-mono">
                      {new Date(activeSessionForPatient.retrievedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#A7E6CE] block">{t("Access Expires At · Status")}</span>
                    <span className="font-mono font-semibold">
                      {new Date(activeSessionForPatient.expiresAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {activeSessionForPatient.status}
                    </span>
                  </div>
                </div>
              </div>

              {/* Approved Documents Table */}
              <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5ECE8]">
                  <h3 className="text-sm font-semibold text-[#10211B]">
                    {t("Authorized Documents (")}{authorizedDocuments.length})
                  </h3>
                </div>
                <div className="divide-y divide-[#EDF2EF]">
                  {authorizedDocuments.length === 0 ? (
                    <div className="p-6 text-xs text-[#546860]">
                      {t("The patient has no files uploaded inside the approved categories.")}
                    </div>
                  ) : (
                    authorizedDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        className="p-4 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-bold text-[#10211B]">{doc.title}</p>
                          <p className="text-xs text-[#0F7655]">
                            {doc.normalizedCategory ?? normalizeMedicalCategory(doc.category)} {t("· Date:")}{' '}
                            {doc.date} · {doc.fileName ?? doc.id}
                          </p>
                          <p className="text-xs text-[#546860] mt-0.5">{doc.summary}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleViewAuthorizedDoc(activeSessionForPatient.id, doc.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            {t("Preview")}
                          </button>
                          {state.documentAccessPolicy.allowDoctorDownload && (
                            <button
                              type="button"
                              onClick={() =>
                                handleDownloadAuthorizedDoc(activeSessionForPatient.id, doc.id)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3C5048] bg-[#F1F6F3] hover:bg-[#E2ECE7] rounded-lg"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {t("Download")}
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* DOCUMENT ACCESS HISTORY */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#10211B] uppercase tracking-wide flex items-center gap-2">
                <History className="w-4 h-4 text-[#0F7655]" />
                {t("DOCUMENT ACCESS HISTORY (")}{mySessions.length} {t("Retrieval Records)")}
              </h3>
              <Clock className="w-4 h-4 text-[#647870]" />
            </div>
            <div className="divide-y divide-[#EDF2EF]">
              {mySessions.length === 0 ? (
                <div className="p-6 text-xs text-[#546860]">
                  {t("No verified document retrieval sessions recorded yet.")}
                </div>
              ) : (
                mySessions.map((sess) => {
                  const pat = state.patients.find((p) => p.id === sess.patientId);
                  return (
                    <div key={sess.id} className="p-4 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-[#0F7655] uppercase text-[11px] mr-2">
                            {t("DOCUMENT RETRIEVAL RECORD")}
                          </span>
                          <span className="font-bold text-[#10211B]">
                            {pat?.name ?? sess.patientId}
                          </span>{' '}
                          {t("· Session")}{' '} <span className="font-mono">{sess.id}</span>
                        </div>
                        <StatusLabel status={sess.status} />
                      </div>
                      <div className="text-[#546860]">
                        {t("Approved:")}{' '} <strong>{sess.approvedCategories.join(', ')}</strong> ·{' '}
                        {sess.retrievedDocumentIds.length} {t("doc(s) · Retrieved:")}{' '}
                        {new Date(sess.retrievedAt).toLocaleString()} {t("· Expires:")}{' '}
                        {new Date(sess.expiresAt).toLocaleString()}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* REQUEST MEDICAL DOCUMENTS MODAL */}
      <Modal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title={t("Request Patient Medical Documents")}
        subtitle={
          selectedPatient
            ? `Patient: ${selectedPatient.name} (${selectedPatient.mrn}) — Patient approval and one-time code required`
            : ''
        }
        maxWidth="md"
      >
        <form onSubmit={handleRequestSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#3C5048]">
              {t("Select Document Categories to Request *")}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ALL_MEDICAL_DOCUMENT_CATEGORIES.map((cat) => {
                const checked = reqCategories.includes(cat);
                return (
                  <label
                    key={cat}
                    className="flex items-center gap-2 p-2.5 border border-[#DCE5E0] rounded-lg text-xs cursor-pointer hover:bg-[#FAFDFB]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setReqCategories((prev) => [...prev, cat]);
                        } else {
                          setReqCategories((prev) => prev.filter((c) => c !== cat));
                        }
                      }}
                      className="accent-[#0F7655]"
                    />
                    <span className="font-medium text-[#10211B]">{cat}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {patientAppointments.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Link to Appointment (Optional)")}
              </label>
              <select
                value={reqAppointmentId}
                onChange={(e) => setReqAppointmentId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#D4DFD9] rounded-lg bg-white"
              >
                <option value="">{t("General clinical review")}</option>
                {patientAppointments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.bookingCode} · {a.date} {a.timeSlot} — {a.reason}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">
              {t("Clinical Reason for Request *")}
            </label>
            <textarea
              required
              rows={3}
              value={reqReason}
              onChange={(e) => setReqReason(e.target.value)}
              placeholder={t("Explain why these medical documents are needed for the consultation...")}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setRequestOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              disabled={reqCategories.length === 0}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-50 rounded-lg"
            >
              {t("Send Request to Patient")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Authorized Document Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title ?? 'Authorized Document'}
        subtitle={t("Patient-Authorized Read Session · Access event recorded in audit log")}
        maxWidth="xl"
      >
        {previewDoc && (() => {
          const safePreviewUrl = sanitizeDisplayUrl(previewDoc.previewDataUrl, {
            allowDataImage: true,
            allowDataPdf: true,
          });
          return (
            <div className="space-y-4">
              {safePreviewUrl && previewDoc.previewDataUrl?.startsWith('data:image/') ? (
                <img
                  src={safePreviewUrl}
                  alt={previewDoc.title}
                  className="max-h-[60vh] mx-auto rounded-lg border border-[#DCE5E0]"
                />
              ) : safePreviewUrl && previewDoc.previewDataUrl?.startsWith('data:application/pdf;base64,') ? (
                <iframe
                  src={safePreviewUrl}
                  title={previewDoc.title}
                  className="w-full h-[55vh] rounded-lg border border-[#DCE5E0]"
                />
              ) : (
                <div className="p-6 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg text-sm">
                  {previewDoc.summary}
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
