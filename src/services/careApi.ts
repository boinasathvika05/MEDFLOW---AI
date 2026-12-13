import { apiFetch, type ApiResponse } from './apiClient';
import type { PrintSeller } from '../utils/printDocs';

const b = (h: string, br: string) => `/api/hospitals/${h}/branches/${br}`;
const post = <T = unknown>(url: string, body: unknown = {}) => apiFetch<T>(url, { method: 'POST', body: JSON.stringify(body) });

/** Unwrap an ApiResponse: return data, or throw with the server's message. */
const un = async <T>(p: Promise<ApiResponse<T>>): Promise<T> => {
  const r = await p;
  if (!r.ok) throw new Error(r.error || 'Request failed. Please try again.');
  return r.data as T;
};

export interface AttendanceSession { id: string; clock_in_at: string; clock_out_at: string | null; note: string | null }
export interface AttendanceDoctorRow { doctorId: string; name: string; specialization: string; sessions: number; minutes: number; clockedIn: boolean }
export interface RxItem { medicineName: string; dosage: string; frequency: string; durationDays: number; instructions?: string }
export interface RxRecord {
  id: string; rx_code: string; status: 'ISSUED' | 'VOID'; patient_id: string; diagnosis: string | null; advice: string | null;
  signer_name: string; signer_license: string; signed_at: string; created_at: string;
  items?: Array<{ medicine_name: string; dosage: string; frequency: string; duration_days: number; instructions: string | null }>;
  signatureIntact?: boolean;
  signature_hash?: string;
  seller?: PrintSeller | null;
}
export interface DocRequest {
  id: string; patient_id: string; document_label: string; note: string | null; due_date: string | null;
  status: string; overdue?: boolean; reminder_count?: number; created_at: string;
}
export interface InvoiceRecord {
  id: string; invoice_number: string; patient_id: string; status: 'UNPAID' | 'PAID' | 'VOID';
  subtotal_cents: number; tax_cents: number; discount_cents: number; total_cents: number; currency: string;
  payment_method: string | null; paid_at: string | null; created_at: string;
  items?: Array<{ description: string; quantity: number; unit_price_cents: number; line_total_cents: number }>;
  seller_snapshot?: PrintSeller | null;
}

export interface DiagResult { parameter: string; value: string | number; unit?: string | null; refLow?: number | null; refHigh?: number | null; flag?: 'LOW' | 'HIGH' | 'NORMAL' | null }
export interface DiagReport {
  id: string; hospital_id: string; branch_id: string; patient_id: string; report_code: string; test_name: string; category: string;
  status: 'FINAL' | 'RETRACTED'; results: DiagResult[]; conclusion: string | null; issued_by_name: string; issued_at: string;
  retract_reason?: string | null; hospital_name?: string | null;
}
export interface AbhaLink { abha_number: string | null; abha_address: string | null; verified: boolean; verified_at: string | null }

export interface InviteRow {
  id: string; role: 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist'; branchId: string | null; inviteeName: string;
  contactLocked: boolean; status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED'; expiresAt: string; acceptedAt: string | null;
  revokedAt: string | null; createdAt: string;
}
export interface CheckinSummary {
  appointment: {
    id: string; bookingCode: string; date: string; timeSlot: string; reason: string | null; status: string;
    patientName: string | null; patientPhone: string | null; patientDob: string | null;
    doctorName: string | null; doctorSpecialization: string | null;
  };
  paymentStatus: 'PAID' | 'UNPAID' | 'NOT_REQUIRED';
  latest: { id: string; decision: 'APPROVED' | 'REJECTED'; created_at: string } | null;
}

