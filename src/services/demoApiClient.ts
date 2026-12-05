/**
 * Frontend API Client for the Isolated WaitLessTurn Server-Side Demo Environment.
 *
 * SECURITY:
 * - Demo session Bearer tokens are kept strictly in JavaScript memory (NEVER localStorage/sessionStorage).
 * - Roles, UIDs, and hospital tenant boundaries are issued & verified exclusively on the server.
 */

export type DemoRole =
  | 'platform_super_admin'
  | 'hospital_admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

export type DemoAccountKey =
  | 'super-admin'
  | 'hospital-admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient'
  | 'doctor-cardiology'
  | 'patient-sneha'
  | 'patient-pending'
  | 'patient-rejected'
  | 'patient-suspended';

export interface DemoAccountSummary {
  accountKey: DemoAccountKey;
  name: string;
  email: string;
  phone?: string;
  role: DemoRole;
  portalLabel: string;
  department?: string;
  patientCode?: string;
  description: string;
}

export interface DemoDepartment {
  id: string;
  hospitalId: string;
  branchId: string;
  name: string;
  code: string;
  floor: string;
  wing: string;
  description: string;
}

export interface DemoHospitalInfo {
  id: string;
  name: string;
  registrationNumber: string;
  branchId: string;
  branchName: string;
  address: string;
  operatingHours: string;
  departments: DemoDepartment[];
}

export interface DemoDoctor {
  id: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  departmentName: string;
  name: string;
  email: string;
  phone: string;
  specialization: string;
  availability: 'Available' | 'In Consultation' | 'On Break' | 'Off Duty';
  avgConsultationMinutes: number;
  consultationFeeInr: number;
  roomNumber: string;
  workingSlots: string[];
  unavailableSlots: string[];
}

