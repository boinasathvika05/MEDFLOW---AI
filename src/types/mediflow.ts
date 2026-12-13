export type UserRole =
  | 'super-admin'
  | 'admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

export type SuperAdminTab =
  | 'overview'
  | 'hospitals'
  | 'applications'
  | 'documents'
  | 'branches'
  | 'hospital-admins'
  | 'analytics'
  | 'audit-logs'
  | 'settings';

export type ReceptionistTab =
  | 'dashboard'
  | 'patient-requests'
  | 'document-requests'
  | 'billing'
  | 'patient-registration'
  | 'patient-search'
  | 'book-appointment'
  | 'manage-appointments'
  | 'walkins'
  | 'patient-checkin'
  | 'live-queues'
  | 'doctor-availability'
  | 'waiting-patients'
  | 'notifications'
  | 'settings';

export type PharmacistTab =
  | 'new-requests'
  | 'prescription-review'
  | 'approved-orders'
  | 'preparing-orders'
  | 'ready-pickup'
  | 'delivery-orders'
  | 'completed-orders'
  | 'rejected-orders'
  | 'inventory'
  | 'billing'
  | 'notifications';

export type AdminTab =
  | 'overview'
  | 'staff-invites'
  | 'hospital-media'
  | 'virtual-tour'
  | 'diagnostics'
  | 'doctor-hours'
  | 'billing'
  | 'hospitals'
  | 'departments'
  | 'doctors'
  | 'staff'
  | 'patient-requests'
  | 'patients'
  | 'appointments'
  | 'walkins'
  | 'queues'
  | 'beds'
  | 'surgery'
  | 'admissions'
  | 'laboratory'
  | 'pharmacy'
  | 'navigation'
  | 'packages'
  | 'promotions'
  | 'notifications'
  | 'analytics'
  | 'ai-assistant'
  | 'settings';

export type DoctorTab =
  | 'overview'
  | 'diagnostics'
  | 'attendance'
  | 'prescriptions'
  | 'profile'
  | 'schedule'
  | 'appointments'
  | 'queue'
  | 'waiting'
  | 'consultation'
  | 'medical-history'
  | 'doc-access'
  | 'visit-info'
  | 'notifications'
  | 'ai-assistant'
  | 'settings';

export type PatientTab =
  | 'home'
  | 'virtual-tour'
  | 'my-care'
  | 'hospital'
  | 'doctors'
  | 'departments'
  | 'booking'
  | 'appointments'
  | 'queue'
  | 'navigation'
  | 'packages'
  | 'admissions'
  | 'lab-reports'
  | 'pharmacy'
  | 'visit-history'
  | 'notifications'
  | 'documents'
  | 'doc-requests'
  | 'profile'
  | 'ai-assistant';

export type DoctorAvailability = 'available' | 'busy' | 'on-break' | 'off-duty';

export type AppointmentStatus =
  | 'confirmed'
  | 'checked-in'
  | 'in-consultation'
  | 'completed'
  | 'cancelled';

export type ExtendedQueueStatus =
  | 'BOOKED'
  | 'CHECKED_IN'
  | 'WAITING'
  | 'APPROACHING'
  | 'CALLED'
  | 'IN_CONSULTATION'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'
  | 'SKIPPED'
  | 'PAUSED';

export type QueueEntryStatus =
  | 'waiting'
  | 'called'
  | 'in-consultation'
  | 'completed'
  | 'skipped'
  | 'absent';

export type VisitStatus =
  | 'SCHEDULED'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export type NotificationCategory =
  | 'appointment'
  | 'checkin'
  | 'queue'
  | 'delay'
  | 'consultation'
  | 'admission'
  | 'discharge'
  | 'laboratory'
  | 'pharmacy'
  | 'package'
  | 'medical-records'
  | 'promotion'
  | 'announcement';

export type NotificationType =
  | 'appointment-confirmation'
  | 'patient-checkin'
  | 'queue-position-updated'
  | 'five-ahead'
  | 'three-ahead'
  | 'two-ahead'
  | 'one-ahead'
  | 'your-turn'
  | 'consultation-started'
  | 'doctor-delay'
  | 'wait-estimate-updated'
  | 'appointment-cancellation'
  | 'queue-paused'
  | 'queue-resumed'
  | 'consultation-completed'
  | 'admission-update'
  | 'discharge-update'
  | 'lab-report-ready'
  | 'pharmacy-order-update'
  | 'package-enquiry'
  | 'document-access-requested'
  | 'document-access-approved'
  | 'document-access-rejected'
  | 'document-access-revoked'
  | 'document-uploaded'
  | 'hospital-announcement';