export interface GalleryImage { id: string; url: string; caption: string | null }
export interface HospitalFeatureState { analyticsAddon: boolean; whatsappReminders: boolean; whatsappConfigured?: boolean }
export interface WhatsAppPref { consent: boolean; phone: string | null; language: 'en' | 'te' | 'hi' }
export interface TourFloor { id: string; floor_number: number; floor_name: string }
export interface TourScene { id: string; floor_id: string; node_id: string | null; title: string; description: string | null; initial_yaw: number; sort_order?: number; published?: boolean }
export interface TourHotspot { id: string; from_scene_id: string; to_scene_id: string; yaw: number; pitch: number; label: string | null }
export interface TourDestination { id: string; location_name: string; location_type: string; floor_id: string }
export interface TourViewerData { floors: TourFloor[]; scenes: TourScene[]; hotspots: TourHotspot[]; destinations: TourDestination[] }
export interface TourAdminData { floors: TourFloor[]; nodes: TourDestination[]; scenes: TourScene[]; hotspots: TourHotspot[] }
export interface TourAssetInput { storagePath: string; contentType: 'image/jpeg' | 'image/webp'; widthPx: number; heightPx: number; sizeBytes?: number }
export interface ReminderRow { id: string; kind: string; status: string; send_after: string; sent_at: string | null; attempts: number; last_error: string | null }