export interface DemoPatient {
  id: string;
  code: string;
  hospitalId: string;
  branchId: string;
  name: string;
  email: string;
  phone: string;
  age: number;
  gender: 'Male' | 'Female' | 'Non-binary';
  bloodGroup: string;
  approvalStatus: 'Approved' | 'Pending' | 'Rejected' | 'Suspended';
  approvedHospitalIds: string[];
  rejectionOrSuspensionReason?: string;
  medicalHistorySummary: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DemoAppointment {
  id: string;
  bookingCode: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  departmentName: string;
  doctorId: string;
  doctorName: string;
  patientId: string;
  patientCode: string;
  patientName: string;
  date: string;
  timeSlot: string;
  reason: string;
  status:
    | 'Pending Approval'
    | 'Confirmed'
    | 'Waiting'
    | 'Checked In'
    | 'In Consultation'
    | 'Completed'
    | 'Cancelled';
  paymentStatus: 'UNVERIFIED' | 'VERIFIED';
  paymentVerifiedBy?: string;
  paymentVerifiedAt?: string;
  paymentMethodNote?: string;
  queueToken?: string;
  queueEntryId?: string;
  followUpId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoQueueItem {
  id: string;
  token: string;
  tokenSequence: number;
  hospitalId: string;
  branchId: string;
  doctorId: string;
  doctorName: string;
  departmentName: string;
  patientId: string;
  patientName: string;
  appointmentId?: string;
  status: 'Waiting' | 'In Consultation' | 'Completed' | 'Cancelled';
  checkedInAt: string;
  startedAt?: string;
  completedAt?: string;
  queuePosition: number;
  patientsAhead: number;
  estimatedWaitMinutes: number;
  doctorAvailability: DemoDoctor['availability'];
  nowServingToken: string | null;
}

export interface DemoConsultationNote {
  id: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  clinicalNotes: string;
  diagnosis: string;
  prescriptionId?: string;
  createdAt: string;
}

export interface DemoPrescriptionItem {
  inventoryItemId: string;
  medicineName: string;
  dosage: string;
  quantity: number;
  unitPriceInr: number;
}

export interface DemoPrescription {
  id: string;
  rxNumber: string;
  consultationId: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  diagnosis: string;
  notes: string;
  items: DemoPrescriptionItem[];
  createdAt: string;
}

export interface DemoPharmacyInventoryItem {
  id: string;
  hospitalId: string;
  branchId: string;
  name: string;
  category: string;
  stock: number;
  priceInr: number;
  reorderLevel: number;
  updatedAt: string;
}

export interface DemoPharmacyOrder {
  id: string;
  orderCode: string;
  prescriptionId: string;
  rxNumber: string;
  patientId: string;
  patientName: string;
  doctorName: string;
  items: DemoPrescriptionItem[];
  totalAmountInr: number;
  status: 'Pending' | 'In Review' | 'Preparing' | 'Dispensed';
  dispensedBy?: string;
  dispensedAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoFollowUpRequest {
  id: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  departmentId: string;
  departmentName: string;
  recommendedDate: string;
  recommendedSlot: string;
  reason: string;
  status: 'Pending' | 'Accepted' | 'Declined' | 'Reschedule Requested';
  patientResponseNote?: string;
  requestedRescheduleDate?: string;
  requestedRescheduleSlot?: string;
  createdAppointmentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoMedicalDocumentMeta {
  id: string;
  hospitalId: string;
  branchId: string;
  patientId: string;
  patientName: string;
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageKey: string;
  uploadedByUid: string;
  uploadedByName: string;
  authorizedDoctorIds: string[];
  createdAt: string;
}

export interface DemoNotification {
  id: string;
  eventType: string;
  title: string;
  message: string;
  recipientRoles: DemoRole[];
  patientId?: string;
  doctorId?: string;
  relatedId?: string;
  readByUids: string[];
  createdAt: string;
  deliveryChannel: 'IN_APP_REALTIME';
}

export interface DemoAuditLog {
  id: string;
  isDemo: true;
  actorUid: string;
  actorEmail: string;
  actorRole: DemoRole;
  action: string;
  targetType: string;
  targetId: string;
  outcome: 'SUCCESS' | 'DENIED';
  summary: string;
  createdAt: string;
}

export interface DemoWorkflowTracker {
  id: string;
  number: number;
  title: string;
  status: 'Not Started' | 'In Progress' | 'Passed' | 'Failed';
  summary: string;
  lastUpdatedAt: string | null;
}

export interface DemoDashboardMetrics {
  registeredPatients: number;
  approvedPatients: number;
  pendingRegistrations: number;
  appointmentsToday: number;
  waitingPatients: number;
  inConsultation: number;
  completedConsultations: number;
  pendingPrescriptions: number;
  pharmacyOrders: number;
  dispensedOrders: number;
  pendingFollowUps: number;
  medicalDocuments: number;
  notificationsGenerated: number;
  auditEventsLogged: number;
}

export interface DemoOverviewResponse {
  hospital: DemoHospitalInfo;
  accounts: DemoAccountSummary[];
  metrics: DemoDashboardMetrics;
  workflows: DemoWorkflowTracker[];
  liveQueue: DemoQueueItem[];
  doctors: DemoDoctor[];
  resetCount: number;
  lastResetAt: string;
  storageMode: string;
}

export interface DemoServerState {
  session: {
    accountKey: DemoAccountKey;
    uid: string;
    name: string;
    email: string;
    phone?: string;
    role: DemoRole;
    portalLabel: string;
    hospitalId: string;
    branchId: string;
    doctorId?: string;
    patientId?: string;
    patientCode?: string;
  };
  hospital: DemoHospitalInfo;
  doctors: DemoDoctor[];
  patients: DemoPatient[];
  appointments: DemoAppointment[];
  queueEntries: DemoQueueItem[];
  consultations: DemoConsultationNote[];
  prescriptions: DemoPrescription[];
  pharmacyInventory: DemoPharmacyInventoryItem[];
  pharmacyOrders: DemoPharmacyOrder[];
  followUps: DemoFollowUpRequest[];
  documents: DemoMedicalDocumentMeta[];
  notifications: DemoNotification[];
  auditLogs: DemoAuditLog[];
  metrics: DemoDashboardMetrics;
  workflows: DemoWorkflowTracker[];
  resetCount: number;
  lastResetAt: string;
}

export interface DemoApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
}

// Memory-only token holder (NEVER persisted in localStorage or sessionStorage)
let inMemoryDemoToken: string | null = null;

export function getInMemoryDemoToken(): string | null {
  return inMemoryDemoToken;
}

export function setInMemoryDemoToken(token: string | null): void {
  inMemoryDemoToken = token;
}

async function demoFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean; overrideToken?: string } = {}
): Promise<DemoApiResult<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const token = options.overrideToken ?? (options.auth ? inMemoryDemoToken : null);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error || `Request failed (${res.status})`,
        code: parsed?.code,
      };
    }
    return {
      ok: true,
      status: res.status,
      data: parsed as T,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error connecting to demo server.',
    };
  }
}

