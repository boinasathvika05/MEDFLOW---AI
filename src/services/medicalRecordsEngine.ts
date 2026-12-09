import {
  DocumentAccessApproval,
  DocumentAccessAuditEvent,
  DocumentAccessAuditEventType,
  DocumentAccessRequest,
  DocumentAccessSession,
  DocumentAuthorizationCodeRecord,
  DocumentUploaderRole,
  MediFlowState,
  MedicalDocumentCategory,
  NotificationItem,
  PatientDocument,
  UserRole,
} from '../types/mediflow';
import {
  generateCryptoSalt,
  generateSecureAuthCode,
  hashAuthorizationCode,
  normalizeMedicalCategory,
  timingSafeEqualHex,
  validateMedicalUploadFile,
} from './cryptoUtils';

export interface EngineActionResult<T = undefined> {
  ok: boolean;
  message: string;
  state: MediFlowState;
  data?: T;
}

export interface ActorContext {
  userId: string;
  name: string;
  role: UserRole | 'receptionist';
  hospitalId?: string;
  branchId?: string;
}

const makeId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function appendAuditEvent(
  events: DocumentAccessAuditEvent[],
  event: Omit<DocumentAccessAuditEvent, 'id' | 'timestampUtc'>,
  nowIso: string
): DocumentAccessAuditEvent[] {
  // Append-only audit trail (newest first for display while never mutating or deleting prior entries)
  const record: DocumentAccessAuditEvent = {
    ...event,
    id: makeId('aud'),
    timestampUtc: nowIso,
  };
  return [record, ...events];
}

function appendDeduplicatedNotification(
  notifications: NotificationItem[],
  notif: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>,
  nowIso: string
): NotificationItem[] {
  if (notif.dedupeKey && notifications.some((n) => n.dedupeKey === notif.dedupeKey)) {
    return notifications;
  }
  const item: NotificationItem = {
    ...notif,
    id: makeId('ntf'),
    createdAt: nowIso,
    read: false,
  };
  return [item, ...notifications];
}

/**
 * 1. UPLOAD PATIENT MEDICAL DOCUMENT (Patient self-upload OR Admin/Receptionist upload)
 * Strictly validates PDF/JPG/PNG, stores under private logical path, blocks pharmacists from uploading/reading.
 */
