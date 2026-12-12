import { getFirebaseAppCheckToken, getFreshIdToken } from '../lib/firebaseClient';

export interface ServerAuthProfile {
  uid: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  phone: string | null;
  platformRole:
    | 'platform_super_admin'
    | 'hospital_admin'
    | 'receptionist'
    | 'doctor'
    | 'pharmacist'
    | 'patient';
  active: boolean;
  memberships: Array<{
    id: string;
    hospitalId: string;
    branchId: string | null;
    role: 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist' | 'patient';
    active: boolean;
    hospitalStatus: string;
    hospitalOperationalActive: boolean;
  }>;
  patientId: string | null;
  doctorId: string | null;
  patientRegistrations?: Array<{
    id: string;
    patientId: string;
    hospitalId: string;
    primaryBranchId: string | null;
    registrationStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED';
    active: boolean;
    hospitalStatus: string;
    hospitalOperationalActive: boolean;
  }>;
  mfaVerified?: boolean;
  mfaFactor?: string | null;
  mfaRequired?: boolean;
  mfaRecommended?: boolean;
  idleTimeoutMinutes?: number;
  absoluteSessionMaxHours?: number;
  newDeviceAlert?: {
    detected: boolean;
    deviceFingerprint: string;
    detectedAt: string;
    userAgentSummary: string;
    message?: string;
  } | null;
  databaseConfigured?: boolean;
  authSource: 'firebase-id-token';
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { idTokenOverride?: string; skipAuth?: boolean } = {}
): Promise<ApiResponse<T>> {
  const { idTokenOverride, skipAuth = false, headers: customHeaders, ...fetchOpts } = options;

  const execute = async (forceRefresh: boolean): Promise<Response> => {
    const headers = new Headers(customHeaders);
    if (!headers.has('Content-Type') && fetchOpts.body && typeof fetchOpts.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }

    if (!skipAuth) {
      const token = idTokenOverride || (await getFreshIdToken(forceRefresh));
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }

    // App Check token (best effort; server enforces it only when APP_CHECK_ENFORCE=true)
    try {
      const appCheckToken = await getFirebaseAppCheckToken();
      if (appCheckToken) headers.set('X-Firebase-AppCheck', appCheckToken);
    } catch {
      // App Check not configured
    }

    return fetch(url, { ...fetchOpts, headers });
  };

  try {
    let res = await execute(false);
    let contentType = res.headers.get('content-type') || '';
    let payload = contentType.includes('application/json')
      ? ((await res.json()) as Record<string, unknown>)
      : undefined;

    if (
      res.status === 401 &&
      !skipAuth &&
      !idTokenOverride &&
      payload?.code !== 'AUTH_SESSION_REVOKED'
    ) {
      res = await execute(true);
      contentType = res.headers.get('content-type') || '';
      payload = contentType.includes('application/json')
        ? ((await res.json()) as Record<string, unknown>)
        : undefined;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          (typeof payload?.error === 'string' && payload.error) ||
          `Request failed with status ${res.status}.`,
        code: typeof payload?.code === 'string' ? payload.code : undefined,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: payload as T,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error reaching Waitless Turn API.',
    };
  }
}

// =========================================================================
// AUTH & REALTIME IDENTITY BRIDGE
// =========================================================================

export async function fetchAuthenticatedProfile(
  idTokenOverride?: string
): Promise<ApiResponse<ServerAuthProfile>> {
  return apiFetch<ServerAuthProfile>('/api/auth/me', {
    method: 'GET',
    idTokenOverride,
  });
}