export type HospitalApplicationStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING_REVIEW'
  | 'ADDITIONAL_DOCUMENTS_REQUIRED'
  | 'RESUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED';

export type HospitalDocumentType =
  | 'HOSPITAL_REGISTRATION_CERTIFICATE'
  | 'CLINICAL_ESTABLISHMENT_LICENCE'
  | 'ACCREDITATION_CERTIFICATE'
  | 'PAN_LEGAL_ENTITY_DOCUMENT'
  | 'GST_CERTIFICATE'
  | 'REPRESENTATIVE_ID_PROOF'
  | 'AUTHORIZATION_LETTER'
  | 'HOSPITAL_ADDRESS_PROOF'
  | 'REGULATORY_LICENCE';

export type HospitalDocumentVerificationStatus =
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'REJECTED'
  | 'REPLACEMENT_REQUESTED'
  | 'REPLACED';

export interface HospitalVerificationDocument {
  id: string;
  applicationId: string;
  hospitalId?: string;
  documentType: HospitalDocumentType;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageBucket: string;
  storageKey: string;
  /** Only served via short-lived signed URLs from trusted backend or in-memory preview for demo */
  privatePreviewDataUrl?: string;
  uploadedAt: string;
  expiryDate?: string;
  verificationStatus: HospitalDocumentVerificationStatus;
  reviewerNotes?: string;
  versionNumber: number;
  replacedByDocumentId?: string;
  verifiedAt?: string;
  verifiedByEmail?: string;
}

export interface HospitalApplication {
  id: string;
  hospitalId?: string;
  mediflowRegNumber?: string;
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
  status: HospitalApplicationStatus;
  reviewerNotes?: string;
  rejectionReason?: string;
  additionalDocsRequestNote?: string;
  checklist: {
    legalEntityVerified: boolean;
    registrationNumberVerified: boolean;
    addressVerified: boolean;
    representativeAuthorized: boolean;
    licencesValid: boolean;
  };
  createdAt: string;
  submittedAt?: string;
  reviewedAt?: string;
  reviewedByEmail?: string;
  updatedAt: string;
}

export interface HospitalAdminInvitation {
  id: string;
  hospitalId: string;
  hospitalName: string;
  mediflowRegNumber?: string;
  email: string;
  inviteeName: string;
  inviteToken: string;
  requiresEmailVerification: boolean;
  requiresMfa: boolean;
  emailVerified: boolean;
  mfaEnrolled: boolean;
  status: 'PENDING' | 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  invitedByEmail: string;
  invitedAt: string;
  expiresAt: string;
  activatedAt?: string;
  revokedAt?: string;
}

export interface HospitalApprovalHistoryEntry {
  id: string;
  applicationId: string;
  hospitalId?: string;
  fromStatus: HospitalApplicationStatus | null;
  toStatus: HospitalApplicationStatus;
  actorEmail: string;
  actorRole: UserRole;
  notes: string;
  createdAt: string;
}

export interface PlatformAuditLog {
  id: string;
  actorEmail: string;
  actorRole: UserRole | 'anonymous';
  action: string;
  targetType: 'hospital' | 'application' | 'document' | 'hospital_admin' | 'branch' | 'promotion' | 'security';
  targetId: string;
  hospitalId?: string;
  summary: string;
  createdAt: string;
}

export type PromotionCategory =
  | 'preventive-campaign'
  | 'health-package'
  | 'department-awareness'
  | 'hospital-announcement';

export interface HospitalPromotion {
  id: string;
  hospitalId: string;
  branchId?: string; // undefined means all branches of this hospital
  title: string;
  description: string;
  category: PromotionCategory;
  imageUrl?: string;
  ctaLabel?: string;
  ctaTargetTab?: PatientTab;
  validFrom: string;
  validUntil: string;
  active: boolean;
  createdByEmail: string;
  createdAt: string;
}

export interface AuthSession {
  role: UserRole;
  userId: string;
  name: string;
  email: string;
  hospitalId?: string;
  branchId?: string;
  loggedInAt: string;
  emailVerified?: boolean;
  mfaVerified?: boolean;
  firebaseUid?: string;
  mode: 'simulated-demo' | 'firebase-auth';
}

export interface HospitalBranch {
  id: string;
  hospitalId: string;
  name: string;
  code: string;
  address: string;
  city: string;
  phone: string;
  opdHours: string;
  emergencyHours: string;
  floors: string[];
  entrances: string[];
  exits: string[];
  parkingInfo: string;
  buildings: string[];
  active: boolean;
}

