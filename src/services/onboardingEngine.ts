import {
  AuthSession,
  Hospital,
  HospitalAdminInvitation,
  HospitalApplication,
  HospitalApplicationStatus,
  HospitalApprovalHistoryEntry,
  HospitalBranch,
  HospitalDocumentType,
  HospitalDocumentVerificationStatus,
  HospitalPromotion,
  HospitalVerificationDocument,
  MediFlowState,
  PlatformAuditLog,
  PromotionCategory,
  PatientTab,
} from '../types/mediflow';
import {
  checkActionPermission,
  checkHospitalOperationalAccess,
  isPlatformSuperAdmin,
  PLATFORM_SUPER_ADMIN_EMAIL,
} from './rbacPolicy';

export interface OnboardingEngineResult<T = undefined> {
  ok: boolean;
  message: string;
  nextState: MediFlowState;
  data?: T;
}

const ALLOWED_HOSPITAL_DOC_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);
const MAX_HOSPITAL_DOC_BYTES = 10 * 1024 * 1024; // 10 MB

function makeUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // RFC4122-compatible fallback for older runtimes
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function makeShortId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeSecureToken(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

function appendAudit(
  logs: PlatformAuditLog[],
  entry: Omit<PlatformAuditLog, 'id' | 'createdAt'>,
  nowISO: string
): PlatformAuditLog[] {
  const created: PlatformAuditLog = {
    ...entry,
    id: makeShortId('aud'),
    createdAt: nowISO,
  };
  return [created, ...logs].slice(0, 300);
}

function appendHistory(
  history: HospitalApprovalHistoryEntry[],
  entry: Omit<HospitalApprovalHistoryEntry, 'id' | 'createdAt'>,
  nowISO: string
): HospitalApprovalHistoryEntry[] {
  const created: HospitalApprovalHistoryEntry = {
    ...entry,
    id: makeShortId('hist'),
    createdAt: nowISO,
  };
  return [created, ...history].slice(0, 300);
}

// Monotonic module-level lock counter so even rapid concurrent approvals in the same tick produce unique MFH IDs
let monotonicSequenceFloor = 100;

export interface BackendIssuedHospitalIds {
  hospitalUuid: string;
  mediflowRegNumber: string;
  branchUuid: string;
  branchCode: string;
  nextSequence: number;
}

/**
 * Generates collision-free hospital UUID, MediFlow registration number (MFH-YYYY-XXXXXX),
 * and primary branch UUID + human-readable branch code.
 * Accepts backend-issued identifiers from `/api/platform/hospitals/generate-id` when available,
 * and enforces strict uniqueness against all existing hospitals and applications.
 */
export function generateHospitalIdentifiers(
  state: MediFlowState,
  backendIssued?: Partial<BackendIssuedHospitalIds>,
  nowMs: number = Date.now()
): BackendIssuedHospitalIds {
  const year = new Date(nowMs).getUTCFullYear();
  const existingRegNumbers = new Set<string>();
  const existingUuids = new Set<string>();

  for (const h of state.hospitals) {
    existingUuids.add(h.id);
    if (h.mediflowRegNumber) existingRegNumbers.add(h.mediflowRegNumber);
  }
  for (const app of state.hospitalApplications) {
    if (app.hospitalId) existingUuids.add(app.hospitalId);
    if (app.mediflowRegNumber) existingRegNumbers.add(app.mediflowRegNumber);
  }

  let seq = Math.max(state.mediflowIdSequence || 100, monotonicSequenceFloor) + 1;
  let candidateReg =
    backendIssued?.mediflowRegNumber &&
    /^MFH-\d{4}-\d{6}$/.test(backendIssued.mediflowRegNumber) &&
    !existingRegNumbers.has(backendIssued.mediflowRegNumber)
      ? backendIssued.mediflowRegNumber
      : '';

  while (!candidateReg || existingRegNumbers.has(candidateReg)) {
    candidateReg = `MFH-${year}-${String(seq).padStart(6, '0')}`;
    if (existingRegNumbers.has(candidateReg)) {
      seq += 1;
    }
  }
  monotonicSequenceFloor = Math.max(monotonicSequenceFloor, seq);

  let hospitalUuid =
    backendIssued?.hospitalUuid && !existingUuids.has(backendIssued.hospitalUuid)
      ? backendIssued.hospitalUuid
      : makeUuid();
  while (existingUuids.has(hospitalUuid)) {
    hospitalUuid = makeUuid();
  }

  const branchUuid = backendIssued?.branchUuid || makeUuid();
  const branchCode =
    backendIssued?.branchCode ||
    `BR-${candidateReg.slice(-4)}-01`;

  return {
    hospitalUuid,
    mediflowRegNumber: candidateReg,
    branchUuid,
    branchCode,
    nextSequence: Math.max(seq, backendIssued?.nextSequence || seq),
  };
}

export interface HospitalApplicationInput {
  applicationId?: string;
  legalName: string;
  displayName: string;
  hospitalType: string;
  governmentRegNumber: string;
  registrationAuthority: string;
  address: string;
  state: string;
  district: string;
  pinCode: string;
  officialEmail: string;
  officialPhone: string;
  representativeName: string;
  representativeDesignation: string;
  representativeEmail: string;
  representativePhone: string;
  branchCount: number;
  saveAsDraft?: boolean;
}

export function engineSaveOrSubmitHospitalApplication(
  state: MediFlowState,
  input: HospitalApplicationInput,
  nowMs: number = Date.now()
): OnboardingEngineResult<{ application: HospitalApplication }> {
  const nowISO = new Date(nowMs).toISOString();

  if (!input.legalName.trim() || !input.displayName.trim()) {
    return { ok: false, message: 'Legal hospital name and display name are required.', nextState: state };
  }
  if (!input.governmentRegNumber.trim() || !input.registrationAuthority.trim()) {
    return {
      ok: false,
      message: 'Government registration number and registration authority are required.',
      nextState: state,
    };
  }
  if (!input.officialEmail.trim() || !input.representativeEmail.trim()) {
    return {
      ok: false,
      message: 'Official hospital email and authorized representative email are required.',
      nextState: state,
    };
  }

  const existing = input.applicationId
    ? state.hospitalApplications.find((a) => a.id === input.applicationId)
    : undefined;

  const targetStatus: HospitalApplicationStatus = input.saveAsDraft
    ? 'DRAFT'
    : existing?.status === 'ADDITIONAL_DOCUMENTS_REQUIRED'
      ? 'RESUBMITTED'
      : 'SUBMITTED';

  const appId = existing?.id ?? makeShortId('app');

  const nextApp: HospitalApplication = {
    id: appId,
    hospitalId: existing?.hospitalId,
    mediflowRegNumber: existing?.mediflowRegNumber,
    legalName: input.legalName.trim(),
    displayName: input.displayName.trim(),
    hospitalType: input.hospitalType.trim() || 'Multi-Specialty Hospital',
    governmentRegNumber: input.governmentRegNumber.trim(),
    registrationAuthority: input.registrationAuthority.trim(),
    address: input.address.trim(),
    state: input.state.trim(),
    district: input.district.trim(),
    pinCode: input.pinCode.trim(),
    officialEmail: input.officialEmail.trim().toLowerCase(),
    officialPhone: input.officialPhone.trim(),
    representativeName: input.representativeName.trim(),
    representativeDesignation: input.representativeDesignation.trim() || 'Authorized Representative',
    representativeEmail: input.representativeEmail.trim().toLowerCase(),
    representativePhone: input.representativePhone.trim(),
    branchCount: Math.max(1, Math.min(50, Number(input.branchCount) || 1)),
    status: targetStatus,
    reviewerNotes: existing?.reviewerNotes,
    rejectionReason: existing?.rejectionReason,
    additionalDocsRequestNote: targetStatus === 'RESUBMITTED' ? undefined : existing?.additionalDocsRequestNote,
    checklist: existing?.checklist ?? {
      legalEntityVerified: false,
      registrationNumberVerified: false,
      addressVerified: false,
      representativeAuthorized: false,
      licencesValid: false,
    },
    createdAt: existing?.createdAt ?? nowISO,
    submittedAt: input.saveAsDraft ? existing?.submittedAt : nowISO,
    reviewedAt: existing?.reviewedAt,
    reviewedByEmail: existing?.reviewedByEmail,
    updatedAt: nowISO,
  };

  const nextApps = existing
    ? state.hospitalApplications.map((a) => (a.id === existing.id ? nextApp : a))
    : [nextApp, ...state.hospitalApplications];

  const nextHistory = appendHistory(
    state.hospitalApprovalHistory,
    {
      applicationId: appId,
      fromStatus: existing?.status ?? null,
      toStatus: targetStatus,
      actorEmail: nextApp.representativeEmail,
      actorRole: 'admin',
      notes: input.saveAsDraft
        ? 'Application saved as draft by hospital representative.'
        : targetStatus === 'RESUBMITTED'
          ? 'Hospital representative resubmitted application with requested additional documents.'
          : 'Hospital registration application submitted for Platform Super Admin verification.',
    },
    nowISO
  );

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: nextApp.representativeEmail,
      actorRole: 'anonymous',
      action: input.saveAsDraft
        ? 'HOSPITAL_APPLICATION_DRAFT_SAVED'
        : targetStatus === 'RESUBMITTED'
          ? 'HOSPITAL_APPLICATION_RESUBMITTED'
          : 'HOSPITAL_APPLICATION_SUBMITTED',
      targetType: 'application',
      targetId: appId,
      summary: `${nextApp.displayName} (${nextApp.governmentRegNumber}) — status ${targetStatus}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: input.saveAsDraft
      ? `Draft saved for ${nextApp.displayName} (Ref: ${appId}).`
      : targetStatus === 'RESUBMITTED'
        ? `Application resubmitted for ${nextApp.displayName}. Pending Super Admin review.`
        : `Application submitted for ${nextApp.displayName}. Ref: ${appId}. Operational modules remain locked until Platform Super Admin approval.`,
    nextState: {
      ...state,
      hospitalApplications: nextApps,
      hospitalApprovalHistory: nextHistory,
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { application: nextApp },
  };
}

export function engineUploadHospitalDocument(
  state: MediFlowState,
  input: {
    applicationId: string;
    documentType: HospitalDocumentType;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    storageKey?: string;
    privatePreviewDataUrl?: string;
    expiryDate?: string;
    replacesDocumentId?: string;
    actorEmail?: string;
  },
  nowMs: number = Date.now()
): OnboardingEngineResult<{ document: HospitalVerificationDocument }> {
  const nowISO = new Date(nowMs).toISOString();
  const app = state.hospitalApplications.find((a) => a.id === input.applicationId);
  if (!app) {
    return { ok: false, message: 'Hospital application not found.', nextState: state };
  }

  if (!ALLOWED_HOSPITAL_DOC_MIME.has(input.mimeType)) {
    return {
      ok: false,
      message: 'Unsupported file type. Only PDF, JPG, and PNG official documents are accepted.',
      nextState: state,
    };
  }
  if (input.fileSizeBytes <= 0 || input.fileSizeBytes > MAX_HOSPITAL_DOC_BYTES) {
    return {
      ok: false,
      message: 'Document exceeds the 10 MB security limit or is empty.',
      nextState: state,
    };
  }

  const docId = makeShortId('hdoc');
  const existingVersions = state.hospitalDocuments.filter(
    (d) => d.applicationId === app.id && d.documentType === input.documentType
  );
  const versionNumber = existingVersions.length + 1;
  const safeExt =
    input.mimeType === 'application/pdf' ? 'pdf' : input.mimeType === 'image/png' ? 'png' : 'jpg';
  const storageKey =
    input.storageKey ||
    `private-hospital-docs/${app.id}/${input.documentType.toLowerCase()}/v${versionNumber}-${docId}.${safeExt}`;

  const newDoc: HospitalVerificationDocument = {
    id: docId,
    applicationId: app.id,
    hospitalId: app.hospitalId,
    documentType: input.documentType,
    fileName: input.fileName.trim(),
    mimeType: input.mimeType,
    fileSizeBytes: input.fileSizeBytes,
    storageBucket: 'private-hospital-verification-docs',
    storageKey,
    privatePreviewDataUrl: input.privatePreviewDataUrl,
    uploadedAt: nowISO,
    expiryDate: input.expiryDate,
    verificationStatus: 'PENDING_VERIFICATION',
    versionNumber,
  };

  const updatedDocs = state.hospitalDocuments.map((d) =>
    input.replacesDocumentId && d.id === input.replacesDocumentId
      ? { ...d, verificationStatus: 'REPLACED' as const, replacedByDocumentId: docId }
      : d
  );

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: input.actorEmail || app.representativeEmail,
      actorRole: 'anonymous',
      action: 'HOSPITAL_DOCUMENT_UPLOADED',
      targetType: 'document',
      targetId: docId,
      hospitalId: app.hospitalId,
      summary: `Uploaded ${input.documentType} (${input.fileName}, v${versionNumber}) to private storage for ${app.displayName}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Uploaded ${input.fileName} securely to private verification storage.`,
    nextState: {
      ...state,
      hospitalDocuments: [newDoc, ...updatedDocs],
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { document: newDoc },
  };
}

/**
 * Strict authorization gate for viewing or downloading private hospital verification documents.
 * ONLY the Platform Super Admin (or the submitting representative via verified application email) may preview.
 */
export function engineAuthorizeHospitalDocumentAccess(
  state: MediFlowState,
  session: AuthSession | null,
  documentId: string,
  applicantVerificationEmail?: string
): { allowed: boolean; reason?: string; document?: HospitalVerificationDocument } {
  const doc = state.hospitalDocuments.find((d) => d.id === documentId);
  if (!doc) {
    return { allowed: false, reason: 'Verification document not found.' };
  }

  if (isPlatformSuperAdmin(session)) {
    return { allowed: true, document: doc };
  }

  // Applicant may preview documents they uploaded to their own application while drafting/resubmitting
  if (applicantVerificationEmail) {
    const app = state.hospitalApplications.find((a) => a.id === doc.applicationId);
    if (
      app &&
      app.representativeEmail.toLowerCase() === applicantVerificationEmail.trim().toLowerCase()
    ) {
      return { allowed: true, document: doc };
    }
  }

  return {
    allowed: false,
    reason: 'Access denied: hospital verification documents are stored privately and restricted exclusively to the Platform Super Admin.',
  };
}

export function engineUpdateApplicationReview(
  state: MediFlowState,
  session: AuthSession | null,
  applicationId: string,
  updates: {
    status?: 'PENDING_REVIEW';
    reviewerNotes?: string;
    checklist?: Partial<HospitalApplication['checklist']>;
  },
  nowMs: number = Date.now()
): OnboardingEngineResult<{ application: HospitalApplication }> {
  const perm = checkActionPermission(session, 'approve_hospital_application');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  const app = state.hospitalApplications.find((a) => a.id === applicationId);
  if (!app) return { ok: false, message: 'Application not found.', nextState: state };

  const nowISO = new Date(nowMs).toISOString();
  const nextStatus = updates.status ?? (app.status === 'SUBMITTED' || app.status === 'RESUBMITTED' ? 'PENDING_REVIEW' : app.status);
  const updated: HospitalApplication = {
    ...app,
    status: nextStatus,
    reviewerNotes: updates.reviewerNotes !== undefined ? updates.reviewerNotes : app.reviewerNotes,
    checklist: updates.checklist ? { ...app.checklist, ...updates.checklist } : app.checklist,
    reviewedAt: nowISO,
    reviewedByEmail: session!.email,
    updatedAt: nowISO,
  };

  const nextHistory =
    nextStatus !== app.status
      ? appendHistory(
          state.hospitalApprovalHistory,
          {
            applicationId: app.id,
            hospitalId: app.hospitalId,
            fromStatus: app.status,
            toStatus: nextStatus,
            actorEmail: session!.email,
            actorRole: 'super-admin',
            notes: updates.reviewerNotes || 'Moved to active Super Admin verification review.',
          },
          nowISO
        )
      : state.hospitalApprovalHistory;

  return {
    ok: true,
    message: `Updated review details for ${app.displayName}.`,
    nextState: {
      ...state,
      hospitalApplications: state.hospitalApplications.map((a) => (a.id === app.id ? updated : a)),
      hospitalApprovalHistory: nextHistory,
      lastUpdated: nowISO,
    },
    data: { application: updated },
  };
}

export function engineVerifyHospitalDocument(
  state: MediFlowState,
  session: AuthSession | null,
  documentId: string,
  status: HospitalDocumentVerificationStatus,
  reviewerNotes?: string,
  nowMs: number = Date.now()
): OnboardingEngineResult<{ document: HospitalVerificationDocument }> {
  const perm = checkActionPermission(session, 'view_hospital_documents');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  const doc = state.hospitalDocuments.find((d) => d.id === documentId);
  if (!doc) return { ok: false, message: 'Document not found.', nextState: state };

  const nowISO = new Date(nowMs).toISOString();
  const updated: HospitalVerificationDocument = {
    ...doc,
    verificationStatus: status,
    reviewerNotes: reviewerNotes?.trim() || doc.reviewerNotes,
    verifiedAt: nowISO,
    verifiedByEmail: session!.email,
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: `HOSPITAL_DOCUMENT_${status}`,
      targetType: 'document',
      targetId: doc.id,
      hospitalId: doc.hospitalId,
      summary: `Marked ${doc.fileName} (${doc.documentType}) as ${status}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Document ${doc.fileName} marked ${status.replace(/_/g, ' ')}.`,
    nextState: {
      ...state,
      hospitalDocuments: state.hospitalDocuments.map((d) => (d.id === doc.id ? updated : d)),
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { document: updated },
  };
}

export function engineRequestAdditionalDocuments(
  state: MediFlowState,
  session: AuthSession | null,
  applicationId: string,
  note: string,
  nowMs: number = Date.now()
): OnboardingEngineResult<{ application: HospitalApplication }> {
  const perm = checkActionPermission(session, 'request_hospital_documents');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  if (!note.trim()) {
    return { ok: false, message: 'Specify which additional documents or clarifications are required.', nextState: state };
  }
  const app = state.hospitalApplications.find((a) => a.id === applicationId);
  if (!app) return { ok: false, message: 'Application not found.', nextState: state };

  const nowISO = new Date(nowMs).toISOString();
  const updated: HospitalApplication = {
    ...app,
    status: 'ADDITIONAL_DOCUMENTS_REQUIRED',
    additionalDocsRequestNote: note.trim(),
    reviewedAt: nowISO,
    reviewedByEmail: session!.email,
    updatedAt: nowISO,
  };

  const nextHistory = appendHistory(
    state.hospitalApprovalHistory,
    {
      applicationId: app.id,
      hospitalId: app.hospitalId,
      fromStatus: app.status,
      toStatus: 'ADDITIONAL_DOCUMENTS_REQUIRED',
      actorEmail: session!.email,
      actorRole: 'super-admin',
      notes: note.trim(),
    },
    nowISO
  );

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: 'HOSPITAL_ADDITIONAL_DOCUMENTS_REQUESTED',
      targetType: 'application',
      targetId: app.id,
      summary: `Requested additional documents from ${app.displayName}: ${note.trim()}`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Additional documents requested from ${app.displayName}.`,
    nextState: {
      ...state,
      hospitalApplications: state.hospitalApplications.map((a) => (a.id === app.id ? updated : a)),
      hospitalApprovalHistory: nextHistory,
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { application: updated },
  };
}

/**
 * Only the Platform Super Admin can approve a hospital application.
 * Generates internal UUID + unique MediFlow registration number (MFH-YYYY-XXXXXX)
 * and primary branch UUID + branch code, creating an operationally ready hospital record.
 */
export function engineApproveHospitalApplication(
  state: MediFlowState,
  session: AuthSession | null,
  applicationId: string,
  opts?: { reviewerNotes?: string; backendIssuedIds?: Partial<BackendIssuedHospitalIds>; nowMs?: number }
): OnboardingEngineResult<{ hospital: Hospital; application: HospitalApplication }> {
  const perm = checkActionPermission(session, 'approve_hospital_application');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }

  const app = state.hospitalApplications.find((a) => a.id === applicationId);
  if (!app) return { ok: false, message: 'Hospital application not found.', nextState: state };
  if (app.status === 'APPROVED') {
    return { ok: false, message: `${app.displayName} is already approved (${app.mediflowRegNumber}).`, nextState: state };
  }

  const nowMs = opts?.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();
  const ids = generateHospitalIdentifiers(state, opts?.backendIssuedIds, nowMs);

  const primaryBranch: HospitalBranch = {
    id: ids.branchUuid,
    hospitalId: ids.hospitalUuid,
    name: `${app.displayName} — Main Campus`,
    code: ids.branchCode,
    address: app.address,
    city: app.district || app.state,
    phone: app.officialPhone,
    opdHours: '08:00 AM – 08:00 PM',
    emergencyHours: '24/7 Emergency Services',
    floors: ['Ground Floor', 'Floor 1', 'Floor 2'],
    entrances: ['Main Entrance'],
    exits: ['Main Exit'],
    parkingInfo: 'On-campus patient parking',
    buildings: ['Main Block'],
    active: true,
  };

  const newHospital: Hospital = {
    id: ids.hospitalUuid,
    mediflowRegNumber: ids.mediflowRegNumber,
    legalName: app.legalName,
    name: app.displayName,
    hospitalType: app.hospitalType,
    governmentRegNumber: app.governmentRegNumber,
    registrationAuthority: app.registrationAuthority,
    tagline: `${app.hospitalType} · Verified Waitless Turn Partner`,
    address: app.address,
    city: app.district || app.state,
    state: app.state,
    district: app.district,
    pinCode: app.pinCode,
    phone: app.officialPhone,
    email: app.officialEmail,
    website: '',
    opdHours: '08:00 AM – 08:00 PM',
    emergencyHours: '24/7 Emergency Care',
    bedCount: 120,
    accreditation: app.registrationAuthority,
    imageUrl: '/src/assets/images/promo_preventive_wellness_1796199940935.jpg',
    facilities: ['Outpatient Care', 'Diagnostics', 'Pharmacy'],
    branches: [primaryBranch],
    onboardingStatus: 'APPROVED',
    operationalActive: true,
    approvedAt: nowISO,
    approvedByEmail: session!.email,
  };

  const updatedApp: HospitalApplication = {
    ...app,
    hospitalId: ids.hospitalUuid,
    mediflowRegNumber: ids.mediflowRegNumber,
    status: 'APPROVED',
    reviewerNotes: opts?.reviewerNotes?.trim() || app.reviewerNotes || 'Verified & approved by Platform Super Admin.',
    rejectionReason: undefined,
    reviewedAt: nowISO,
    reviewedByEmail: session!.email,
    updatedAt: nowISO,
  };

  const nextDocs = state.hospitalDocuments.map((d) =>
    d.applicationId === app.id ? { ...d, hospitalId: ids.hospitalUuid } : d
  );

  const nextHistory = appendHistory(
    state.hospitalApprovalHistory,
    {
      applicationId: app.id,
      hospitalId: ids.hospitalUuid,
      fromStatus: app.status,
      toStatus: 'APPROVED',
      actorEmail: session!.email,
      actorRole: 'super-admin',
      notes: `Approved with Waitless Turn ID ${ids.mediflowRegNumber}. ${opts?.reviewerNotes?.trim() || ''}`.trim(),
    },
    nowISO
  );

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: 'HOSPITAL_APPLICATION_APPROVED',
      targetType: 'hospital',
      targetId: ids.hospitalUuid,
      hospitalId: ids.hospitalUuid,
      summary: `Approved ${app.displayName} (Govt Reg: ${app.governmentRegNumber}) -> Issued Waitless Turn ID ${ids.mediflowRegNumber} & Branch ${ids.branchCode}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Approved ${app.displayName}. Waitless Turn ID ${ids.mediflowRegNumber} issued.`,
    nextState: {
      ...state,
      hospitals: [...state.hospitals, newHospital],
      hospitalApplications: state.hospitalApplications.map((a) => (a.id === app.id ? updatedApp : a)),
      hospitalDocuments: nextDocs,
      hospitalApprovalHistory: nextHistory,
      platformAuditLogs: nextAudit,
      mediflowIdSequence: ids.nextSequence,
      lastUpdated: nowISO,
    },
    data: { hospital: newHospital, application: updatedApp },
  };
}

