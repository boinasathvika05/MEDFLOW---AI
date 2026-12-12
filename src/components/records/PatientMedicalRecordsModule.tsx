import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileText,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  DocumentAccessRequest,
  MedicalDocumentCategory,
  Patient,
  PatientDocument,
} from '../../types/mediflow';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import {
  ALL_MEDICAL_DOCUMENT_CATEGORIES,
  buildSafeDemoPdfDataUrl,
  normalizeMedicalCategory,
  validateMedicalUploadFile,
} from '../../services/cryptoUtils';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { Paginated } from '../ui/Pagination';
import { FileReadProgress } from '../ui/FileReadProgress';
import { t } from '../../i18n';

interface EphemeralCodeBanner {
  requestId: string;
  doctorName: string;
  approvedCategories: MedicalDocumentCategory[];
  rawCode: string;
  expiresAt: string;
}

interface PatientMedicalRecordsModuleProps {
  patient: Patient;
  initialSubTab?: 'records' | 'requests' | 'audit';
}

export const PatientMedicalRecordsModule: React.FC<PatientMedicalRecordsModuleProps> = ({
  patient,
  initialSubTab = 'records',
}) => {
  const {
    state,
    activeHospital,
    activeBranch,
    uploadMedicalDocument,
    approveDocumentAccess,
    rejectDocumentAccess,
    cancelDocumentAuthorization,
    revokeDocumentAccess,
    addCaregiver,
    removeCaregiver,
    notifyToast,
  } = useMediFlow();

  const [subTab, setSubTab] = useState<'records' | 'requests' | 'audit'>(initialSubTab);
  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Document filter & preview
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | MedicalDocumentCategory>('ALL');
  const [previewDoc, setPreviewDoc] = useState<PatientDocument | null>(null);

  // Upload form state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [readPct, setReadPct] = useState<number | null>(null);
  const [readName, setReadName] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState<MedicalDocumentCategory>('Previous Prescriptions');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [docSummary, setDocSummary] = useState('');
  const [selectedFile, setSelectedFile] = useState<{
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    previewDataUrl: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState('');

  // Approval Review Modal (Granular category selection)
  const [reviewingReq, setReviewingReq] = useState<DocumentAccessRequest | null>(null);
  const [selectedApprovedCats, setSelectedApprovedCats] = useState<MedicalDocumentCategory[]>([]);
  const [rejectReason, setRejectReason] = useState('');
  const [approving, setApproving] = useState(false);

  // Ephemeral one-time authorization code banner (NEVER stored in localStorage!)
  const [ephemeralCode, setEphemeralCode] = useState<EphemeralCodeBanner | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Caregiver form
  const [cgName, setCgName] = useState('');
  const [cgRelation, setCgRelation] = useState('Spouse');
  const [cgPhone, setCgPhone] = useState('');

  useEffect(() => {
    if (!ephemeralCode) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [ephemeralCode]);

  const myDocuments = useMemo(
    () =>
      state.documents
        .filter((d) => d.patientId === patient.id && d.authorizedForPatient)
        .sort((a, b) => (b.uploadedAt ?? b.date).localeCompare(a.uploadedAt ?? a.date)),
    [state.documents, patient.id]
  );

  const filteredDocuments = useMemo(() => {
    if (categoryFilter === 'ALL') return myDocuments;
    return myDocuments.filter(
      (d) => (d.normalizedCategory ?? normalizeMedicalCategory(d.category)) === categoryFilter
    );
  }, [myDocuments, categoryFilter]);

  const myRequests = useMemo(
    () =>
      state.documentAccessRequests
        .filter((r) => r.patientId === patient.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.documentAccessRequests, patient.id]
  );

  const pendingCount = useMemo(
    () => myRequests.filter((r) => r.status === 'PENDING_PATIENT_APPROVAL').length,
    [myRequests]
  );

  const mySessions = useMemo(
    () =>
      state.documentAccessSessions
        .filter((s) => s.patientId === patient.id)
        .sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt)),
    [state.documentAccessSessions, patient.id]
  );

  const myAuditEvents = useMemo(
    () =>
      state.documentAccessEvents
        .filter((e) => e.patientId === patient.id)
        .sort((a, b) => b.timestampUtc.localeCompare(a.timestampUtc)),
    [state.documentAccessEvents, patient.id]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError('');
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateMedicalUploadFile({
      fileName: file.name,
      mimeType: file.type,
      fileSizeBytes: file.size,
    });
    if (!check.ok) {
      setUploadError(check.error);
      setSelectedFile(null);
      return;
    }
    const reader = new FileReader();
    setReadName(file.name);
    setReadPct(0);
    reader.onprogress = (ev) => {
      if (ev.lengthComputable) setReadPct(Math.round((ev.loaded / ev.total) * 100));
    };
    reader.onerror = () => setReadPct(null);
    reader.onload = () => {
      setReadPct(100);
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const payloadCheck = validateMedicalUploadFile({
        fileName: file.name,
        mimeType: file.type,
        fileSizeBytes: file.size,
        previewDataUrl: dataUrl,
      });
      if (!payloadCheck.ok) {
        setUploadError(payloadCheck.error);
        setSelectedFile(null);
        return;
      }
      setSelectedFile({
        fileName: file.name,
        mimeType: check.mimeType,
        fileSizeBytes: file.size,
        previewDataUrl: dataUrl,
      });
      if (!docTitle.trim()) {
        setDocTitle(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    if (!docTitle.trim()) {
      setUploadError('Please enter a document title.');
      return;
    }

    const filePayload = selectedFile ?? {
      fileName: `${docTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`,
      mimeType: 'application/pdf',
      fileSizeBytes: 128_000,
      previewDataUrl: buildSafeDemoPdfDataUrl(
        docTitle.trim(),
        `Patient: ${patient.name} (${patient.mrn}) | ${docCategory}`
      ),
    };

    const res = uploadMedicalDocument({
      patientId: patient.id,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      category: docCategory,
      title: docTitle.trim(),
      documentDate: docDate,
      summary: docSummary.trim(),
      ...filePayload,
    });

    if (!res.ok) {
      setUploadError(res.message);
      return;
    }
    setDocTitle('');
    setDocSummary('');
    setSelectedFile(null);
    setReadPct(null);
    setUploadOpen(false);
  };

  const openReviewModal = (req: DocumentAccessRequest) => {
    setReviewingReq(req);
    setSelectedApprovedCats([...req.requestedCategories]);
    setRejectReason('');
  };

  const handleApproveRequest = async (
    req: DocumentAccessRequest,
    categories: MedicalDocumentCategory[]
  ) => {
    setApproving(true);
    const res = await approveDocumentAccess({
      requestId: req.id,
      approvedCategories: categories,
    });
    setApproving(false);
    if (res.ok && res.data) {
      setEphemeralCode({
        requestId: req.id,
        doctorName: req.doctorName,
        approvedCategories: res.data.request.approvedCategories,
        rawCode: res.data.oneTimeAuthorizationCode,
        expiresAt: res.data.expiresAt,
      });
      setReviewingReq(null);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      notifyToast(t("Authorization code copied to clipboard"), 'info');
    } catch {
      notifyToast(t("Select and copy the authorization code manually"), 'info');
    }
  };

  const handleDownloadDocument = (doc: PatientDocument) => {
    const href =
      doc.previewDataUrl ||
      buildSafeDemoPdfDataUrl(doc.title, `Patient: ${patient.name} | ${doc.date}`);
    const a = document.createElement('a');
    a.href = href;
    a.download = doc.fileName || `${doc.id}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const remainingCodeSeconds = ephemeralCode
    ? Math.max(0, Math.floor((new Date(ephemeralCode.expiresAt).getTime() - nowTick) / 1000))
    : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Patient-Controlled Private Health Vault")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("My Medical Records & Document Access Control")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Your medical documents are private by default. Doctors can view approved categories only after you approve a request and share a one-time authorization code.")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setUploadError('');
            setUploadOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap"
        >
          <Upload className="w-4 h-4" />
          {t("Upload Medical Document")}
        </button>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#DCE5E0] pb-2">
        {(
          [
            { id: 'records', label: `My Medical Records (${myDocuments.length})` },
            {
              id: 'requests',
              label: `Document Access Requests${pendingCount > 0 ? ` (${pendingCount} Pending)` : ` (${myRequests.length})`}`,
            },
            {
              id: 'audit',
              label: `Who Accessed My Documents? (${mySessions.length})`,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
              subTab === tab.id
                ? 'bg-[#0F7655] text-white'
                : 'bg-white border border-[#DCE5E0] text-[#3C5048] hover:bg-[#F1F6F3]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Ephemeral One-Time Authorization Code Display */}
      {ephemeralCode && (
        <div className="bg-[#0B4F39] text-white rounded-xl p-5 space-y-3 border border-[#0F7655]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[#A7E6CE]">
                {t("One-Time Patient Authorization Code Generated")}
              </p>
              <h2 className="text-base font-bold mt-0.5">
                {t("Share this authorization code with your doctor to retrieve the documents you approved.")}
              </h2>
              <p className="text-xs text-[#D3F1E5] mt-1">
                {t("Authorized for")}{' '} <strong>{ephemeralCode.doctorName}</strong> {t("· Categories:")}{' '}
                <strong>{ephemeralCode.approvedCategories.join(', ')}</strong>
              </p>
            </div>
            <div className="text-right text-xs font-mono">
              <div className="text-[#A7E6CE]">
                {remainingCodeSeconds > 0
                  ? `Expires in ${Math.floor(remainingCodeSeconds / 60)}m ${String(remainingCodeSeconds % 60).padStart(2, '0')}s`
                  : 'EXPIRED'}
              </div>
              <div className="text-[11px] text-[#D3F1E5]">{t("Single-use · Stored as SHA-256 hash only")}</div>
            </div>
          </div>

          <div className="bg-white/10 border border-white/20 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <code className="font-mono text-base sm:text-lg font-bold tracking-wider text-white break-all">
              {ephemeralCode.rawCode}
            </code>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopyCode(ephemeralCode.rawCode)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-[#0B4F39] hover:bg-[#ECF6F2] rounded-lg"
              >
                <Copy className="w-3.5 h-3.5" />
                {t("Copy Code")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = cancelDocumentAuthorization(ephemeralCode.requestId);
                  if (res.ok) setEphemeralCode(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#7F1D1D] text-white hover:bg-[#991B1B] rounded-lg"
              >
                <XCircle className="w-3.5 h-3.5" />
                {t("Cancel Authorization")}
              </button>
              <button
                type="button"
                onClick={() => setEphemeralCode(null)}
                className="px-2.5 py-1.5 text-xs font-medium text-[#D3F1E5] hover:text-white"
              >
                {t("Hide")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: MY MEDICAL RECORDS */}
      {subTab === 'records' && (
        <div className="space-y-6">
          {/* Digital Patient ID */}
          <div className="bg-[#0F7655] text-white rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#CBEFE1] font-semibold">
                {t("Waitless Turn Digital Patient ID")}
              </p>
              <h2 className="text-xl font-bold mt-1">{patient.name}</h2>
              <p className="text-xs text-[#D9F2E7] mt-0.5">
                {t("MRN:")}{' '} <span className="font-mono font-bold">{patient.mrn}</span> {t("· Blood")}{' '}
                {patient.bloodGroup} {t("· DOB")}{' '} {patient.dateOfBirth}
              </p>
            </div>
            <div className="text-right text-xs text-[#D9F2E7]">
              <p>{activeHospital.name}</p>
              <p className="font-mono mt-0.5">{patient.phone}</p>
            </div>
          </div>

          {/* Category Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                categoryFilter === 'ALL'
                  ? 'bg-[#10211B] text-white'
                  : 'bg-white border border-[#DCE5E0] text-[#4C6058] hover:bg-[#F1F6F3]'
              }`}
            >
              {t("All Categories (")}{myDocuments.length})
            </button>
            {ALL_MEDICAL_DOCUMENT_CATEGORIES.map((cat) => {
              const count = myDocuments.filter(
                (d) => (d.normalizedCategory ?? normalizeMedicalCategory(d.category)) === cat
              ).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                    categoryFilter === cat
                      ? 'bg-[#0F7655] text-white'
                      : 'bg-white border border-[#DCE5E0] text-[#4C6058] hover:bg-[#F1F6F3]'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>

          {/* Document List */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#0F7655]" />
                {t("Private Medical Records (")}{filteredDocuments.length})
              </h3>
              <span className="text-[11px] text-[#546860] flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-[#0F7655]" />
                {t("Private by default · Patient-only unless authorized")}
              </span>
            </div>
            <div className="divide-y divide-[#EDF2EF]">
              {filteredDocuments.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#546860]">
                  {t("No medical documents found in this category. Upload PDF, JPG, or PNG records using the button above.")}
                </div>
              ) : (
                <Paginated items={filteredDocuments} pageSize={8}>{(pageItems) => pageItems.map((doc) => {
                  const normCat = doc.normalizedCategory ?? normalizeMedicalCategory(doc.category);
                  return (
                    <div
                      key={doc.id}
                      className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-[#FAFDFB]"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[#10211B]">{doc.title}</span>
                          <span className="text-[11px] font-mono text-[#546860]">{doc.id}</span>
                        </div>
                        <div className="text-xs text-[#0F7655] font-medium">
                          {normCat} {t("· Document Date:")}{' '} {doc.date}
                          {doc.uploadedAt &&
                            ` · Uploaded: ${new Date(doc.uploadedAt).toLocaleDateString()}`}
                        </div>
                        <p className="text-xs text-[#546860]">{doc.summary}</p>
                        <div className="text-[11px] text-[#647870] flex flex-wrap gap-x-4 gap-y-1 pt-0.5">
                          <span>
                            {t("Uploaded by:")}{' '} <strong>{doc.uploadedByName ?? doc.issuedBy}</strong> (
                            {doc.uploadedByRole ?? 'hospital'})
                          </span>
                          {doc.fileName && (
                            <span className="font-mono">
                              {doc.fileName} ({doc.mimeType ?? 'application/pdf'})
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {t("Preview")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadDocument(doc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3C5048] bg-[#F1F6F3] hover:bg-[#E2ECE7] rounded-lg"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {t("Download")}
                        </button>
                      </div>
                    </div>
                  );
                })}</Paginated>
              )}
            </div>
          </div>

          {/* Caregiver / Family Authorization (Preserved) */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0F7655]" />
              {t("Authorized Family & Caregivers (")}{patient.caregivers.length})
            </h3>
            <div className="divide-y divide-[#EDF2EF]">
              {patient.caregivers.map((cg) => (
                <div key={cg.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-[#10211B]">
                      {cg.name} ({cg.relation})
                    </p>
                    <p className="text-[#546860]">
                      {cg.phone} {t("· Queue Updates:")}{' '} {cg.canViewQueue ? 'Allowed' : 'Off'} {t("· Documents:")}{' '}
                      {cg.canViewDocuments ? 'Allowed' : 'Off'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCaregiver(patient.id, cg.id)}
                    className="text-xs font-semibold text-[#B91C1C] hover:underline"
                  >
                    {t("Revoke")}
                  </button>
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!cgName.trim() || !cgPhone.trim()) return;
                addCaregiver(patient.id, {
                  name: cgName.trim(),
                  relation: cgRelation,
                  phone: cgPhone.trim(),
                  canViewQueue: true,
                  canViewDocuments: true,
                });
                setCgName('');
                setCgPhone('');
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-[#EDF2EF]"
            >
              <input
                type="text"
                value={cgName}
                onChange={(e) => setCgName(e.target.value)}
                placeholder={t("Caregiver Name")}
                className="px-3 py-2 text-xs border border-[#D4DFD9] rounded-lg"
              />
              <input
                type="text"
                value={cgRelation}
                onChange={(e) => setCgRelation(e.target.value)}
                placeholder={t("Relation")}
                className="px-3 py-2 text-xs border border-[#D4DFD9] rounded-lg"
              />
              <input
                type="text"
                value={cgPhone}
                onChange={(e) => setCgPhone(e.target.value)}
                placeholder={t("Phone")}
                className="px-3 py-2 text-xs border border-[#D4DFD9] rounded-lg"
              />
              <button
                type="submit"
                className="px-3 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                {t("Authorize Caregiver")}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: DOCUMENT ACCESS REQUESTS */}
      {subTab === 'requests' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#10211B] uppercase tracking-wide">
                  {t("Document Access Requests")}
                </h2>
                <p className="text-xs text-[#546860] mt-0.5">
                  {t("Review doctor requests, choose specific categories to share, or reject access.")}
                </p>
              </div>
              <span className="text-xs font-semibold text-[#0F7655]">
                {pendingCount} {t("pending approval")}
              </span>
            </div>

            <div className="divide-y divide-[#EDF2EF]">
              {myRequests.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#546860]">
                  {t("No doctors have requested access to your medical documents yet.")}
                </div>
              ) : (
                <Paginated items={myRequests} pageSize={6}>{(pageItems) => pageItems.map((req) => {
                  const activeCode = state.documentAuthCodes.find(
                    (c) => c.requestId === req.id && c.status === 'ACTIVE'
                  );
                  return (
                    <div key={req.id} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#10211B]">
                              {req.doctorName}
                            </span>
                            <span className="text-xs text-[#546860]">
                              · {req.departmentName} · {req.hospitalName} ({req.branchName})
                            </span>
                          </div>
                          <div className="text-xs text-[#647870] mt-0.5 font-mono">
                            {t("Request ID:")}{' '} {req.id} {t("· Requested:")}{' '}
                            {new Date(req.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <StatusLabel status={req.status} />
                      </div>

                      <div className="bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg p-3 text-xs space-y-1.5">
                        <div>
                          <span className="font-semibold text-[#3C5048]">{t("Requested Categories:")}{' '} </span>
                          <span className="text-[#10211B]">{req.requestedCategories.join(', ')}</span>
                        </div>
                        {req.approvedCategories.length > 0 && (
                          <div>
                            <span className="font-semibold text-[#0F7655]">{t("Approved Categories:")}{' '} </span>
                            <span className="text-[#0B5D43] font-medium">
                              {req.approvedCategories.join(', ')}
                            </span>
                          </div>
                        )}
                        <div>
                          <span className="font-semibold text-[#3C5048]">{t("Clinical Reason:")}{' '} </span>
                          <span className="text-[#546860]">{req.reason}</span>
                        </div>
                        {req.rejectionReason && (
                          <div className="text-[#B91C1C]">
                            <strong>{t("Rejection Note:")}</strong> {req.rejectionReason}
                          </div>
                        )}
                      </div>

                      {req.status === 'PENDING_PATIENT_APPROVAL' && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={approving}
                            onClick={() => handleApproveRequest(req, req.requestedCategories)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t("APPROVE ALL")}
                          </button>
                          <button
                            type="button"
                            onClick={() => openReviewModal(req)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            {t("REVIEW REQUEST (Select Categories)")}
                          </button>
                          <button
                            type="button"
                            onClick={() => rejectDocumentAccess(req.id, 'Declined by patient')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            {t("REJECT")}
                          </button>
                        </div>
                      )}

                      {req.status === 'CODE_GENERATED' && activeCode && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg px-3.5 py-2.5">
                          <div className="text-[#0B5D43]">
                            {t("One-time code")}{' '} <span className="font-mono font-bold">{activeCode.codeHint}</span> {t("is active until")}{' '}
                            {new Date(activeCode.expiresAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {t(". Waiting for")}{' '} {req.doctorName} {t("to verify.")}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              cancelDocumentAuthorization(req.id);
                              if (ephemeralCode?.requestId === req.id) setEphemeralCode(null);
                            }}
                            className="text-xs font-semibold text-[#B91C1C] hover:underline"
                          >
                            {t("Cancel Before Retrieval")}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}</Paginated>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: WHO ACCESSED MY DOCUMENTS? */}
      {subTab === 'audit' && (
        <div className="space-y-5">
          {/* Active & Historical Retrieval Proof Records */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#10211B] uppercase tracking-wide">
                  {t("Who Accessed My Documents?")}
                </h2>
                <p className="text-xs text-[#546860] mt-0.5">
                  {t("Active and past authorized doctor sessions. You can revoke active access immediately.")}
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-[#0F7655]" />
            </div>

            <div className="divide-y divide-[#EDF2EF]">
              {mySessions.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#546860]">
                  {t("No doctor has retrieved your medical documents yet.")}
                </div>
              ) : (
                mySessions.map((sess) => (
                  <div key={sess.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F7655]">
                          {t("DOCUMENT RETRIEVAL RECORD")}
                        </p>
                        <h3 className="text-sm font-bold text-[#10211B] mt-0.5">
                          {sess.doctorName} · {sess.departmentName}
                        </h3>
                        <p className="text-xs text-[#546860]">
                          {sess.hospitalName} — {sess.branchName}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusLabel status={sess.status} />
                        {sess.status === 'ACTIVE' && (
                          <button
                            type="button"
                            onClick={() =>
                              revokeDocumentAccess(sess.id, 'Revoked immediately by patient')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {t("Revoke Access Now")}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg p-3">
                      <div>
                        <span className="text-[#647870] block">{t("Approved Categories")}</span>
                        <span className="font-semibold text-[#10211B]">
                          {sess.approvedCategories.join(', ')}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#647870] block">{t("Documents Retrieved")}</span>
                        <span className="font-mono font-semibold text-[#10211B]">
                          {sess.retrievedDocumentIds.length} {t("document(s)")}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#647870] block">{t("Retrieved At")}</span>
                        <span className="font-mono text-[#10211B]">
                          {new Date(sess.retrievedAt).toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#647870] block">
                          {sess.revokedAt ? 'Revoked At' : 'Access Expires At'}
                        </span>
                        <span className="font-mono text-[#10211B]">
                          {new Date(sess.revokedAt ?? sess.expiresAt).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#647870]">
                      {t("Audit Note: This is an auditable system record confirming authorized retrieval under session")}{' '}
                      <span className="font-mono">{sess.id}</span> {t("(Authorization: PATIENT APPROVED). It does not constitute proof of physical reading or a legally certified signature.")}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Append-Only Security & Audit Event Log */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#0F7655]" />
                {t("Append-Only Document Access Audit Trail (")}{myAuditEvents.length} {t("events)")}
              </h3>
              <span className="text-[11px] text-[#546860]">{t("Read-only · Tamper-resistant history")}</span>
            </div>
            <div className="divide-y divide-[#EDF2EF] max-h-96 overflow-y-auto">
              {<Paginated items={myAuditEvents} pageSize={10}>{(pageItems) => pageItems.map((ev) => (
                <div
                  key={ev.id}
                  className="px-5 py-3 flex flex-wrap items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-[#10211B]">{ev.eventType}</span>
                      <StatusLabel status={ev.outcome} />
                    </div>
                    <p className="text-[#546860]">{ev.details}</p>
                    <p className="text-[11px] text-[#7A8E86] font-mono">
                      {t("Actor:")}{' '} {ev.actorName} ({ev.actorRole}{t(") · Event ID:")}{' '} {ev.id}
                      {ev.requestId ? ` · Req: ${ev.requestId}` : ''}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#647870] whitespace-nowrap">
                    {new Date(ev.timestampUtc).toLocaleString()}
                  </span>
                </div>
              ))}</Paginated>}
            </div>
          </div>
        </div>
      )}

      {/* Upload Medical Document Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title={t("Upload Medical Document")}
        subtitle={t("Supported formats: PDF, JPG, PNG (max 10 MB). Stored privately in your patient vault.")}
        maxWidth="lg"
      >
        <form onSubmit={handleUploadSubmit} className="space-y-4">
          {uploadError && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {uploadError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Document Category *")}
              </label>
              <select
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value as MedicalDocumentCategory)}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
              >
                {ALL_MEDICAL_DOCUMENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Document Date *")}
              </label>
              <input
                type="date"
                required
                value={docDate}
                onChange={(e) => setDocDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Document Title *")}
              </label>
              <input
                type="text"
                required
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder={t("e.g., Fasting Blood Sugar Report — March 2026")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Select File (PDF, JPG, or PNG)")}
              </label>
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={handleFileChange}
                className="w-full text-xs text-[#3C5048] file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#ECF6F2] file:text-[#0F7655] hover:file:bg-[#DDF0E8]"
              />
                <FileReadProgress pct={readPct} fileName={readName} />
              {selectedFile ? (
                <p className="text-[11px] text-[#0F7655] mt-1 font-mono">
                  {t("Ready:")}{' '} {selectedFile.fileName} ({Math.round(selectedFile.fileSizeBytes / 1024)} {t("KB)")}
                </p>
              ) : (
                <p className="text-[11px] text-[#647870] mt-1">
                  {t("If no local file is attached, a valid demo PDF document will be generated for testing.")}
                </p>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Notes / Clinical Summary (Optional)")}
              </label>
              <textarea
                rows={2}
                value={docSummary}
                onChange={(e) => setDocSummary(e.target.value)}
                placeholder={t("Brief context for your future reference...")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {t("Save to Private Records")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Granular Category Review & Approval Modal */}
      <Modal
        open={Boolean(reviewingReq)}
        onClose={() => setReviewingReq(null)}
        title={t("Review Document Access Request")}
        subtitle={
          reviewingReq
            ? `${reviewingReq.doctorName} (${reviewingReq.departmentName}) · ${reviewingReq.branchName}`
            : ''
        }
        maxWidth="md"
      >
        {reviewingReq && (
          <div className="space-y-4 text-sm">
            <div className="p-3 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg text-xs">
              <span className="font-semibold text-[#3C5048] block mb-1">{t("Doctor’s Reason:")}</span>
              <span className="text-[#10211B]">{reviewingReq.reason}</span>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#3C5048]">
                {t("Select exact document categories you approve sharing:")}
              </p>
              {reviewingReq.requestedCategories.map((cat) => {
                const checked = selectedApprovedCats.includes(cat);
                const docCount = myDocuments.filter(
                  (d) => (d.normalizedCategory ?? normalizeMedicalCategory(d.category)) === cat
                ).length;
                return (
                  <label
                    key={cat}
                    className="flex items-center justify-between gap-3 p-2.5 border border-[#DCE5E0] rounded-lg cursor-pointer hover:bg-[#FAFDFB]"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedApprovedCats((prev) => [...prev, cat]);
                          } else {
                            setSelectedApprovedCats((prev) => prev.filter((c) => c !== cat));
                          }
                        }}
                        className="accent-[#0F7655]"
                      />
                      <span className="text-xs font-semibold text-[#10211B]">{cat}</span>
                    </div>
                    <span className="text-[11px] font-mono text-[#647870]">
                      {docCount} {t("file(s)")}
                    </span>
                  </label>
                );
              })}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Optional Rejection Note (if declining)")}
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={t("Reason for rejecting request...")}
                className="w-full px-3 py-2 text-xs border border-[#D4DFD9] rounded-lg"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E8EFEA]">
              <button
                type="button"
                onClick={() => {
                  rejectDocumentAccess(reviewingReq.id, rejectReason || 'Declined by patient');
                  setReviewingReq(null);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg"
              >
                {t("Reject Request")}
              </button>
              <button
                type="button"
                disabled={selectedApprovedCats.length === 0 || approving}
                onClick={() => handleApproveRequest(reviewingReq, selectedApprovedCats)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-50 rounded-lg"
              >
                {t("Approve Selected & Generate One-Time Code")}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Safe Document Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title ?? 'Document Preview'}
        subtitle={
          previewDoc
            ? `${previewDoc.normalizedCategory ?? normalizeMedicalCategory(previewDoc.category)} · ${previewDoc.date} · ${previewDoc.fileName ?? previewDoc.id}`
            : ''
        }
        maxWidth="xl"
      >
        {previewDoc && (
          <div className="space-y-4">
            <div className="text-xs text-[#546860] bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg p-3 flex flex-wrap justify-between gap-2">
              <span>
                <strong>{t("Uploaded By:")}</strong> {previewDoc.uploadedByName ?? previewDoc.issuedBy} (
                {previewDoc.uploadedByRole ?? 'hospital'})
              </span>
              <span className="font-mono">{t("Private Path:")}{' '} {previewDoc.storagePath ?? 'private-vault'}</span>
            </div>
            {(() => {
              const safePreviewUrl = sanitizeDisplayUrl(previewDoc.previewDataUrl, {
                allowDataImage: true,
                allowDataPdf: true,
              });
              if (safePreviewUrl && previewDoc.previewDataUrl?.startsWith('data:image/')) {
                return (
                  <img
                    src={safePreviewUrl}
                    alt={previewDoc.title}
                    className="max-h-[60vh] mx-auto rounded-lg border border-[#DCE5E0]"
                  />
                );
              }
              if (safePreviewUrl && previewDoc.previewDataUrl?.startsWith('data:application/pdf;base64,')) {
                return (
                  <iframe
                    src={safePreviewUrl}
                    title={previewDoc.title}
                    className="w-full h-[55vh] rounded-lg border border-[#DCE5E0] bg-white"
                  />
                );
              }
              return (
                <div className="p-6 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg text-sm text-[#10211B]">
                  {previewDoc.summary}
                </div>
              );
            })()}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => handleDownloadDocument(previewDoc)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                {t("Download Copy")}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