export interface Hospital {
  id: string;
  mediflowRegNumber?: string;
  legalName?: string;
  name: string;
  hospitalType?: string;
  governmentRegNumber?: string;
  registrationAuthority?: string;
  tagline: string;
  address: string;
  city: string;
  state?: string;
  district?: string;
  pinCode?: string;
  phone: string;
  email: string;
  website: string;
  opdHours: string;
  emergencyHours: string;
  bedCount: number;
  accreditation: string;
  imageUrl: string;
  facilities: string[];
  branches: HospitalBranch[];
  onboardingStatus?: HospitalApplicationStatus;
  operationalActive?: boolean;
  approvedAt?: string;
  approvedByEmail?: string;
  primaryAdminEmail?: string;
}

export interface Department {
  id: string;
  hospitalId: string;
  branchId: string;
  name: string;
  code: string;
  floor: string;
  wing: string;
  description: string;
  headDoctorId?: string;
}

export interface Doctor {
  id: string;
  hospitalId: string;
  branchId: string;
  name: string;
  email: string;
  phone: string;
  specialization: string;
  departmentId: string;
  experience: number;
  registrationNumber: string;
  consultationDuration: number;
  consultationFee: number;
  workingDays: string[];
  startTime: string;
  endTime: string;
  breakWindow?: string;
  leaveDates?: string[];
  availability: DoctorAvailability;
  active: boolean;
  activated: boolean;
  avatarUrl?: string;
  monogramBg: string;
  bio?: string;
  roomNumber: string;
  demoPassword?: string;
}

export interface DoctorInvitation {
  id: string;
  token: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  name: string;
  email: string;
  phone: string;
  specialization: string;
  status: 'pending' | 'activated';
  createdAt: string;
  activatedAt?: string;
  doctorId?: string;
}

export interface StaffMember {
  id: string;
  hospitalId: string;
  branchId: string;
  name: string;
  email: string;
  phone: string;
  staffRole:
    | 'Receptionist'
    | 'Queue Coordinator'
    | 'Nursing Lead'
    | 'Lab Technologist'
    | 'Pharmacist'
    | 'Bed Coordinator'
    | 'Surgery Coordinator';
  departmentId?: string;
  shift: string;
  active: boolean;
  demoPassword?: string;
}

export type MedicalDocumentCategory =
  | 'Previous Prescriptions'
  | 'Laboratory Reports'
  | 'Diagnostic & Scan Reports'
  | 'Discharge Summaries'
  | 'Previous Consultation Records'
  | 'Other Medical Documents';

export type DocumentUploaderRole = 'patient' | 'admin' | 'receptionist' | 'doctor';

export type AllowedMedicalMimeType = 'application/pdf' | 'image/jpeg' | 'image/png';

export interface PatientDocument {
  id: string;
  patientId: string;
  hospitalId?: string;
  branchId?: string;
  title: string;
  category:
    | MedicalDocumentCategory
    | 'Prescription'
    | 'Lab Report'
    | 'Discharge Summary'
    | 'Visit Summary'
    | 'Consent Form';
  normalizedCategory?: MedicalDocumentCategory;
  date: string;
  uploadedAt?: string;
  issuedBy: string;
  uploadedById?: string;
  uploadedByName?: string;
  uploadedByRole?: DocumentUploaderRole;
  summary: string;
  fileName?: string;
  mimeType?: AllowedMedicalMimeType;
  fileSizeBytes?: number;
  /** Logical private storage path (Supabase private bucket format: private-medical-records/{hospitalId}/{branchId}/{patientId}/{docId}.{ext}) */
  storagePath?: string;
  /** Safe validated data URL for in-app preview (strictly application/pdf, image/jpeg, or image/png) */
  previewDataUrl?: string;
  /** Strictly private by default; doctors only retrieve via verified patient authorization session */
  isPrivate?: boolean;
  authorizedForPatient: boolean;
  accessPermissions?: {
    patientOwner: true;
    defaultDoctorAccess: false;
    pharmacyAccess: false;
  };
  visitId?: string;
  doctorId?: string;
}

// ==================================================
// PATIENT-CONTROLLED MEDICAL DOCUMENT ACCESS SYSTEM
// ==================================================

export type DocumentAccessRequestStatus =
  | 'PENDING_PATIENT_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CODE_GENERATED'
  | 'VERIFIED'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'REVOKED'
  | 'CANCELLED';

export interface DocumentAccessPolicy {
  codeTtlMinutes: number; // default 5
  sessionTtlMinutes: number; // default 60
  allowDoctorDownload: boolean;
  maxVerifyAttemptsPerWindow: number; // default 5
  rateLimitWindowMinutes: number; // default 10
}

