import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  FileUp,
  Lock,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { HospitalDocumentType } from '../../types/mediflow';
import { Button, Card, StatusLabel } from '../shared/UIPrimitives';
import { uploadPrivateVerificationDocApi } from '../../services/apiClient';
import { t } from '../../i18n';

interface HospitalRegistrationPageProps {
  onBack: () => void;
}

const DOCUMENT_TYPE_OPTIONS: Array<{ value: HospitalDocumentType; label: string }> = [
  { value: 'HOSPITAL_REGISTRATION_CERTIFICATE', label: t("Hospital Registration Certificate") },
  { value: 'CLINICAL_ESTABLISHMENT_LICENCE', label: t("Clinical Establishment Licence") },
  { value: 'ACCREDITATION_CERTIFICATE', label: t("Accreditation Certificate (NABH / JCI / ISO)") },
  { value: 'PAN_LEGAL_ENTITY_DOCUMENT', label: t("PAN / Legal Entity Registration Document") },
  { value: 'GST_CERTIFICATE', label: t("GST / Tax Registration Certificate") },
  { value: 'REPRESENTATIVE_ID_PROOF', label: t("Authorized Representative Government ID") },
  { value: 'AUTHORIZATION_LETTER', label: t("Board Resolution / Authorization Letter") },
  { value: 'HOSPITAL_ADDRESS_PROOF', label: t("Hospital Official Address Proof") },
  { value: 'REGULATORY_LICENCE', label: t("Other Applicable Regulatory Licence") },
];