export const careApi = {
  gallery: (h: string) => apiFetch<{ images: GalleryImage[] }>(`/api/hospitals/${h}/gallery`),
  uploadGalleryImage: (h: string, body: { fileName: string; mimeType: string; base64Data: string; caption?: string }) =>
    post<{ id: string }>(`/api/hospitals/${h}/gallery`, body),
  removeGalleryImage: (h: string, id: string) => apiFetch(`/api/hospitals/${h}/gallery/${id}`, { method: 'DELETE' }),
  patientGallery: (h: string) => apiFetch<{ hospitalName?: string; images: GalleryImage[] }>(`/api/patients/hospital-gallery/${h}`),
  features: (h: string) => apiFetch<HospitalFeatureState>(`/api/hospitals/${h}/features`),
  setFeatures: (h: string, body: { analyticsAddon?: boolean; whatsappReminders?: boolean }) =>
    apiFetch<HospitalFeatureState>(`/api/platform/hospitals/${h}/features`, { method: 'PUT', body: JSON.stringify(body) }),
  myWhatsApp: () => apiFetch<WhatsAppPref>('/api/patients/me/whatsapp'),
  saveMyWhatsApp: (body: { consent: boolean; phone: string; language: 'en' | 'te' | 'hi' }) =>
    apiFetch<WhatsAppPref>('/api/patients/me/whatsapp', { method: 'PUT', body: JSON.stringify(body) }),
  tour: (h: string, br: string) => un(apiFetch<TourViewerData>(`${b(h, br)}/tour`)),
  tourSceneImage: (h: string, br: string, id: string) => un(apiFetch<{ url: string }>(`${b(h, br)}/tour/scenes/${id}/image`)),
  tourAdmin: (h: string, br: string) => un(apiFetch<TourAdminData>(`${b(h, br)}/tour/admin`)),
  tourAdminSceneImage: (h: string, br: string, id: string) => un(apiFetch<{ url: string }>(`${b(h, br)}/tour/admin/scenes/${id}/image`)),
  tourUploadTarget: (h: string, br: string, contentType: 'image/jpeg' | 'image/webp') =>
    un(post<{ bucket: string; path: string; token: string }>(`${b(h, br)}/tour/upload-target`, { contentType })),
  tourCreateScene: (h: string, br: string, body: TourAssetInput & { floorId: string; nodeId?: string | null; title: string; description?: string; initialYaw?: number }) =>
    un(post<{ id: string }>(`${b(h, br)}/tour/scenes`, body)),
  tourUpdateScene: (h: string, br: string, id: string, body: Partial<{ title: string; description: string | null; floorId: string; nodeId: string | null; initialYaw: number; sortOrder: number; published: boolean }>) =>
    un(apiFetch(`${b(h, br)}/tour/scenes/${id}`, { method: 'PATCH', body: JSON.stringify(body) })),
  tourReplaceImage: (h: string, br: string, id: string, body: TourAssetInput) => un(post(`${b(h, br)}/tour/scenes/${id}/replace-image`, body)),
  tourDeleteScene: (h: string, br: string, id: string) => un(apiFetch(`${b(h, br)}/tour/scenes/${id}`, { method: 'DELETE' })),
  tourAddHotspot: (h: string, br: string, body: { fromSceneId: string; toSceneId: string; yaw: number; pitch: number; label?: string }) =>
    un(post<{ id: string }>(`${b(h, br)}/tour/hotspots`, body)),
  tourDeleteHotspot: (h: string, br: string, id: string) => un(apiFetch(`${b(h, br)}/tour/hotspots/${id}`, { method: 'DELETE' })),
  reminders: (h: string, br: string) => apiFetch<{ reminders: ReminderRow[] }>(`${b(h, br)}/reminders`),
  listInvites: (h: string) => apiFetch<{ invitations: InviteRow[] }>(`/api/hospitals/${h}/invitations`),
  createInvite: (h: string, body: { role: string; branchId?: string; inviteeName: string; inviteeContact?: string }) =>
    post<{ invitation: { id: string }; code: string }>(`/api/hospitals/${h}/invitations`, body),
  revokeInvite: (h: string, id: string) => post(`/api/hospitals/${h}/invitations/${id}/revoke`),
  joinSettings: (h: string) => apiFetch<{ directoryVisible: boolean; joinCode: string | null }>(`/api/hospitals/${h}/join-settings`),
  saveJoinSettings: (h: string, body: { directoryVisible?: boolean; regenerateCode?: boolean }) =>
    apiFetch<{ directoryVisible: boolean; joinCode: string | null }>(`/api/hospitals/${h}/join-settings`, { method: 'PUT', body: JSON.stringify(body) }),
  acceptInvite: (code: string, idToken?: string) =>
    apiFetch<{ ok: boolean; role: string }>('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ code }), ...(idToken ? { idTokenOverride: idToken } : {}) }),
  lookupHospital: (code: string) =>
    post<{ hospital: { id: string; name: string; branches: Array<{ id: string; name: string }> } }>('/api/patients/hospital-lookup', { code }),
  checkinSummary: (h: string, br: string, appointmentId: string) =>
    apiFetch<CheckinSummary>(`${b(h, br)}/appointments/${appointmentId}/checkin-verification`),
  saveCheckin: (h: string, br: string, appointmentId: string, body: { idVerified: boolean; detailsVerified: boolean; decision: 'APPROVED' | 'REJECTED'; note?: string }) =>
    post(`${b(h, br)}/appointments/${appointmentId}/checkin-verification`, body),
  clockIn: (h: string, br: string, note?: string) => post(`${b(h, br)}/attendance/clock-in`, note ? { note } : {}),
  clockOut: (h: string, br: string, note?: string) => post(`${b(h, br)}/attendance/clock-out`, note ? { note } : {}),
  myAttendance: (h: string, br: string) =>
    apiFetch<{ open: AttendanceSession | null; sessions: AttendanceSession[] }>(`${b(h, br)}/attendance/me`),
  attendanceReport: (h: string, br: string, from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    return apiFetch<{ from: string; to: string; doctors: AttendanceDoctorRow[] }>(`${b(h, br)}/attendance/report${q.size ? `?${q}` : ''}`);
  },
  issueRx: (h: string, br: string, body: { patientId: string; diagnosis?: string; advice?: string; items: RxItem[] }) =>
    apiFetch<{ prescription: RxRecord }>(`${b(h, br)}/prescriptions`, { method: 'POST', body: JSON.stringify(body) }),
  listRx: (h: string, br: string) => apiFetch<{ prescriptions: RxRecord[] }>(`${b(h, br)}/prescriptions`),
  verifyRx: (h: string, br: string, id: string) =>
    apiFetch<{ valid: boolean; signatureIntact: boolean; status: string }>(`${b(h, br)}/prescriptions/${id}/verify`),
  voidRx: (h: string, br: string, id: string, reason: string) => post(`${b(h, br)}/prescriptions/${id}/void`, { reason }),
  createDocRequest: (h: string, br: string, body: { patientId: string; documentLabel: string; note?: string; dueDate?: string }) =>
    post(`${b(h, br)}/document-requests`, body),
  listDocRequests: (h: string, br: string) => apiFetch<{ requests: DocRequest[] }>(`${b(h, br)}/document-requests?status=OPEN`),
  resolveDocRequest: (h: string, br: string, id: string, status: 'SUBMITTED' | 'WAIVED') =>
    post(`${b(h, br)}/document-requests/${id}/resolve`, { status }),
  remindDocRequest: (h: string, br: string, id: string) => post(`${b(h, br)}/document-requests/${id}/remind`),
  createInvoice: (
    h: string, br: string,
    body: { patientId: string; items: Array<{ description: string; quantity: number; unitPriceCents: number }>; taxPercent: number; discountCents: number }
  ) => apiFetch<{ invoice: InvoiceRecord }>(`${b(h, br)}/invoices`, { method: 'POST', body: JSON.stringify(body) }),
  listInvoices: (h: string, br: string, status?: string) =>
    apiFetch<{ invoices: InvoiceRecord[] }>(`${b(h, br)}/invoices${status ? `?status=${status}` : ''}`),
  payInvoice: (h: string, br: string, id: string, paymentMethod: string) => post(`${b(h, br)}/invoices/${id}/pay`, { paymentMethod }),
  voidInvoice: (h: string, br: string, id: string, reason: string) => post(`${b(h, br)}/invoices/${id}/void`, { reason }),
  billingSummary: (h: string, br: string) =>
    apiFetch<{ paidCents: number; unpaidCents: number; voidCount: number; invoiceCount: number; byMethod: Record<string, number> }>(
      `${b(h, br)}/billing/summary`
    ),
  billingProfile: (h: string, br: string) => apiFetch<{ seller: PrintSeller }>(`${b(h, br)}/billing-profile`),
  saveBillingProfile: (h: string, br: string, body: { gstin: string | null; invoiceFooter: string | null }) =>
    apiFetch<{ seller: PrintSeller }>(`${b(h, br)}/billing-profile`, { method: 'PUT', body: JSON.stringify(body) }),
  myPrescriptions: () => apiFetch<{ prescriptions: RxRecord[] }>('/api/patients/me/prescriptions'),
  myDocRequests: () => apiFetch<{ requests: DocRequest[] }>('/api/patients/me/document-requests'),
  submitMyDocRequest: (id: string) => post(`/api/patients/me/document-requests/${id}/submit`),
  myInvoices: () => apiFetch<{ invoices: InvoiceRecord[] }>('/api/patients/me/invoices'),
  issueReport: (h: string, br: string, body: unknown) => post(`${b(h, br)}/diagnostic-reports`, body),
  listReports: (h: string, br: string, patientId?: string) =>
    apiFetch<{ reports: DiagReport[] }>(`${b(h, br)}/diagnostic-reports${patientId ? `?patientId=${patientId}` : ''}`),
  retractReport: (h: string, br: string, id: string, reason: string) => post(`${b(h, br)}/diagnostic-reports/${id}/retract`, { reason }),
  reportFhir: (h: string, br: string, id: string) => apiFetch<Record<string, unknown>>(`${b(h, br)}/diagnostic-reports/${id}/fhir`),
  myReports: () => apiFetch<{ reports: DiagReport[] }>('/api/patients/me/diagnostic-reports'),
  myReportFhir: (id: string) => apiFetch<Record<string, unknown>>(`/api/patients/me/diagnostic-reports/${id}/fhir`),
  myAbha: () => apiFetch<{ abha: AbhaLink | null }>('/api/patients/me/abha'),
  saveMyAbha: (body: { abhaNumber?: string | null; abhaAddress?: string | null }) =>
    apiFetch<{ abha: AbhaLink }>('/api/patients/me/abha', { method: 'PUT', body: JSON.stringify(body) }),
};

export const money = (cents: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(cents / 100);
export const hm = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;

/** YYYY-MM-DD for a Date in India Standard Time (hospital day boundaries are IST). */
export const istDate = (d: Date = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