export function fetchDemoOverviewApi() {
  return demoFetch<DemoOverviewResponse>('/api/demo/overview');
}

export async function createDemoSessionApi(accountKey: DemoAccountKey) {
  const res = await demoFetch<{
    token: string;
    expiresAt: string;
    session: DemoServerState['session'];
    state: DemoServerState;
  }>('/api/demo/session', {
    method: 'POST',
    body: { accountKey },
  });
  if (res.ok && res.data?.token) {
    setInMemoryDemoToken(res.data.token);
  }
  return res;
}

export function fetchDemoStateApi(overrideToken?: string) {
  return demoFetch<DemoServerState>('/api/demo/state', { auth: true, overrideToken });
}

export function resetDemoEnvironmentApi() {
  return demoFetch<{
    ok: true;
    resetCount: number;
    lastResetAt: string;
    supabaseSynced: boolean;
    overview: DemoOverviewResponse;
  }>('/api/demo/reset', {
    method: 'POST',
    auth: Boolean(inMemoryDemoToken),
    body: { confirm: true },
  });
}

// WF1
export function demoSubmitRegistrationApi(input: {
  name: string;
  email: string;
  phone: string;
  age?: number;
  gender?: 'Male' | 'Female' | 'Non-binary';
  bloodGroup?: string;
}) {
  return demoFetch<{ patient: DemoPatient }>('/api/demo/registrations', {
    method: 'POST',
    auth: true,
    body: input,
  });
}

export function demoDecideRegistrationApi(
  patientId: string,
  decision: 'Approved' | 'Rejected' | 'Suspended',
  reason?: string
) {
  return demoFetch<{ patient: DemoPatient }>(
    `/api/demo/registrations/${encodeURIComponent(patientId)}/decision`,
    {
      method: 'PATCH',
      auth: true,
      body: { decision, reason },
    }
  );
}

// WF2
export function demoGetSlotsApi(doctorId: string, date?: string) {
  const qs = new URLSearchParams({ doctorId, ...(date ? { date } : {}) }).toString();
  return demoFetch<{
    doctor: DemoDoctor;
    date: string;
    slots: Array<{ timeSlot: string; available: boolean; reason?: string }>;
  }>(`/api/demo/slots?${qs}`, { auth: true });
}

export function demoBookAppointmentApi(input: {
  doctorId: string;
  patientId?: string;
  date?: string;
  timeSlot: string;
  reason?: string;
}) {
  return demoFetch<{ appointment: DemoAppointment }>('/api/demo/appointments', {
    method: 'POST',
    auth: true,
    body: input,
  });
}

export function demoCancelAppointmentApi(appointmentId: string, reason?: string) {
  return demoFetch<{ appointment: DemoAppointment }>(
    `/api/demo/appointments/${encodeURIComponent(appointmentId)}/cancel`,
    {
      method: 'PATCH',
      auth: true,
      body: { reason },
    }
  );
}

// WF3
export function demoVerifyPaymentApi(appointmentId: string, paymentMethodNote?: string) {
  return demoFetch<{ appointment: DemoAppointment }>(
    `/api/demo/appointments/${encodeURIComponent(appointmentId)}/verify-payment`,
    {
      method: 'POST',
      auth: true,
      body: { paymentMethodNote },
    }
  );
}

export function demoCheckInAppointmentApi(appointmentId: string) {
  return demoFetch<{ appointment: DemoAppointment; queueEntry: DemoQueueItem }>(
    `/api/demo/appointments/${encodeURIComponent(appointmentId)}/check-in`,
    {
      method: 'POST',
      auth: true,
      body: {},
    }
  );
}

