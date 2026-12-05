import crypto from 'crypto';
import { EventEmitter } from 'events';
import {
  DEMO_BRANCH_ID,
  DEMO_HOSPITAL_ID,
  DEMO_HOSPITAL_REG_NUMBER,
  DEMO_OTHER_HOSPITAL_ID,
  getPrimaryDemoAccounts,
  issueSignedDemoDocumentToken,
  type DemoRole,
  type VerifiedDemoSession,
} from './demoAuthService';
import { getSupabaseServerClient } from '../config/env';

// ============================================================================
// DOMAIN TYPES — WAITLESSTURN DEMO ENVIRONMENT (SUNRISE MULTISPECIALITY)
// ============================================================================

export type DemoPatientApprovalStatus = 'Approved' | 'Pending' | 'Rejected' | 'Suspended';
export type DemoAppointmentStatus =
  | 'Pending Approval'
  | 'Confirmed'
  | 'Waiting'
  | 'Checked In'
  | 'In Consultation'
  | 'Completed'
  | 'Cancelled';
export type DemoPaymentStatus = 'UNVERIFIED' | 'VERIFIED';
export type DemoQueueStatus = 'Waiting' | 'In Consultation' | 'Completed' | 'Cancelled';
export type DemoOrderStatus = 'Pending' | 'In Review' | 'Preparing' | 'Dispensed';
export type DemoFollowUpStatus = 'Pending' | 'Accepted' | 'Declined' | 'Reschedule Requested';
export type DemoWorkflowStatus = 'Not Started' | 'In Progress' | 'Passed' | 'Failed';