export interface DocumentAccessRequest {
  id: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  departmentId: string;
  departmentName: string;
  hospitalId: string;
  hospitalName: string;
  branchId: string;
  branchName: string;
  requestedCategories: MedicalDocumentCategory[];
  approvedCategories: MedicalDocumentCategory[];
  reason: string;
  appointmentId?: string;
  consultationId?: string;
  status: DocumentAccessRequestStatus;
  createdAt: string;
  updatedAt: string;
  patientRespondedAt?: string;
  rejectionReason?: string;
}

export interface DocumentAccessApproval {
  id: string;
  requestId: string;
  patientId: string;
  doctorId: string;
  hospitalId: string;
  branchId: string;
  approvedCategories: MedicalDocumentCategory[];
  approvedAt: string;
  revokedAt?: string;
  cancelledAt?: string;
  status: 'APPROVED' | 'CANCELLED' | 'REVOKED' | 'CONSUMED' | 'EXPIRED';
}

export interface DocumentAuthorizationCodeRecord {
  id: string;
  requestId: string;
  approvalId: string;
  patientId: string;
  doctorId: string;
  hospitalId: string;
  branchId: string;
  approvedCategories: MedicalDocumentCategory[];
  /** SHA-256 hex digest of salt + normalized code. Raw code is NEVER persisted. */
  codeHash: string;
  codeSalt: string;
  /** Masked hint only (e.g. MF-****-9A2F) for UI correlation without exposing code */
  codeHint: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
  cancelledAt?: string;
  revokedAt?: string;
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'CANCELLED' | 'REVOKED';
}

export interface DocumentAccessSession {
  id: string;
  requestId: string;
  approvalId: string;
  authCodeId: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  departmentName: string;
  hospitalId: string;
  hospitalName: string;
  branchId: string;
  branchName: string;
  approvedCategories: MedicalDocumentCategory[];
  retrievedDocumentIds: string[];
  retrievedAt: string;
  expiresAt: string;
  revokedAt?: string;
  revokedByRole?: 'patient' | 'doctor' | 'admin' | 'system';
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
}

export type DocumentAccessAuditEventType =
  | 'DOCUMENT_UPLOADED'
  | 'ACCESS_REQUEST_CREATED'
  | 'PATIENT_NOTIFIED'
  | 'PATIENT_APPROVED'
  | 'PATIENT_REJECTED'
  | 'AUTH_CODE_GENERATED'
  | 'AUTH_VERIFICATION_ATTEMPTED'
  | 'AUTH_VERIFIED'
  | 'DOCUMENTS_RETRIEVED'
  | 'DOCUMENT_ACCESSED'
  | 'DOCUMENT_DOWNLOADED'
  | 'ACCESS_REVOKED'
  | 'ACCESS_EXPIRED'
  | 'AUTHORIZATION_CANCELLED'
  | 'UNAUTHORIZED_ACCESS_BLOCKED';

export interface DocumentAccessAuditEvent {
  id: string;
  eventType: DocumentAccessAuditEventType;
  requestId?: string;
  sessionId?: string;
  patientId: string;
  doctorId?: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'receptionist' | 'system';
  hospitalId: string;
  branchId: string;
  documentIds: string[];
  approvedCategories?: MedicalDocumentCategory[];
  timestampUtc: string;
  outcome: 'SUCCESS' | 'DENIED' | 'EXPIRED' | 'REVOKED' | 'RATE_LIMITED';
  details: string;
  securityMetadata?: {
    verificationAttemptCount?: number;
    blockedReason?: string;
    storagePathAttempted?: string;
  };
}

export interface DocumentVerificationRateLimit {
  key: string; // `${doctorId}:${requestId}` or `${doctorId}:global`
  failedAttempts: number;
  windowStartedAt: string;
  lockedUntil?: string;
}

export interface CaregiverAccess {
  id: string;
  name: string;
  relation: string;
  phone: string;
  canViewQueue: boolean;
  canViewDocuments: boolean;
  authorizedAt: string;
}

export interface Patient {
  id: string;
  mrn: string;
  name: string;
  email: string;
  phone: string;
  age: number;
  gender: 'Female' | 'Male' | 'Non-binary';
  bloodGroup: string;
  dateOfBirth: string;
  address: string;
  emergencyContact: string;
  notes?: string;
  preferredLanguage?: 'English' | 'Spanish' | 'Hindi' | 'French';
  consentDataSharing: boolean;
  consentNotifications: boolean;
  caregivers: CaregiverAccess[];
  createdAt: string;
}

export interface Appointment {
  id: string;
  bookingCode: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  doctorId: string;
  patientId: string;
  date: string;
  timeSlot: string;
  reason: string;
  status: AppointmentStatus;
  createdAt: string;
  queueEntryId?: string;
  visitId?: string;
}