// WF4
export function demoCallNextApi(doctorId?: string) {
  return demoFetch<{ calledEntry: DemoQueueItem; queue: DemoQueueItem[] }>(
    '/api/demo/queue/call-next',
    {
      method: 'POST',
      auth: true,
      body: { doctorId },
    }
  );
}

export function demoCompleteQueueApi(entryId: string) {
  return demoFetch<{ completedEntry: DemoQueueItem; queue: DemoQueueItem[] }>(
    `/api/demo/queue/${encodeURIComponent(entryId)}/complete`,
    {
      method: 'POST',
      auth: true,
      body: {},
    }
  );
}

// WF5
export function demoRecordConsultationApi(input: {
  patientId: string;
  appointmentId?: string;
  queueEntryId?: string;
  clinicalNotes: string;
  diagnosis: string;
  completeQueue?: boolean;
  prescriptionItems?: Array<{
    inventoryItemId: string;
    dosage: string;
    quantity: number;
  }>;
}) {
  return demoFetch<{
    consultation: DemoConsultationNote;
    prescription?: DemoPrescription;
    pharmacyOrder?: DemoPharmacyOrder;
  }>('/api/demo/consultations', {
    method: 'POST',
    auth: true,
    body: input,
  });
}

// WF6
export function demoUpdatePharmacyOrderStatusApi(
  orderId: string,
  status: 'In Review' | 'Preparing' | 'Dispensed',
  notes?: string
) {
  return demoFetch<{ order: DemoPharmacyOrder; inventory: DemoPharmacyInventoryItem[] }>(
    `/api/demo/pharmacy/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: 'PATCH',
      auth: true,
      body: { status, notes },
    }
  );
}

// WF7
export function demoCreateFollowUpApi(input: {
  patientId: string;
  recommendedDate?: string;
  recommendedSlot: string;
  reason: string;
}) {
  return demoFetch<{ followUp: DemoFollowUpRequest }>('/api/demo/followups', {
    method: 'POST',
    auth: true,
    body: input,
  });
}

export function demoRespondFollowUpApi(
  followUpId: string,
  input: {
    action: 'accept' | 'decline' | 'reschedule';
    note?: string;
    preferredDate?: string;
    preferredSlot?: string;
  }
) {
  return demoFetch<{ followUp: DemoFollowUpRequest; appointment?: DemoAppointment }>(
    `/api/demo/followups/${encodeURIComponent(followUpId)}/respond`,
    {
      method: 'PATCH',
      auth: true,
      body: input,
    }
  );
}

// WF8
export function demoUploadDocumentApi(input: {
  title: string;
  category?: string;
  fileName?: string;
  contentText?: string;
  authorizedDoctorIds?: string[];
}) {
  return demoFetch<{ document: DemoMedicalDocumentMeta }>('/api/demo/documents', {
    method: 'POST',
    auth: true,
    body: input,
  });
}

export function demoRequestSignedDocUrlApi(documentId: string) {
  return demoFetch<{
    signedUrl: string;
    expiresAt: string;
    documentId: string;
    fileName: string;
  }>(`/api/demo/documents/${encodeURIComponent(documentId)}/signed-url`, {
    method: 'POST',
    auth: true,
    body: {},
  });
}

export async function demoFetchSignedDocContent(signedUrl: string): Promise<DemoApiResult<string>> {
  try {
    const res = await fetch(signedUrl);
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, error: 'Failed to retrieve signed document.' };
    }
    return { ok: true, status: res.status, data: text };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'Network error' };
  }
}

// WF9
export function demoMarkNotificationReadApi(notificationId: string) {
  return demoFetch<{ notificationId: string }>(
    `/api/demo/notifications/${encodeURIComponent(notificationId)}/read`,
    {
      method: 'PATCH',
      auth: true,
      body: {},
    }
  );
}

export function subscribeToDemoEvents(onEvent: (event: { type: string; summary?: string }) => void): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }
  const source = new EventSource('/api/demo/events');
  source.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as { type: string; summary?: string };
      if (parsed.type && parsed.type !== 'connected') {
        onEvent(parsed);
      }
    } catch {
      // Ignore heartbeat / non-JSON chunks
    }
  };
  return () => {
    source.close();
  };
}