export function engineRejectHospitalApplication(
  state: MediFlowState,
  session: AuthSession | null,
  applicationId: string,
  rejectionReason: string,
  nowMs: number = Date.now()
): OnboardingEngineResult<{ application: HospitalApplication }> {
  const perm = checkActionPermission(session, 'reject_hospital_application');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  if (!rejectionReason.trim()) {
    return { ok: false, message: 'A clear rejection reason is required.', nextState: state };
  }

  const app = state.hospitalApplications.find((a) => a.id === applicationId);
  if (!app) return { ok: false, message: 'Hospital application not found.', nextState: state };

  const nowISO = new Date(nowMs).toISOString();
  const updatedApp: HospitalApplication = {
    ...app,
    status: 'REJECTED',
    rejectionReason: rejectionReason.trim(),
    reviewedAt: nowISO,
    reviewedByEmail: session!.email,
    updatedAt: nowISO,
  };

  const nextHistory = appendHistory(
    state.hospitalApprovalHistory,
    {
      applicationId: app.id,
      hospitalId: app.hospitalId,
      fromStatus: app.status,
      toStatus: 'REJECTED',
      actorEmail: session!.email,
      actorRole: 'super-admin',
      notes: rejectionReason.trim(),
    },
    nowISO
  );

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: 'HOSPITAL_APPLICATION_REJECTED',
      targetType: 'application',
      targetId: app.id,
      summary: `Rejected ${app.displayName}: ${rejectionReason.trim()}`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Rejected application for ${app.displayName}.`,
    nextState: {
      ...state,
      hospitalApplications: state.hospitalApplications.map((a) => (a.id === app.id ? updatedApp : a)),
      hospitalApprovalHistory: nextHistory,
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { application: updatedApp },
  };
}

export function engineCreateHospitalDirect(
  state: MediFlowState,
  session: AuthSession | null,
  input: {
    legalName: string;
    displayName: string;
    hospitalType: string;
    governmentRegNumber: string;
    registrationAuthority: string;
    address: string;
    state: string;
    district: string;
    pinCode: string;
    officialEmail: string;
    officialPhone: string;
    bedCount?: number;
  },
  opts?: { backendIssuedIds?: Partial<BackendIssuedHospitalIds>; nowMs?: number }
): OnboardingEngineResult<{ hospital: Hospital }> {
  const perm = checkActionPermission(session, 'create_hospital_direct');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  if (!input.legalName.trim() || !input.displayName.trim() || !input.governmentRegNumber.trim()) {
    return { ok: false, message: 'Legal name, display name, and government registration number are required.', nextState: state };
  }

  const nowMs = opts?.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();
  const ids = generateHospitalIdentifiers(state, opts?.backendIssuedIds, nowMs);

  const branch: HospitalBranch = {
    id: ids.branchUuid,
    hospitalId: ids.hospitalUuid,
    name: `${input.displayName.trim()} — Main Campus`,
    code: ids.branchCode,
    address: input.address.trim(),
    city: input.district.trim() || input.state.trim(),
    phone: input.officialPhone.trim(),
    opdHours: '08:00 AM – 08:00 PM',
    emergencyHours: '24/7 Emergency',
    floors: ['Ground Floor', 'Floor 1', 'Floor 2'],
    entrances: ['Main Entrance'],
    exits: ['Main Exit'],
    parkingInfo: 'On-campus parking',
    buildings: ['Main Building'],
    active: true,
  };

  const hospital: Hospital = {
    id: ids.hospitalUuid,
    mediflowRegNumber: ids.mediflowRegNumber,
    legalName: input.legalName.trim(),
    name: input.displayName.trim(),
    hospitalType: input.hospitalType.trim() || 'Multi-Specialty Hospital',
    governmentRegNumber: input.governmentRegNumber.trim(),
    registrationAuthority: input.registrationAuthority.trim() || 'State Health Authority',
    tagline: `${input.hospitalType.trim() || 'Multi-Specialty'} · Direct Platform Provision`,
    address: input.address.trim(),
    city: input.district.trim() || input.state.trim(),
    state: input.state.trim(),
    district: input.district.trim(),
    pinCode: input.pinCode.trim(),
    phone: input.officialPhone.trim(),
    email: input.officialEmail.trim().toLowerCase(),
    website: '',
    opdHours: '08:00 AM – 08:00 PM',
    emergencyHours: '24/7 Emergency',
    bedCount: Math.max(10, Number(input.bedCount) || 100),
    accreditation: input.registrationAuthority.trim() || 'Verified',
    imageUrl: '/src/assets/images/promo_cardiac_screening_1796199939243.jpg',
    facilities: ['Outpatient Care', 'Diagnostics', 'Pharmacy'],
    branches: [branch],
    onboardingStatus: 'APPROVED',
    operationalActive: true,
    approvedAt: nowISO,
    approvedByEmail: session!.email,
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: 'HOSPITAL_CREATED_DIRECT',
      targetType: 'hospital',
      targetId: hospital.id,
      hospitalId: hospital.id,
      summary: `Directly provisioned ${hospital.name} with Waitless Turn ID ${ids.mediflowRegNumber} and branch ${ids.branchCode}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Hospital ${hospital.name} created (${ids.mediflowRegNumber}).`,
    nextState: {
      ...state,
      hospitals: [...state.hospitals, hospital],
      platformAuditLogs: nextAudit,
      mediflowIdSequence: ids.nextSequence,
      lastUpdated: nowISO,
    },
    data: { hospital },
  };
}

export function engineSetHospitalOperationalStatus(
  state: MediFlowState,
  session: AuthSession | null,
  hospitalId: string,
  action: 'ACTIVATE' | 'SUSPEND' | 'DEACTIVATE',
  reason: string,
  nowMs: number = Date.now()
): OnboardingEngineResult<{ hospital: Hospital }> {
  const perm = checkActionPermission(session, 'manage_hospital_status');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  const hospital = state.hospitals.find((h) => h.id === hospitalId);
  if (!hospital) return { ok: false, message: 'Hospital not found.', nextState: state };

  const nowISO = new Date(nowMs).toISOString();
  const updated: Hospital = {
    ...hospital,
    onboardingStatus: action === 'ACTIVATE' ? 'APPROVED' : 'SUSPENDED',
    operationalActive: action === 'ACTIVATE',
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: `HOSPITAL_${action}`,
      targetType: 'hospital',
      targetId: hospital.id,
      hospitalId: hospital.id,
      summary: `${action} applied to ${hospital.name} (${hospital.mediflowRegNumber ?? hospital.id}): ${reason || 'Administrative decision'}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `${hospital.name} is now ${action === 'ACTIVATE' ? 'active' : 'suspended/deactivated'}.`,
    nextState: {
      ...state,
      hospitals: state.hospitals.map((h) => (h.id === hospital.id ? updated : h)),
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { hospital: updated },
  };
}