export type DemoNotificationEventType =
  | 'PATIENT_REGISTRATION_SUBMITTED'
  | 'PATIENT_APPROVED_OR_REJECTED'
  | 'APPOINTMENT_BOOKED'
  | 'APPOINTMENT_CANCELLED'
  | 'PAYMENT_VERIFIED'
  | 'PATIENT_CHECKED_IN'
  | 'QUEUE_TOKEN_GENERATED'
  | 'PATIENT_TURN_APPROACHING'
  | 'CONSULTATION_STARTED'
  | 'CONSULTATION_COMPLETED'
  | 'PRESCRIPTION_CREATED'
  | 'MEDICINES_DISPENSED'
  | 'FOLLOWUP_REQUESTED_OR_RESPONDED';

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
  code: string; // PAT-1001..
  hospitalId: string;
  branchId: string;
  name: string;
  email: string;
  phone: string;
  age: number;
  gender: 'Male' | 'Female' | 'Non-binary';
  bloodGroup: string;
  approvalStatus: DemoPatientApprovalStatus;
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
  status: DemoAppointmentStatus;
  paymentStatus: DemoPaymentStatus;
  paymentVerifiedBy?: string;
  paymentVerifiedAt?: string;
  paymentMethodNote?: string;
  queueToken?: string;
  queueEntryId?: string;
  followUpId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoQueueEntry {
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
  status: DemoQueueStatus;
  checkedInAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface DemoQueueEntryWithCalculations extends DemoQueueEntry {
  queuePosition: number; // 0 when In Consultation or Completed; 1-based waiting position
  patientsAhead: number;
  estimatedWaitMinutes: number;
  doctorAvailability: DemoDoctor['availability'];
  nowServingToken: string | null;
}

export interface DemoConsultationNote {
  id: string;
  hospitalId: string;
  branchId: string;
  appointmentId?: string;
  queueEntryId?: string;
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
  hospitalId: string;
  branchId: string;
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
  hospitalId: string;
  branchId: string;
  prescriptionId: string;
  rxNumber: string;
  patientId: string;
  patientName: string;
  doctorName: string;
  items: DemoPrescriptionItem[];
  totalAmountInr: number;
  status: DemoOrderStatus;
  dispensedBy?: string;
  dispensedAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoFollowUpRequest {
  id: string;
  hospitalId: string;
  branchId: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  departmentId: string;
  departmentName: string;
  recommendedDate: string;
  recommendedSlot: string;
  reason: string;
  status: DemoFollowUpStatus;
  patientResponseNote?: string;
  requestedRescheduleDate?: string;
  requestedRescheduleSlot?: string;
  createdAppointmentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoMedicalDocument {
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
  contentText: string; // Stored privately on server; never served without authorization + signed URL
  uploadedByUid: string;
  uploadedByName: string;
  authorizedDoctorIds: string[];
  createdAt: string;
}

export interface DemoNotification {
  id: string;
  hospitalId: string;
  branchId: string;
  eventType: DemoNotificationEventType;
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
  hospitalId: string;
  branchId: string;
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
  status: DemoWorkflowStatus;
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

export interface DemoRealtimeEvent {
  type:
    | 'registration_updated'
    | 'appointment_updated'
    | 'queue_updated'
    | 'consultation_completed'
    | 'pharmacy_updated'
    | 'followup_updated'
    | 'document_event'
    | 'notification_created'
    | 'demo_reset';
  timestamp: string;
  summary: string;
  hospitalId: string;
}

interface DemoWorkflowEvidence {
  wf1Submitted: boolean;
  wf1Decided: boolean;
  wf2Booked: boolean;
  wf3PaymentVerified: boolean;
  wf3CheckedIn: boolean;
  wf4CalledNext: boolean;
  wf4Completed: boolean;
  wf5ConsultCompleted: boolean;
  wf6Prepared: boolean;
  wf6Dispensed: boolean;
  wf7Requested: boolean;
  wf7Responded: boolean;
  wf8Uploaded: boolean;
  wf8AuthorizedAccess: boolean;
  wf8UnauthorizedBlocked: boolean;
  wf9EventsTriggered: Set<DemoNotificationEventType>;
  lastUpdatedByWorkflow: Record<number, string>;
}

interface DemoStore {
  hospital: DemoHospitalInfo;
  doctors: DemoDoctor[];
  patients: DemoPatient[];
  appointments: DemoAppointment[];
  queueEntries: DemoQueueEntry[];
  consultations: DemoConsultationNote[];
  prescriptions: DemoPrescription[];
  pharmacyInventory: DemoPharmacyInventoryItem[];
  pharmacyOrders: DemoPharmacyOrder[];
  followUps: DemoFollowUpRequest[];
  documents: DemoMedicalDocument[];
  notifications: DemoNotification[];
  auditLogs: DemoAuditLog[];
  nextTokenNumber: number;
  nextPatientSeq: number;
  nextRxSeq: number;
  nextOrderSeq: number;
  resetCount: number;
  lastResetAt: string;
  evidence: DemoWorkflowEvidence;
}

export interface ServiceResult<T = unknown> {
  ok: boolean;
  status: number;
  error?: string;
  code?: string;
  data?: T;
}

// ============================================================================
// REALTIME EVENT BUS (SSE)
// ============================================================================

export const demoEventBus = new EventEmitter();
demoEventBus.setMaxListeners(100);

function emitDemoEvent(type: DemoRealtimeEvent['type'], summary: string): void {
  const payload: DemoRealtimeEvent = {
    type,
    timestamp: new Date().toISOString(),
    summary,
    hospitalId: DEMO_HOSPITAL_ID,
  };
  demoEventBus.emit('event', payload);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

// ============================================================================
// INITIAL SUNRISE MULTISPECIALITY HOSPITAL DEMO SEED
// ============================================================================

function createInitialDemoStore(resetCount = 0): DemoStore {
  const nowIso = new Date().toISOString();
  const today = todayIso();

  const departments: DemoDepartment[] = [
    {
      id: 'demo-dept-genmed',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'General Medicine',
      code: 'GM',
      floor: 'Ground Floor',
      wing: 'East Wing',
      description: 'Primary care, internal medicine, preventive health, and chronic disease consultations.',
    },
    {
      id: 'demo-dept-cardio',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Cardiology',
      code: 'CD',
      floor: 'Floor 1',
      wing: 'North Wing',
      description: 'Heart health diagnostics, ECG, hypertension, and cardiac specialist outpatient care.',
    },
    {
      id: 'demo-dept-ortho',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Orthopaedics',
      code: 'OR',
      floor: 'Floor 2',
      wing: 'East Wing',
      description: 'Bone, joint, sports injury, and musculoskeletal outpatient clinic.',
    },
    {
      id: 'demo-dept-derm',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Dermatology',
      code: 'DM',
      floor: 'Floor 1',
      wing: 'West Wing',
      description: 'Clinical dermatology, allergy evaluations, and skin care consultations.',
    },
    {
      id: 'demo-dept-paed',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Paediatrics',
      code: 'PD',
      floor: 'Floor 2',
      wing: 'West Wing',
      description: 'Infant, child, and adolescent outpatient care and immunization clinics.',
    },
    {
      id: 'demo-dept-pharm',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Pharmacy',
      code: 'PH',
      floor: 'Ground Floor',
      wing: 'Main Atrium',
      description: 'In-hospital prescription verification, dispensing counter, and inventory management.',
    },
  ];

  const standardSlots = [
    '09:30 AM',
    '10:00 AM',
    '10:15 AM',
    '10:30 AM',
    '11:00 AM',
    '11:30 AM',
    '12:00 PM',
    '02:00 PM',
    '02:30 PM',
    '03:00 PM',
    '04:00 PM',
    '05:00 PM',
  ];

  const doctors: DemoDoctor[] = [
    {
      id: 'demo-doc-ananya',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-genmed',
      departmentName: 'General Medicine',
      name: 'Dr. Ananya Reddy',
      email: 'doctor.demo@waitlessturn.test',
      phone: '+91 40 2300 1001',
      specialization: 'General Medicine',
      availability: 'Available',
      avgConsultationMinutes: 12,
      consultationFeeInr: 500,
      roomNumber: 'GM-101',
      workingSlots: standardSlots,
      unavailableSlots: ['01:00 PM', '01:30 PM'],
    },
    {
      id: 'demo-doc-vikram',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-cardio',
      departmentName: 'Cardiology',
      name: 'Dr. Vikram Rao',
      email: 'vikram.rao@waitlessturn.test',
      phone: '+91 40 2300 1002',
      specialization: 'Cardiology',
      availability: 'Available',
      avgConsultationMinutes: 15,
      consultationFeeInr: 800,
      roomNumber: 'CD-201',
      workingSlots: standardSlots,
      unavailableSlots: ['01:00 PM', '01:30 PM'],
    },
    {
      id: 'demo-doc-neha',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-derm',
      departmentName: 'Dermatology',
      name: 'Dr. Neha Sharma',
      email: 'neha.sharma@waitlessturn.test',
      phone: '+91 40 2300 1003',
      specialization: 'Dermatology',
      availability: 'Available',
      avgConsultationMinutes: 10,
      consultationFeeInr: 600,
      roomNumber: 'DM-104',
      workingSlots: standardSlots,
      unavailableSlots: ['01:00 PM', '01:30 PM'],
    },
    {
      id: 'demo-doc-karthik',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-ortho',
      departmentName: 'Orthopaedics',
      name: 'Dr. Karthik Kumar',
      email: 'karthik.kumar@waitlessturn.test',
      phone: '+91 40 2300 1004',
      specialization: 'Orthopaedics',
      availability: 'Available',
      avgConsultationMinutes: 15,
      consultationFeeInr: 750,
      roomNumber: 'OR-205',
      workingSlots: standardSlots,
      unavailableSlots: ['01:00 PM', '01:30 PM'],
    },
  ];

  const patients: DemoPatient[] = [
    {
      id: 'demo-pat-kiran',
      code: 'PAT-1001',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Kiran Kumar',
      email: 'patient.demo@waitlessturn.test',
      phone: '9000000001',
      age: 34,
      gender: 'Male',
      bloodGroup: 'O+',
      approvalStatus: 'Approved',
      approvedHospitalIds: [DEMO_HOSPITAL_ID],
      medicalHistorySummary: [
        '2025-11-12: Seasonal allergic rhinitis — prescribed Cetirizine 10mg (resolved).',
        '2026-01-18: Annual preventive blood work — Vitamin D mildly low (22 ng/mL).',
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-pat-sneha',
      code: 'PAT-1002',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Sneha Reddy',
      email: 'sneha.reddy@waitlessturn.test',
      phone: '9000000002',
      age: 41,
      gender: 'Female',
      bloodGroup: 'B+',
      approvalStatus: 'Approved',
      approvedHospitalIds: [DEMO_HOSPITAL_ID],
      medicalHistorySummary: [
        '2025-09-05: Borderline hypertension monitoring — baseline ECG normal.',
        '2026-02-02: Lipid profile within normal limits.',
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-pat-rahul',
      code: 'PAT-1003',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Rahul Sharma',
      email: 'rahul.sharma@waitlessturn.test',
      phone: '9000000003',
      age: 29,
      gender: 'Male',
      bloodGroup: 'A+',
      approvalStatus: 'Pending',
      approvedHospitalIds: [],
      medicalHistorySummary: ['New registration awaiting Hospital Admin review.'],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-pat-divya',
      code: 'PAT-1004',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Divya Rao',
      email: 'divya.rao@waitlessturn.test',
      phone: '9000000004',
      age: 37,
      gender: 'Female',
      bloodGroup: 'AB+',
      approvalStatus: 'Rejected',
      approvedHospitalIds: [],
      rejectionOrSuspensionReason: 'Incomplete hospital registration ID documentation.',
      medicalHistorySummary: ['Registration rejected by Hospital Admin.'],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-pat-arjun',
      code: 'PAT-1005',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Arjun Kumar',
      email: 'arjun.kumar@waitlessturn.test',
      phone: '9000000005',
      age: 46,
      gender: 'Male',
      bloodGroup: 'O-',
      approvalStatus: 'Suspended',
      approvedHospitalIds: [],
      rejectionOrSuspensionReason: 'Account temporarily suspended pending identity re-verification.',
      medicalHistorySummary: ['Prior orthopaedic consultation in 2025; account currently suspended.'],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const appointments: DemoAppointment[] = [
    {
      id: 'demo-appt-1',
      bookingCode: 'WLT-1001',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-genmed',
      departmentName: 'General Medicine',
      doctorId: 'demo-doc-ananya',
      doctorName: 'Dr. Ananya Reddy',
      patientId: 'demo-pat-kiran',
      patientCode: 'PAT-1001',
      patientName: 'Kiran Kumar',
      date: today,
      timeSlot: '10:00 AM',
      reason: 'Persistent mild fever and seasonal fatigue evaluation',
      status: 'Checked In',
      paymentStatus: 'VERIFIED',
      paymentVerifiedBy: 'Priya Sharma',
      paymentVerifiedAt: nowIso,
      paymentMethodNote: 'Demo Front-Desk Consultation Fee Verified (₹500)',
      queueToken: 'A001',
      queueEntryId: 'demo-q-a001',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-appt-2',
      bookingCode: 'WLT-1002',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-cardio',
      departmentName: 'Cardiology',
      doctorId: 'demo-doc-vikram',
      doctorName: 'Dr. Vikram Rao',
      patientId: 'demo-pat-sneha',
      patientCode: 'PAT-1002',
      patientName: 'Sneha Reddy',
      date: today,
      timeSlot: '10:15 AM',
      reason: 'Blood pressure review and routine cardiac check-up',
      status: 'Waiting',
      paymentStatus: 'UNVERIFIED',
      queueToken: 'A002',
      queueEntryId: 'demo-q-a002',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-appt-3',
      bookingCode: 'WLT-1003',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-genmed',
      departmentName: 'General Medicine',
      doctorId: 'demo-doc-ananya',
      doctorName: 'Dr. Ananya Reddy',
      patientId: 'demo-pat-rahul',
      patientCode: 'PAT-1003',
      patientName: 'Rahul Sharma',
      date: today,
      timeSlot: '10:30 AM',
      reason: 'Initial general health consultation (pending registration approval)',
      status: 'Pending Approval',
      paymentStatus: 'UNVERIFIED',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'demo-appt-4',
      bookingCode: 'WLT-1004',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      departmentId: 'demo-dept-derm',
      departmentName: 'Dermatology',
      doctorId: 'demo-doc-neha',
      doctorName: 'Dr. Neha Sharma',
      patientId: 'demo-pat-divya',
      patientCode: 'PAT-1004',
      patientName: 'Divya Rao',
      date: today,
      timeSlot: '11:00 AM',
      reason: 'Dermatology consultation (cancelled after registration rejection)',
      status: 'Cancelled',
      paymentStatus: 'UNVERIFIED',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const queueEntries: DemoQueueEntry[] = [
    {
      id: 'demo-q-a001',
      token: 'A001',
      tokenSequence: 1,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      doctorId: 'demo-doc-ananya',
      doctorName: 'Dr. Ananya Reddy',
      departmentName: 'General Medicine',
      patientId: 'demo-pat-kiran',
      patientName: 'Kiran Kumar',
      appointmentId: 'demo-appt-1',
      status: 'Waiting',
      checkedInAt: nowIso,
    },
    {
      id: 'demo-q-a002',
      token: 'A002',
      tokenSequence: 2,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      doctorId: 'demo-doc-vikram',
      doctorName: 'Dr. Vikram Rao',
      departmentName: 'Cardiology',
      patientId: 'demo-pat-sneha',
      patientName: 'Sneha Reddy',
      appointmentId: 'demo-appt-2',
      status: 'Waiting',
      checkedInAt: nowIso,
    },
    {
      id: 'demo-q-a003',
      token: 'A003',
      tokenSequence: 3,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      doctorId: 'demo-doc-ananya',
      doctorName: 'Dr. Ananya Reddy',
      departmentName: 'General Medicine',
      patientId: 'demo-pat-queue-3',
      patientName: 'Demo Patient 3',
      status: 'In Consultation',
      checkedInAt: nowIso,
      startedAt: nowIso,
    },
    {
      id: 'demo-q-a004',
      token: 'A004',
      tokenSequence: 4,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      doctorId: 'demo-doc-neha',
      doctorName: 'Dr. Neha Sharma',
      departmentName: 'Dermatology',
      patientId: 'demo-pat-queue-4',
      patientName: 'Demo Patient 4',
      status: 'Completed',
      checkedInAt: nowIso,
      startedAt: nowIso,
      completedAt: nowIso,
    },
    {
      id: 'demo-q-a005',
      token: 'A005',
      tokenSequence: 5,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      doctorId: 'demo-doc-ananya',
      doctorName: 'Dr. Ananya Reddy',
      departmentName: 'General Medicine',
      patientId: 'demo-pat-queue-5',
      patientName: 'Demo Patient 5',
      status: 'Waiting',
      checkedInAt: nowIso,
    },
  ];

  const pharmacyInventory: DemoPharmacyInventoryItem[] = [
    {
      id: 'demo-inv-para',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Paracetamol 500mg',
      category: 'Analgesic / Antipyretic',
      stock: 100,
      priceInr: 20,
      reorderLevel: 20,
      updatedAt: nowIso,
    },
    {
      id: 'demo-inv-ceti',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Cetirizine 10mg',
      category: 'Antihistamine',
      stock: 80,
      priceInr: 35,
      reorderLevel: 15,
      updatedAt: nowIso,
    },
    {
      id: 'demo-inv-vitd',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Vitamin D3',
      category: 'Supplement',
      stock: 50,
      priceInr: 120,
      reorderLevel: 10,
      updatedAt: nowIso,
    },
    {
      id: 'demo-inv-panto',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Pantoprazole 40mg',
      category: 'Gastrointestinal',
      stock: 60,
      priceInr: 45,
      reorderLevel: 15,
      updatedAt: nowIso,
    },
    {
      id: 'demo-inv-amox',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      name: 'Amoxicillin 500mg',
      category: 'Antibiotic',
      stock: 40,
      priceInr: 85,
      reorderLevel: 10,
      updatedAt: nowIso,
    },
  ];

  const documents: DemoMedicalDocument[] = [
    {
      id: 'demo-doc-file-1',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      patientId: 'demo-pat-kiran',
      patientName: 'Kiran Kumar',
      title: 'Annual Preventive Blood Panel (Jan 2026)',
      category: 'Laboratory Reports',
      fileName: 'kiran_blood_panel_2026.txt',
      mimeType: 'text/plain',
      fileSizeBytes: 312,
      storageKey: `private-demo-docs/${DEMO_HOSPITAL_ID}/${DEMO_BRANCH_ID}/demo-pat-kiran/demo-doc-file-1.txt`,
      contentText:
        'SUNRISE MULTISPECIALITY HOSPITAL (DEMO RECORD)\nPatient: Kiran Kumar (PAT-1001)\nReport: Annual Preventive Blood Panel\nHemoglobin: 14.2 g/dL (Normal)\nFasting Glucose: 92 mg/dL (Normal)\nVitamin D (25-OH): 22 ng/mL (Mildly Low — Vitamin D3 recommended)\nNote: Synthetic fictional demo data.',
      uploadedByUid: 'demo-wlt-pat-kiran',
      uploadedByName: 'Kiran Kumar',
      authorizedDoctorIds: ['demo-doc-ananya'],
      createdAt: nowIso,
    },
  ];

  const initialNotifications: DemoNotification[] = [
    {
      id: 'demo-notif-seed-1',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      eventType: 'PATIENT_CHECKED_IN',
      title: 'Kiran Kumar checked in — Token A001',
      message: 'Token A001 assigned for Dr. Ananya Reddy (General Medicine). Payment verified at Hyderabad Main Branch.',
      recipientRoles: ['patient', 'doctor', 'receptionist', 'hospital_admin'],
      patientId: 'demo-pat-kiran',
      doctorId: 'demo-doc-ananya',
      relatedId: 'demo-q-a001',
      readByUids: [],
      createdAt: nowIso,
      deliveryChannel: 'IN_APP_REALTIME',
    },
    {
      id: 'demo-notif-seed-2',
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      eventType: 'PATIENT_REGISTRATION_SUBMITTED',
      title: 'Pending patient registration: Rahul Sharma (PAT-1003)',
      message: 'Awaiting Hospital Admin approval for Sunrise Multispeciality Hospital.',
      recipientRoles: ['hospital_admin', 'platform_super_admin'],
      patientId: 'demo-pat-rahul',
      relatedId: 'demo-pat-rahul',
      readByUids: [],
      createdAt: nowIso,
      deliveryChannel: 'IN_APP_REALTIME',
    },
  ];

  const initialAuditLogs: DemoAuditLog[] = [
    {
      id: 'demo-audit-seed-1',
      isDemo: true,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      actorUid: 'demo-wlt-super-admin',
      actorEmail: 'platform.demo@waitlessturn.test',
      actorRole: 'platform_super_admin',
      action: 'DEMO_TENANT_INITIALIZED',
      targetType: 'hospital',
      targetId: DEMO_HOSPITAL_ID,
      outcome: 'SUCCESS',
      summary: `Isolated demo tenant Sunrise Multispeciality Hospital (${DEMO_HOSPITAL_REG_NUMBER}) initialized.`,
      createdAt: nowIso,
    },
  ];

  return {
    hospital: {
      id: DEMO_HOSPITAL_ID,
      name: 'Sunrise Multispeciality Hospital',
      registrationNumber: DEMO_HOSPITAL_REG_NUMBER,
      branchId: DEMO_BRANCH_ID,
      branchName: 'Hyderabad Main Branch',
      address: 'Hyderabad, Telangana, India',
      operatingHours: '9:00 AM – 8:00 PM',
      departments,
    },
    doctors,
    patients,
    appointments,
    queueEntries,
    consultations: [],
    prescriptions: [],
    pharmacyInventory,
    pharmacyOrders: [],
    followUps: [],
    documents,
    notifications: initialNotifications,
    auditLogs: initialAuditLogs,
    nextTokenNumber: 6, // Next generated token is A006
    nextPatientSeq: 1006, // Next patient code is PAT-1006
    nextRxSeq: 2001,
    nextOrderSeq: 5001,
    resetCount,
    lastResetAt: nowIso,
    evidence: {
      wf1Submitted: false,
      wf1Decided: false,
      wf2Booked: false,
      wf3PaymentVerified: false,
      wf3CheckedIn: false,
      wf4CalledNext: false,
      wf4Completed: false,
      wf5ConsultCompleted: false,
      wf6Prepared: false,
      wf6Dispensed: false,
      wf7Requested: false,
      wf7Responded: false,
      wf8Uploaded: false,
      wf8AuthorizedAccess: false,
      wf8UnauthorizedBlocked: false,
      wf9EventsTriggered: new Set<DemoNotificationEventType>([
        'PATIENT_CHECKED_IN',
        'PATIENT_REGISTRATION_SUBMITTED',
      ]),
      lastUpdatedByWorkflow: {},
    },
  };
}

let store: DemoStore = createInitialDemoStore(0);

// ============================================================================
// INTERNAL HELPERS: AUDIT, NOTIFICATIONS, QUEUE CALCULATIONS, WORKFLOW STATUS
// ============================================================================

function appendDemoAudit(input: {
  actor: VerifiedDemoSession;
  action: string;
  targetType: string;
  targetId: string;
  outcome: 'SUCCESS' | 'DENIED';
  summary: string;
}): DemoAuditLog {
  const entry: DemoAuditLog = {
    id: makeId('demo-audit'),
    isDemo: true,
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    actorUid: input.actor.uid,
    actorEmail: input.actor.email,
    actorRole: input.actor.role,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    outcome: input.outcome,
    summary: input.summary,
    createdAt: new Date().toISOString(),
  };
  store.auditLogs.unshift(entry);
  if (store.auditLogs.length > 250) {
    store.auditLogs = store.auditLogs.slice(0, 250);
  }
  return entry;
}

function pushDemoNotification(input: {
  eventType: DemoNotificationEventType;
  title: string;
  message: string;
  recipientRoles: DemoRole[];
  patientId?: string;
  doctorId?: string;
  relatedId?: string;
}): DemoNotification {
  const notif: DemoNotification = {
    id: makeId('demo-notif'),
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    eventType: input.eventType,
    title: input.title,
    message: input.message,
    recipientRoles: input.recipientRoles,
    patientId: input.patientId,
    doctorId: input.doctorId,
    relatedId: input.relatedId,
    readByUids: [],
    createdAt: new Date().toISOString(),
    deliveryChannel: 'IN_APP_REALTIME',
  };
  store.notifications.unshift(notif);
  store.evidence.wf9EventsTriggered.add(input.eventType);
  store.evidence.lastUpdatedByWorkflow[9] = notif.createdAt;
  emitDemoEvent('notification_created', notif.title);
  return notif;
}

/**
 * Dynamically calculates queue position, patients ahead, and estimated wait time
 * from real queue entries & doctor consultation averages (NEVER hardcoded).
 */
export function computeLiveQueueWithCalculations(): DemoQueueEntryWithCalculations[] {
  const byDoctor = new Map<string, DemoQueueEntry[]>();
  for (const entry of store.queueEntries) {
    const arr = byDoctor.get(entry.doctorId) || [];
    arr.push(entry);
    byDoctor.set(entry.doctorId, arr);
  }

  const results: DemoQueueEntryWithCalculations[] = [];

  for (const entry of store.queueEntries) {
    const doctor = store.doctors.find((d) => d.id === entry.doctorId);
    const avgConsult = doctor?.avgConsultationMinutes ?? 12;
    const doctorQueue = (byDoctor.get(entry.doctorId) || []).sort(
      (a, b) => a.tokenSequence - b.tokenSequence
    );

    const activeConsult = doctorQueue.find((q) => q.status === 'In Consultation');
    const waitingList = doctorQueue.filter((q) => q.status === 'Waiting');

    let queuePosition = 0;
    let patientsAhead = 0;
    let estimatedWaitMinutes = 0;

    if (entry.status === 'Waiting') {
      const idx = waitingList.findIndex((w) => w.id === entry.id);
      queuePosition = idx >= 0 ? idx + 1 : waitingList.length;
      const waitingAhead = Math.max(0, queuePosition - 1);
      const activeOffset = activeConsult ? 1 : 0;
      patientsAhead = waitingAhead + activeOffset;
      const activeRemaining = activeConsult ? Math.ceil(avgConsult * 0.6) : 0;
      estimatedWaitMinutes = activeRemaining + waitingAhead * avgConsult;
    } else if (entry.status === 'In Consultation') {
      queuePosition = 0;
      patientsAhead = 0;
      estimatedWaitMinutes = 0;
    }

    const effectiveAvailability: DemoDoctor['availability'] =
      activeConsult && doctor?.availability === 'Available'
        ? 'In Consultation'
        : doctor?.availability ?? 'Available';

    results.push({
      ...entry,
      queuePosition,
      patientsAhead,
      estimatedWaitMinutes,
      doctorAvailability: effectiveAvailability,
      nowServingToken: activeConsult?.token ?? null,
    });
  }

  return results.sort((a, b) => a.tokenSequence - b.tokenSequence);
}

export function computeDashboardMetrics(): DemoDashboardMetrics {
  const today = todayIso();
  return {
    registeredPatients: store.patients.length,
    approvedPatients: store.patients.filter((p) => p.approvalStatus === 'Approved').length,
    pendingRegistrations: store.patients.filter((p) => p.approvalStatus === 'Pending').length,
    appointmentsToday: store.appointments.filter(
      (a) => a.date === today && a.status !== 'Cancelled'
    ).length,
    waitingPatients: store.queueEntries.filter((q) => q.status === 'Waiting').length,
    inConsultation: store.queueEntries.filter((q) => q.status === 'In Consultation').length,
    completedConsultations: store.queueEntries.filter((q) => q.status === 'Completed').length,
    pendingPrescriptions: store.pharmacyOrders.filter((o) => o.status !== 'Dispensed').length,
    pharmacyOrders: store.pharmacyOrders.length,
    dispensedOrders: store.pharmacyOrders.filter((o) => o.status === 'Dispensed').length,
    pendingFollowUps: store.followUps.filter((f) => f.status === 'Pending').length,
    medicalDocuments: store.documents.length,
    notificationsGenerated: store.notifications.length,
    auditEventsLogged: store.auditLogs.length,
  };
}

export function computeWorkflowStatuses(): DemoWorkflowTracker[] {
  const ev = store.evidence;
  const statusOf = (started: boolean, passed: boolean): DemoWorkflowStatus =>
    passed ? 'Passed' : started ? 'In Progress' : 'Not Started';

  return [
    {
      id: 'wf-1',
      number: 1,
      title: 'Patient Registration & Approval',
      status: statusOf(ev.wf1Submitted || ev.wf1Decided, ev.wf1Submitted && ev.wf1Decided),
      summary:
        ev.wf1Submitted && ev.wf1Decided
          ? 'New patient registered and processed through Hospital Admin approval lifecycle.'
          : ev.wf1Submitted || ev.wf1Decided
            ? 'Registration or approval step executed — complete both submit and admin decision.'
            : 'Register a patient and approve/reject/suspend from Hospital Admin.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[1] ?? null,
    },
    {
      id: 'wf-2',
      number: 2,
      title: 'Appointment Booking & Slot Protection',
      status: statusOf(ev.wf2Booked, ev.wf2Booked),
      summary: ev.wf2Booked
        ? 'Appointment booked with duplicate-slot validation and cross-portal visibility.'
        : 'Select department, doctor, and open slot to book a verified appointment.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[2] ?? null,
    },
    {
      id: 'wf-3',
      number: 3,
      title: 'Reception Payment Verification & Check-In',
      status: statusOf(
        ev.wf3PaymentVerified || ev.wf3CheckedIn,
        ev.wf3PaymentVerified && ev.wf3CheckedIn
      ),
      summary:
        ev.wf3PaymentVerified && ev.wf3CheckedIn
          ? 'Payment verified at Reception and check-in generated a live queue token.'
          : ev.wf3PaymentVerified
            ? 'Payment verified — confirm patient check-in to issue queue token.'
            : 'Verify payment before check-in (unverified appointments are blocked).',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[3] ?? null,
    },
    {
      id: 'wf-4',
      number: 4,
      title: 'Live Waiting List & Realtime Queue',
      status: statusOf(
        ev.wf4CalledNext || ev.wf4Completed,
        ev.wf4CalledNext && ev.wf4Completed
      ),
      summary:
        ev.wf4CalledNext && ev.wf4Completed
          ? 'Doctor called next patient, recalculated wait estimates, and completed consultation.'
          : ev.wf4CalledNext || ev.wf4Completed
            ? 'Queue progression started — call next and complete consultation.'
            : 'Call next waiting token into consultation and recalculate waiting positions.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[4] ?? null,
    },
    {
      id: 'wf-5',
      number: 5,
      title: 'Doctor Consultation & Prescription',
      status: statusOf(ev.wf5ConsultCompleted, ev.wf5ConsultCompleted),
      summary: ev.wf5ConsultCompleted
        ? 'Clinical notes, diagnosis, and prescription recorded and routed to Pharmacy.'
        : 'Record diagnosis, clinical notes, and prescription items during consultation.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[5] ?? null,
    },
    {
      id: 'wf-6',
      number: 6,
      title: 'Pharmacy Dispensing & Inventory',
      status: statusOf(ev.wf6Prepared || ev.wf6Dispensed, ev.wf6Dispensed),
      summary: ev.wf6Dispensed
        ? 'Prescription order dispensed, inventory reduced atomically, and patient notified.'
        : ev.wf6Prepared
          ? 'Order under review/preparation — complete dispensing to update inventory.'
          : 'Review incoming prescription, prepare order, and dispense safely.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[6] ?? null,
    },
    {
      id: 'wf-7',
      number: 7,
      title: 'Follow-Up Request & Patient Response',
      status: statusOf(ev.wf7Requested || ev.wf7Responded, ev.wf7Requested && ev.wf7Responded),
      summary:
        ev.wf7Requested && ev.wf7Responded
          ? 'Doctor requested follow-up and patient responded (accepted follow-up creates appointment).'
          : ev.wf7Requested
            ? 'Follow-up requested — respond as Patient (Accept / Decline / Reschedule).'
            : 'Doctor schedules a follow-up request and Patient confirms.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[7] ?? null,
    },
    {
      id: 'wf-8',
      number: 8,
      title: 'Private Medical Documents & Audit Trail',
      status: statusOf(
        ev.wf8Uploaded || ev.wf8AuthorizedAccess || ev.wf8UnauthorizedBlocked,
        ev.wf8Uploaded && ev.wf8AuthorizedAccess
      ),
      summary:
        ev.wf8Uploaded && ev.wf8AuthorizedAccess
          ? 'Private document uploaded, accessed via signed URL by authorized doctor, and audited.'
          : ev.wf8Uploaded || ev.wf8AuthorizedAccess
            ? 'Document step recorded — verify both upload and signed authorized access.'
            : 'Upload private medical document, test signed doctor retrieval, and verify unauthorized block.',
      lastUpdatedAt: ev.lastUpdatedByWorkflow[8] ?? null,
    },
    {
      id: 'wf-9',
      number: 9,
      title: 'Cross-Portal Notifications & Events',
      status: statusOf(ev.wf9EventsTriggered.size > 2, ev.wf9EventsTriggered.size >= 6),
      summary: `${ev.wf9EventsTriggered.size} of 13 workflow notification event categories generated (${store.notifications.length} total alerts).`,
      lastUpdatedAt: ev.lastUpdatedByWorkflow[9] ?? null,
    },
  ];
}

// ============================================================================
// PUBLIC OVERVIEW & ROLE-SCOPED WORKSPACE STATE
// ============================================================================

export function getDemoOverview() {
  return {
    hospital: store.hospital,
    accounts: getPrimaryDemoAccounts().map((a) => ({
      accountKey: a.accountKey,
      name: a.name,
      email: a.email,
      phone: a.phone,
      role: a.role,
      portalLabel: a.portalLabel,
      department: a.department,
      patientCode: a.patientCode,
      description: a.description,
    })),
    metrics: computeDashboardMetrics(),
    workflows: computeWorkflowStatuses(),
    liveQueue: computeLiveQueueWithCalculations(),
    doctors: store.doctors,
    resetCount: store.resetCount,
    lastResetAt: store.lastResetAt,
    storageMode: getSupabaseServerClient() ? 'supabase-plus-demo-engine' : 'server-isolated-demo-engine',
  };
}

export function getDemoStateForUser(user: VerifiedDemoSession) {
  const queueWithCalcs = computeLiveQueueWithCalculations();
  const isPatient = user.role === 'patient';
  const currentPatient = isPatient
    ? store.patients.find((p) => p.id === user.patientId) ?? null
    : null;

  // Enforce patient-level isolation: patients see only their own records + public hospital/doctor catalog
  const visiblePatients = isPatient
    ? currentPatient
      ? [currentPatient]
      : []
    : store.patients;

  const visibleAppointments = isPatient
    ? store.appointments.filter((a) => a.patientId === user.patientId)
    : store.appointments;

  // Privacy-safe queue: patients see their own full entry + anonymized tokens for others
  const visibleQueue = isPatient
    ? queueWithCalcs.map((q) =>
        q.patientId === user.patientId
          ? q
          : {
              ...q,
              patientId: 'anonymized',
              patientName: `Token ${q.token}`,
            }
      )
    : queueWithCalcs;

  const visibleConsultations = isPatient
    ? store.consultations.filter((c) => c.patientId === user.patientId)
    : store.consultations;

  const visiblePrescriptions = isPatient
    ? store.prescriptions.filter((p) => p.patientId === user.patientId)
    : store.prescriptions;

  const visiblePharmacyOrders = isPatient
    ? store.pharmacyOrders.filter((o) => o.patientId === user.patientId)
    : store.pharmacyOrders;

  const visibleFollowUps = isPatient
    ? store.followUps.filter((f) => f.patientId === user.patientId)
    : store.followUps;

  // Documents metadata (never include private contentText in list payload—must go through signed URL!)
  const visibleDocuments = store.documents
    .filter((doc) => {
      if (isPatient) return doc.patientId === user.patientId;
      if (user.role === 'doctor') {
        return Boolean(user.doctorId && doc.authorizedDoctorIds.includes(user.doctorId));
      }
      if (user.role === 'hospital_admin' || user.role === 'platform_super_admin') {
        return true;
      }
      // Receptionists & pharmacists do not have clinical record content access
      return false;
    })
    .map(({ contentText: _hidden, ...meta }) => meta);

  const visibleNotifications = store.notifications.filter((n) => {
    if (!n.recipientRoles.includes(user.role)) return false;
    if (isPatient && n.patientId && n.patientId !== user.patientId) return false;
    if (user.role === 'doctor' && n.doctorId && user.doctorId && n.doctorId !== user.doctorId) {
      return false;
    }
    return true;
  });

  const visibleAuditLogs =
    user.role === 'platform_super_admin' || user.role === 'hospital_admin'
      ? store.auditLogs
      : store.auditLogs.filter((l) => l.actorUid === user.uid);

  return {
    session: {
      accountKey: user.accountKey,
      uid: user.uid,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      portalLabel: user.portalLabel,
      hospitalId: user.hospitalId,
      branchId: user.branchId,
      doctorId: user.doctorId,
      patientId: user.patientId,
      patientCode: user.patientCode,
    },
    hospital: store.hospital,
    doctors: store.doctors,
    patients: visiblePatients,
    appointments: visibleAppointments,
    queueEntries: visibleQueue,
    consultations: visibleConsultations,
    prescriptions: visiblePrescriptions,
    pharmacyInventory: store.pharmacyInventory,
    pharmacyOrders: visiblePharmacyOrders,
    followUps: visibleFollowUps,
    documents: visibleDocuments,
    notifications: visibleNotifications,
    auditLogs: visibleAuditLogs,
    metrics: computeDashboardMetrics(),
    workflows: computeWorkflowStatuses(),
    resetCount: store.resetCount,
    lastResetAt: store.lastResetAt,
  };
}

// ============================================================================
// WORKFLOW 1 — PATIENT REGISTRATION & HOSPITAL ADMIN APPROVAL
// ============================================================================

export function submitDemoPatientRegistration(
  actor: VerifiedDemoSession,
  input: {
    name: string;
    email: string;
    phone: string;
    age?: number;
    gender?: 'Male' | 'Female' | 'Non-binary';
    bloodGroup?: string;
    hospitalId?: string;
  }
): ServiceResult<{ patient: DemoPatient }> {
  const targetHospitalId = (input.hospitalId || DEMO_HOSPITAL_ID).trim();
  if (targetHospitalId !== DEMO_HOSPITAL_ID) {
    appendDemoAudit({
      actor,
      action: 'DEMO_CROSS_HOSPITAL_REGISTRATION_BLOCKED',
      targetType: 'hospital',
      targetId: targetHospitalId,
      outcome: 'DENIED',
      summary: `Blocked registration attempt against non-demo hospital ${targetHospitalId}.`,
    });
    return {
      ok: false,
      status: 403,
      code: 'DEMO_HOSPITAL_ISOLATION_VIOLATION',
      error: 'Demo registrations are strictly isolated to Sunrise Multispeciality Hospital.',
    };
  }

  const name = (input.name || '').trim().slice(0, 100);
  const email = (input.email || '').trim().toLowerCase().slice(0, 120);
  const phone = (input.phone || '').trim().slice(0, 20);
  if (!name || !email || !phone) {
    return { ok: false, status: 400, error: 'Patient name, email, and phone are required.' };
  }

  if (store.patients.some((p) => p.email.toLowerCase() === email)) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_PATIENT_EMAIL',
      error: 'A demo patient with this email is already registered.',
    };
  }

  const nowIso = new Date().toISOString();
  const code = `PAT-${store.nextPatientSeq++}`;
  // SECURITY: Always created as Pending with ZERO approved hospitals (even if submitted by Receptionist!)
  const patient: DemoPatient = {
    id: makeId('demo-pat'),
    code,
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    name,
    email,
    phone,
    age: typeof input.age === 'number' && input.age > 0 && input.age < 120 ? input.age : 32,
    gender: input.gender || 'Female',
    bloodGroup: (input.bloodGroup || 'O+').slice(0, 5),
    approvalStatus: 'Pending',
    approvedHospitalIds: [],
    medicalHistorySummary: ['Newly submitted patient registration — pending Hospital Admin approval.'],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.patients.unshift(patient);
  store.evidence.wf1Submitted = true;
  store.evidence.lastUpdatedByWorkflow[1] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_PATIENT_REGISTRATION_SUBMITTED',
    targetType: 'patient',
    targetId: patient.id,
    outcome: 'SUCCESS',
    summary: `Patient ${patient.name} (${patient.code}) registered with status Pending.`,
  });

  pushDemoNotification({
    eventType: 'PATIENT_REGISTRATION_SUBMITTED',
    title: `New patient registration: ${patient.name} (${patient.code})`,
    message: 'Pending Hospital Admin approval for Sunrise Multispeciality Hospital.',
    recipientRoles: ['hospital_admin', 'platform_super_admin', 'receptionist'],
    patientId: patient.id,
    relatedId: patient.id,
  });

  emitDemoEvent('registration_updated', `Registration submitted for ${patient.name} (${patient.code})`);
  return { ok: true, status: 201, data: { patient } };
}

export function decideDemoPatientRegistration(
  actor: VerifiedDemoSession,
  patientId: string,
  decision: 'Approved' | 'Rejected' | 'Suspended',
  reason?: string
): ServiceResult<{ patient: DemoPatient }> {
  // Strictly Hospital Admin or Demo Platform Super Admin — NEVER Receptionist!
  if (actor.role !== 'hospital_admin' && actor.role !== 'platform_super_admin') {
    appendDemoAudit({
      actor,
      action: 'DEMO_PATIENT_APPROVAL_DENIED',
      targetType: 'patient',
      targetId: patientId,
      outcome: 'DENIED',
      summary: `Role ${actor.role} attempted unauthorized patient registration decision (${decision}).`,
    });
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_APPROVAL_ROLE',
      error: 'Only Hospital Admin or Platform Super Admin may approve, reject, or suspend registrations.',
    };
  }

  const patient = store.patients.find((p) => p.id === patientId);
  if (!patient) {
    return { ok: false, status: 404, error: 'Patient not found in Sunrise Multispeciality Hospital.' };
  }

  const nowIso = new Date().toISOString();
  patient.approvalStatus = decision;
  patient.approvedHospitalIds = decision === 'Approved' ? [DEMO_HOSPITAL_ID] : [];
  patient.rejectionOrSuspensionReason =
    decision === 'Approved' ? undefined : (reason || `Marked ${decision} by ${actor.name}`).slice(0, 240);
  patient.updatedAt = nowIso;

  // If previously had a Pending Approval appointment and now Approved, promote appointment to Confirmed
  if (decision === 'Approved') {
    for (const appt of store.appointments) {
      if (appt.patientId === patient.id && appt.status === 'Pending Approval') {
        appt.status = 'Confirmed';
        appt.updatedAt = nowIso;
      }
    }
  } else {
    // Cancel pending appointments when rejected or suspended
    for (const appt of store.appointments) {
      if (appt.patientId === patient.id && appt.status === 'Pending Approval') {
        appt.status = 'Cancelled';
        appt.updatedAt = nowIso;
      }
    }
  }

  store.evidence.wf1Decided = true;
  store.evidence.lastUpdatedByWorkflow[1] = nowIso;

  appendDemoAudit({
    actor,
    action: `DEMO_PATIENT_REGISTRATION_${decision.toUpperCase()}`,
    targetType: 'patient',
    targetId: patient.id,
    outcome: 'SUCCESS',
    summary: `${actor.name} marked ${patient.name} (${patient.code}) as ${decision}.`,
  });

  pushDemoNotification({
    eventType: 'PATIENT_APPROVED_OR_REJECTED',
    title: `Patient registration ${decision}: ${patient.name}`,
    message:
      decision === 'Approved'
        ? `${patient.name} (${patient.code}) is now approved for Sunrise Multispeciality Hospital only.`
        : `${patient.name} (${patient.code}) registration status set to ${decision}.`,
    recipientRoles: ['patient', 'hospital_admin', 'receptionist'],
    patientId: patient.id,
    relatedId: patient.id,
  });

  emitDemoEvent('registration_updated', `${patient.name} registration ${decision}`);
  return { ok: true, status: 200, data: { patient } };
}

/**
 * Verifies that a patient is APPROVED specifically for targetHospitalId.
 * Blocks pending/rejected/suspended patients AND blocks cross-hospital access.
 */
function assertApprovedPatientForHospital(
  patientId: string,
  targetHospitalId: string,
  actor: VerifiedDemoSession
): ServiceResult<{ patient: DemoPatient }> {
  const patient = store.patients.find((p) => p.id === patientId);
  if (!patient) {
    return { ok: false, status: 404, error: 'Patient record not found.' };
  }

  if (targetHospitalId !== DEMO_HOSPITAL_ID || !patient.approvedHospitalIds.includes(targetHospitalId)) {
    const isCrossHospital = targetHospitalId !== DEMO_HOSPITAL_ID;
    appendDemoAudit({
      actor,
      action: isCrossHospital
        ? 'DEMO_CROSS_HOSPITAL_PATIENT_ACCESS_DENIED'
        : 'DEMO_UNAPPROVED_PATIENT_ACCESS_DENIED',
      targetType: 'patient',
      targetId: patient.id,
      outcome: 'DENIED',
      summary: isCrossHospital
        ? `Denied patient ${patient.code} access to unauthorized hospital ${targetHospitalId}.`
        : `Denied ${patient.approvalStatus} patient ${patient.code} access to hospital operations.`,
    });
    return {
      ok: false,
      status: 403,
      code: isCrossHospital ? 'CROSS_HOSPITAL_ACCESS_DENIED' : 'PATIENT_NOT_APPROVED',
      error: isCrossHospital
        ? `Access denied: approval at Sunrise Multispeciality Hospital does not grant access to hospital ${targetHospitalId}.`
        : `Access denied: patient registration status is ${patient.approvalStatus}. Hospital Admin approval is required.`,
    };
  }

  return { ok: true, status: 200, data: { patient } };
}

// ============================================================================
// WORKFLOW 2 — APPOINTMENT BOOKING & SLOT PROTECTION
// ============================================================================

export function getAvailableDemoSlots(doctorId: string, date?: string): ServiceResult<{
  doctor: DemoDoctor;
  date: string;
  slots: Array<{ timeSlot: string; available: boolean; reason?: string }>;
}> {
  const doctor = store.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, status: 404, error: 'Doctor not found.' };
  }
  const targetDate = (date || todayIso()).trim();

  const bookedSlots = new Set(
    store.appointments
      .filter((a) => a.doctorId === doctorId && a.date === targetDate && a.status !== 'Cancelled')
      .map((a) => a.timeSlot)
  );

  const slots = doctor.workingSlots.map((slot) => {
    if (doctor.unavailableSlots.includes(slot)) {
      return { timeSlot: slot, available: false, reason: 'Doctor unavailable' };
    }
    if (bookedSlots.has(slot)) {
      return { timeSlot: slot, available: false, reason: 'Already booked' };
    }
    return { timeSlot: slot, available: true };
  });

  return { ok: true, status: 200, data: { doctor, date: targetDate, slots } };
}

export function bookDemoAppointment(
  actor: VerifiedDemoSession,
  input: {
    hospitalId?: string;
    doctorId: string;
    patientId?: string;
    date?: string;
    timeSlot: string;
    reason?: string;
    followUpId?: string;
  }
): ServiceResult<{ appointment: DemoAppointment }> {
  const targetHospitalId = (input.hospitalId || DEMO_HOSPITAL_ID).trim();
  const patientId =
    actor.role === 'patient' ? actor.patientId || '' : (input.patientId || '').trim();

  if (!patientId || !input.doctorId || !input.timeSlot) {
    return { ok: false, status: 400, error: 'patientId, doctorId, and timeSlot are required.' };
  }

  const approvalCheck = assertApprovedPatientForHospital(patientId, targetHospitalId, actor);
  if (!approvalCheck.ok || !approvalCheck.data) {
    return { ok: false, status: approvalCheck.status, code: approvalCheck.code, error: approvalCheck.error };
  }
  const patient = approvalCheck.data.patient;

  const doctor = store.doctors.find((d) => d.id === input.doctorId);
  if (!doctor) {
    return { ok: false, status: 404, error: 'Selected doctor not found.' };
  }

  const targetDate = (input.date || todayIso()).trim();
  const slot = input.timeSlot.trim();

  // Prevent booking unavailable slots
  if (!doctor.workingSlots.includes(slot) || doctor.unavailableSlots.includes(slot)) {
    return {
      ok: false,
      status: 409,
      code: 'SLOT_UNAVAILABLE',
      error: `Slot ${slot} is not available for ${doctor.name}.`,
    };
  }

  // Prevent duplicate bookings for the same doctor + date + slot
  const conflicting = store.appointments.find(
    (a) =>
      a.doctorId === doctor.id &&
      a.date === targetDate &&
      a.timeSlot === slot &&
      a.status !== 'Cancelled'
  );
  if (conflicting) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_SLOT_BOOKING',
      error: `Slot ${slot} on ${targetDate} with ${doctor.name} is already booked.`,
    };
  }

  const nowIso = new Date().toISOString();
  const appt: DemoAppointment = {
    id: makeId('demo-appt'),
    bookingCode: `WLT-${Math.floor(1000 + Math.random() * 9000)}`,
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    departmentId: doctor.departmentId,
    departmentName: doctor.departmentName,
    doctorId: doctor.id,
    doctorName: doctor.name,
    patientId: patient.id,
    patientCode: patient.code,
    patientName: patient.name,
    date: targetDate,
    timeSlot: slot,
    reason: (input.reason || 'Outpatient consultation').trim().slice(0, 220),
    status: 'Confirmed',
    paymentStatus: 'UNVERIFIED', // Must be explicitly verified at Reception before check-in!
    followUpId: input.followUpId,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.appointments.unshift(appt);
  store.evidence.wf2Booked = true;
  store.evidence.lastUpdatedByWorkflow[2] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_APPOINTMENT_BOOKED',
    targetType: 'appointment',
    targetId: appt.id,
    outcome: 'SUCCESS',
    summary: `Booked ${appt.bookingCode} for ${patient.name} with ${doctor.name} at ${slot} (${targetDate}).`,
  });

  pushDemoNotification({
    eventType: 'APPOINTMENT_BOOKED',
    title: `Appointment confirmed: ${appt.bookingCode}`,
    message: `${patient.name} booked with ${doctor.name} (${doctor.departmentName}) on ${targetDate} at ${slot}.`,
    recipientRoles: ['patient', 'doctor', 'receptionist', 'hospital_admin'],
    patientId: patient.id,
    doctorId: doctor.id,
    relatedId: appt.id,
  });

  emitDemoEvent('appointment_updated', `Appointment ${appt.bookingCode} booked`);
  return { ok: true, status: 201, data: { appointment: appt } };
}

export function cancelDemoAppointment(
  actor: VerifiedDemoSession,
  appointmentId: string,
  reason?: string
): ServiceResult<{ appointment: DemoAppointment }> {
  const appt = store.appointments.find((a) => a.id === appointmentId);
  if (!appt) return { ok: false, status: 404, error: 'Appointment not found.' };

  if (actor.role === 'patient' && appt.patientId !== actor.patientId) {
    return { ok: false, status: 403, error: 'Patients may only cancel their own appointments.' };
  }

  const nowIso = new Date().toISOString();
  appt.status = 'Cancelled';
  appt.updatedAt = nowIso;

  if (appt.queueEntryId) {
    const q = store.queueEntries.find((e) => e.id === appt.queueEntryId);
    if (q && q.status === 'Waiting') {
      q.status = 'Cancelled';
    }
  }

  appendDemoAudit({
    actor,
    action: 'DEMO_APPOINTMENT_CANCELLED',
    targetType: 'appointment',
    targetId: appt.id,
    outcome: 'SUCCESS',
    summary: `Cancelled ${appt.bookingCode}${reason ? `: ${reason}` : ''}.`,
  });

  pushDemoNotification({
    eventType: 'APPOINTMENT_CANCELLED',
    title: `Appointment cancelled: ${appt.bookingCode}`,
    message: `${appt.patientName}'s appointment with ${appt.doctorName} (${appt.timeSlot}) was cancelled.`,
    recipientRoles: ['patient', 'doctor', 'receptionist', 'hospital_admin'],
    patientId: appt.patientId,
    doctorId: appt.doctorId,
    relatedId: appt.id,
  });

  emitDemoEvent('appointment_updated', `Appointment ${appt.bookingCode} cancelled`);
  return { ok: true, status: 200, data: { appointment: appt } };
}

// ============================================================================
// WORKFLOW 3 — RECEPTION PAYMENT VERIFICATION & CHECK-IN
// ============================================================================

export function verifyDemoAppointmentPayment(
  actor: VerifiedDemoSession,
  appointmentId: string,
  paymentMethodNote?: string
): ServiceResult<{ appointment: DemoAppointment }> {
  if (actor.role !== 'receptionist' && actor.role !== 'hospital_admin') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PAYMENT_VERIFICATION',
      error: 'Only Receptionist or Hospital Admin may verify front-desk payment.',
    };
  }

  const appt = store.appointments.find((a) => a.id === appointmentId);
  if (!appt) return { ok: false, status: 404, error: 'Appointment not found.' };
  if (appt.status === 'Cancelled' || appt.status === 'Pending Approval') {
    return {
      ok: false,
      status: 409,
      code: 'APPOINTMENT_NOT_ELIGIBLE',
      error: `Cannot verify payment for an appointment in status '${appt.status}'.`,
    };
  }

  const nowIso = new Date().toISOString();
  appt.paymentStatus = 'VERIFIED';
  appt.paymentVerifiedBy = actor.name;
  appt.paymentVerifiedAt = nowIso;
  appt.paymentMethodNote = (
    paymentMethodNote || 'Demo Consultation Payment Verified (No Real Transaction)'
  ).slice(0, 160);
  appt.updatedAt = nowIso;

  store.evidence.wf3PaymentVerified = true;
  store.evidence.lastUpdatedByWorkflow[3] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_PAYMENT_VERIFIED',
    targetType: 'appointment',
    targetId: appt.id,
    outcome: 'SUCCESS',
    summary: `${actor.name} verified demo payment for ${appt.bookingCode} (${appt.patientName}).`,
  });

  pushDemoNotification({
    eventType: 'PAYMENT_VERIFIED',
    title: `Payment verified for ${appt.bookingCode}`,
    message: `Front-desk demo payment confirmed for ${appt.patientName}. Ready for check-in.`,
    recipientRoles: ['patient', 'receptionist', 'hospital_admin'],
    patientId: appt.patientId,
    doctorId: appt.doctorId,
    relatedId: appt.id,
  });

  emitDemoEvent('appointment_updated', `Payment verified for ${appt.bookingCode}`);
  return { ok: true, status: 200, data: { appointment: appt } };
}

