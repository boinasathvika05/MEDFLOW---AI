export type UserRole = 'admin' | 'doctor' | 'patient';

export type AdminTab =
  | 'overview'
  | 'hospitals'
  | 'departments'
  | 'doctors'
  | 'staff'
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
  | 'notifications'
  | 'analytics'
  | 'ai-assistant'
  | 'settings';

export type DoctorTab =
  | 'overview'
  | 'profile'
  | 'schedule'
  | 'appointments'
  | 'queue'
  | 'waiting'
  | 'consultation'
  | 'visit-info'
  | 'notifications'
  | 'ai-assistant'
  | 'settings';

export type PatientTab =
  | 'home'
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
  | 'package';

export type NotificationType =
  | 'appointment-confirmation'
  | 'patient-checkin'
  | 'five-ahead'
  | 'three-ahead'
  | 'one-ahead'
  | 'your-turn'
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
  | 'package-enquiry';

export interface AuthSession {
  role: UserRole;
  userId: string;
  name: string;
  email: string;
  hospitalId?: string;
  branchId?: string;
  loggedInAt: string;
  mode: 'simulated-demo';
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
  name: string;
  tagline: string;
  address: string;
  city: string;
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
}

export interface PatientDocument {
  id: string;
  patientId: string;
  title: string;
  category: 'Prescription' | 'Lab Report' | 'Discharge Summary' | 'Visit Summary' | 'Consent Form';
  date: string;
  issuedBy: string;
  summary: string;
  authorizedForPatient: boolean;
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
  startedAt?: string;
  completedAt?: string;
  actualWaitMinutes?: number;
}

export interface DoctorQueueMeta {
  doctorId: string;
  branchId: string;
  isPaused: boolean;
  pauseReason?: string;
  delayMinutes: number;
  delayReason?: string;
  lastUpdated: string;
  nextTokenSequence: number;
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
  recipientRole: 'patient' | 'doctor' | 'admin' | 'all';
  patientId?: string;
  doctorId?: string;
  visitId?: string;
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
  packages: HospitalPackage[];
  packageEnquiries: PackageEnquiry[];
  campusLocations: CampusLocation[];
  notifications: NotificationItem[];
  historicalMetrics: HistoricalDayMetric[];
  selectedDoctorId: string;
  selectedPatientId: string;
  lastUpdated: string;
}