export interface VisitRecord {
  id: string;
  visitCode: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  doctorId: string;
  patientId: string;
  visitType: 'appointment' | 'walk-in';
  appointmentId?: string;
  queueEntryId?: string;
  visitStatus: VisitStatus;
  consultationStatus: ExtendedQueueStatus;
  reason: string;
  createdAt: string;
  checkedInAt?: string;
  checkedInBy?: string;
  consultationCompletedAt?: string;
  totalDurationMinutes?: number;
}

export interface QueueEntry {
  id: string;
  visitId?: string;
  sessionId?: string;
  sessionDate?: string;
  tokenNumber: string;
  tokenSequence: number;
  hospitalId: string;
  branchId: string;
  doctorId: string;
  departmentId: string;
  patientId: string;
  type: 'appointment' | 'walk-in';
  priority: 'normal' | 'emergency';
  appointmentId?: string;
  status: QueueEntryStatus;
  extendedStatus: ExtendedQueueStatus;
  reason: string;
  checkedInAt: string;
  calledAt?: string;
  startedAt?: string;
  completedAt?: string;
  actualWaitMinutes?: number;
  actualConsultationMinutes?: number;
  lastNotifiedPosition?: number;
  lastNotifiedAhead?: number;
  lastNotifiedEstimate?: number;
}

export interface DoctorQueueMeta {
  doctorId: string;
  hospitalId?: string;
  branchId: string;
  sessionId?: string;
  sessionDate?: string;
  sessionLabel?: string;
  isPaused: boolean;
  pauseReason?: string;
  pausedAt?: string;
  delayMinutes: number;
  delayReason?: string;
  lastUpdated: string;
  nextTokenSequence: number;
  revision?: number;
}

export interface AnonymizedQueueTokenItem {
  tokenNumber: string;
  position: number;
  status: 'in-consultation' | 'called' | 'next' | 'waiting';
  isCurrentPatient: boolean;
  estimatedMinutesFromNow: number;
}

/**
 * Privacy-safe patient queue view model.
 * Explicitly omits any personal details of other patients in the queue.
 */
export interface AuthorizedPatientQueueView {
  entryId: string;
  patientId: string;
  visitId?: string;
  appointmentId?: string;
  hospitalId: string;
  hospitalName: string;
  branchId: string;
  branchName: string;
  departmentId: string;
  departmentName: string;
  departmentFloor?: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  doctorAvatarUrl?: string;
  doctorMonogramBg?: string;
  roomNumber: string;
  sessionId: string;
  sessionLabel: string;
  queueNumber: string;
  visitType: 'appointment' | 'walk-in';
  appointmentDate?: string;
  appointmentTimeLabel?: string;
  status: QueueEntryStatus;
  extendedStatus: ExtendedQueueStatus;
  patientsAhead: number;
  queuePosition: number;
  estimatedWaitMinutes: number;
  isEstimatedWait: true;
  effectiveConsultationMinutes: number;
  nowServingQueueNumber: string | null;
  progressPercent: number;
  isPaused: boolean;
  pauseReason?: string;
  delayMinutes: number;
  delayReason?: string;
  checkedInAt: string;
  calledAt?: string;
  startedAt?: string;
  completedAt?: string;
  lastUpdated: string;
  calloutType: 'none' | 'approaching' | 'called' | 'in-consultation' | 'paused' | 'completed';
  calloutMessage?: string;
  /** Strictly anonymized active queue sequence (token numbers only, zero other patient PII; excludes completed/cancelled/skipped/no-show). */
  activeQueueTokens: AnonymizedQueueTokenItem[];
}

export interface QueuePolicy {
  appointmentWindowMinutes: number;
  walkInInsertionNote: string;
  lateArrivalGraceMinutes: number;
  allowEmergencyOverride: boolean;
  congestionThresholdWaiting: number;
}

export type BedType =
  | 'General'
  | 'Semi-Private'
  | 'Private'
  | 'ICU'
  | 'Maternity'
  | 'Recovery';

export type BedStatus =
  | 'AVAILABLE'
  | 'OCCUPIED'
  | 'RESERVED'
  | 'CLEANING'
  | 'MAINTENANCE';

export interface BedRecord {
  id: string;
  code: string;
  roomNumber: string;
  floor: string;
  wing: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  type: BedType;
  status: BedStatus;
  patientId?: string;
  admissionId?: string;
  dailyRateDemo: number;
  lastUpdated: string;
}

export type AdmissionStatus =
  | 'REQUESTED'
  | 'ADMITTED'
  | 'DISCHARGE_IN_PROGRESS'
  | 'DISCHARGED';