export function checkInDemoAppointment(
  actor: VerifiedDemoSession,
  appointmentId: string
): ServiceResult<{ appointment: DemoAppointment; queueEntry: DemoQueueEntryWithCalculations }> {
  if (actor.role !== 'receptionist' && actor.role !== 'hospital_admin') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_CHECKIN_ROLE',
      error: 'Only Receptionist or Hospital Admin may check in patients.',
    };
  }

  const appt = store.appointments.find((a) => a.id === appointmentId);
  if (!appt) return { ok: false, status: 404, error: 'Appointment not found.' };

  if (appt.status === 'Cancelled' || appt.status === 'Pending Approval') {
    return {
      ok: false,
      status: 409,
      code: 'APPOINTMENT_NOT_CHECKIN_ELIGIBLE',
      error: `Appointment ${appt.bookingCode} is '${appt.status}' and cannot be checked in.`,
    };
  }

  // CRITICAL WORKFLOW 3 RULE: Never treat unverified payment as paid!
  if (appt.paymentStatus !== 'VERIFIED') {
    appendDemoAudit({
      actor,
      action: 'DEMO_CHECKIN_BLOCKED_UNVERIFIED_PAYMENT',
      targetType: 'appointment',
      targetId: appt.id,
      outcome: 'DENIED',
      summary: `Blocked check-in for ${appt.bookingCode}: payment is still UNVERIFIED.`,
    });
    return {
      ok: false,
      status: 400,
      code: 'PAYMENT_UNVERIFIED',
      error: 'Payment must be verified before checking in the patient and issuing a queue token.',
    };
  }

  const patientCheck = assertApprovedPatientForHospital(appt.patientId, DEMO_HOSPITAL_ID, actor);
  if (!patientCheck.ok) {
    return { ok: false, status: patientCheck.status, code: patientCheck.code, error: patientCheck.error };
  }

  const nowIso = new Date().toISOString();
  let queueEntry = appt.queueEntryId
    ? store.queueEntries.find((q) => q.id === appt.queueEntryId)
    : undefined;

  if (!queueEntry) {
    const seq = store.nextTokenNumber++;
    const token = `A${String(seq).padStart(3, '0')}`;
    queueEntry = {
      id: makeId('demo-q'),
      token,
      tokenSequence: seq,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      doctorId: appt.doctorId,
      doctorName: appt.doctorName,
      departmentName: appt.departmentName,
      patientId: appt.patientId,
      patientName: appt.patientName,
      appointmentId: appt.id,
      status: 'Waiting',
      checkedInAt: nowIso,
    };
    store.queueEntries.push(queueEntry);
    appt.queueToken = token;
    appt.queueEntryId = queueEntry.id;
  }

  appt.status = 'Checked In';
  appt.updatedAt = nowIso;

  store.evidence.wf3CheckedIn = true;
  store.evidence.lastUpdatedByWorkflow[3] = nowIso;

  const calculated =
    computeLiveQueueWithCalculations().find((q) => q.id === queueEntry!.id) ||
    computeLiveQueueWithCalculations()[0];

  appendDemoAudit({
    actor,
    action: 'DEMO_PATIENT_CHECKED_IN',
    targetType: 'queue_entry',
    targetId: queueEntry.id,
    outcome: 'SUCCESS',
    summary: `Checked in ${appt.patientName} (${appt.bookingCode}) -> Token ${queueEntry.token}.`,
  });

  pushDemoNotification({
    eventType: 'PATIENT_CHECKED_IN',
    title: `Checked in: ${appt.patientName} (Token ${queueEntry.token})`,
    message: `${appt.patientName} checked in for ${appt.doctorName}. Position #${calculated.queuePosition}, est. wait ${calculated.estimatedWaitMinutes} min.`,
    recipientRoles: ['patient', 'doctor', 'receptionist', 'hospital_admin'],
    patientId: appt.patientId,
    doctorId: appt.doctorId,
    relatedId: queueEntry.id,
  });

  pushDemoNotification({
    eventType: 'QUEUE_TOKEN_GENERATED',
    title: `Queue Token ${queueEntry.token} issued`,
    message: `Your live token for ${appt.doctorName} (${appt.departmentName}) is ${queueEntry.token}.`,
    recipientRoles: ['patient', 'receptionist'],
    patientId: appt.patientId,
    doctorId: appt.doctorId,
    relatedId: queueEntry.id,
  });

  emitDemoEvent('queue_updated', `Token ${queueEntry.token} checked in for ${appt.doctorName}`);
  return { ok: true, status: 200, data: { appointment: appt, queueEntry: calculated } };
}