/**
 * Super Admin assigns the first (or replacement) Hospital Admin for an APPROVED hospital.
 * Generates a secure invitation requiring verified email + MFA enrollment.
 */
export function engineAssignHospitalAdmin(
  state: MediFlowState,
  session: AuthSession | null,
  input: {
    hospitalId: string;
    inviteeName: string;
    email: string;
  },
  nowMs: number = Date.now()
): OnboardingEngineResult<{ invitation: HospitalAdminInvitation }> {
  const perm = checkActionPermission(session, 'assign_revoke_hospital_admin');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }

  const hospital = state.hospitals.find((h) => h.id === input.hospitalId);
  if (!hospital) {
    return { ok: false, message: 'Hospital not found.', nextState: state };
  }
  const opCheck = checkHospitalOperationalAccess(state, hospital.id);
  if (!opCheck.allowed) {
    return {
      ok: false,
      message: 'Hospital Admin accounts can only be assigned after a hospital is APPROVED and active.',
      nextState: state,
    };
  }

  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, message: 'Valid Hospital Admin email address is required.', nextState: state };
  }
  if (cleanEmail === PLATFORM_SUPER_ADMIN_EMAIL.toLowerCase()) {
    return {
      ok: false,
      message: 'Platform Super Admin owner email cannot be reassigned as a tenant Hospital Admin.',
      nextState: state,
    };
  }

  const nowISO = new Date(nowMs).toISOString();
  const expiresISO = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();

  const invitation: HospitalAdminInvitation = {
    id: makeShortId('hadmin-inv'),
    hospitalId: hospital.id,
    hospitalName: hospital.name,
    mediflowRegNumber: hospital.mediflowRegNumber,
    email: cleanEmail,
    inviteeName: input.inviteeName.trim() || 'Hospital Administrator',
    inviteToken: `mfinv_${makeSecureToken()}`,
    requiresEmailVerification: true,
    requiresMfa: true,
    emailVerified: false,
    mfaEnrolled: false,
    status: 'PENDING',
    invitedByEmail: session!.email,
    invitedAt: nowISO,
    expiresAt: expiresISO,
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: 'HOSPITAL_ADMIN_INVITED',
      targetType: 'hospital_admin',
      targetId: invitation.id,
      hospitalId: hospital.id,
      summary: `Issued secure Hospital Admin invitation to ${cleanEmail} for ${hospital.name} (requires email verification + MFA).`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Secure invitation created for ${cleanEmail} (${hospital.name}). Verified email & MFA enrollment required before activation.`,
    nextState: {
      ...state,
      hospitals: state.hospitals.map((h) =>
        h.id === hospital.id ? { ...h, primaryAdminEmail: cleanEmail } : h
      ),
      hospitalAdminInvitations: [invitation, ...state.hospitalAdminInvitations],
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { invitation },
  };
}

export function engineActivateHospitalAdminInvitation(
  state: MediFlowState,
  input: {
    inviteToken: string;
    emailVerified: boolean;
    mfaEnrolled: boolean;
  },
  nowMs: number = Date.now()
): OnboardingEngineResult<{ invitation: HospitalAdminInvitation }> {
  const inv = state.hospitalAdminInvitations.find((i) => i.inviteToken === input.inviteToken);
  if (!inv) return { ok: false, message: 'Invitation token not found.', nextState: state };
  if (inv.status === 'REVOKED') {
    return { ok: false, message: 'This Hospital Admin invitation has been revoked by the Platform Super Admin.', nextState: state };
  }
  if (new Date(inv.expiresAt).getTime() < nowMs) {
    return { ok: false, message: 'This invitation has expired.', nextState: state };
  }
  if (!input.emailVerified || !input.mfaEnrolled) {
    return {
      ok: false,
      message: 'Verified email address and MFA enrollment are both mandatory to activate a Hospital Admin account.',
      nextState: state,
    };
  }

  const opCheck = checkHospitalOperationalAccess(state, inv.hospitalId);
  if (!opCheck.allowed) {
    return { ok: false, message: opCheck.reason ?? 'Hospital is not operationally active.', nextState: state };
  }

  const nowISO = new Date(nowMs).toISOString();
  const updated: HospitalAdminInvitation = {
    ...inv,
    emailVerified: true,
    mfaEnrolled: true,
    status: 'ACTIVE',
    activatedAt: nowISO,
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: inv.email,
      actorRole: 'admin',
      action: 'HOSPITAL_ADMIN_ACTIVATED',
      targetType: 'hospital_admin',
      targetId: inv.id,
      hospitalId: inv.hospitalId,
      summary: `${inv.email} completed verified email + MFA onboarding for ${inv.hospitalName}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Hospital Admin account activated for ${inv.hospitalName}.`,
    nextState: {
      ...state,
      hospitalAdminInvitations: state.hospitalAdminInvitations.map((i) => (i.id === inv.id ? updated : i)),
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { invitation: updated },
  };
}

export function engineRevokeHospitalAdmin(
  state: MediFlowState,
  session: AuthSession | null,
  invitationId: string,
  reason: string,
  nowMs: number = Date.now()
): OnboardingEngineResult<{ invitation: HospitalAdminInvitation }> {
  const perm = checkActionPermission(session, 'assign_revoke_hospital_admin');
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  const inv = state.hospitalAdminInvitations.find((i) => i.id === invitationId);
  if (!inv) return { ok: false, message: 'Hospital Admin record not found.', nextState: state };

  const nowISO = new Date(nowMs).toISOString();
  const updated: HospitalAdminInvitation = {
    ...inv,
    status: 'REVOKED',
    revokedAt: nowISO,
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: 'super-admin',
      action: 'HOSPITAL_ADMIN_REVOKED',
      targetType: 'hospital_admin',
      targetId: inv.id,
      hospitalId: inv.hospitalId,
      summary: `Revoked Hospital Admin ${inv.email} from ${inv.hospitalName}: ${reason || 'Platform Super Admin revocation'}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Revoked Hospital Admin access for ${inv.email}.`,
    nextState: {
      ...state,
      hospitalAdminInvitations: state.hospitalAdminInvitations.map((i) => (i.id === inv.id ? updated : i)),
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { invitation: updated },
  };
}

/**
 * Explicitly rejects ANY attempt by ANY user to create or promote a Platform Super Admin
 * and writes an immutable security audit entry.
 */
export function engineAttemptPromoteSuperAdmin(
  state: MediFlowState,
  session: AuthSession | null,
  targetEmail: string,
  nowMs: number = Date.now()
): OnboardingEngineResult {
  const nowISO = new Date(nowMs).toISOString();
  const perm = checkActionPermission(session, 'promote_super_admin');
  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session?.email || 'anonymous',
      actorRole: session?.role || 'anonymous',
      action: 'UNAUTHORIZED_SUPER_ADMIN_PROMOTION_BLOCKED',
      targetType: 'security',
      targetId: targetEmail || 'unknown',
      hospitalId: session?.hospitalId,
      summary: `Blocked attempt by ${session?.email || 'anonymous'} (${session?.role || 'anonymous'}) to promote "${targetEmail}" to Platform Super Admin.`,
    },
    nowISO
  );

  return {
    ok: false,
    message:
      perm.reason ||
      'Security policy violation: only the single application creator can hold Platform Super Admin privileges.',
    nextState: {
      ...state,
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
  };
}

// ============================================================================
// HOSPITAL PROMOTIONS & PATIENT ANNOUNCEMENTS (SCOPED BY HOSPITAL & BRANCH)
// ============================================================================

export function engineCreateHospitalPromotion(
  state: MediFlowState,
  session: AuthSession | null,
  input: {
    hospitalId: string;
    branchId?: string;
    title: string;
    description: string;
    category: PromotionCategory;
    imageUrl?: string;
    ctaLabel?: string;
    ctaTargetTab?: PatientTab;
    validFrom: string;
    validUntil: string;
  },
  nowMs: number = Date.now()
): OnboardingEngineResult<{ promotion: HospitalPromotion }> {
  const perm = checkActionPermission(session, 'manage_hospital_promotions', {
    hospitalId: input.hospitalId,
  });
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }
  const opCheck = checkHospitalOperationalAccess(state, input.hospitalId);
  if (!opCheck.allowed) {
    return { ok: false, message: opCheck.reason ?? 'Hospital is not active.', nextState: state };
  }
  if (!input.title.trim() || !input.description.trim()) {
    return { ok: false, message: 'Promotion title and description are required.', nextState: state };
  }

  const nowISO = new Date(nowMs).toISOString();
  const promotion: HospitalPromotion = {
    id: makeShortId('promo'),
    hospitalId: input.hospitalId,
    branchId: input.branchId || undefined,
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category,
    imageUrl: input.imageUrl?.trim() || undefined,
    ctaLabel: input.ctaLabel?.trim() || 'Explore Details',
    ctaTargetTab: input.ctaTargetTab || 'packages',
    validFrom: input.validFrom,
    validUntil: input.validUntil,
    active: true,
    createdByEmail: session!.email,
    createdAt: nowISO,
  };

  const nextAudit = appendAudit(
    state.platformAuditLogs,
    {
      actorEmail: session!.email,
      actorRole: session!.role,
      action: 'HOSPITAL_PROMOTION_CREATED',
      targetType: 'promotion',
      targetId: promotion.id,
      hospitalId: input.hospitalId,
      summary: `Published promotion "${promotion.title}" (${promotion.category}) scoped to ${input.branchId || 'all branches'}.`,
    },
    nowISO
  );

  return {
    ok: true,
    message: `Published "${promotion.title}".`,
    nextState: {
      ...state,
      hospitalPromotions: [promotion, ...state.hospitalPromotions],
      platformAuditLogs: nextAudit,
      lastUpdated: nowISO,
    },
    data: { promotion },
  };
}

export function engineToggleHospitalPromotion(
  state: MediFlowState,
  session: AuthSession | null,
  promotionId: string,
  active: boolean,
  nowMs: number = Date.now()
): OnboardingEngineResult {
  const promo = state.hospitalPromotions.find((p) => p.id === promotionId);
  if (!promo) return { ok: false, message: 'Promotion not found.', nextState: state };
  const perm = checkActionPermission(session, 'manage_hospital_promotions', {
    hospitalId: promo.hospitalId,
  });
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }

  const nowISO = new Date(nowMs).toISOString();
  return {
    ok: true,
    message: `Promotion "${promo.title}" ${active ? 'activated' : 'paused'}.`,
    nextState: {
      ...state,
      hospitalPromotions: state.hospitalPromotions.map((p) =>
        p.id === promotionId ? { ...p, active } : p
      ),
      lastUpdated: nowISO,
    },
  };
}

export function engineDeleteHospitalPromotion(
  state: MediFlowState,
  session: AuthSession | null,
  promotionId: string,
  nowMs: number = Date.now()
): OnboardingEngineResult {
  const promo = state.hospitalPromotions.find((p) => p.id === promotionId);
  if (!promo) return { ok: false, message: 'Promotion not found.', nextState: state };
  const perm = checkActionPermission(session, 'manage_hospital_promotions', {
    hospitalId: promo.hospitalId,
  });
  if (!perm.allowed) {
    return { ok: false, message: perm.reason ?? 'Unauthorized.', nextState: state };
  }

  const nowISO = new Date(nowMs).toISOString();
  return {
    ok: true,
    message: `Removed promotion "${promo.title}".`,
    nextState: {
      ...state,
      hospitalPromotions: state.hospitalPromotions.filter((p) => p.id !== promotionId),
      lastUpdated: nowISO,
    },
  };
}

/**
 * Strictly scopes promotions to the patient's authorized hospital & branch and valid date window.
 * Never returns promotions from unrelated or unapproved hospitals.
 */
export function getAuthorizedPatientPromotions(
  state: MediFlowState,
  hospitalId: string,
  branchId?: string,
  todayDate?: string
): HospitalPromotion[] {
  const opCheck = checkHospitalOperationalAccess(state, hospitalId);
  if (!opCheck.allowed) return [];

  const today = todayDate || new Date().toISOString().slice(0, 10);
  return (state.hospitalPromotions ?? []).filter((p) => {
    if (!p.active) return false;
    if (p.hospitalId !== hospitalId) return false;
    if (p.branchId && branchId && p.branchId !== branchId) return false;
    if (p.validFrom && today < p.validFrom) return false;
    if (p.validUntil && today > p.validUntil) return false;
    return true;
  });
}