export interface AdmissionRecord {
  id: string;
  admissionCode: string;
  patientId: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  attendingDoctorId: string;
  bedId?: string;
  roomNumber?: string;
  floor?: string;
  status: AdmissionStatus;
  reason: string;
  admittedAt: string;
  expectedDischargeDate: string;
  dischargedAt?: string;
  depositStatus: 'PENDING' | 'PAID' | 'INSURANCE_APPROVED';
  estimatedDepositDemo: number;
  checklist: {
    idVerified: boolean;
    consentSigned: boolean;
    insuranceChecked: boolean;
    billingCleared: boolean;
    dischargeSummaryReady: boolean;
  };
  dischargeSummaryText?: string;
  followUpDate?: string;
}

export type SurgeryPrepStatus =
  | 'SCHEDULED'
  | 'PRE_OP_PREP'
  | 'IN_THEATRE'
  | 'RECOVERY'
  | 'COMPLETED'
  | 'POSTPONED';

export interface SurgeryRecord {
  id: string;
  caseCode: string;
  procedureName: string;
  theatreRoom: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  leadSurgeonId: string;
  patientId: string;
  scheduledDate: string;
  startTime: string;
  durationMinutes: number;
  prepStatus: SurgeryPrepStatus;
  assignedStaff: string[];
  preOpChecklist: {
    consentVerified: boolean;
    fastingConfirmed: boolean;
    labsCleared: boolean;
    anesthesiaConsult: boolean;
  };
  recoveryRoom?: string;
  postOpBedId?: string;
  familyStatusMessage: string;
  familyNotifiedAt?: string;
}

export interface LabTestCatalogItem {
  id: string;
  code: string;
  name: string;
  category: 'Blood Panel' | 'Imaging' | 'Cardiac Diagnostics' | 'Microbiology' | 'Preventive';
  turnaroundHours: number;
  fastingRequired: boolean;
  priceDemo: number;
}

export type LabOrderStatus =
  | 'BOOKED'
  | 'SAMPLE_COLLECTED'
  | 'PROCESSING'
  | 'REPORT_READY';

export interface LabOrder {
  id: string;
  orderCode: string;
  patientId: string;
  doctorId?: string;
  visitId?: string;
  branchId: string;
  testId: string;
  testName: string;
  category: string;
  priceDemo: number;
  status: LabOrderStatus;
  orderedAt: string;
  updatedAt: string;
  reportSummary?: string;
}

export interface MedicineCatalogItem {
  id: string;
  name: string;
  form: string;
  category: string;
  stockStatus: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  stockQty: number;
  priceDemo: number;
  requiresPrescription: boolean;
}

export type PharmacyOrderStatus =
  | 'SUBMITTED'
  | 'VERIFYING'
  | 'PACKED'
  | 'READY_FOR_PICKUP'
  | 'COLLECTED';

export interface PharmacyOrder {
  id: string;
  orderCode: string;
  patientId: string;
  visitId?: string;
  branchId: string;
  prescriptionRef: string;
  items: Array<{ name: string; qty: number; priceDemo: number }>;
  totalDemo: number;
  status: PharmacyOrderStatus;
  paymentStatus: 'PENDING' | 'PAID';
  createdAt: string;
  updatedAt: string;
}

// ==================================================
// SMART PHARMACY MANAGEMENT & MEDICINE ORDERING
// ==================================================

export type SmartPharmacyOrderStatus =
  | 'REQUESTED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'PARTIALLY_APPROVED'
  | 'REJECTED'
  | 'AWAITING_PAYMENT'
  | 'PAID'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'COMPLETED'
  | 'CANCELLED';

export type PharmacyFulfilmentMode = 'PICKUP' | 'HOME_DELIVERY';

export interface PharmacyBranchStore {
  id: string;
  hospitalId: string;
  branchId: string;
  name: string;
  counterLocation: string;
  phone: string;
  operatingHours: string;
  homeDeliveryEnabled: boolean;
  deliveryFeeDemo: number;
  taxRatePercent: number;
  pharmacistName: string;
  pharmacistEmail: string;
}

export interface PharmacyInventoryItem {
  id: string;
  medicineId: string;
  hospitalId: string;
  branchId: string;
  pharmacyId: string;
  name: string;
  genericName: string;
  brand: string;
  category: string;
  strength: string;
  dosageForm: string;
  batchNumber: string;
  expiryDate: string;
  availableQuantity: number;
  reservedQuantity: number;
  reorderLevel: number;
  unitPrice: number;
  requiresPrescription: boolean;
  updatedAt: string;
}