// ============================================================================
// WORKFLOW 4 — LIVE WAITING LIST & QUEUE PROGRESSION
// ============================================================================

export function callNextDemoPatient(
  actor: VerifiedDemoSession,
  requestedDoctorId?: string
): ServiceResult<{
  calledEntry: DemoQueueEntryWithCalculations;
  queue: DemoQueueEntryWithCalculations[];
}> {
  if (actor.role !== 'doctor' && actor.role !== 'hospital_admin') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_QUEUE_CALL',
      error: 'Only Doctors or Hospital Admin may call the next patient.',
    };
  }

  const doctorId = actor.role === 'doctor' ? actor.doctorId! : requestedDoctorId || 'demo-doc-ananya';
  const doctor = store.doctors.find((d) => d.id === doctorId);
  if (!doctor) return { ok: false, status: 404, error: 'Doctor not found.' };

  const nowIso = new Date().toISOString();

  // If doctor already has an In Consultation patient, complete them first cleanly
  const currentActive = store.queueEntries.find(
    (q) => q.doctorId === doctorId && q.status === 'In Consultation'
  );
  if (currentActive) {
    currentActive.status = 'Completed';
    currentActive.completedAt = nowIso;
    if (currentActive.appointmentId) {
      const a = store.appointments.find((x) => x.id === currentActive.appointmentId);
      if (a) {
        a.status = 'Completed';
        a.updatedAt = nowIso;
      }
    }
    store.evidence.wf4Completed = true;
  }

  const waitingForDoctor = store.queueEntries
    .filter((q) => q.doctorId === doctorId && q.status === 'Waiting')
    .sort((a, b) => a.tokenSequence - b.tokenSequence);

  const nextEntry = waitingForDoctor[0];
  if (!nextEntry) {
    return {
      ok: false,
      status: 404,
      code: 'NO_WAITING_PATIENTS',
      error: `No waiting patients in ${doctor.name}'s queue.`,
    };
  }

  nextEntry.status = 'In Consultation';
  nextEntry.startedAt = nowIso;
  doctor.availability = 'In Consultation';

  if (nextEntry.appointmentId) {
    const appt = store.appointments.find((a) => a.id === nextEntry.appointmentId);
    if (appt) {
      appt.status = 'In Consultation';
      appt.updatedAt = nowIso;
    }
  }

  store.evidence.wf4CalledNext = true;
  store.evidence.lastUpdatedByWorkflow[4] = nowIso;

  const updatedQueue = computeLiveQueueWithCalculations();
  const calledEntry = updatedQueue.find((q) => q.id === nextEntry.id)!;

  appendDemoAudit({
    actor,
    action: 'DEMO_QUEUE_CALL_NEXT',
    targetType: 'queue_entry',
    targetId: nextEntry.id,
    outcome: 'SUCCESS',
    summary: `${doctor.name} called Token ${nextEntry.token} (${nextEntry.patientName}) into consultation.`,
  });

  pushDemoNotification({
    eventType: 'CONSULTATION_STARTED',
    title: `Now serving Token ${nextEntry.token} — ${doctor.name}`,
    message: `${nextEntry.patientName}, please proceed to ${doctor.roomNumber} (${doctor.departmentName}).`,
    recipientRoles: ['patient', 'doctor', 'receptionist', 'hospital_admin'],
    patientId: nextEntry.patientId,
    doctorId: doctor.id,
    relatedId: nextEntry.id,
  });

  // Notify the next waiting patient that their turn is approaching!
  const approaching = waitingForDoctor[1];
  if (approaching) {
    const approachingCalc = updatedQueue.find((q) => q.id === approaching.id);
    pushDemoNotification({
      eventType: 'PATIENT_TURN_APPROACHING',
      title: `Your turn is next: Token ${approaching.token}`,
      message: `You are #1 in line for ${doctor.name}. Estimated wait: ~${approachingCalc?.estimatedWaitMinutes ?? doctor.avgConsultationMinutes} min.`,
      recipientRoles: ['patient', 'receptionist'],
      patientId: approaching.patientId,
      doctorId: doctor.id,
      relatedId: approaching.id,
    });
  }

  emitDemoEvent('queue_updated', `${doctor.name} now consulting Token ${nextEntry.token}`);
  return { ok: true, status: 200, data: { calledEntry, queue: updatedQueue } };
}