export function engineUploadPatientDocument(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    patientId: string;
    hospitalId?: string;
    branchId?: string;
    category: MedicalDocumentCategory;
    title: string;
    documentDate: string;
    summary?: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    previewDataUrl?: string;
    visitId?: string;
  },
  now = new Date()
): EngineActionResult<PatientDocument> {
  const nowIso = now.toISOString();

  // Role check: only the patient themselves, admin, or doctor can upload to a patient's private medical record.
  if (params.actor.role === 'pharmacist' || params.actor.role === 'receptionist') {
    return {
      ok: false,
      message: `${params.actor.role === 'pharmacist' ? 'Pharmacy' : 'Receptionist'} staff cannot access or upload to private patient medical records.`,
      state,
    };
  }
  if (params.actor.role === 'patient' && params.actor.userId !== params.patientId) {
    return {
      ok: false,
      message: 'Patients may only upload documents to their own medical record.',
      state,
    };
  }

  const patient = state.patients.find((p) => p.id === params.patientId);
  if (!patient) {
    return { ok: false, message: 'Patient record not found.', state };
  }

  const title = params.title.trim();
  if (!title) {
    return { ok: false, message: 'Document title is required.', state };
  }

  const fileCheck = validateMedicalUploadFile({
    fileName: params.fileName,
    mimeType: params.mimeType,
    fileSizeBytes: params.fileSizeBytes,
    previewDataUrl: params.previewDataUrl,
  });
  if (!fileCheck.ok) {
    return { ok: false, message: fileCheck.error, state };
  }

  const hospitalId = params.hospitalId || params.actor.hospitalId || state.activeHospitalId;
  const branchId = params.branchId || params.actor.branchId || state.activeBranchId;
  const docId = makeId('doc');
  const storagePath = `private-medical-records/${hospitalId}/${branchId}/${patient.id}/${docId}.${fileCheck.safeExtension}`;

  const uploaderRole: DocumentUploaderRole =
    params.actor.role === 'patient'
      ? 'patient'
      : params.actor.role === 'doctor'
      ? 'doctor'
      : 'admin';

  const newDoc: PatientDocument = {
    id: docId,
    patientId: patient.id,
    hospitalId,
    branchId,
    title,
    category: params.category,
    normalizedCategory: params.category,
    date: params.documentDate || nowIso.slice(0, 10),
    uploadedAt: nowIso,
    issuedBy:
      uploaderRole === 'patient'
        ? `Uploaded by Patient (${patient.name})`
        : `Uploaded by ${params.actor.name} (${uploaderRole})`,
    uploadedById: params.actor.userId,
    uploadedByName: params.actor.name,
    uploadedByRole: uploaderRole,
    summary:
      params.summary?.trim() ||
      `${params.category} (${params.fileName}) securely stored in private medical vault.`,
    fileName: params.fileName.trim(),
    mimeType: fileCheck.mimeType,
    fileSizeBytes: params.fileSizeBytes,
    storagePath,
    previewDataUrl: params.previewDataUrl,
    isPrivate: true,
    authorizedForPatient: true,
    accessPermissions: {
      patientOwner: true,
      defaultDoctorAccess: false,
      pharmacyAccess: false,
    },
    visitId: params.visitId,
  };

  let notifications = state.notifications;
  if (uploaderRole !== 'patient') {
    notifications = appendDeduplicatedNotification(
      notifications,
      {
        category: 'medical-records',
        type: 'document-uploaded',
        title: 'New Medical Record Added',
        message: `${params.actor.name} added "${title}" (${params.category}) to your private medical records.`,
        recipientRole: 'patient',
        patientId: patient.id,
        dedupeKey: `doc-upload-${docId}`,
        channel: 'App Push (Simulated)',
      },
      nowIso
    );
  }

  const events = appendAuditEvent(
    state.documentAccessEvents,
    {
      eventType: 'DOCUMENT_UPLOADED',
      patientId: patient.id,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      hospitalId,
      branchId,
      documentIds: [docId],
      approvedCategories: [params.category],
      outcome: 'SUCCESS',
      details: `${params.actor.name} (${uploaderRole}) uploaded "${title}" [${params.category}] to private storage.`,
    },
    nowIso
  );

  return {
    ok: true,
    message: `"${title}" saved to ${patient.name}'s private medical records.`,
    data: newDoc,
    state: {
      ...state,
      documents: [newDoc, ...state.documents],
      documentAccessEvents: events,
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 2. PATIENT VIEWS THEIR OWN MEDICAL DOCUMENTS
 * Strictly denies access if caller is not the owning patient.
 */
export function engineGetPatientOwnDocuments(
  state: MediFlowState,
  actor: ActorContext,
  patientId: string
): { ok: boolean; documents: PatientDocument[]; error?: string } {
  if (actor.role !== 'patient' || actor.userId !== patientId) {
    return {
      ok: false,
      documents: [],
      error: 'Only the owning patient can browse their private medical documents directly.',
    };
  }
  const docs = state.documents.filter((d) => d.patientId === patientId && d.authorizedForPatient);
  return { ok: true, documents: docs };
}

/**
 * 3. EXPIRE STALE AUTHORIZATION CODES & ACCESS SESSIONS
 * Deterministically expires any code past its 5-min TTL and any session past its 60-min TTL.
 */
export function engineExpireDocumentSessions(
  state: MediFlowState,
  now = new Date()
): MediFlowState {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  let changed = false;
  let events = state.documentAccessEvents;

  const expiredRequestIds = new Set<string>();

  const nextCodes = state.documentAuthCodes.map((code) => {
    if (code.status === 'ACTIVE' && new Date(code.expiresAt).getTime() <= nowMs) {
      changed = true;
      expiredRequestIds.add(code.requestId);
      events = appendAuditEvent(
        events,
        {
          eventType: 'ACCESS_EXPIRED',
          requestId: code.requestId,
          patientId: code.patientId,
          doctorId: code.doctorId,
          actorId: 'system',
          actorName: 'Waitless Turn Access Policy Engine',
          actorRole: 'system',
          hospitalId: code.hospitalId,
          branchId: code.branchId,
          documentIds: [],
          approvedCategories: code.approvedCategories,
          outcome: 'EXPIRED',
          details: `Unused authorization code (${code.codeHint}) expired after policy TTL.`,
        },
        nowIso
      );
      return { ...code, status: 'EXPIRED' as const };
    }
    return code;
  });

  const nextSessions = state.documentAccessSessions.map((sess) => {
    if (sess.status === 'ACTIVE' && new Date(sess.expiresAt).getTime() <= nowMs) {
      changed = true;
      expiredRequestIds.add(sess.requestId);
      events = appendAuditEvent(
        events,
        {
          eventType: 'ACCESS_EXPIRED',
          requestId: sess.requestId,
          sessionId: sess.id,
          patientId: sess.patientId,
          doctorId: sess.doctorId,
          actorId: 'system',
          actorName: 'Waitless Turn Access Policy Engine',
          actorRole: 'system',
          hospitalId: sess.hospitalId,
          branchId: sess.branchId,
          documentIds: sess.retrievedDocumentIds,
          approvedCategories: sess.approvedCategories,
          outcome: 'EXPIRED',
          details: `Document access session for ${sess.doctorName} expired automatically.`,
        },
        nowIso
      );
      return { ...sess, status: 'EXPIRED' as const };
    }
    return sess;
  });

  if (!changed) return state;

  const nextRequests = state.documentAccessRequests.map((req) => {
    if (
      expiredRequestIds.has(req.id) &&
      (req.status === 'CODE_GENERATED' || req.status === 'ACTIVE' || req.status === 'VERIFIED')
    ) {
      return { ...req, status: 'EXPIRED' as const, updatedAt: nowIso };
    }
    return req;
  });

  const nextApprovals = state.documentAccessApprovals.map((app) => {
    if (expiredRequestIds.has(app.requestId) && app.status === 'APPROVED') {
      return { ...app, status: 'EXPIRED' as const };
    }
    return app;
  });

  return {
    ...state,
    documentAuthCodes: nextCodes,
    documentAccessSessions: nextSessions,
    documentAccessRequests: nextRequests,
    documentAccessApprovals: nextApprovals,
    documentAccessEvents: events,
    lastUpdated: nowIso,
  };
}

/**
 * 4. DOCTOR REQUESTS MEDICAL DOCUMENT ACCESS (Creates PENDING_PATIENT_APPROVAL request, NO documents returned)
 */
export function engineRequestDocumentAccess(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    patientId: string;
    requestedCategories: MedicalDocumentCategory[];
    reason: string;
    appointmentId?: string;
    consultationId?: string;
  },
  now = new Date()
): EngineActionResult<DocumentAccessRequest> {
  const nowIso = now.toISOString();

  if (params.actor.role !== 'doctor') {
    return {
      ok: false,
      message: 'Only authenticated doctors may request access to patient medical documents.',
      state,
    };
  }

  const doctor = state.doctors.find((d) => d.id === params.actor.userId);
  if (!doctor) {
    return { ok: false, message: 'Doctor account not found.', state };
  }

  const patient = state.patients.find((p) => p.id === params.patientId);
  if (!patient) {
    return { ok: false, message: 'Patient profile not found.', state };
  }

  const categories = Array.from(new Set(params.requestedCategories));
  if (categories.length === 0) {
    return { ok: false, message: 'Select at least one document category to request.', state };
  }

  const reason = params.reason.trim();
  if (!reason) {
    return { ok: false, message: 'Provide a clinical reason for requesting patient documents.', state };
  }

  const hospital = state.hospitals.find((h) => h.id === doctor.hospitalId) ?? state.hospitals[0];
  const branch =
    hospital?.branches.find((b) => b.id === doctor.branchId) ?? hospital?.branches[0];
  const dept = state.departments.find((d) => d.id === doctor.departmentId);

  const reqId = `DAR-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.floor(
    100 + Math.random() * 900
  )}`;

  const request: DocumentAccessRequest = {
    id: reqId,
    patientId: patient.id,
    doctorId: doctor.id,
    doctorName: doctor.name,
    departmentId: doctor.departmentId,
    departmentName: dept?.name ?? doctor.specialization,
    hospitalId: doctor.hospitalId,
    hospitalName: hospital?.name ?? 'Hospital',
    branchId: doctor.branchId,
    branchName: branch?.name ?? 'Main Campus',
    requestedCategories: categories,
    approvedCategories: [],
    reason,
    appointmentId: params.appointmentId,
    consultationId: params.consultationId,
    status: 'PENDING_PATIENT_APPROVAL',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  let events = appendAuditEvent(
    state.documentAccessEvents,
    {
      eventType: 'ACCESS_REQUEST_CREATED',
      requestId: reqId,
      patientId: patient.id,
      doctorId: doctor.id,
      actorId: doctor.id,
      actorName: doctor.name,
      actorRole: 'doctor',
      hospitalId: doctor.hospitalId,
      branchId: doctor.branchId,
      documentIds: [],
      approvedCategories: categories,
      outcome: 'SUCCESS',
      details: `${doctor.name} (${request.departmentName}) requested access to [${categories.join(', ')}]. Reason: ${reason}`,
    },
    nowIso
  );

  events = appendAuditEvent(
    events,
    {
      eventType: 'PATIENT_NOTIFIED',
      requestId: reqId,
      patientId: patient.id,
      doctorId: doctor.id,
      actorId: 'system',
      actorName: 'Waitless Turn Notification Service',
      actorRole: 'system',
      hospitalId: doctor.hospitalId,
      branchId: doctor.branchId,
      documentIds: [],
      outcome: 'SUCCESS',
      details: `In-app approval request notification dispatched to ${patient.name}.`,
    },
    nowIso
  );

  const notifications = appendDeduplicatedNotification(
    state.notifications,
    {
      category: 'medical-records',
      type: 'document-access-requested',
      title: 'Document Access Request — Approval Required',
      message: `${doctor.name} (${request.departmentName}, ${request.branchName}) requested access to: ${categories.join(', ')}. Review and approve or reject in Document Access Requests.`,
      recipientRole: 'patient',
      patientId: patient.id,
      doctorId: doctor.id,
      dedupeKey: `dar-req-${reqId}`,
      channel: 'App Push (Simulated)',
    },
    nowIso
  );

  return {
    ok: true,
    message: `Access request ${reqId} sent to ${patient.name}. Awaiting patient approval and authorization code.`,
    data: request,
    state: {
      ...state,
      documentAccessRequests: [request, ...state.documentAccessRequests],
      documentAccessEvents: events,
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 5. PATIENT APPROVES DOCUMENT ACCESS REQUEST (supports granular category subset)
 * Generates a cryptographically secure 130-bit one-time code, stores ONLY its salted SHA-256 hash,
 * and returns the plaintext code ONCE in `data.oneTimeAuthorizationCode` for immediate patient display.
 */
export async function engineApproveDocumentAccess(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    requestId: string;
    approvedCategories: MedicalDocumentCategory[];
  },
  now = new Date()
): Promise<
  EngineActionResult<{
    request: DocumentAccessRequest;
    approval: DocumentAccessApproval;
    codeRecord: DocumentAuthorizationCodeRecord;
    oneTimeAuthorizationCode: string;
    expiresAt: string;
  }>
> {
  const freshState = engineExpireDocumentSessions(state, now);
  const nowIso = now.toISOString();

  if (params.actor.role !== 'patient') {
    return {
      ok: false,
      message: 'Only the owning patient can approve medical document access requests.',
      state: freshState,
    };
  }

  const request = freshState.documentAccessRequests.find((r) => r.id === params.requestId);
  if (!request) {
    return { ok: false, message: 'Document access request not found.', state: freshState };
  }

  if (request.patientId !== params.actor.userId) {
    return {
      ok: false,
      message: 'Unauthorized: you may only approve requests targeting your own medical records.',
      state: freshState,
    };
  }

  if (request.status !== 'PENDING_PATIENT_APPROVAL') {
    return {
      ok: false,
      message: `This request can no longer be approved (current status: ${request.status}).`,
      state: freshState,
    };
  }

  // Granular selection: strictly intersect approvedCategories with requestedCategories
  const approvedSet = Array.from(
    new Set(
      params.approvedCategories.filter((cat) => request.requestedCategories.includes(cat))
    )
  );
  if (approvedSet.length === 0) {
    return {
      ok: false,
      message: 'Select at least one requested document category to approve, or reject the request.',
      state: freshState,
    };
  }

  const approvalId = makeId('dap');
  const approval: DocumentAccessApproval = {
    id: approvalId,
    requestId: request.id,
    patientId: request.patientId,
    doctorId: request.doctorId,
    hospitalId: request.hospitalId,
    branchId: request.branchId,
    approvedCategories: approvedSet,
    approvedAt: nowIso,
    status: 'APPROVED',
  };

  // Cryptographically secure 130-bit code; ONLY salted SHA-256 hash is stored!
  const { rawCode, codeHint } = generateSecureAuthCode();
  const codeSalt = generateCryptoSalt();
  const codeHash = await hashAuthorizationCode(rawCode, codeSalt);
  const ttlMs = (freshState.documentAccessPolicy.codeTtlMinutes || 5) * 60 * 1000;
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

  const codeRecord: DocumentAuthorizationCodeRecord = {
    id: makeId('dac'),
    requestId: request.id,
    approvalId,
    patientId: request.patientId,
    doctorId: request.doctorId,
    hospitalId: request.hospitalId,
    branchId: request.branchId,
    approvedCategories: approvedSet,
    codeHash,
    codeSalt,
    codeHint,
    createdAt: nowIso,
    expiresAt,
    status: 'ACTIVE',
  };

  const updatedRequest: DocumentAccessRequest = {
    ...request,
    approvedCategories: approvedSet,
    status: 'CODE_GENERATED',
    patientRespondedAt: nowIso,
    updatedAt: nowIso,
  };

  let events = appendAuditEvent(
    freshState.documentAccessEvents,
    {
      eventType: 'PATIENT_APPROVED',
      requestId: request.id,
      patientId: request.patientId,
      doctorId: request.doctorId,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: 'patient',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: [],
      approvedCategories: approvedSet,
      outcome: 'SUCCESS',
      details: `${params.actor.name} approved [${approvedSet.join(', ')}] for ${request.doctorName}.`,
    },
    nowIso
  );

  events = appendAuditEvent(
    events,
    {
      eventType: 'AUTH_CODE_GENERATED',
      requestId: request.id,
      patientId: request.patientId,
      doctorId: request.doctorId,
      actorId: 'system',
      actorName: 'Waitless Turn Authorization Engine',
      actorRole: 'system',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: [],
      approvedCategories: approvedSet,
      outcome: 'SUCCESS',
      details: `Single-use cryptographic authorization code (${codeHint}) generated (valid ${freshState.documentAccessPolicy.codeTtlMinutes} mins, stored as SHA-256 hash only).`,
    },
    nowIso
  );

  const notifications = appendDeduplicatedNotification(
    freshState.notifications,
    {
      category: 'medical-records',
      type: 'document-access-approved',
      title: 'Patient Approved Document Request',
      message: `${params.actor.name} approved [${approvedSet.join(', ')}] for request ${request.id}. Ask the patient for their one-time authorization code to retrieve documents.`,
      recipientRole: 'doctor',
      patientId: request.patientId,
      doctorId: request.doctorId,
      dedupeKey: `dar-approved-${request.id}`,
      channel: 'App Push (Simulated)',
    },
    nowIso
  );

  return {
    ok: true,
    message: 'Authorization approved. Share the one-time authorization code with your doctor.',
    data: {
      request: updatedRequest,
      approval,
      codeRecord,
      oneTimeAuthorizationCode: rawCode,
      expiresAt,
    },
    state: {
      ...freshState,
      documentAccessRequests: freshState.documentAccessRequests.map((r) =>
        r.id === request.id ? updatedRequest : r
      ),
      documentAccessApprovals: [approval, ...freshState.documentAccessApprovals],
      documentAuthCodes: [codeRecord, ...freshState.documentAuthCodes],
      documentAccessEvents: events,
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 6. PATIENT REJECTS DOCUMENT ACCESS REQUEST (NO code generated, NO access granted)
 */
export function engineRejectDocumentAccess(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    requestId: string;
    rejectionReason?: string;
  },
  now = new Date()
): EngineActionResult<DocumentAccessRequest> {
  const nowIso = now.toISOString();

  if (params.actor.role !== 'patient') {
    return {
      ok: false,
      message: 'Only the owning patient can reject this document access request.',
      state,
    };
  }

  const request = state.documentAccessRequests.find((r) => r.id === params.requestId);
  if (!request) {
    return { ok: false, message: 'Access request not found.', state };
  }
  if (request.patientId !== params.actor.userId) {
    return { ok: false, message: 'Unauthorized patient access.', state };
  }
  if (request.status !== 'PENDING_PATIENT_APPROVAL') {
    return {
      ok: false,
      message: `Cannot reject request in status ${request.status}.`,
      state,
    };
  }

  const reason = params.rejectionReason?.trim() || 'Declined by patient';
  const updated: DocumentAccessRequest = {
    ...request,
    status: 'REJECTED',
    approvedCategories: [],
    rejectionReason: reason,
    patientRespondedAt: nowIso,
    updatedAt: nowIso,
  };

  const events = appendAuditEvent(
    state.documentAccessEvents,
    {
      eventType: 'PATIENT_REJECTED',
      requestId: request.id,
      patientId: request.patientId,
      doctorId: request.doctorId,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: 'patient',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: [],
      outcome: 'DENIED',
      details: `${params.actor.name} rejected document access request from ${request.doctorName}. Reason: ${reason}`,
    },
    nowIso
  );

  const notifications = appendDeduplicatedNotification(
    state.notifications,
    {
      category: 'medical-records',
      type: 'document-access-rejected',
      title: 'Document Access Request Declined',
      message: `${params.actor.name} declined your document access request (${request.id}). No documents were shared.`,
      recipientRole: 'doctor',
      patientId: request.patientId,
      doctorId: request.doctorId,
      dedupeKey: `dar-rejected-${request.id}`,
      channel: 'App Push (Simulated)',
    },
    nowIso
  );

  return {
    ok: true,
    message: 'Document access request rejected. No authorization code was issued.',
    data: updated,
    state: {
      ...state,
      documentAccessRequests: state.documentAccessRequests.map((r) =>
        r.id === request.id ? updated : r
      ),
      documentAccessEvents: events,
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 7. PATIENT CANCELS UNUSED AUTHORIZATION BEFORE DOCTOR RETRIEVAL
 */
export function engineCancelAuthorizationBeforeRetrieval(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    requestId: string;
  },
  now = new Date()
): EngineActionResult {
  const nowIso = now.toISOString();
  if (params.actor.role !== 'patient') {
    return { ok: false, message: 'Only the patient can cancel an unused authorization.', state };
  }
  const request = state.documentAccessRequests.find((r) => r.id === params.requestId);
  if (!request || request.patientId !== params.actor.userId) {
    return { ok: false, message: 'Authorization request not found for this patient.', state };
  }
  if (request.status !== 'CODE_GENERATED' && request.status !== 'APPROVED') {
    return {
      ok: false,
      message: 'Only pending unused authorization codes can be cancelled before retrieval.',
      state,
    };
  }

  const nextCodes = state.documentAuthCodes.map((c) =>
    c.requestId === request.id && c.status === 'ACTIVE'
      ? { ...c, status: 'CANCELLED' as const, cancelledAt: nowIso }
      : c
  );
  const nextApprovals = state.documentAccessApprovals.map((a) =>
    a.requestId === request.id && a.status === 'APPROVED'
      ? { ...a, status: 'CANCELLED' as const, cancelledAt: nowIso }
      : a
  );
  const nextRequests = state.documentAccessRequests.map((r) =>
    r.id === request.id ? { ...r, status: 'CANCELLED' as const, updatedAt: nowIso } : r
  );

  const events = appendAuditEvent(
    state.documentAccessEvents,
    {
      eventType: 'AUTHORIZATION_CANCELLED',
      requestId: request.id,
      patientId: request.patientId,
      doctorId: request.doctorId,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: 'patient',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: [],
      outcome: 'REVOKED',
      details: `${params.actor.name} cancelled unused authorization code before doctor verification.`,
    },
    nowIso
  );

  return {
    ok: true,
    message: 'Authorization cancelled. The one-time code is now permanently invalidated.',
    state: {
      ...state,
      documentAuthCodes: nextCodes,
      documentAccessApprovals: nextApprovals,
      documentAccessRequests: nextRequests,
      documentAccessEvents: events,
      lastUpdated: nowIso,
    },
  };
}

/**
 * Helper: Filter documents strictly matching patient + approved categories + hospital/branch context
 */
function getApprovedDocumentsForScope(
  state: MediFlowState,
  patientId: string,
  approvedCategories: MedicalDocumentCategory[],
  hospitalId: string,
  branchId: string
): PatientDocument[] {
  return state.documents.filter((doc) => {
    if (doc.patientId !== patientId) return false;
    // Allow documents uploaded directly by the patient (across visits) OR documents scoped to this hospital/branch
    const docHospitalMatch =
      doc.uploadedByRole === 'patient' ||
      !doc.hospitalId ||
      (doc.hospitalId === hospitalId && (!doc.branchId || doc.branchId === branchId));
    if (!docHospitalMatch) return false;
    const normCat = doc.normalizedCategory ?? normalizeMedicalCategory(doc.category);
    return approvedCategories.includes(normCat);
  });
}

/**
 * 8. DOCTOR VERIFIES ONE-TIME AUTHORIZATION CODE (Atomic single-use consumption + Rate-limit protection)
 * Verifies: valid hash, not expired, not used, not cancelled/revoked, exact doctor, exact patient,
 * exact hospital/branch, rate limit. Creates time-bound Access Session and returns ONLY approved documents.
 */
export async function engineVerifyAuthorizationCode(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    patientId: string;
    rawCode: string;
    requestId?: string;
  },
  now = new Date()
): Promise<
  EngineActionResult<{
    session: DocumentAccessSession;
    documents: PatientDocument[];
  }>
> {
  const freshState = engineExpireDocumentSessions(state, now);
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  if (params.actor.role !== 'doctor') {
    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
        requestId: params.requestId,
        patientId: params.patientId,
        actorId: params.actor.userId,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        hospitalId: params.actor.hospitalId ?? freshState.activeHospitalId,
        branchId: params.actor.branchId ?? freshState.activeBranchId,
        documentIds: [],
        outcome: 'DENIED',
        details: `Non-doctor role (${params.actor.role}) attempted to verify a medical document authorization code.`,
        securityMetadata: { blockedReason: 'INVALID_ROLE' },
      },
      nowIso
    );
    return {
      ok: false,
      message: 'Only authenticated doctors may verify patient authorization codes.',
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  const doctor = freshState.doctors.find((d) => d.id === params.actor.userId);
  if (!doctor) {
    return { ok: false, message: 'Doctor profile not found.', state: freshState };
  }

  // Rate limit check per doctor + patient (prevents brute-force guessing)
  const rateKey = `${doctor.id}:${params.patientId}`;
  const policy = freshState.documentAccessPolicy;
  const maxAttempts = policy.maxVerifyAttemptsPerWindow || 5;
  const windowMs = (policy.rateLimitWindowMinutes || 10) * 60 * 1000;
  const existingRate = freshState.documentVerifyRateLimits[rateKey];

  if (existingRate?.lockedUntil && new Date(existingRate.lockedUntil).getTime() > nowMs) {
    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'AUTH_VERIFICATION_ATTEMPTED',
        requestId: params.requestId,
        patientId: params.patientId,
        doctorId: doctor.id,
        actorId: doctor.id,
        actorName: doctor.name,
        actorRole: 'doctor',
        hospitalId: doctor.hospitalId,
        branchId: doctor.branchId,
        documentIds: [],
        outcome: 'RATE_LIMITED',
        details: `Verification temporarily locked for ${doctor.name} after exceeding ${maxAttempts} failed attempts.`,
        securityMetadata: {
          verificationAttemptCount: existingRate.failedAttempts,
          blockedReason: 'RATE_LIMITED',
        },
      },
      nowIso
    );
    return {
      ok: false,
      message: `Too many failed verification attempts. Locked for ${policy.rateLimitWindowMinutes} minutes for patient privacy protection.`,
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  const trimmedCode = params.rawCode.trim();
  if (!trimmedCode) {
    return { ok: false, message: 'Enter the patient authorization code.', state: freshState };
  }

  const recordFailure = (
    reason: string,
    outcome: DocumentAccessAuditEvent['outcome'],
    matchedRequestId?: string
  ): EngineActionResult<{ session: DocumentAccessSession; documents: PatientDocument[] }> => {
    const windowExpired =
      !existingRate || nowMs - new Date(existingRate.windowStartedAt).getTime() > windowMs;
    const failedAttempts = windowExpired ? 1 : existingRate.failedAttempts + 1;
    const lockedUntil =
      failedAttempts >= maxAttempts ? new Date(nowMs + windowMs).toISOString() : undefined;

    const nextRateLimits = {
      ...freshState.documentVerifyRateLimits,
      [rateKey]: {
        key: rateKey,
        failedAttempts,
        windowStartedAt: windowExpired ? nowIso : existingRate.windowStartedAt,
        lockedUntil,
      },
    };

    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'AUTH_VERIFICATION_ATTEMPTED',
        requestId: matchedRequestId ?? params.requestId,
        patientId: params.patientId,
        doctorId: doctor.id,
        actorId: doctor.id,
        actorName: doctor.name,
        actorRole: 'doctor',
        hospitalId: doctor.hospitalId,
        branchId: doctor.branchId,
        documentIds: [],
        outcome: lockedUntil ? 'RATE_LIMITED' : outcome,
        details: reason,
        securityMetadata: {
          verificationAttemptCount: failedAttempts,
          blockedReason: reason,
        },
      },
      nowIso
    );

    return {
      ok: false,
      message: lockedUntil
        ? `${reason} Verification is now temporarily locked due to repeated failed attempts.`
        : reason,
      state: {
        ...freshState,
        documentVerifyRateLimits: nextRateLimits,
        documentAccessEvents: events,
        lastUpdated: nowIso,
      },
    };
  };

  // Evaluate candidate code records (by optional requestId or all codes) using constant-time SHA-256 verification
  const candidates = params.requestId
    ? freshState.documentAuthCodes.filter((c) => c.requestId === params.requestId)
    : freshState.documentAuthCodes;

  let matchedCode: DocumentAuthorizationCodeRecord | null = null;
  for (const candidate of candidates) {
    const computedHash = await hashAuthorizationCode(trimmedCode, candidate.codeSalt);
    if (timingSafeEqualHex(computedHash, candidate.codeHash)) {
      matchedCode = candidate;
      break;
    }
  }

  if (!matchedCode) {
    return recordFailure('Invalid authorization code. Verification denied.', 'DENIED');
  }

  // Strictly enforce exact bindings: patient, doctor, hospital, branch
  if (matchedCode.doctorId !== doctor.id) {
    return recordFailure(
      'Authorization code belongs to a different doctor and cannot be redeemed by this account.',
      'DENIED',
      matchedCode.requestId
    );
  }
  if (matchedCode.patientId !== params.patientId) {
    return recordFailure(
      'Authorization code does not match the selected patient profile.',
      'DENIED',
      matchedCode.requestId
    );
  }
  if (matchedCode.hospitalId !== doctor.hospitalId || matchedCode.branchId !== doctor.branchId) {
    return recordFailure(
      'Authorization code is not valid for this hospital branch context.',
      'DENIED',
      matchedCode.requestId
    );
  }

  if (matchedCode.status === 'USED' || matchedCode.usedAt) {
    return recordFailure(
      'This one-time authorization code has already been used and cannot be reused.',
      'DENIED',
      matchedCode.requestId
    );
  }
  if (matchedCode.status === 'CANCELLED' || matchedCode.cancelledAt) {
    return recordFailure(
      'This authorization code was cancelled by the patient before retrieval.',
      'REVOKED',
      matchedCode.requestId
    );
  }
  if (matchedCode.status === 'REVOKED' || matchedCode.revokedAt) {
    return recordFailure(
      'This authorization has been revoked by the patient.',
      'REVOKED',
      matchedCode.requestId
    );
  }
  if (matchedCode.status === 'EXPIRED' || new Date(matchedCode.expiresAt).getTime() <= nowMs) {
    return recordFailure(
      'This one-time authorization code has expired. Ask the patient to approve a new request.',
      'EXPIRED',
      matchedCode.requestId
    );
  }

  const request = freshState.documentAccessRequests.find((r) => r.id === matchedCode.requestId);
  if (!request) {
    return recordFailure('Associated document access request no longer exists.', 'DENIED');
  }

  // Retrieve strictly approved documents for this scope
  const approvedDocs = getApprovedDocumentsForScope(
    freshState,
    matchedCode.patientId,
    matchedCode.approvedCategories,
    matchedCode.hospitalId,
    matchedCode.branchId
  );

  const sessionTtlMs = (policy.sessionTtlMinutes || 60) * 60 * 1000;
  const sessionExpiresAt = new Date(nowMs + sessionTtlMs).toISOString();

  const session: DocumentAccessSession = {
    id: makeId('das'),
    requestId: request.id,
    approvalId: matchedCode.approvalId,
    authCodeId: matchedCode.id,
    patientId: request.patientId,
    doctorId: doctor.id,
    doctorName: doctor.name,
    departmentName: request.departmentName,
    hospitalId: request.hospitalId,
    hospitalName: request.hospitalName,
    branchId: request.branchId,
    branchName: request.branchName,
    approvedCategories: matchedCode.approvedCategories,
    retrievedDocumentIds: approvedDocs.map((d) => d.id),
    retrievedAt: nowIso,
    expiresAt: sessionExpiresAt,
    status: 'ACTIVE',
  };

  // Atomically consume the one-time code & reset rate limit on success
  const nextCodes = freshState.documentAuthCodes.map((c) =>
    c.id === matchedCode.id ? { ...c, status: 'USED' as const, usedAt: nowIso } : c
  );
  const nextApprovals = freshState.documentAccessApprovals.map((a) =>
    a.id === matchedCode.approvalId ? { ...a, status: 'CONSUMED' as const } : a
  );
  const nextRequests = freshState.documentAccessRequests.map((r) =>
    r.id === request.id ? { ...r, status: 'ACTIVE' as const, updatedAt: nowIso } : r
  );

  const nextRateLimits = { ...freshState.documentVerifyRateLimits };
  delete nextRateLimits[rateKey];

  let events = appendAuditEvent(
    freshState.documentAccessEvents,
    {
      eventType: 'AUTH_VERIFICATION_ATTEMPTED',
      requestId: request.id,
      sessionId: session.id,
      patientId: request.patientId,
      doctorId: doctor.id,
      actorId: doctor.id,
      actorName: doctor.name,
      actorRole: 'doctor',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: [],
      outcome: 'SUCCESS',
      details: `${doctor.name} submitted valid one-time authorization code (${matchedCode.codeHint}).`,
    },
    nowIso
  );

  events = appendAuditEvent(
    events,
    {
      eventType: 'AUTH_VERIFIED',
      requestId: request.id,
      sessionId: session.id,
      patientId: request.patientId,
      doctorId: doctor.id,
      actorId: 'system',
      actorName: 'Waitless Turn Authorization Engine',
      actorRole: 'system',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: [],
      approvedCategories: matchedCode.approvedCategories,
      outcome: 'SUCCESS',
      details: `One-time code atomically verified and consumed. Access session ${session.id} created (expires ${sessionExpiresAt}).`,
    },
    nowIso
  );

  events = appendAuditEvent(
    events,
    {
      eventType: 'DOCUMENTS_RETRIEVED',
      requestId: request.id,
      sessionId: session.id,
      patientId: request.patientId,
      doctorId: doctor.id,
      actorId: doctor.id,
      actorName: doctor.name,
      actorRole: 'doctor',
      hospitalId: request.hospitalId,
      branchId: request.branchId,
      documentIds: approvedDocs.map((d) => d.id),
      approvedCategories: matchedCode.approvedCategories,
      outcome: 'SUCCESS',
      details: `${doctor.name} retrieved ${approvedDocs.length} patient-approved document(s) in categories [${matchedCode.approvedCategories.join(', ')}].`,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Patient authorization verified. ${approvedDocs.length} approved document(s) unlocked until ${new Date(sessionExpiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
    data: {
      session,
      documents: approvedDocs,
    },
    state: {
      ...freshState,
      documentAuthCodes: nextCodes,
      documentAccessApprovals: nextApprovals,
      documentAccessRequests: nextRequests,
      documentAccessSessions: [session, ...freshState.documentAccessSessions],
      documentAccessEvents: events,
      documentVerifyRateLimits: nextRateLimits,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 9. RETRIEVE / ACCESS / DOWNLOAD AUTHORIZED DOCUMENTS VIA ACTIVE SESSION
 * Enforces strict server-portable checks on EVERY call: active session, non-expired, non-revoked,
 * matching doctor/patient/hospital/branch, and category scoping. Never trusts UI state alone.
 */
export function engineRetrieveAuthorizedDocuments(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    sessionId: string;
    action?: 'LIST' | 'VIEW_DOCUMENT' | 'DOWNLOAD_DOCUMENT';
    documentId?: string;
  },
  now = new Date()
): EngineActionResult<{
  session: DocumentAccessSession;
  documents: PatientDocument[];
  document?: PatientDocument;
}> {
  const freshState = engineExpireDocumentSessions(state, now);
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const action = params.action ?? 'LIST';

  if (params.actor.role !== 'doctor') {
    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
        sessionId: params.sessionId,
        patientId: 'unknown',
        actorId: params.actor.userId,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        hospitalId: params.actor.hospitalId ?? freshState.activeHospitalId,
        branchId: params.actor.branchId ?? freshState.activeBranchId,
        documentIds: params.documentId ? [params.documentId] : [],
        outcome: 'DENIED',
        details: `Role "${params.actor.role}" blocked from retrieving patient medical documents via session ${params.sessionId}.`,
        securityMetadata: { blockedReason: 'ROLE_FORBIDDEN' },
      },
      nowIso
    );
    return {
      ok: false,
      message: 'Access denied: only the authorized doctor may retrieve documents in this session.',
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  const session = freshState.documentAccessSessions.find((s) => s.id === params.sessionId);
  if (!session) {
    return { ok: false, message: 'Document access session not found.', state: freshState };
  }

  if (session.doctorId !== params.actor.userId) {
    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
        requestId: session.requestId,
        sessionId: session.id,
        patientId: session.patientId,
        doctorId: params.actor.userId,
        actorId: params.actor.userId,
        actorName: params.actor.name,
        actorRole: 'doctor',
        hospitalId: params.actor.hospitalId ?? freshState.activeHospitalId,
        branchId: params.actor.branchId ?? freshState.activeBranchId,
        documentIds: params.documentId ? [params.documentId] : [],
        outcome: 'DENIED',
        details: `Doctor ${params.actor.name} attempted to use session ${session.id} belonging to ${session.doctorName}.`,
        securityMetadata: { blockedReason: 'DOCTOR_MISMATCH' },
      },
      nowIso
    );
    return {
      ok: false,
      message: 'Access denied: this session is bound to a different clinician.',
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  if (
    (params.actor.hospitalId && params.actor.hospitalId !== session.hospitalId) ||
    (params.actor.branchId && params.actor.branchId !== session.branchId)
  ) {
    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
        requestId: session.requestId,
        sessionId: session.id,
        patientId: session.patientId,
        doctorId: params.actor.userId,
        actorId: params.actor.userId,
        actorName: params.actor.name,
        actorRole: 'doctor',
        hospitalId: params.actor.hospitalId ?? freshState.activeHospitalId,
        branchId: params.actor.branchId ?? freshState.activeBranchId,
        documentIds: [],
        outcome: 'DENIED',
        details: `Cross-hospital/cross-branch access attempt blocked on session ${session.id}.`,
        securityMetadata: { blockedReason: 'TENANT_ISOLATION_VIOLATION' },
      },
      nowIso
    );
    return {
      ok: false,
      message: 'Access denied: cross-hospital or cross-branch access is prohibited.',
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  if (session.status === 'REVOKED' || session.revokedAt) {
    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
        requestId: session.requestId,
        sessionId: session.id,
        patientId: session.patientId,
        doctorId: session.doctorId,
        actorId: params.actor.userId,
        actorName: params.actor.name,
        actorRole: 'doctor',
        hospitalId: session.hospitalId,
        branchId: session.branchId,
        documentIds: params.documentId ? [params.documentId] : [],
        outcome: 'REVOKED',
        details: `Blocked retrieval on revoked session ${session.id}.`,
        securityMetadata: { blockedReason: 'SESSION_REVOKED' },
      },
      nowIso
    );
    return {
      ok: false,
      message: 'Access session has been revoked. Document retrieval is blocked.',
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  if (session.status === 'EXPIRED' || new Date(session.expiresAt).getTime() <= nowMs) {
    return {
      ok: false,
      message: 'Access session has expired. Submit a new patient document request if further review is required.',
      state: freshState,
    };
  }

  if (action === 'DOWNLOAD_DOCUMENT' && !freshState.documentAccessPolicy.allowDoctorDownload) {
    return {
      ok: false,
      message: 'Hospital policy currently restricts downloading retrieved medical documents (view-only mode).',
      state: freshState,
    };
  }

  const approvedDocs = getApprovedDocumentsForScope(
    freshState,
    session.patientId,
    session.approvedCategories,
    session.hospitalId,
    session.branchId
  );

  if (params.documentId) {
    const doc = approvedDocs.find((d) => d.id === params.documentId);
    if (!doc) {
      const events = appendAuditEvent(
        freshState.documentAccessEvents,
        {
          eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
          requestId: session.requestId,
          sessionId: session.id,
          patientId: session.patientId,
          doctorId: session.doctorId,
          actorId: params.actor.userId,
          actorName: params.actor.name,
          actorRole: 'doctor',
          hospitalId: session.hospitalId,
          branchId: session.branchId,
          documentIds: [params.documentId],
          outcome: 'DENIED',
          details: `Blocked attempt to access unapproved document ${params.documentId} outside approved categories [${session.approvedCategories.join(', ')}].`,
          securityMetadata: { blockedReason: 'DOCUMENT_OUT_OF_SCOPE' },
        },
        nowIso
      );
      return {
        ok: false,
        message: 'Access denied: this document is outside the categories approved by the patient.',
        state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
      };
    }

    const eventType: DocumentAccessAuditEventType =
      action === 'DOWNLOAD_DOCUMENT' ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_ACCESSED';

    const events = appendAuditEvent(
      freshState.documentAccessEvents,
      {
        eventType,
        requestId: session.requestId,
        sessionId: session.id,
        patientId: session.patientId,
        doctorId: session.doctorId,
        actorId: params.actor.userId,
        actorName: params.actor.name,
        actorRole: 'doctor',
        hospitalId: session.hospitalId,
        branchId: session.branchId,
        documentIds: [doc.id],
        approvedCategories: session.approvedCategories,
        outcome: 'SUCCESS',
        details:
          action === 'DOWNLOAD_DOCUMENT'
            ? `${params.actor.name} downloaded approved document "${doc.title}" (${doc.id}).`
            : `${params.actor.name} opened approved document "${doc.title}" (${doc.id}).`,
      },
      nowIso
    );

    return {
      ok: true,
      message: action === 'DOWNLOAD_DOCUMENT' ? 'Document download authorized.' : 'Document preview authorized.',
      data: { session, documents: approvedDocs, document: doc },
      state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
    };
  }

  return {
    ok: true,
    message: `Retrieved ${approvedDocs.length} approved document(s).`,
    data: { session, documents: approvedDocs },
    state: freshState,
  };
}

/**
 * 10. REVOKE / END DOCUMENT ACCESS SESSION (Patient revokes OR Doctor ends session early)
 */
export function engineRevokeDocumentAccess(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    sessionId: string;
    reason?: string;
  },
  now = new Date()
): EngineActionResult<DocumentAccessSession> {
  const nowIso = now.toISOString();
  const session = state.documentAccessSessions.find((s) => s.id === params.sessionId);
  if (!session) {
    return { ok: false, message: 'Access session not found.', state };
  }

  const isOwningPatient =
    params.actor.role === 'patient' && params.actor.userId === session.patientId;
  const isSessionDoctor =
    params.actor.role === 'doctor' && params.actor.userId === session.doctorId;
  const isHospitalAdmin =
    params.actor.role === 'admin' &&
    (!params.actor.hospitalId || params.actor.hospitalId === session.hospitalId);

  if (!isOwningPatient && !isSessionDoctor && !isHospitalAdmin) {
    return {
      ok: false,
      message: 'Unauthorized: you cannot revoke this document access session.',
      state,
    };
  }

  if (session.status !== 'ACTIVE') {
    return {
      ok: false,
      message: `Session is already ${session.status.toLowerCase()}.`,
      state,
    };
  }

  const revokedRole = isOwningPatient ? 'patient' : isSessionDoctor ? 'doctor' : 'admin';
  const updatedSession: DocumentAccessSession = {
    ...session,
    status: 'REVOKED',
    revokedAt: nowIso,
    revokedByRole: revokedRole,
  };

  const nextRequests = state.documentAccessRequests.map((r) =>
    r.id === session.requestId ? { ...r, status: 'REVOKED' as const, updatedAt: nowIso } : r
  );
  const nextApprovals = state.documentAccessApprovals.map((a) =>
    a.id === session.approvalId ? { ...a, status: 'REVOKED' as const, revokedAt: nowIso } : a
  );

  const events = appendAuditEvent(
    state.documentAccessEvents,
    {
      eventType: 'ACCESS_REVOKED',
      requestId: session.requestId,
      sessionId: session.id,
      patientId: session.patientId,
      doctorId: session.doctorId,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      hospitalId: session.hospitalId,
      branchId: session.branchId,
      documentIds: session.retrievedDocumentIds,
      approvedCategories: session.approvedCategories,
      outcome: 'REVOKED',
      details:
        params.reason?.trim() ||
        (isOwningPatient
          ? `${params.actor.name} revoked active document access for ${session.doctorName}.`
          : `${params.actor.name} ended the document access session.`),
    },
    nowIso
  );

  let notifications = state.notifications;
  if (isOwningPatient) {
    notifications = appendDeduplicatedNotification(
      notifications,
      {
        category: 'medical-records',
        type: 'document-access-revoked',
        title: 'Patient Revoked Document Access',
        message: `${params.actor.name} revoked active medical document access session (${session.id}).`,
        recipientRole: 'doctor',
        patientId: session.patientId,
        doctorId: session.doctorId,
        dedupeKey: `das-revoked-${session.id}`,
        channel: 'App Push (Simulated)',
      },
      nowIso
    );
  }

  return {
    ok: true,
    message: isOwningPatient
      ? `Revoked ${session.doctorName}'s access immediately.`
      : 'Document access session ended.',
    data: updatedSession,
    state: {
      ...state,
      documentAccessSessions: state.documentAccessSessions.map((s) =>
        s.id === session.id ? updatedSession : s
      ),
      documentAccessRequests: nextRequests,
      documentAccessApprovals: nextApprovals,
      documentAccessEvents: events,
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 11. PRIVATE STORAGE DIRECT ACCESS GUARD
 * Ensures no one can fetch a private medical storage path directly without owning patient role
 * or an active verified document access session covering that exact document.
 */
export function engineAttemptDirectStorageAccess(
  state: MediFlowState,
  params: {
    actor: ActorContext;
    storagePath: string;
    sessionId?: string;
  },
  now = new Date()
): EngineActionResult<{ authorized: boolean; document?: PatientDocument }> {
  const freshState = engineExpireDocumentSessions(state, now);
  const nowIso = now.toISOString();

  const doc = freshState.documents.find((d) => d.storagePath === params.storagePath);
  if (!doc) {
    return {
      ok: false,
      message: 'Private storage object not found.',
      data: { authorized: false },
      state: freshState,
    };
  }

  // Owning patient may access their own private document
  if (params.actor.role === 'patient' && params.actor.userId === doc.patientId) {
    return {
      ok: true,
      message: 'Authorized for owning patient.',
      data: { authorized: true, document: doc },
      state: freshState,
    };
  }

  // Doctor MUST present an active verified session covering this document
  if (params.actor.role === 'doctor' && params.sessionId) {
    const res = engineRetrieveAuthorizedDocuments(
      freshState,
      {
        actor: params.actor,
        sessionId: params.sessionId,
        action: 'VIEW_DOCUMENT',
        documentId: doc.id,
      },
      now
    );
    if (res.ok && res.data?.document) {
      return {
        ok: true,
        message: 'Authorized via active verified patient document session.',
        data: { authorized: true, document: res.data.document },
        state: res.state,
      };
    }
    return {
      ok: false,
      message: res.message,
      data: { authorized: false },
      state: res.state,
    };
  }

  // All other direct storage URL attempts (including unauthorized doctors, pharmacists, or other patients) are strictly blocked
  const events = appendAuditEvent(
    freshState.documentAccessEvents,
    {
      eventType: 'UNAUTHORIZED_ACCESS_BLOCKED',
      patientId: doc.patientId,
      doctorId: params.actor.role === 'doctor' ? params.actor.userId : undefined,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      hospitalId: doc.hospitalId ?? freshState.activeHospitalId,
      branchId: doc.branchId ?? freshState.activeBranchId,
      documentIds: [doc.id],
      outcome: 'DENIED',
      details: `Direct private storage access blocked for ${params.actor.name} (${params.actor.role}) on path ${params.storagePath}.`,
      securityMetadata: {
        blockedReason: 'DIRECT_STORAGE_URL_BLOCKED',
        storagePathAttempted: params.storagePath,
      },
    },
    nowIso
  );

  return {
    ok: false,
    message:
      'Direct private storage URL access is denied. Patient authorization and an active verified session are required.',
    data: { authorized: false },
    state: { ...freshState, documentAccessEvents: events, lastUpdated: nowIso },
  };
}