export async function updateAuthenticatedProfileApi(payload: {
  fullName?: string;
  phone?: string;
}): Promise<ApiResponse<{ ok: boolean; fullName: string; phone: string | null }>> {
  return apiFetch('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function fetchRealtimeBridgeToken(): Promise<
  ApiResponse<{
    mode: 'supabase-jwt-bridge' | 'firebase-third-party-auth';
    token: string | null;
    expiresAt?: string;
  }>
> {
  return apiFetch('/api/auth/realtime-token', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function auditLogoutApi(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout-audit', { method: 'POST' });
  } catch {
    // non-fatal audit call on logout
  }
}

// =========================================================================
// AUTHORITATIVE POSTGRESQL WORKSPACE BOOTSTRAP & RECONCILIATION
// =========================================================================

export interface WorkspaceTablesPayload {
  configured: boolean;
  syncedAt?: string;
  reconciledAt?: string;
  tables: Record<string, unknown[]>;
}

export async function fetchWorkspaceBootstrap(
  idTokenOverride?: string
): Promise<ApiResponse<WorkspaceTablesPayload>> {
  return apiFetch<WorkspaceTablesPayload>('/api/workspace/bootstrap', {
    method: 'GET',
    idTokenOverride,
  });
}

export async function reconcileWorkspaceTables(
  tables: string[]
): Promise<ApiResponse<WorkspaceTablesPayload>> {
  const qs = tables.length > 0 ? `?tables=${encodeURIComponent(tables.join(','))}` : '';
  return apiFetch<WorkspaceTablesPayload>(`/api/workspace/reconcile${qs}`, {
    method: 'GET',
  });
}

// =========================================================================
// WORKFLOW 1: HOSPITAL ONBOARDING, DOCUMENTS, APPROVAL & STATUS
// =========================================================================

export async function generateHospitalIdsApi(): Promise<
  ApiResponse<{
    hospitalUuid: string;
    mediflowRegNumber: string;
    branchUuid: string;
    branchCode: string;
    nextSequence?: number;
  }>
> {
  return apiFetch('/api/platform/hospitals/generate-id', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function submitHospitalApplicationApi(payload: {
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
  applicantName?: string;
  applicantRole?: string;
  applicantPhone?: string;
  status?: 'DRAFT' | 'SUBMITTED' | 'RESUBMITTED';
}): Promise<ApiResponse<{ application: Record<string, unknown> }>> {
  return apiFetch('/api/platform/applications', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function decideHospitalApplicationApi(
  applicationId: string,
  decision: 'APPROVED' | 'REJECTED' | 'ADDITIONAL_DOCUMENTS_REQUIRED' | 'PENDING_REVIEW',
  notes?: string
): Promise<ApiResponse<{ application: Record<string, unknown>; hospital?: Record<string, unknown> }>> {
  return apiFetch(`/api/platform/applications/${encodeURIComponent(applicationId)}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision, notes }),
  });
}

export async function setHospitalStatusApi(
  hospitalId: string,
  action: 'ACTIVATE' | 'SUSPEND' | 'DEACTIVATE',
  reason: string
): Promise<ApiResponse<{ hospital: Record<string, unknown> }>> {
  return apiFetch(`/api/platform/hospitals/${encodeURIComponent(hospitalId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ action, reason }),
  });
}

export async function assignHospitalAdminApi(payload: {
  hospitalId: string;
  targetUid: string;
  branchId?: string;
}): Promise<ApiResponse<{ membership: Record<string, unknown> }>> {
  return apiFetch('/api/platform/admins/assign', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function revokeHospitalAdminApi(
  membershipId: string
): Promise<ApiResponse<{ membership: Record<string, unknown> }>> {
  return apiFetch(`/api/platform/admins/${encodeURIComponent(membershipId)}/revoke`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function uploadPrivateVerificationDocApi(payload: {
  applicationId: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
  documentType?: string;
}): Promise<
  ApiResponse<{
    docId: string;
    storageKey: string;
    fileSizeBytes: number;
    storageBackend?: string;
  }>
> {
  return apiFetch('/api/platform/documents/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// =========================================================================
// WORKFLOW 2 & 3: BRANCHES, DEPARTMENTS, STAFF & DOCTORS
// =========================================================================

export async function createBranchApi(
  hospitalId: string,
  payload: {
    name: string;
    code: string;
    address?: string;
    city?: string;
    phone?: string;
    opdHours?: string;
    emergencyHours?: string;
  }
): Promise<ApiResponse<{ branch: Record<string, unknown> }>> {
  return apiFetch(`/api/hospitals/${encodeURIComponent(hospitalId)}/branches`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createDepartmentApi(
  hospitalId: string,
  payload: {
    branchId: string;
    name: string;
    floor?: string;
    wing?: string;
    description?: string;
  }
): Promise<ApiResponse<{ department: Record<string, unknown> }>> {
  return apiFetch(`/api/hospitals/${encodeURIComponent(hospitalId)}/departments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createStaffApi(
  hospitalId: string,
  payload: {
    branchId: string;
    fullName: string;
    email: string;
    phone?: string;
    staffRole: string;
    userUid?: string;
  }
): Promise<ApiResponse<{ staff: Record<string, unknown> }>> {
  return apiFetch(`/api/hospitals/${encodeURIComponent(hospitalId)}/staff`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createDoctorApi(
  hospitalId: string,
  payload: {
    branchId: string;
    departmentId: string;
    fullName: string;
    email: string;
    phone?: string;
    specialization?: string;
    consultationFee?: number;
    roomNumber?: string;
  }
): Promise<ApiResponse<{ doctor: Record<string, unknown> }>> {
  return apiFetch(`/api/hospitals/${encodeURIComponent(hospitalId)}/doctors`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// =========================================================================
// WORKFLOW 5: APPOINTMENTS CREATE / RESCHEDULE / CANCEL
// =========================================================================

export async function createAppointmentApi(
  hospitalId: string,
  branchId: string,
  payload: {
    departmentId: string;
    doctorId: string;
    patientId: string;
    appointmentDate: string;
    timeSlot: string;
    reason?: string;
  }
): Promise<ApiResponse<{ appointment: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/appointments`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateAppointmentApi(
  hospitalId: string,
  branchId: string,
  appointmentId: string,
  payload: {
    status?: string;
    appointmentDate?: string;
    timeSlot?: string;
    cancellationReason?: string;
  }
): Promise<ApiResponse<{ appointment: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/appointments/${encodeURIComponent(appointmentId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

// =========================================================================
// WORKFLOW 6: QUEUE OPERATIONS (Check-in, Walk-in, Call, Start, Complete, Skip, No-show, Pause)
// =========================================================================

export async function queueEnqueueApi(
  hospitalId: string,
  branchId: string,
  sessionId: string,
  payload: {
    patientId: string;
    entryType: 'appointment' | 'walk-in';
    priority?: 'normal' | 'emergency';
    appointmentId?: string;
    visitId?: string;
    reason?: string;
  }
): Promise<ApiResponse<{ entry: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/queues/${encodeURIComponent(sessionId)}/enqueue`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function queueCallNextApi(
  hospitalId: string,
  branchId: string,
  sessionId: string,
  entryId?: string
): Promise<ApiResponse<{ entry: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/queues/${encodeURIComponent(sessionId)}/call-next`,
    {
      method: 'POST',
      body: JSON.stringify({ entryId }),
    }
  );
}

export async function queueTransitionApi(
  hospitalId: string,
  branchId: string,
  sessionId: string,
  action: 'start' | 'complete' | 'skip' | 'no-show',
  entryId?: string
): Promise<ApiResponse<{ entry: Record<string, unknown>; autoCalledNext: boolean }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/queues/${encodeURIComponent(sessionId)}/${action}`,
    {
      method: 'POST',
      body: JSON.stringify({ entryId }),
    }
  );
}

export async function queuePauseStateApi(
  hospitalId: string,
  branchId: string,
  sessionId: string,
  payload: { isPaused?: boolean; delayMinutes?: number }
): Promise<ApiResponse<{ session: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/queues/${encodeURIComponent(sessionId)}/pause-state`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

// =========================================================================
// WORKFLOW 7: NOTIFICATIONS
// =========================================================================

export async function markNotificationReadApi(
  notificationId: string
): Promise<ApiResponse<{ notification: Record<string, unknown> }>> {
  return apiFetch(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
}

// =========================================================================
// WORKFLOW 8: PRIVATE MEDICAL RECORDS & CONSENT WORKFLOW
// =========================================================================

export async function uploadPrivateMedicalDocApi(payload: {
  hospitalId: string;
  branchId: string;
  patientId: string;
  category: string;
  title: string;
  summary?: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
}): Promise<
  ApiResponse<{
    documentId: string;
    storagePath: string;
    isPrivate: boolean;
    storageBackend: string;
  }>
> {
  return apiFetch('/api/medical-records/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function requestMedicalDocAccessApi(payload: {
  hospitalId: string;
  branchId: string;
  departmentId: string;
  patientId: string;
  requestedCategories: string[];
  reason: string;
}): Promise<ApiResponse<{ request: Record<string, unknown> }>> {
  return apiFetch('/api/medical-records/requests', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function approveMedicalDocAccessApi(
  requestId: string,
  approvedCategories: string[]
): Promise<
  ApiResponse<{
    oneTimeAuthorizationCode: string;
    expiresAt: string;
    approvedCategories: string[];
  }>
> {
  return apiFetch(`/api/medical-records/requests/${encodeURIComponent(requestId)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ approvedCategories }),
  });
}

export async function verifyMedicalDocCodeApi(
  requestId: string,
  rawCode: string
): Promise<ApiResponse<{ session: Record<string, unknown> }>> {
  return apiFetch(`/api/medical-records/requests/${encodeURIComponent(requestId)}/verify-code`, {
    method: 'POST',
    body: JSON.stringify({ rawCode }),
  });
}

export async function revokeMedicalDocSessionApi(
  sessionId: string,
  reason?: string
): Promise<ApiResponse<{ session: Record<string, unknown> }>> {
  return apiFetch(`/api/medical-records/sessions/${encodeURIComponent(sessionId)}/revoke`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function getMedicalDocSignedUrlApi(
  documentId: string
): Promise<ApiResponse<{ signedUrl: string; expiresAt: string }>> {
  return apiFetch(`/api/medical-records/${encodeURIComponent(documentId)}/signed-url`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function revokeMedicalDocApi(
  documentId: string
): Promise<ApiResponse<{ ok: boolean }>> {
  return apiFetch(`/api/medical-records/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
  });
}

// =========================================================================
// WORKFLOW 9: PHARMACY ORDERS, PAYMENTS & INVENTORY
// =========================================================================

export async function submitPharmacyOrderApi(
  hospitalId: string,
  branchId: string,
  payload: {
    pharmacyStoreId: string;
    patientId: string;
    fulfilmentMode: string;
    orderMethod: string;
    notes?: string;
  }
): Promise<ApiResponse<{ order: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/pharmacy/orders`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updatePharmacyOrderStatusApi(
  hospitalId: string,
  branchId: string,
  orderId: string,
  payload: { status: string; pharmacistNotes?: string }
): Promise<ApiResponse<{ order: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/pharmacy/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export async function addPharmacyInventoryApi(
  hospitalId: string,
  branchId: string,
  payload: {
    pharmacyStoreId: string;
    medicineName: string;
    genericName?: string;
    batchNumber?: string;
    expiryDate?: string;
    quantityOnHand: number;
    reorderThreshold?: number;
    unitPriceCents: number;
    prescriptionRequired?: boolean;
  }
): Promise<ApiResponse<{ item: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/pharmacy/inventory`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function adjustPharmacyInventoryApi(
  hospitalId: string,
  branchId: string,
  inventoryItemId: string,
  payload: {
    quantityDelta: number;
    changeType: string;
    referenceOrderId?: string;
    notes?: string;
  }
): Promise<ApiResponse<{ item: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/pharmacy/inventory/${encodeURIComponent(inventoryItemId)}/adjust`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function recordPharmacyPaymentApi(
  hospitalId: string,
  branchId: string,
  payload: {
    billId: string;
    patientId: string;
    amountCents: number;
    paymentMethod: string;
    idempotencyKey: string;
  }
): Promise<ApiResponse<{ payment: Record<string, unknown>; duplicate?: boolean }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/pharmacy/payments`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

// =========================================================================
// WORKFLOW 10: HOSPITAL PROMOTIONS
// =========================================================================

export async function createPromotionApi(
  hospitalId: string,
  payload: {
    branchId?: string;
    title: string;
    description?: string;
    category?: string;
    ctaLabel?: string;
    validFrom?: string;
    validUntil?: string;
  }
): Promise<ApiResponse<{ promotion: Record<string, unknown> }>> {
  return apiFetch(`/api/hospitals/${encodeURIComponent(hospitalId)}/promotions`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deletePromotionApi(
  hospitalId: string,
  promotionId: string
): Promise<ApiResponse<{ ok: boolean }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/promotions/${encodeURIComponent(promotionId)}`,
    {
      method: 'DELETE',
    }
  );
}

// =========================================================================
// OPERATIONAL AI ASSISTANT
// =========================================================================

export async function sendAiChatApi(payload: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  language: string;
}): Promise<
  ApiResponse<{
    reply: string;
    mode: string;
    guardrailTriggered?: boolean;
  }>
> {
  return apiFetch('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// =========================================================================
// MODULE 1 & 10: MULTI-HOSPITAL CONTEXT SWITCHER, LOGIN HISTORY & REVOCATION
// =========================================================================

export interface AuthorizedBranchContextDto {
  branchId: string;
  branchName: string;
  role: 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist' | 'patient';
  membershipId: string;
}

export interface AuthorizedHospitalContextDto {
  hospitalId: string;
  hospitalName: string;
  hospitalCode: string;
  defaultRole: 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist' | 'patient';
  allBranchesAccess: boolean;
  branches: AuthorizedBranchContextDto[];
}

export async function fetchAuthorizedContextsApi(): Promise<
  ApiResponse<{
    uid: string;
    platformRole: string;
    contexts: AuthorizedHospitalContextDto[];
  }>
> {
  return apiFetch('/api/auth/contexts', { method: 'GET' });
}

export async function switchWorkspaceContextApi(
  hospitalId: string,
  branchId?: string | null
): Promise<
  ApiResponse<{
    authorized: boolean;
    hospitalId: string;
    branchId: string | null;
    effectiveRole: string;
    allBranchesAccess?: boolean;
    hospitalName?: string | null;
  }>
> {
  return apiFetch('/api/auth/switch-context', {
    method: 'POST',
    body: JSON.stringify({ hospitalId, branchId: branchId ?? null }),
  });
}

export async function fetchLoginHistoryApi(): Promise<
  ApiResponse<{
    history: Array<{
      id: string;
      surface: string;
      auth_provider: string;
      mfa_verified: boolean;
      outcome: string;
      failure_reason: string | null;
      created_at: string;
    }>;
    persisted: boolean;
  }>
> {
  return apiFetch('/api/auth/login-history', { method: 'GET' });
}

export async function revokeAllSessionsApi(
  reason?: string,
  targetUid?: string
): Promise<ApiResponse<{ ok: boolean; targetUid: string; revokedBefore: string }>> {
  return apiFetch('/api/auth/revoke-sessions', {
    method: 'POST',
    body: JSON.stringify({ reason, targetUid }),
  });
}

// =========================================================================
// MODULE 4: HOSPITAL ADMIN ANALYTICS (PostgreSQL-backed)
// =========================================================================

export interface HospitalAnalyticsReport {
  hospitalId: string;
  branchId: string | null;
  period: 'daily' | 'monthly' | 'annual';
  range: { startIso: string; endIso: string; prevStartIso: string; prevEndIso: string };
  generatedAt: string;
  source: 'postgresql' | 'demo-state';
  summary: {
    patientRegistrations: number;
    patientRegistrationsDeltaPct: number | null;
    appointments: number;
    appointmentsDeltaPct: number | null;
    consultations: number;
    avgWaitTimeMinutes: number;
    waitSampleSize: number;
    pharmacyOrders: number;
    pharmacyDispensed: number;
    inventoryUnitsConsumed: number;
    inventoryUnitsRestocked: number;
    paymentRevenue: number;
    paymentRevenueDeltaPct: number | null;
    paymentTransactions: number;
  };
  departmentPerformance: Array<{ name: string; appointments: number; completed: number }>;
  doctorUtilization: Array<{
    doctorId: string;
    doctorName: string;
    specialty: string;
    appointments: number;
    consultations: number;
    completionRatePct: number;
  }>;
  timeline: Array<{
    label: string;
    registrations: number;
    appointments: number;
    consultations: number;
    revenue: number;
  }>;
  /** 'basic' until the platform owner switches the Analytics add-on on for this hospital. */
  tier?: 'basic' | 'advanced';
  advancedLocked?: boolean;
  advanced?: {
    completionRatePct: number;
    noShowRatePct: number;
    cancellationRatePct: number;
    statusBreakdown: Array<{ status: string; count: number }>;
  } | null;
}

export async function fetchHospitalAnalyticsApi(
  hospitalId: string,
  params: {
    period: 'daily' | 'monthly' | 'annual';
    startDate?: string;
    endDate?: string;
    branchId?: string;
  }
): Promise<ApiResponse<HospitalAnalyticsReport>> {
  const qs = new URLSearchParams({ period: params.period });
  if (params.startDate) qs.set('startDate', params.startDate);
  if (params.endDate) qs.set('endDate', params.endDate);
  if (params.branchId) qs.set('branchId', params.branchId);
  return apiFetch<HospitalAnalyticsReport>(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/analytics?${qs.toString()}`,
    { method: 'GET' }
  );
}

// =========================================================================
// MODULE 5: SEPARATE PLATFORM CONTROL CENTER APIs
// =========================================================================

export async function fetchControlCenterOverviewApi(
  idTokenOverride?: string
): Promise<ApiResponse<Record<string, unknown>>> {
  return apiFetch('/api/control-center/overview', {
    method: 'GET',
    idTokenOverride,
  });
}

export async function fetchControlCenterAuditLogsApi(
  limit = 100,
  action?: string
): Promise<ApiResponse<{ generatedAt: string; logs: Array<Record<string, unknown>> }>> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (action) qs.set('action', action);
  return apiFetch(`/api/control-center/audit-logs?${qs.toString()}`, { method: 'GET' });
}

export async function fetchControlCenterHealthApi(): Promise<
  ApiResponse<Record<string, unknown>>
> {
  return apiFetch('/api/control-center/health', { method: 'GET' });
}

export async function updateHospitalSubscriptionApi(
  hospitalId: string,
  payload: {
    planTier: string;
    status: string;
    seatLimit: number;
    branchLimit: number;
    monthlyPriceCents: number;
  }
): Promise<ApiResponse<{ ok: boolean; subscription: Record<string, unknown> }>> {
  return apiFetch(`/api/control-center/subscriptions/${encodeURIComponent(hospitalId)}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// =========================================================================
// MODULE 6: MEDIFLOW INDOOR NAVIGATION APIs
// =========================================================================

export async function fetchIndoorNavigationGraphApi(
  hospitalId: string,
  branchId: string
): Promise<ApiResponse<Record<string, unknown>>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/navigation/graph`,
    { method: 'GET' }
  );
}

export async function saveIndoorFloorApi(
  hospitalId: string,
  branchId: string,
  payload: {
    floorNumber: number;
    floorName: string;
    mapWidthMeters?: number;
    mapHeightMeters?: number;
    floorPlanFileName?: string;
    floorPlanMimeType?: string;
    floorPlanBase64?: string;
  }
): Promise<ApiResponse<{ floor: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/navigation/floors`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

export async function createIndoorNodeApi(
  hospitalId: string,
  branchId: string,
  payload: {
    floorId: string;
    locationName: string;
    locationType: string;
    x: number;
    y: number;
    description?: string;
    wheelchairAccessible?: boolean;
    isPublic?: boolean;
    landmarkFileName?: string;
    landmarkMimeType?: string;
    landmarkBase64?: string;
  }
): Promise<ApiResponse<{ node: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/navigation/nodes`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

export async function deleteIndoorNodeApi(
  hospitalId: string,
  branchId: string,
  nodeId: string
): Promise<ApiResponse<{ ok: boolean }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/navigation/nodes/${encodeURIComponent(nodeId)}`,
    { method: 'DELETE' }
  );
}

export async function createIndoorEdgeApi(
  hospitalId: string,
  branchId: string,
  payload: {
    fromNodeId: string;
    toNodeId: string;
    distanceMeters: number;
    wheelchairAccessible?: boolean;
    transitionType?: 'WALKWAY' | 'ELEVATOR' | 'STAIRS' | 'RAMP';
    bidirectional?: boolean;
  }
): Promise<ApiResponse<{ edge: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/navigation/edges`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

export async function registerIndoorBeaconApi(
  hospitalId: string,
  branchId: string,
  payload: {
    floorId: string;
    nodeId?: string;
    protocol: 'BLE_IBEACON' | 'BLE_EDDYSTONE' | 'WIFI_RTT' | 'UWB';
    hardwareIdentifier: string;
    x: number;
    y: number;
    txPowerDbm?: number;
  }
): Promise<ApiResponse<{ beacon: Record<string, unknown> }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/branches/${encodeURIComponent(branchId)}/navigation/beacons`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}


export interface SecurityActivityEvent {
  id: string;
  action: string;
  outcome: string;
  actorEmail: string | null;
  actorRole: string | null;
  createdAt: string;
  ipHash: string | null;
  userAgent: string | null;
}

export async function getSecurityActivityApi(): Promise<ApiResponse<{ events: SecurityActivityEvent[] }>> {
  return apiFetch('/api/platform/security-activity');
}

/* ---------- Patient hospital access (patient requests -> front desk verifies) ---------- */

export interface HospitalDirectoryEntry {
  id: string;
  name: string;
  branches: Array<{ id: string; name: string }>;
}

export interface MyHospitalRegistration {
  id: string;
  hospital_id: string;
  primary_branch_id: string | null;
  hospital_mrn: string | null;
  registration_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED';
  active: boolean;
  requested_at: string | null;
  decision_reason: string | null;
  hospitals?: { display_name?: string } | null;
}

export interface PatientRegistrationRequest {
  id: string;
  patient_id: string;
  hospital_id: string;
  primary_branch_id: string | null;
  hospital_mrn: string | null;
  registration_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED';
  active: boolean;
  requested_at: string | null;
  approved_at: string | null;
  decision_reason: string | null;
  patients?: { id: string; full_name?: string; email?: string; phone?: string } | null;
}

export async function fetchHospitalDirectoryApi(): Promise<ApiResponse<{ hospitals: HospitalDirectoryEntry[] }>> {
  return apiFetch('/api/patients/hospital-directory', { method: 'GET' });
}

export async function fetchMyHospitalRegistrationsApi(): Promise<ApiResponse<{ registrations: MyHospitalRegistration[] }>> {
  return apiFetch('/api/patients/hospital-registrations', { method: 'GET' });
}

export async function requestHospitalRegistrationApi(payload: {
  hospitalId: string;
  branchId: string;
}): Promise<ApiResponse<{ status: string; approvalRequired: boolean }>> {
  return apiFetch('/api/patients/hospital-registrations', { method: 'POST', body: JSON.stringify(payload) });
}

export async function fetchPatientRegistrationRequestsApi(
  hospitalId: string,
  status?: string
): Promise<ApiResponse<{ registrations: PatientRegistrationRequest[] }>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiFetch(`/api/hospitals/${encodeURIComponent(hospitalId)}/patient-registrations${qs}`, { method: 'GET' });
}

export async function decidePatientRegistrationApi(
  hospitalId: string,
  registrationId: string,
  payload: { status: 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED'; reason?: string; identityVerified?: boolean }
): Promise<ApiResponse<{ ok: boolean; status: string }>> {
  return apiFetch(
    `/api/hospitals/${encodeURIComponent(hospitalId)}/patient-registrations/${encodeURIComponent(registrationId)}/decision`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

/** Owner-only: submits the typed secret phrase. Every failure looks identical (404). */
export async function knockOwnerEntryApi(phrase: string): Promise<boolean> {
  try {
    const res = await apiFetch<{ ok: boolean }>('/api/owner-entry/knock', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ phrase }),
    });
    return res.ok && res.data?.ok === true;
  } catch {
    return false;
  }
}