export function completeDemoQueueEntry(
  actor: VerifiedDemoSession,
  queueEntryId: string
): ServiceResult<{
  completedEntry: DemoQueueEntryWithCalculations;
  queue: DemoQueueEntryWithCalculations[];
}> {
  if (actor.role !== 'doctor' && actor.role !== 'hospital_admin') {
    return { ok: false, status: 403, error: 'Only Doctors or Hospital Admin may complete consultations.' };
  }

  const entry = store.queueEntries.find((q) => q.id === queueEntryId);
  if (!entry) return { ok: false, status: 404, error: 'Queue entry not found.' };

  if (actor.role === 'doctor' && entry.doctorId !== actor.doctorId) {
    return { ok: false, status: 403, error: 'Doctors may only complete their own queue entries.' };
  }

  const nowIso = new Date().toISOString();
  entry.status = 'Completed';
  entry.completedAt = nowIso;

  const doctor = store.doctors.find((d) => d.id === entry.doctorId);
  if (doctor) doctor.availability = 'Available';

  if (entry.appointmentId) {
    const appt = store.appointments.find((a) => a.id === entry.appointmentId);
    if (appt) {
      appt.status = 'Completed';
      appt.updatedAt = nowIso;
    }
  }

  store.evidence.wf4Completed = true;
  store.evidence.lastUpdatedByWorkflow[4] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_QUEUE_CONSULTATION_COMPLETED',
    targetType: 'queue_entry',
    targetId: entry.id,
    outcome: 'SUCCESS',
    summary: `Consultation completed for Token ${entry.token} (${entry.patientName}).`,
  });

  pushDemoNotification({
    eventType: 'CONSULTATION_COMPLETED',
    title: `Consultation completed: Token ${entry.token}`,
    message: `${entry.doctorName} completed consultation for ${entry.patientName}.`,
    recipientRoles: ['patient', 'doctor', 'receptionist', 'hospital_admin'],
    patientId: entry.patientId,
    doctorId: entry.doctorId,
    relatedId: entry.id,
  });

  const updatedQueue = computeLiveQueueWithCalculations();
  const completedEntry = updatedQueue.find((q) => q.id === entry.id)!;
  emitDemoEvent('queue_updated', `Token ${entry.token} consultation completed`);
  return { ok: true, status: 200, data: { completedEntry, queue: updatedQueue } };
}