export const HospitalRegistrationPage: React.FC<HospitalRegistrationPageProps> = ({ onBack }) => {
  const {
    state,
    saveOrSubmitHospitalApplication,
    uploadHospitalVerificationDocument,
  } = useMediFlow();

  const [mode, setMode] = useState<'new' | 'status'>('new');
  const [activeApplicationId, setActiveApplicationId] = useState<string | undefined>(undefined);
  const [lookupQuery, setLookupQuery] = useState('');
  const [selectedDocType, setSelectedDocType] = useState<HospitalDocumentType>(
    'HOSPITAL_REGISTRATION_CERTIFICATE'
  );
  const [docExpiry, setDocExpiry] = useState('');
  const [uploading, setUploading] = useState(false);

  const [form, setForm] = useState({
    legalName: '',
    displayName: '',
    hospitalType: 'Multi-Specialty Tertiary Hospital',
    governmentRegNumber: '',
    registrationAuthority: '',
    address: '',
    state: '',
    district: '',
    pinCode: '',
    officialEmail: '',
    officialPhone: '',
    representativeName: '',
    representativeDesignation: 'Medical Director',
    representativeEmail: '',
    representativePhone: '',
    branchCount: 1,
  });

  const activeApplication = useMemo(
    () =>
      activeApplicationId
        ? state.hospitalApplications.find((a) => a.id === activeApplicationId) ?? null
        : null,
    [state.hospitalApplications, activeApplicationId]
  );

  const uploadedDocs = useMemo(
    () =>
      activeApplicationId
        ? state.hospitalDocuments.filter((d) => d.applicationId === activeApplicationId)
        : [],
    [state.hospitalDocuments, activeApplicationId]
  );

  const matchedStatusApps = useMemo(() => {
    const q = lookupQuery.trim().toLowerCase();
    if (!q) return state.hospitalApplications.slice(0, 5);
    return state.hospitalApplications.filter(
      (a) =>
        a.id.toLowerCase().includes(q) ||
        a.representativeEmail.toLowerCase().includes(q) ||
        a.officialEmail.toLowerCase().includes(q) ||
        a.governmentRegNumber.toLowerCase().includes(q) ||
        a.displayName.toLowerCase().includes(q)
    );
  }, [state.hospitalApplications, lookupQuery]);

  const handleSaveOrSubmit = (saveAsDraft: boolean) => {
    const res = saveOrSubmitHospitalApplication({
      ...form,
      applicationId: activeApplicationId,
      saveAsDraft,
    });
    if (res.ok && res.data?.application) {
      setActiveApplicationId(res.data.application.id);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let appId = activeApplicationId;
    if (!appId) {
      const draftRes = saveOrSubmitHospitalApplication({
        ...form,
        saveAsDraft: true,
      });
      if (!draftRes.ok || !draftRes.data?.application) return;
      appId = draftRes.data.application.id;
      setActiveApplicationId(appId);
    }

    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });

      // Upload via authenticated private storage API (magic-byte validated server-side)
      let storageKey: string | undefined;
      try {
        const resp = await uploadPrivateVerificationDocApi({
          applicationId: appId,
          fileName: file.name,
          mimeType: file.type,
          base64Data: dataUrl,
        });
        if (resp.ok && resp.data?.storageKey) {
          storageKey = resp.data.storageKey;
        }
      } catch {
        // local state fallback when unauthenticated applicant saves draft before sign-in
      }

      uploadHospitalVerificationDocument({
        applicationId: appId,
        documentType: selectedDocType,
        fileName: file.name,
        mimeType: file.type,
        fileSizeBytes: file.size,
        storageKey,
        privatePreviewDataUrl: dataUrl,
        expiryDate: docExpiry || undefined,
        actorEmail: form.representativeEmail || form.officialEmail,
      });
      e.target.value = '';
    } finally {
      setUploading(false);
    }
  };

  const loadForResubmission = (appId: string) => {
    const app = state.hospitalApplications.find((a) => a.id === appId);
    if (!app) return;
    setActiveApplicationId(app.id);
    setForm({
      legalName: app.legalName,
      displayName: app.displayName,
      hospitalType: app.hospitalType,
      governmentRegNumber: app.governmentRegNumber,
      registrationAuthority: app.registrationAuthority,
      address: app.address,
      state: app.state,
      district: app.district,
      pinCode: app.pinCode,
      officialEmail: app.officialEmail,
      officialPhone: app.officialPhone,
      representativeName: app.representativeName,
      representativeDesignation: app.representativeDesignation,
      representativeEmail: app.representativeEmail,
      representativePhone: app.representativePhone,
      branchCount: app.branchCount,
    });
    setMode('new');
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] py-8 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#2563EB]"
          >
            <ArrowLeft className="w-4 h-4" />
            {t("Back to Waitless Turn")}
          </button>
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-[#E2E8F0] rounded-xl">
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg ${
                mode === 'new' ? 'bg-[#2563EB] text-white' : 'text-[#475569]'
              }`}
            >
              {t("Register Hospital")}
            </button>
            <button
              type="button"
              onClick={() => setMode('status')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg ${
                mode === 'status' ? 'bg-[#2563EB] text-white' : 'text-[#475569]'
              }`}
            >
              {t("Track / Resubmit Application")}
            </button>
          </div>
        </div>

        <div className="mf-glass-banner rounded-2xl p-6">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-sky-100/90 text-[#1D6FE0] border border-sky-200/80 flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#1D6FE0]">
                {t("Waitless Turn Multi-Hospital SaaS Onboarding")}
              </p>
              <h1 className="text-2xl font-bold text-[#0F172A] mt-1">{t("Hospital Verification & Registration")}</h1>
              <p className="text-sm text-slate-600 mt-1">
                {t("Submit legal registration credentials and private compliance documents for Platform Super Admin verification. Operational modules unlock automatically upon approval and Waitless Turn ID issuance (MFH-YYYY-XXXXXX).")}
              </p>
            </div>
          </div>
        </div>

        {mode === 'status' ? (
          <Card className="space-y-4">
            <h2 className="text-base font-semibold text-[#0F172A]">
              {t("Check Application Status or Upload Requested Documents")}
            </h2>
            <div className="relative">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                placeholder={t("Search by application reference ID, hospital name, Govt Reg No, or email...")}
                className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>

            <div className="divide-y divide-[#E2E8F0]">
              {matchedStatusApps.map((app) => (
                <div key={app.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-[#0F172A]">{app.displayName}</span>
                      <span className="text-xs text-[#94A3B8]">·</span>
                      <StatusLabel status={app.status} />
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {t("Ref:")}{' '} <span className="font-mono">{app.id}</span> {t("· Govt Reg:")}{' '}
                      <span className="font-mono">{app.governmentRegNumber}</span>
                      {app.mediflowRegNumber && (
                        <>
                          {' '}{t("· Waitless Turn ID:")}{' '}
                          <span className="font-mono font-semibold text-[#2563EB]">
                            {app.mediflowRegNumber}
                          </span>
                        </>
                      )}
                    </p>
                    {app.additionalDocsRequestNote && (
                      <p className="text-xs text-[#B45309] mt-1.5 bg-[#FFFBEB] border border-[#FDE68A] px-3 py-1.5 rounded-lg">
                        {t("Action Requested:")}{' '} {app.additionalDocsRequestNote}
                      </p>
                    )}
                    {app.rejectionReason && (
                      <p className="text-xs text-[#B91C1C] mt-1.5 bg-[#FEF2F2] border border-[#FECACA] px-3 py-1.5 rounded-lg">
                        {t("Rejection Reason:")}{' '} {app.rejectionReason}
                      </p>
                    )}
                  </div>
                  {(app.status === 'DRAFT' || app.status === 'ADDITIONAL_DOCUMENTS_REQUIRED') && (
                    <Button size="sm" variant="secondary" onClick={() => loadForResubmission(app.id)}>
                      {t("Update & Resubmit")}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>
        ) : (
          <div className="space-y-6">
            {activeApplication && (
              <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#BBF7D0] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#14532D]">
                      {t("Application Reference:")}{' '} <span className="font-mono">{activeApplication.id}</span>
                    </p>
                    <p className="text-xs text-[#166534] mt-0.5">
                      {t("Status:")}{' '} <StatusLabel status={activeApplication.status} /> {t("· Operational modules remain locked until Platform Super Admin verification.")}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <Card className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">{t("1. Hospital Legal & Regulatory Identity")}</h2>
                <p className="text-xs text-[#64748B]">
                  {t("Government registration numbers are stored separately from your Waitless Turn Registration Number.")}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Legal Hospital Name *")}</label>
                  <input
                    value={form.legalName}
                    onChange={(e) => setForm({ ...form, legalName: e.target.value })}
                    placeholder={t("e.g. Pacific Horizon Healthcare Pvt Ltd")}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Public Display Name *")}</label>
                  <input
                    value={form.displayName}
                    onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                    placeholder={t("e.g. Pacific Horizon Medical Center")}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Hospital Type *")}</label>
                  <select
                    value={form.hospitalType}
                    onChange={(e) => setForm({ ...form, hospitalType: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
                  >
                    <option>{t("Multi-Specialty Tertiary Hospital")}</option>
                    <option>{t("Specialty Hospital (Cardiac / Ortho / Neuro)")}</option>
                    <option>{t("Maternity & Pediatric Hospital")}</option>
                    <option>{t("Outpatient Diagnostic & Polyclinic Center")}</option>
                    <option>{t("Teaching / Research Medical Institute")}</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Number of Branches")}</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={form.branchCount}
                    onChange={(e) => setForm({ ...form, branchCount: Number(e.target.value) || 1 })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Government Registration Number *")}</label>
                  <input
                    value={form.governmentRegNumber}
                    onChange={(e) => setForm({ ...form, governmentRegNumber: e.target.value })}
                    placeholder={t("e.g. CEA-2026-84102")}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Registration Authority *")}</label>
                  <input
                    value={form.registrationAuthority}
                    onChange={(e) => setForm({ ...form, registrationAuthority: e.target.value })}
                    placeholder={t("e.g. State Department of Health / CEA")}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                  />
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-5">
                <h2 className="text-base font-semibold text-[#0F172A] mb-3">{t("2. Location & Official Contact")}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Full Street Address *")}</label>
                    <input
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("State *")}</label>
                    <input
                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("District *")}</label>
                    <input
                      value={form.district}
                      onChange={(e) => setForm({ ...form, district: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("PIN / Postal Code *")}</label>
                    <input
                      value={form.pinCode}
                      onChange={(e) => setForm({ ...form, pinCode: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Official Phone *")}</label>
                    <input
                      value={form.officialPhone}
                      onChange={(e) => setForm({ ...form, officialPhone: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Official Hospital Email *")}</label>
                    <input
                      type="email"
                      value={form.officialEmail}
                      onChange={(e) => setForm({ ...form, officialEmail: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] pt-5">
                <h2 className="text-base font-semibold text-[#0F172A] mb-3">{t("3. Authorized Representative")}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Full Name *")}</label>
                    <input
                      value={form.representativeName}
                      onChange={(e) => setForm({ ...form, representativeName: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Designation *")}</label>
                    <input
                      value={form.representativeDesignation}
                      onChange={(e) => setForm({ ...form, representativeDesignation: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Representative Email *")}</label>
                    <input
                      type="email"
                      value={form.representativeEmail}
                      onChange={(e) => setForm({ ...form, representativeEmail: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Representative Phone *")}</label>
                    <input
                      value={form.representativePhone}
                      onChange={(e) => setForm({ ...form, representativePhone: e.target.value })}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Private Supporting Documents */}
              <div className="border-t border-[#E2E8F0] pt-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#0F172A]">
                      {t("4. Private Supporting Verification Documents")}
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      {t("Accepted formats: PDF, JPG, PNG (max 10 MB). Stored privately for Platform Super Admin review only.")}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB]">
                    <Lock className="w-3.5 h-3.5" />
                    {t("Private Storage")}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Document Category")}</label>
                    <select
                      value={selectedDocType}
                      onChange={(e) => setSelectedDocType(e.target.value as HospitalDocumentType)}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
                    >
                      {DOCUMENT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Expiry Date (Optional)")}</label>
                    <input
                      type="date"
                      value={docExpiry}
                      onChange={(e) => setDocExpiry(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
                    />
                  </div>
                </div>

                <label className="flex items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-[#CBD5E1] hover:border-[#2563EB] hover:bg-[#EFF6FF]/40 transition-colors cursor-pointer text-sm font-medium text-[#334155]">
                  <Upload className="w-4 h-4 text-[#2563EB]" />
                  {uploading ? 'Encrypting & uploading document...' : 'Select PDF, JPG, or PNG document to upload'}
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={handleFileUpload}
                    disabled={uploading}
                    className="hidden"
                  />
                </label>

                {uploadedDocs.length > 0 && (
                  <div className="space-y-2">
                    {uploadedDocs.map((doc) => (
                      <div
                        key={doc.id}
                        className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileUp className="w-4 h-4 text-[#2563EB] shrink-0" />
                          <div className="min-w-0">
                            <p className="font-semibold text-[#0F172A] truncate">{doc.fileName}</p>
                            <p className="text-[#64748B]">
                              {doc.documentType.replace(/_/g, ' ')} · v{doc.versionNumber}
                            </p>
                          </div>
                        </div>
                        <StatusLabel status={doc.verificationStatus} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-[#E2E8F0] pt-5 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#64748B] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
                  {t("Only Waitless Turn Platform Super Admin can approve applications.")}
                </p>
                <div className="flex items-center gap-2.5">
                  <Button variant="outline" onClick={() => handleSaveOrSubmit(true)}>
                    {t("Save Draft")}
                  </Button>
                  <Button variant="primary" size="lg" onClick={() => handleSaveOrSubmit(false)}>
                    {activeApplication?.status === 'ADDITIONAL_DOCUMENTS_REQUIRED'
                      ? 'Resubmit Application'
                      : 'Submit for Verification'}
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
};