export interface InventoryChangeLog {
  id: string;
  inventoryItemId: string;
  medicineId: string;
  medicineName: string;
  hospitalId: string;
  branchId: string;
  pharmacyId: string;
  orderId?: string;
  action: 'RESERVE' | 'RELEASE_RESERVATION' | 'DEDUCT_FULFILMENT' | 'RESTOCK' | 'ADJUSTMENT' | 'MEDICINE_ADDED';
  quantityDelta: number;
  reservedDelta: number;
  previousAvailable: number;
  newAvailable: number;
  previousReserved: number;
  newReserved: number;
  actorName: string;
  actorRole: UserRole | 'system';
  reason: string;
  timestampUtc: string;
}

export interface PharmacyPrescriptionAttachment {
  id: string;
  orderId?: string;
  patientId: string;
  hospitalId: string;
  branchId: string;
  fileName: string;
  mimeType: AllowedMedicalMimeType;
  fileSizeBytes: number;
  storagePath: string;
  previewDataUrl?: string;
  uploadedAt: string;
  verifiedByPharmacist?: string;
  verifiedAt?: string;
}

export interface PharmacyOrderLineItem {
  id: string;
  inventoryItemId: string;
  medicineId: string;
  medicineName: string;
  genericName: string;
  strength: string;
  dosageForm: string;
  requiresPrescription: boolean;
  requestedQty: number;
  approvedQty: number;
  unitPrice: number;
  lineTotal: number;
  availabilityNote?: string;
}