// ============================================================================
// WORKFLOW 5 — DOCTOR CONSULTATION, NOTES, DIAGNOSIS & PRESCRIPTION
// ============================================================================

export function recordDemoConsultationAndPrescription(
  actor: VerifiedDemoSession,
  input: {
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
  }
): ServiceResult<{
  consultation: DemoConsultationNote;
  prescription?: DemoPrescription;
  pharmacyOrder?: DemoPharmacyOrder;
}> {
  if (actor.role !== 'doctor') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_DOCTOR_ONLY',
      error: 'Only authenticated Doctors may record clinical consultation notes and prescriptions.',
    };
  }

  const doctor = store.doctors.find((d) => d.id === actor.doctorId);
  if (!doctor) return { ok: false, status: 404, error: 'Doctor profile not found.' };

  const patient = store.patients.find((p) => p.id === input.patientId);
  if (!patient) return { ok: false, status: 404, error: 'Patient not found.' };

  if (patient.approvalStatus !== 'Approved') {
    return {
      ok: false,
      status: 403,
      code: 'PATIENT_NOT_APPROVED',
      error: `Cannot record consultation for patient with status '${patient.approvalStatus}'.`,
    };
  }

  const clinicalNotes = (input.clinicalNotes || '').trim().slice(0, 1200);
  const diagnosis = (input.diagnosis || '').trim().slice(0, 300);
  if (!clinicalNotes || !diagnosis) {
    return { ok: false, status: 400, error: 'clinicalNotes and diagnosis are required.' };
  }

  const nowIso = new Date().toISOString();
  const consultationId = makeId('demo-consult');
  let prescription: DemoPrescription | undefined;
  let pharmacyOrder: DemoPharmacyOrder | undefined;

  if (Array.isArray(input.prescriptionItems) && input.prescriptionItems.length > 0) {
    const resolvedItems: DemoPrescriptionItem[] = [];
    for (const reqItem of input.prescriptionItems) {
      const inv = store.pharmacyInventory.find((i) => i.id === reqItem.inventoryItemId);
      if (!inv) {
        return {
          ok: false,
          status: 400,
          error: `Unknown pharmacy inventory item '${reqItem.inventoryItemId}'.`,
        };
      }
      const qty = Math.floor(Number(reqItem.quantity));
      if (!Number.isFinite(qty) || qty <= 0 || qty > 500) {
        return { ok: false, status: 400, error: `Invalid prescription quantity for ${inv.name}.` };
      }
      resolvedItems.push({
        inventoryItemId: inv.id,
        medicineName: inv.name,
        dosage: (reqItem.dosage || '1 tablet twice daily after food').slice(0, 120),
        quantity: qty,
        unitPriceInr: inv.priceInr,
      });
    }

    const rxNumber = `RX-${store.nextRxSeq++}`;
    prescription = {
      id: makeId('demo-rx'),
      rxNumber,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      consultationId,
      patientId: patient.id,
      patientName: patient.name,
      doctorId: doctor.id,
      doctorName: doctor.name,
      diagnosis,
      notes: clinicalNotes,
      items: resolvedItems,
      createdAt: nowIso,
    };
    store.prescriptions.unshift(prescription);

    const totalAmountInr = resolvedItems.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceInr,
      0
    );

    pharmacyOrder = {
      id: makeId('demo-rx-order'),
      orderCode: `PH-${store.nextOrderSeq++}`,
      hospitalId: DEMO_HOSPITAL_ID,
      branchId: DEMO_BRANCH_ID,
      prescriptionId: prescription.id,
      rxNumber,
      patientId: patient.id,
      patientName: patient.name,
      doctorName: doctor.name,
      items: resolvedItems,
      totalAmountInr,
      status: 'Pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.pharmacyOrders.unshift(pharmacyOrder);

    pushDemoNotification({
      eventType: 'PRESCRIPTION_CREATED',
      title: `New Prescription ${rxNumber} for ${patient.name}`,
      message: `${doctor.name} prescribed ${resolvedItems.map((i) => `${i.medicineName} ×${i.quantity}`).join(', ')}. Sent to Sunrise Pharmacy.`,
      recipientRoles: ['patient', 'pharmacist', 'doctor'],
      patientId: patient.id,
      doctorId: doctor.id,
      relatedId: pharmacyOrder.id,
    });
  }

  const consultation: DemoConsultationNote = {
    id: consultationId,
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    appointmentId: input.appointmentId,
    queueEntryId: input.queueEntryId,
    patientId: patient.id,
    patientName: patient.name,
    doctorId: doctor.id,
    doctorName: doctor.name,
    clinicalNotes,
    diagnosis,
    prescriptionId: prescription?.id,
    createdAt: nowIso,
  };
  store.consultations.unshift(consultation);

  // Append to patient's medical history
  patient.medicalHistorySummary.unshift(
    `${todayIso()}: ${diagnosis} — ${doctor.name}${prescription ? ` (${prescription.rxNumber})` : ''}.`
  );
  patient.updatedAt = nowIso;

  // Optionally complete associated queue entry & appointment
  if (input.completeQueue !== false) {
    const qEntry = input.queueEntryId
      ? store.queueEntries.find((q) => q.id === input.queueEntryId)
      : store.queueEntries.find(
          (q) =>
            q.patientId === patient.id &&
            q.doctorId === doctor.id &&
            q.status === 'In Consultation'
        );
    if (qEntry && qEntry.status !== 'Completed') {
      qEntry.status = 'Completed';
      qEntry.completedAt = nowIso;
      doctor.availability = 'Available';
      store.evidence.wf4Completed = true;
    }

    const appt = input.appointmentId
      ? store.appointments.find((a) => a.id === input.appointmentId)
      : qEntry?.appointmentId
        ? store.appointments.find((a) => a.id === qEntry.appointmentId)
        : undefined;
    if (appt && appt.status !== 'Completed') {
      appt.status = 'Completed';
      appt.updatedAt = nowIso;
    }
  }

  store.evidence.wf5ConsultCompleted = true;
  store.evidence.lastUpdatedByWorkflow[5] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_CONSULTATION_RECORDED',
    targetType: 'consultation',
    targetId: consultation.id,
    outcome: 'SUCCESS',
    summary: `${doctor.name} completed consultation for ${patient.name} (${diagnosis})${prescription ? ` with ${prescription.rxNumber}` : ''}.`,
  });

  pushDemoNotification({
    eventType: 'CONSULTATION_COMPLETED',
    title: `Consultation summary ready — ${doctor.name}`,
    message: `Diagnosis recorded: ${diagnosis}.${prescription ? ` Prescription ${prescription.rxNumber} sent to Pharmacy.` : ''}`,
    recipientRoles: ['patient', 'doctor', 'hospital_admin'],
    patientId: patient.id,
    doctorId: doctor.id,
    relatedId: consultation.id,
  });

  emitDemoEvent('consultation_completed', `Consultation & prescription recorded for ${patient.name}`);
  return { ok: true, status: 201, data: { consultation, prescription, pharmacyOrder } };
}

// ============================================================================
// WORKFLOW 6 — PHARMACY FULFILLMENT & SAFE INVENTORY DISPENSING
// ============================================================================

export function updateDemoPharmacyOrderStatus(
  actor: VerifiedDemoSession,
  orderId: string,
  nextStatus: 'In Review' | 'Preparing' | 'Dispensed',
  notes?: string
): ServiceResult<{
  order: DemoPharmacyOrder;
  inventory: DemoPharmacyInventoryItem[];
}> {
  if (actor.role !== 'pharmacist' && actor.role !== 'hospital_admin') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PHARMACY_ROLE',
      error: 'Only Pharmacist or Hospital Admin may process pharmacy prescription orders.',
    };
  }

  const order = store.pharmacyOrders.find((o) => o.id === orderId);
  if (!order) return { ok: false, status: 404, error: 'Pharmacy order not found.' };

  // CRITICAL WORKFLOW 6 RULE: Prevent duplicate dispensing!
  if (order.status === 'Dispensed') {
    appendDemoAudit({
      actor,
      action: 'DEMO_PHARMACY_DUPLICATE_DISPENSE_BLOCKED',
      targetType: 'pharmacy_order',
      targetId: order.id,
      outcome: 'DENIED',
      summary: `Blocked duplicate dispensing attempt on already-dispensed order ${order.orderCode}.`,
    });
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_DISPENSE_BLOCKED',
      error: `Order ${order.orderCode} has already been dispensed. Duplicate dispensing is prevented.`,
    };
  }

  const nowIso = new Date().toISOString();

  if (nextStatus === 'Dispensed') {
    // CRITICAL WORKFLOW 6 RULE: Validate ALL stock before deducting so inventory can NEVER go negative!
    for (const item of order.items) {
      const inv = store.pharmacyInventory.find((i) => i.id === item.inventoryItemId);
      if (!inv || inv.stock < item.quantity) {
        appendDemoAudit({
          actor,
          action: 'DEMO_PHARMACY_INSUFFICIENT_STOCK_BLOCKED',
          targetType: 'pharmacy_order',
          targetId: order.id,
          outcome: 'DENIED',
          summary: `Blocked dispensing ${order.orderCode}: insufficient stock for ${item.medicineName} (needed ${item.quantity}, available ${inv?.stock ?? 0}).`,
        });
        return {
          ok: false,
          status: 409,
          code: 'INSUFFICIENT_STOCK',
          error: `Insufficient stock for ${item.medicineName}: requested ${item.quantity}, available ${inv?.stock ?? 0}. Negative inventory is prevented.`,
        };
      }
    }

    // Atomic deduction after all stock checks succeed
    for (const item of order.items) {
      const inv = store.pharmacyInventory.find((i) => i.id === item.inventoryItemId)!;
      inv.stock -= item.quantity;
      inv.updatedAt = nowIso;
    }

    order.status = 'Dispensed';
    order.dispensedBy = actor.name;
    order.dispensedAt = nowIso;
    order.notes = notes ? notes.slice(0, 240) : order.notes;
    order.updatedAt = nowIso;

    store.evidence.wf6Dispensed = true;
    store.evidence.lastUpdatedByWorkflow[6] = nowIso;

    appendDemoAudit({
      actor,
      action: 'DEMO_PHARMACY_ORDER_DISPENSED',
      targetType: 'pharmacy_order',
      targetId: order.id,
      outcome: 'SUCCESS',
      summary: `${actor.name} dispensed ${order.orderCode} (${order.rxNumber}) for ${order.patientName}; inventory updated.`,
    });

    pushDemoNotification({
      eventType: 'MEDICINES_DISPENSED',
      title: `Medicines dispensed — ${order.orderCode}`,
      message: `${order.rxNumber} dispensed at Sunrise Pharmacy for ${order.patientName} (Total: ₹${order.totalAmountInr}).`,
      recipientRoles: ['patient', 'pharmacist', 'hospital_admin'],
      patientId: order.patientId,
      relatedId: order.id,
    });
  } else {
    order.status = nextStatus;
    order.notes = notes ? notes.slice(0, 240) : order.notes;
    order.updatedAt = nowIso;
    store.evidence.wf6Prepared = true;
    store.evidence.lastUpdatedByWorkflow[6] = nowIso;

    appendDemoAudit({
      actor,
      action: `DEMO_PHARMACY_ORDER_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
      targetType: 'pharmacy_order',
      targetId: order.id,
      outcome: 'SUCCESS',
      summary: `${actor.name} updated ${order.orderCode} to ${nextStatus}.`,
    });
  }

  emitDemoEvent('pharmacy_updated', `Pharmacy order ${order.orderCode} -> ${order.status}`);
  return { ok: true, status: 200, data: { order, inventory: store.pharmacyInventory } };
}

// ============================================================================
// WORKFLOW 7 — FOLLOW-UP SCHEDULING & PATIENT RESPONSE
// ============================================================================

export function createDemoFollowUpRequest(
  actor: VerifiedDemoSession,
  input: {
    patientId: string;
    recommendedDate?: string;
    recommendedSlot: string;
    reason: string;
  }
): ServiceResult<{ followUp: DemoFollowUpRequest }> {
  if (actor.role !== 'doctor') {
    return { ok: false, status: 403, error: 'Only Doctors may create follow-up requests.' };
  }

  const doctor = store.doctors.find((d) => d.id === actor.doctorId);
  if (!doctor) return { ok: false, status: 404, error: 'Doctor profile not found.' };

  const patient = store.patients.find((p) => p.id === input.patientId);
  if (!patient || patient.approvalStatus !== 'Approved') {
    return { ok: false, status: 404, error: 'Approved patient not found.' };
  }

  const slot = (input.recommendedSlot || '').trim();
  const reason = (input.reason || '').trim().slice(0, 240);
  if (!slot || !reason) {
    return { ok: false, status: 400, error: 'recommendedSlot and reason are required.' };
  }

  // Default follow-up date: 7 days from today
  const defaultDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const recommendedDate = (input.recommendedDate || defaultDate).trim();
  const nowIso = new Date().toISOString();

  const followUp: DemoFollowUpRequest = {
    id: makeId('demo-fu'),
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: patient.id,
    patientName: patient.name,
    doctorId: doctor.id,
    doctorName: doctor.name,
    departmentId: doctor.departmentId,
    departmentName: doctor.departmentName,
    recommendedDate,
    recommendedSlot: slot,
    reason,
    status: 'Pending',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.followUps.unshift(followUp);
  store.evidence.wf7Requested = true;
  store.evidence.lastUpdatedByWorkflow[7] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_FOLLOWUP_REQUESTED',
    targetType: 'followup',
    targetId: followUp.id,
    outcome: 'SUCCESS',
    summary: `${doctor.name} requested follow-up for ${patient.name} on ${recommendedDate} at ${slot}.`,
  });

  pushDemoNotification({
    eventType: 'FOLLOWUP_REQUESTED_OR_RESPONDED',
    title: `Follow-up requested by ${doctor.name}`,
    message: `Recommended date: ${recommendedDate} at ${slot} (${reason}). Accept, decline, or request reschedule.`,
    recipientRoles: ['patient', 'doctor'],
    patientId: patient.id,
    doctorId: doctor.id,
    relatedId: followUp.id,
  });

  emitDemoEvent('followup_updated', `Follow-up requested for ${patient.name}`);
  return { ok: true, status: 201, data: { followUp } };
}

export function respondToDemoFollowUp(
  actor: VerifiedDemoSession,
  followUpId: string,
  input: {
    action: 'accept' | 'decline' | 'reschedule';
    note?: string;
    preferredDate?: string;
    preferredSlot?: string;
  }
): ServiceResult<{ followUp: DemoFollowUpRequest; appointment?: DemoAppointment }> {
  if (actor.role !== 'patient') {
    return { ok: false, status: 403, error: 'Only the Patient may respond to a follow-up request.' };
  }

  const followUp = store.followUps.find((f) => f.id === followUpId);
  if (!followUp) return { ok: false, status: 404, error: 'Follow-up request not found.' };
  if (followUp.patientId !== actor.patientId) {
    return { ok: false, status: 403, error: 'Patients may only respond to their own follow-up requests.' };
  }

  const nowIso = new Date().toISOString();
  let createdAppointment: DemoAppointment | undefined;

  if (input.action === 'accept') {
    const bookRes = bookDemoAppointment(actor, {
      hospitalId: DEMO_HOSPITAL_ID,
      doctorId: followUp.doctorId,
      patientId: followUp.patientId,
      date: followUp.recommendedDate,
      timeSlot: followUp.recommendedSlot,
      reason: `Follow-up: ${followUp.reason}`,
      followUpId: followUp.id,
    });
    if (!bookRes.ok || !bookRes.data) {
      return { ok: false, status: bookRes.status, code: bookRes.code, error: bookRes.error };
    }
    createdAppointment = bookRes.data.appointment;
    followUp.status = 'Accepted';
    followUp.createdAppointmentId = createdAppointment.id;
    followUp.patientResponseNote = (input.note || 'Confirmed follow-up appointment.').slice(0, 200);
  } else if (input.action === 'decline') {
    followUp.status = 'Declined';
    followUp.patientResponseNote = (input.note || 'Declined by patient.').slice(0, 200);
  } else if (input.action === 'reschedule') {
    followUp.status = 'Reschedule Requested';
    followUp.requestedRescheduleDate = (input.preferredDate || followUp.recommendedDate).trim();
    followUp.requestedRescheduleSlot = (input.preferredSlot || '03:00 PM').trim();
    followUp.patientResponseNote = (
      input.note || `Requested reschedule to ${followUp.requestedRescheduleDate} at ${followUp.requestedRescheduleSlot}.`
    ).slice(0, 200);
  } else {
    return { ok: false, status: 400, error: 'action must be accept, decline, or reschedule.' };
  }

  followUp.updatedAt = nowIso;
  store.evidence.wf7Responded = true;
  store.evidence.lastUpdatedByWorkflow[7] = nowIso;

  appendDemoAudit({
    actor,
    action: `DEMO_FOLLOWUP_${followUp.status.toUpperCase().replace(/\s+/g, '_')}`,
    targetType: 'followup',
    targetId: followUp.id,
    outcome: 'SUCCESS',
    summary: `${actor.name} responded '${followUp.status}' to follow-up from ${followUp.doctorName}${createdAppointment ? ` (created ${createdAppointment.bookingCode})` : ''}.`,
  });

  pushDemoNotification({
    eventType: 'FOLLOWUP_REQUESTED_OR_RESPONDED',
    title: `Follow-up ${followUp.status}: ${followUp.patientName}`,
    message: createdAppointment
      ? `${followUp.patientName} accepted follow-up; appointment ${createdAppointment.bookingCode} created for ${createdAppointment.date} at ${createdAppointment.timeSlot}.`
      : `${followUp.patientName} marked follow-up as ${followUp.status}. ${followUp.patientResponseNote || ''}`,
    recipientRoles: ['doctor', 'receptionist', 'patient'],
    patientId: followUp.patientId,
    doctorId: followUp.doctorId,
    relatedId: createdAppointment?.id || followUp.id,
  });

  emitDemoEvent('followup_updated', `Follow-up ${followUp.status} by ${followUp.patientName}`);
  return { ok: true, status: 200, data: { followUp, appointment: createdAppointment } };
}

// ============================================================================
// WORKFLOW 8 — PRIVATE MEDICAL DOCUMENTS, SIGNED URLS & AUDIT LOGS
// ============================================================================

export function uploadDemoMedicalDocument(
  actor: VerifiedDemoSession,
  input: {
    title: string;
    category?: string;
    fileName?: string;
    contentText?: string;
    authorizedDoctorIds?: string[];
  }
): ServiceResult<{ document: Omit<DemoMedicalDocument, 'contentText'> }> {
  if (actor.role !== 'patient' || !actor.patientId) {
    return { ok: false, status: 403, error: 'Only authenticated Patients may upload their medical documents.' };
  }

  const patientCheck = assertApprovedPatientForHospital(actor.patientId, DEMO_HOSPITAL_ID, actor);
  if (!patientCheck.ok || !patientCheck.data) {
    return { ok: false, status: patientCheck.status, code: patientCheck.code, error: patientCheck.error };
  }
  const patient = patientCheck.data.patient;

  const title = (input.title || '').trim().slice(0, 140);
  if (!title) return { ok: false, status: 400, error: 'Document title is required.' };

  const safeFileName = (input.fileName || `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.txt`).slice(0, 90);
  const contentText = (
    input.contentText ||
    `SUNRISE MULTISPECIALITY HOSPITAL — PRIVATE DEMO MEDICAL DOCUMENT\nPatient: ${patient.name} (${patient.code})\nDocument: ${title}\nUploaded: ${new Date().toISOString()}\nSynthetic demo record stored privately.`
  ).slice(0, 4000);

  const authorizedDoctorIds =
    Array.isArray(input.authorizedDoctorIds) && input.authorizedDoctorIds.length > 0
      ? input.authorizedDoctorIds.filter((id) => store.doctors.some((d) => d.id === id))
      : ['demo-doc-ananya']; // Default authorized attending doctor

  const docId = makeId('demo-doc');
  const nowIso = new Date().toISOString();
  const doc: DemoMedicalDocument = {
    id: docId,
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: patient.id,
    patientName: patient.name,
    title,
    category: (input.category || 'Laboratory Reports').slice(0, 60),
    fileName: safeFileName,
    mimeType: 'text/plain',
    fileSizeBytes: Buffer.byteLength(contentText, 'utf8'),
    storageKey: `private-demo-docs/${DEMO_HOSPITAL_ID}/${DEMO_BRANCH_ID}/${patient.id}/${docId}.txt`,
    contentText,
    uploadedByUid: actor.uid,
    uploadedByName: actor.name,
    authorizedDoctorIds,
    createdAt: nowIso,
  };

  store.documents.unshift(doc);
  store.evidence.wf8Uploaded = true;
  store.evidence.lastUpdatedByWorkflow[8] = nowIso;

  appendDemoAudit({
    actor,
    action: 'DEMO_PRIVATE_DOCUMENT_UPLOADED',
    targetType: 'medical_document',
    targetId: doc.id,
    outcome: 'SUCCESS',
    summary: `${patient.name} uploaded private document '${doc.title}' (${doc.storageKey}).`,
  });

  emitDemoEvent('document_event', `Private document uploaded by ${patient.name}`);
  const { contentText: _hidden, ...meta } = doc;
  return { ok: true, status: 201, data: { document: meta } };
}

export function requestDemoDocumentSignedUrl(
  actor: VerifiedDemoSession,
  documentId: string
): ServiceResult<{ signedUrl: string; expiresAt: string; documentId: string; fileName: string }> {
  const doc = store.documents.find((d) => d.id === documentId);
  if (!doc) return { ok: false, status: 404, error: 'Medical document not found.' };

  // Strict authorization: ONLY owning patient OR explicitly authorized doctor!
  const isOwnerPatient = actor.role === 'patient' && actor.patientId === doc.patientId;
  const isAuthorizedDoctor =
    actor.role === 'doctor' && Boolean(actor.doctorId && doc.authorizedDoctorIds.includes(actor.doctorId));

  const nowIso = new Date().toISOString();

  if (!isOwnerPatient && !isAuthorizedDoctor) {
    store.evidence.wf8UnauthorizedBlocked = true;
    store.evidence.lastUpdatedByWorkflow[8] = nowIso;

    appendDemoAudit({
      actor,
      action: 'DEMO_PRIVATE_DOCUMENT_ACCESS_DENIED',
      targetType: 'medical_document',
      targetId: doc.id,
      outcome: 'DENIED',
      summary: `Blocked unauthorized document access attempt by ${actor.name} (${actor.role}) on '${doc.title}'.`,
    });

    return {
      ok: false,
      status: 403,
      code: 'DOCUMENT_ACCESS_FORBIDDEN',
      error: 'Forbidden: only the patient owner or an explicitly authorized attending doctor may access this private document.',
    };
  }

  const { signedToken, expiresAt } = issueSignedDemoDocumentToken({
    documentId: doc.id,
    patientId: doc.patientId,
    actorUid: actor.uid,
    actorRole: actor.role,
    ttlSeconds: 120,
  });

  if (isAuthorizedDoctor) {
    store.evidence.wf8AuthorizedAccess = true;
    store.evidence.lastUpdatedByWorkflow[8] = nowIso;
  }

  appendDemoAudit({
    actor,
    action: 'DEMO_PRIVATE_DOCUMENT_SIGNED_URL_ISSUED',
    targetType: 'medical_document',
    targetId: doc.id,
    outcome: 'SUCCESS',
    summary: `Issued time-limited signed URL for '${doc.title}' to ${actor.name} (${actor.role}).`,
  });

  emitDemoEvent('document_event', `Signed URL issued for ${doc.title} (${actor.role})`);
  return {
    ok: true,
    status: 200,
    data: {
      signedUrl: `/api/demo/documents/${encodeURIComponent(doc.id)}/download?token=${encodeURIComponent(signedToken)}`,
      expiresAt,
      documentId: doc.id,
      fileName: doc.fileName,
    },
  };
}

export function readDemoDocumentById(documentId: string): DemoMedicalDocument | null {
  return store.documents.find((d) => d.id === documentId) ?? null;
}

export function recordDemoDocumentDownloadedAudit(input: {
  documentId: string;
  actorUid: string;
  actorRole: DemoRole;
}): void {
  const doc = store.documents.find((d) => d.id === input.documentId);
  const entry: DemoAuditLog = {
    id: makeId('demo-audit'),
    isDemo: true,
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    actorUid: input.actorUid,
    actorEmail: `${input.actorRole}@waitlessturn.test`,
    actorRole: input.actorRole,
    action: 'DEMO_PRIVATE_DOCUMENT_ACCESSED',
    targetType: 'medical_document',
    targetId: input.documentId,
    outcome: 'SUCCESS',
    summary: `Private document '${doc?.title ?? input.documentId}' retrieved via signed URL.`,
    createdAt: new Date().toISOString(),
  };
  store.auditLogs.unshift(entry);
}

// ============================================================================
// WORKFLOW 9 — NOTIFICATIONS READ STATE
// ============================================================================

export function markDemoNotificationRead(
  actor: VerifiedDemoSession,
  notificationId: string
): ServiceResult<{ notificationId: string }> {
  const notif = store.notifications.find((n) => n.id === notificationId);
  if (!notif) return { ok: false, status: 404, error: 'Notification not found.' };
  if (!notif.readByUids.includes(actor.uid)) {
    notif.readByUids.push(actor.uid);
  }
  return { ok: true, status: 200, data: { notificationId } };
}

// ============================================================================
// SAFE REPEATABLE DEMO TENANT RESET (NEVER TOUCHES PRODUCTION DATA)
// ============================================================================

export async function resetDemoEnvironment(
  actor?: VerifiedDemoSession
): Promise<{ ok: true; resetCount: number; lastResetAt: string; supabaseSynced: boolean }> {
  const nextCount = store.resetCount + 1;
  store = createInitialDemoStore(nextCount);

  if (actor) {
    appendDemoAudit({
      actor,
      action: 'DEMO_ENVIRONMENT_RESET',
      targetType: 'hospital',
      targetId: DEMO_HOSPITAL_ID,
      outcome: 'SUCCESS',
      summary: `Demo tenant Sunrise Multispeciality Hospital safely reset (#${nextCount}). Production data untouched.`,
    });
  }

  // Optional: If Supabase service-role client is configured, clean ONLY DEMO_HOSPITAL_ID records safely.
  let supabaseSynced = false;
  const sb = getSupabaseServerClient();
  if (sb) {
    try {
      // Strictly scoped to DEMO_HOSPITAL_ID — NEVER touches any other hospital_id!
      await sb.from('queue_entries').delete().eq('hospital_id', DEMO_HOSPITAL_ID);
      await sb.from('appointments').delete().eq('hospital_id', DEMO_HOSPITAL_ID);
      supabaseSynced = true;
    } catch {
      // Non-fatal if demo tenant rows are not yet provisioned in remote Supabase
      supabaseSynced = false;
    }
  }

  emitDemoEvent('demo_reset', `Demo environment reset #${nextCount} completed`);
  return {
    ok: true,
    resetCount: store.resetCount,
    lastResetAt: store.lastResetAt,
    supabaseSynced,
  };
}

export { DEMO_OTHER_HOSPITAL_ID };