export interface PharmacyBillRecord {
  id: string;
  billNumber: string;
  orderId: string;
  orderNumber: string;
  patientId: string;
  patientName: string;
  patientMrn: string;
  hospitalId: string;
  branchId: string;
  pharmacyId: string;
  pharmacyName: string;
  items: Array<{
    medicineName: string;
    strength: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountAmount: number;
  deliveryFee: number;
  taxRatePercent: number;
  taxAmount: number;
  totalAmount: number;
  paymentStatus: 'UNPAID' | 'PAID' | 'REFUNDED';
  generatedAt: string;
  paidAt?: string;
}

export interface PharmacyPaymentRecord {
  id: string;
  billId: string;
  orderId: string;
  patientId: string;
  hospitalId: string;
  branchId: string;
  amount: number;
  method: 'CARD_SIMULATED' | 'UPI_SIMULATED' | 'HOSPITAL_WALLET' | 'PAY_AT_COUNTER';
  transactionRef: string;
  idempotencyKey: string;
  status: 'SUCCEEDED' | 'FAILED';
  paidAt: string;
}

export interface PharmacyDeliveryRecord {
  id: string;
  orderId: string;
  hospitalId: string;
  branchId: string;
  address: string;
  contactPhone: string;
  deliveryInstructions?: string;
  deliveryAvailableConfirmed: boolean;
  assignedPersonnelName?: string;
  assignedPersonnelPhone?: string;
  dispatchedAt?: string;
  deliveredAt?: string;
  status: 'PENDING' | 'ASSIGNED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
}

export interface PharmacyOrderHistoryEntry {
  id: string;
  status: SmartPharmacyOrderStatus;
  actorName: string;
  actorRole: UserRole | 'system';
  note: string;
  timestampUtc: string;
}

export interface SmartPharmacyOrder {
  id: string;
  orderNumber: string;
  patientId: string;
  patientName: string;
  hospitalId: string;
  branchId: string;
  pharmacyId: string;
  pharmacyName: string;
  orderMethod: 'UPLOAD_PRESCRIPTION' | 'SEARCH_MEDICINES';
  fulfilmentMode: PharmacyFulfilmentMode;
  status: SmartPharmacyOrderStatus;
  prescription?: PharmacyPrescriptionAttachment;
  items: PharmacyOrderLineItem[];
  patientInstructions?: string;
  pharmacistNotes?: string;
  clarificationMessage?: string;
  rejectionReason?: string;
  reviewedByPharmacist?: string;
  reviewedAt?: string;
  billId?: string;
  paymentId?: string;
  paymentStatus: 'UNPAID' | 'PAID';
  pickupInstructions?: string;
  delivery?: PharmacyDeliveryRecord;
  stockReserved: boolean;
  stockDeducted: boolean;
  createdAt: string;
  updatedAt: string;
  history: PharmacyOrderHistoryEntry[];
}

export type PackageCategory =
  | 'Surgery Packages'
  | 'Normal Delivery Packages'
  | 'C-Section Packages'
  | 'Maternity Care Packages'
  | 'Diagnostic Packages'
  | 'MRI, CT & Ultrasound Services'
  | 'Full-Body Health Checkups'
  | 'Cardiac Health Packages'
  | 'Inpatient Room Categories'
  | 'Physiotherapy & Rehabilitation'
  | 'Preventive Health Checkups';

export interface HospitalPackage {
  id: string;
  name: string;
  category: PackageCategory;
  description: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  priceDisplayDemo: string;
  basePriceDemo: number;
  includedServices: string[];
  excludedServices: string[];
  eligibility: string;
  active: boolean;
  registrationLocationId: string;
}

export interface PackageEnquiry {
  id: string;
  packageId: string;
  packageName: string;
  patientId: string;
  patientName: string;
  type: 'enquiry' | 'booking';
  preferredDate: string;
  notes: string;
  status: 'RECEIVED' | 'CONFIRMED' | 'CONTACTED';
  createdAt: string;
}

export interface CampusLocation {
  id: string;
  name: string;
  category:
    | 'OPD'
    | 'Diagnostics'
    | 'Pharmacy & Lab'
    | 'Admin & Billing'
    | 'Emergency'
    | 'Inpatient & Surgery'
    | 'Maternity'
    | 'Amenities';
  building: string;
  floor: 'Ground' | 'Floor 1' | 'Floor 2' | 'Floor 3' | 'Floor 4';
  wing: string;
  roomCode: string;
  x: number; // SVG 0-100
  y: number; // SVG 0-100
  walkMinutesFromMain: number;
  accessibleViaElevator: boolean;
  restrictedToStaff?: boolean;
  departmentId?: string;
  landmarks: string[];
}

export interface NotificationItem {
  id: string;
  category: NotificationCategory;
  type: NotificationType;
  title: string;
  message: string;
  recipientRole: 'patient' | 'doctor' | 'admin' | 'receptionist' | 'pharmacist' | 'all';
  patientId?: string;
  doctorId?: string;
  doctorName?: string;
  hospitalId?: string;
  hospitalName?: string;
  branchId?: string;
  branchName?: string;
  visitId?: string;
  appointmentId?: string;
  queueEntryId?: string;
  tokenNumber?: string;
  dedupeKey?: string;
  createdAt: string;
  read: boolean;
  channel: 'SMS (Simulated)' | 'WhatsApp (Simulated)' | 'App Push (Simulated)' | 'Email (Simulated)';
}

export interface HistoricalDayMetric {
  dayLabel: string;
  date: string;
  appointments: number;
  walkIns: number;
  completed: number;
  cancelled: number;
  avgWaitMinutes: number;
}

export interface MediFlowState {
  version: number;
  hospitals: Hospital[];
  activeHospitalId: string;
  activeBranchId: string;
  departments: Department[];
  doctors: Doctor[];
  doctorInvitations: DoctorInvitation[];
  staff: StaffMember[];
  patients: Patient[];
  documents: PatientDocument[];
  documentAccessPolicy: DocumentAccessPolicy;
  documentAccessRequests: DocumentAccessRequest[];
  documentAccessApprovals: DocumentAccessApproval[];
  documentAuthCodes: DocumentAuthorizationCodeRecord[];
  documentAccessSessions: DocumentAccessSession[];
  documentAccessEvents: DocumentAccessAuditEvent[];
  documentVerifyRateLimits: Record<string, DocumentVerificationRateLimit>;
  appointments: Appointment[];
  visits: VisitRecord[];
  queueEntries: QueueEntry[];
  queueMeta: Record<string, DoctorQueueMeta>;
  queuePolicy: QueuePolicy;
  beds: BedRecord[];
  admissions: AdmissionRecord[];
  surgeries: SurgeryRecord[];
  labCatalog: LabTestCatalogItem[];
  labOrders: LabOrder[];
  medicineCatalog: MedicineCatalogItem[];
  pharmacyOrders: PharmacyOrder[];
  pharmacyStores: PharmacyBranchStore[];
  pharmacyInventory: PharmacyInventoryItem[];
  inventoryChangeLogs: InventoryChangeLog[];
  smartPharmacyOrders: SmartPharmacyOrder[];
  pharmacyBills: PharmacyBillRecord[];
  pharmacyPayments: PharmacyPaymentRecord[];
  packages: HospitalPackage[];
  packageEnquiries: PackageEnquiry[];
  campusLocations: CampusLocation[];
  notifications: NotificationItem[];
  historicalMetrics: HistoricalDayMetric[];
  hospitalApplications: HospitalApplication[];
  hospitalDocuments: HospitalVerificationDocument[];
  hospitalAdminInvitations: HospitalAdminInvitation[];
  hospitalApprovalHistory: HospitalApprovalHistoryEntry[];
  platformAuditLogs: PlatformAuditLog[];
  hospitalPromotions: HospitalPromotion[];
  mediflowIdSequence: number;
  selectedDoctorId: string;
  selectedPatientId: string;
  lastUpdated: string;
}
