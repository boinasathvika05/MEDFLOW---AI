import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdmissionRecord,
  Appointment,
  AuthSession,
  BedRecord,
  BedStatus,
  CaregiverAccess,
  Department,
  Doctor,
  DoctorAvailability,
  DoctorInvitation,
  DocumentAccessPolicy,
  DocumentAccessRequest,
  DocumentAccessSession,
  Hospital,
  HospitalAdminInvitation,
  HospitalApplication,
  HospitalBranch,
  HospitalDocumentType,
  HospitalDocumentVerificationStatus,
  HospitalPackage,
  HospitalPromotion,
  HospitalVerificationDocument,
  LabOrder,
  LabOrderStatus,
  MediFlowState,
  MedicalDocumentCategory,
  NotificationCategory,
  NotificationItem,
  NotificationType,
  PackageEnquiry,
  Patient,
  PatientDocument,
  PatientTab,
  PharmacyBillRecord,
  PharmacyFulfilmentMode,
  PharmacyInventoryItem,
  PharmacyOrder,
  PharmacyOrderStatus,
  PharmacyPaymentRecord,
  PromotionCategory,
  QueueEntry,
  QueuePolicy,
  SmartPharmacyOrder,
  StaffMember,
  SurgeryPrepStatus,
  SurgeryRecord,
  VisitRecord,
} from '../types/mediflow';
import {
  AUTH_STORAGE_KEY,
  createEmptyLiveState,
  createSeedData,
  EMPTY_BRANCH_PLACEHOLDER,
  EMPTY_HOSPITAL_PLACEHOLDER,
  getTodayISO,
  IS_DEMO_MODE,
  STATE_VERSION,
  STORAGE_KEY,
} from '../data/seedData';
import {
  computeDashboardMetrics,
  DashboardMetrics,
  getDoctorQueueSnapshot,
} from '../utils/queueCalculations';
import {
  engineCallNextPatient,
  engineCancelAppointmentQueueEntry,
  engineCheckInAppointment,
  engineCompleteConsultation,
  engineMarkNoShow,
  enginePauseQueue,
  engineReassignAppointmentDoctorQueue,
  engineRegisterWalkIn,
  engineReportDelay,
  engineResumeQueue,
  engineSkipPatient,
  engineStartConsultation,
  QueueEngineResult,
} from '../services/queueEngine';
import {
  createQueueRealtimeAdapter,
  readPersistedQueueState,
} from '../services/queueRealtimeAdapter';
import {
  ActorContext,
  engineApproveDocumentAccess,
  engineCancelAuthorizationBeforeRetrieval,
  engineExpireDocumentSessions,
  engineRejectDocumentAccess,
  engineRequestDocumentAccess,
  engineRetrieveAuthorizedDocuments,
  engineRevokeDocumentAccess,
  engineUploadPatientDocument,
  engineVerifyAuthorizationCode,
} from '../services/medicalRecordsEngine';
import {
  engineAddPharmacyInventoryMedicine,
  engineAdjustPharmacyInventory,
  engineApproveOrPartialApproveOrder,
  engineCancelPharmacyOrder,
  engineCompletePharmacyOrder,
  engineDispatchDeliveryOrder,
  engineMarkOrderReadyForPickup,
  engineProcessPharmacyPayment,
  engineRejectPharmacyOrder,
  engineRequestPharmacyClarification,
  engineStartPreparingOrder,
  engineStartPrescriptionReview,
  engineSubmitPharmacyOrder,
  PharmacyActor,
} from '../services/pharmacyEngine';
import {
  checkActionPermission,
  checkHospitalOperationalAccess,
  PermissionScope,
  PLATFORM_SUPER_ADMIN_USER_ID,
  ProtectedAction,
  validateSessionAgainstState,
} from '../services/rbacPolicy';
import {
  BackendIssuedHospitalIds,
  engineActivateHospitalAdminInvitation,
  engineApproveHospitalApplication,
  engineAssignHospitalAdmin,
  engineAttemptPromoteSuperAdmin,
  engineAuthorizeHospitalDocumentAccess,
  engineCreateHospitalDirect,
  engineCreateHospitalPromotion,
  engineDeleteHospitalPromotion,
  engineRejectHospitalApplication,
  engineRequestAdditionalDocuments,
  engineRevokeHospitalAdmin,
  engineSaveOrSubmitHospitalApplication,
  engineSetHospitalOperationalStatus,
  engineToggleHospitalPromotion,
  engineUpdateApplicationReview,
  engineUploadHospitalDocument,
  engineVerifyHospitalDocument,
  HospitalApplicationInput,
} from '../services/onboardingEngine';
import {
  getFreshIdToken,
  signOutFirebaseClient,
  subscribeToFirebaseAuth,
} from '../lib/firebaseClient';
import {
  addPharmacyInventoryApi,
  adjustPharmacyInventoryApi,
  approveMedicalDocAccessApi,
  assignHospitalAdminApi,
  auditLogoutApi,
  createAppointmentApi,
  createBranchApi,
  createDepartmentApi,
  createDoctorApi,
  createPromotionApi,
  createStaffApi,
  decideHospitalApplicationApi,
  deletePromotionApi,
  fetchAuthenticatedProfile,
  fetchRealtimeBridgeToken,
  fetchWorkspaceBootstrap,
  generateHospitalIdsApi,
  markNotificationReadApi,
  queueCallNextApi,
  queueEnqueueApi,
  queuePauseStateApi,
  queueTransitionApi,
  reconcileWorkspaceTables,
  recordPharmacyPaymentApi,
  requestMedicalDocAccessApi,
  revokeAllSessionsApi,
  revokeHospitalAdminApi,
  revokeMedicalDocSessionApi,
  setHospitalStatusApi,
  submitHospitalApplicationApi,
  submitPharmacyOrderApi,
  updateAppointmentApi,
  updateAuthenticatedProfileApi,
  updatePharmacyOrderStatusApi,
  uploadPrivateMedicalDocApi,
  uploadPrivateVerificationDocApi,
  verifyMedicalDocCodeApi,
  type ApiResponse,
  type ServerAuthProfile,
} from '../services/apiClient';
import { applyWorkspaceTables } from '../services/workspaceMapper';
import {
  populateDemoDataInSupabase,
  type PopulateDemoSupabaseReport,
} from '../services/demoData';
import {
  createDemoSessionApi,
  demoBookAppointmentApi,
  demoCallNextApi,
  demoCancelAppointmentApi,
  demoCheckInAppointmentApi,
  demoCompleteQueueApi,
  fetchDemoOverviewApi,
  fetchDemoStateApi,
  getInMemoryDemoToken,
  resetDemoEnvironmentApi,
  setInMemoryDemoToken,
  subscribeToDemoEvents,
  type DemoAccountKey,
  type DemoOverviewResponse,
  type DemoServerState,
} from '../services/demoApiClient';
import {
  buildMediFlowStateFromDemoServer,
  mapDemoSessionToAuthSession,
} from '../services/demoStateAdapter';
import { UserRole } from '../types/mediflow';
import { t } from '../i18n';

export interface ToastMessage {
  id: string;
  title: string;
  tone: 'success' | 'warning' | 'error' | 'info';
}

export interface ActionResult<T = undefined> {
  ok: boolean;
  message: string;
  data?: T;
}

interface MediFlowContextValue {
  state: MediFlowState;
  activeHospital: Hospital;
  activeBranch: HospitalBranch;
  metrics: DashboardMetrics;
  session: AuthSession | null;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  notifyToast: (title: string, tone?: ToastMessage['tone']) => void;

  // Separate Role Authentication (Real-Time Firebase Auth + optional dev demo fallback)
  authInitializing: boolean;
  isDemoMode: boolean;
  databaseReady: boolean;

  // Isolated Server-Backed WaitLessTurn Demo Environment
  isLiveDemoSession: boolean;
  demoDashboardOpen: boolean;
  demoOverview: DemoOverviewResponse | null;
  demoServerState: DemoServerState | null;
  openDemoDashboard: () => Promise<void>;
  closeDemoDashboard: () => void;
  enterDemoPortal: (accountKey: DemoAccountKey) => Promise<ActionResult<AuthSession>>;
  refreshDemoServerState: () => Promise<void>;
  /** Re-read queue data from the database (no-op in demo sessions). */
  syncLiveQueue: () => void;
  resetServerDemoEnvironment: () => Promise<ActionResult>;
  exitDemoMode: () => void;
  authenticateWithFirebase: (input: {
    expectedRole: UserRole;
    idToken?: string;
    displayName?: string;
    phone?: string;
    age?: number;
    gender?: Patient['gender'];
  }) => Promise<ActionResult<AuthSession>>;
  loginAsSuperAdmin: (input: {
    email: string;
    name?: string;
    firebaseUid?: string;
    emailVerified?: boolean;
    mode?: 'simulated-demo' | 'firebase-auth';
    passphrase?: string;
  }) => ActionResult<AuthSession>;
  loginAsAdmin: (email: string, password: string) => ActionResult<AuthSession>;
  loginAsReceptionist: (email: string, password: string) => ActionResult<AuthSession>;
  loginAsPharmacist: (email: string, password: string) => ActionResult<AuthSession>;
  loginAsDoctor: (identifier: string, password: string) => ActionResult<AuthSession>;
  loginAsPatientDemo: (identifier: string) => ActionResult<AuthSession>;
  activateDoctorInvitation: (token: string, password: string) => ActionResult<AuthSession>;
  requestPatientOtp: (identifier: string) => ActionResult<{ otp: string; patientName?: string }>;
  verifyPatientOtp: (identifier: string, otp: string) => ActionResult<AuthSession>;
  registerAndLoginPatient: (input: {
    name: string;
    phone: string;
    email: string;
    age: number;
    gender: Patient['gender'];
  }) => ActionResult<AuthSession>;
  logout: () => void;
  signOutAllDevices: () => Promise<void>;

  // Platform Super Admin & Hospital Onboarding (Admin Phase 1)
  saveOrSubmitHospitalApplication: (
    input: HospitalApplicationInput
  ) => ActionResult<{ application: HospitalApplication }>;
  uploadHospitalVerificationDocument: (input: {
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
  }) => ActionResult<{ document: HospitalVerificationDocument }>;
  authorizeHospitalDocumentPreview: (
    documentId: string,
    applicantVerificationEmail?: string
  ) => { allowed: boolean; reason?: string; document?: HospitalVerificationDocument };
  updateHospitalApplicationReview: (
    applicationId: string,
    updates: {
      status?: 'PENDING_REVIEW';
      reviewerNotes?: string;
      checklist?: Partial<HospitalApplication['checklist']>;
    }
  ) => ActionResult<{ application: HospitalApplication }>;
  verifyHospitalDocument: (
    documentId: string,
    status: HospitalDocumentVerificationStatus,
    reviewerNotes?: string
  ) => ActionResult<{ document: HospitalVerificationDocument }>;
  requestAdditionalHospitalDocuments: (
    applicationId: string,
    note: string
  ) => ActionResult<{ application: HospitalApplication }>;
  approveHospitalApplication: (
    applicationId: string,
    reviewerNotes?: string
  ) => Promise<ActionResult<{ hospital: Hospital; application: HospitalApplication }>>;
  rejectHospitalApplication: (
    applicationId: string,
    rejectionReason: string
  ) => ActionResult<{ application: HospitalApplication }>;
  createHospitalDirect: (input: {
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
  }) => Promise<ActionResult<{ hospital: Hospital }>>;
  setHospitalOperationalStatus: (
    hospitalId: string,
    action: 'ACTIVATE' | 'SUSPEND' | 'DEACTIVATE',
    reason: string
  ) => ActionResult<{ hospital: Hospital }>;
  assignHospitalAdmin: (input: {
    hospitalId: string;
    inviteeName: string;
    email: string;
  }) => ActionResult<{ invitation: HospitalAdminInvitation }>;
  activateHospitalAdminInvitation: (input: {
    inviteToken: string;
    emailVerified: boolean;
    mfaEnrolled: boolean;
  }) => ActionResult<{ invitation: HospitalAdminInvitation }>;
  revokeHospitalAdmin: (
    invitationId: string,
    reason: string
  ) => ActionResult<{ invitation: HospitalAdminInvitation }>;
  attemptPromoteSuperAdmin: (targetEmail: string) => ActionResult;

  // Hospital Promotions & Announcements
  createHospitalPromotion: (input: {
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
  }) => ActionResult<{ promotion: HospitalPromotion }>;
  toggleHospitalPromotion: (promotionId: string, active: boolean) => ActionResult;
  deleteHospitalPromotion: (promotionId: string) => ActionResult;

  // Context selectors (within authorized portal)
  setActiveHospitalBranch: (hospitalId: string, branchId: string) => void;
  setSelectedDoctorId: (id: string) => void;
  setSelectedPatientId: (id: string) => void;

  // Hospitals & Branches
  addHospital: (h: Omit<Hospital, 'id' | 'branches' | 'imageUrl'>) => ActionResult<Hospital>;
  updateHospital: (id: string, updates: Partial<Hospital>) => ActionResult;
  addBranch: (hospitalId: string, branch: Omit<HospitalBranch, 'id' | 'hospitalId'>) => ActionResult<HospitalBranch>;
  updateBranch: (hospitalId: string, branchId: string, updates: Partial<HospitalBranch>) => ActionResult;

  // Doctors & Invitations
  addDoctor: (doc: Omit<Doctor, 'id' | 'monogramBg' | 'activated'>) => ActionResult<Doctor>;
  updateDoctor: (id: string, updates: Partial<Doctor>) => ActionResult;
  toggleDoctorActive: (id: string) => ActionResult;
  setDoctorAvailability: (id: string, availability: DoctorAvailability) => ActionResult;
  removeDoctor: (id: string) => ActionResult;
  inviteDoctor: (input: {
    name: string;
    email: string;
    phone: string;
    specialization: string;
    departmentId: string;
    branchId: string;
  }) => ActionResult<DoctorInvitation>;

  // Staff
  addStaff: (input: Omit<StaffMember, 'id'>) => ActionResult<StaffMember>;
  toggleStaffActive: (id: string) => ActionResult;

  // Departments
  addDepartment: (dept: Omit<Department, 'id'>) => ActionResult<Department>;
  updateDepartment: (id: string, updates: Partial<Department>) => ActionResult;
  removeDepartment: (id: string) => ActionResult;
  assignDoctorToDepartment: (doctorId: string, departmentId: string) => ActionResult;

  // Patients & Companion
  addPatient: (
    patient: Omit<Patient, 'id' | 'mrn' | 'createdAt' | 'consentDataSharing' | 'consentNotifications' | 'caregivers'>
  ) => ActionResult<Patient>;
  updatePatient: (id: string, updates: Partial<Patient>) => ActionResult;
  addCaregiver: (patientId: string, caregiver: Omit<CaregiverAccess, 'id' | 'authorizedAt'>) => ActionResult;
  removeCaregiver: (patientId: string, caregiverId: string) => ActionResult;

  // Appointments & Visits
  bookAppointment: (input: {
    hospitalId?: string;
    branchId?: string;
    departmentId: string;
    doctorId: string;
    patientId: string;
    date: string;
    timeSlot: string;
    reason: string;
  }) => ActionResult<{ appointment: Appointment; visit: VisitRecord }>;
  rescheduleAppointment: (
    appointmentId: string,
    newDate: string,
    newTimeSlot: string,
    newDoctorId?: string
  ) => ActionResult;
  cancelAppointment: (appointmentId: string) => ActionResult;
  checkInAppointment: (appointmentId: string, staffName?: string) => ActionResult<QueueEntry>;
  sendAppointmentUpdateNotification: (appointmentId: string, message: string) => ActionResult;

  // Walk-in Registration
  registerWalkIn: (input: {
    patientId: string;
    doctorId: string;
    reason: string;
    priority?: 'normal' | 'emergency';
  }) => ActionResult<{ queueEntry: QueueEntry; visit: VisitRecord }>;

  // Intelligent Queue Controls
  callNextPatient: (doctorId: string, entryId?: string) => ActionResult<QueueEntry>;
  startConsultation: (doctorId: string, entryId?: string) => ActionResult<QueueEntry>;
  completeConsultation: (doctorId: string) => ActionResult<QueueEntry>;
  skipPatient: (doctorId: string, entryId: string) => ActionResult;
  markPatientAbsent: (doctorId: string, entryId: string) => ActionResult;
  pauseQueue: (doctorId: string, reason?: string) => ActionResult;
  resumeQueue: (doctorId: string) => ActionResult;
  reportDoctorDelay: (doctorId: string, delayMinutes: number, reason: string) => ActionResult;
  updateQueuePolicy: (updates: Partial<QueuePolicy>) => ActionResult;

  // Bed & Room Management
  addBed: (bed: Omit<BedRecord, 'id' | 'lastUpdated'>) => ActionResult<BedRecord>;
  updateBedStatus: (bedId: string, status: BedStatus) => ActionResult;

  // Admissions & Discharge
  createAdmissionRequest: (input: {
    patientId: string;
    departmentId: string;
    attendingDoctorId: string;
    reason: string;
    expectedDischargeDate: string;
    estimatedDepositDemo: number;
  }) => ActionResult<AdmissionRecord>;
  assignBedAndAdmit: (admissionId: string, bedId: string) => ActionResult;
  updateAdmissionChecklist: (
    admissionId: string,
    key: keyof AdmissionRecord['checklist'],
    value: boolean
  ) => ActionResult;
  updateAdmissionDeposit: (
    admissionId: string,
    status: AdmissionRecord['depositStatus']
  ) => ActionResult;
  advanceAdmissionStatus: (
    admissionId: string,
    nextStatus: AdmissionRecord['status'],
    dischargeSummaryText?: string,
    followUpDate?: string
  ) => ActionResult;

  // Surgery Coordination
  scheduleSurgery: (input: Omit<SurgeryRecord, 'id' | 'caseCode'>) => ActionResult<SurgeryRecord>;
  updateSurgeryStatus: (surgeryId: string, status: SurgeryPrepStatus) => ActionResult;
  toggleSurgeryChecklist: (
    surgeryId: string,
    key: keyof SurgeryRecord['preOpChecklist']
  ) => ActionResult;
  sendSurgeryFamilyUpdate: (surgeryId: string, message: string) => ActionResult;

  // Laboratory & Pharmacy
  bookLabTest: (input: {
    patientId: string;
    testId: string;
    doctorId?: string;
    visitId?: string;
  }) => ActionResult<LabOrder>;
  advanceLabOrderStatus: (orderId: string, status: LabOrderStatus, reportSummary?: string) => ActionResult;
  createPharmacyOrder: (input: {
    patientId: string;
    prescriptionRef: string;
    items: Array<{ name: string; qty: number; priceDemo: number }>;
    visitId?: string;
  }) => ActionResult<PharmacyOrder>;
  advancePharmacyOrderStatus: (orderId: string, status: PharmacyOrderStatus) => ActionResult;
  markPharmacyOrderPaid: (orderId: string) => ActionResult;

  // Packages & Services
  addPackage: (pkg: Omit<HospitalPackage, 'id'>) => ActionResult<HospitalPackage>;
  updatePackage: (id: string, updates: Partial<HospitalPackage>) => ActionResult;
  togglePackageActive: (id: string) => ActionResult;
  submitPackageEnquiry: (input: {
    packageId: string;
    patientId: string;
    type: 'enquiry' | 'booking';
    preferredDate: string;
    notes: string;
  }) => ActionResult<PackageEnquiry>;

  // Notifications & Reset
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (scope?: {
    patientId?: string;
    doctorId?: string;
    branchId?: string;
    category?: NotificationCategory;
    allowedCategories?: NotificationCategory[];
    recipientRole?: NotificationItem['recipientRole'];
  }) => void;
  triggerDemoNotification: (type: NotificationType, doctorId?: string) => ActionResult;
  resetDemoData: () => void;
  populateDemoDataToSupabase: () => Promise<ActionResult<PopulateDemoSupabaseReport>>;

  // Module 1: Patient Medical Records & Patient-Controlled Document Access
  uploadMedicalDocument: (input: {
    patientId: string;
    category: MedicalDocumentCategory;
    title: string;
    documentDate: string;
    summary?: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    previewDataUrl?: string;
    hospitalId?: string;
    branchId?: string;
    uploaderRoleOverride?: 'receptionist';
  }) => ActionResult<PatientDocument>;
  requestDocumentAccess: (input: {
    patientId: string;
    requestedCategories: MedicalDocumentCategory[];
    reason: string;
    appointmentId?: string;
    consultationId?: string;
  }) => ActionResult<DocumentAccessRequest>;
  approveDocumentAccess: (input: {
    requestId: string;
    approvedCategories: MedicalDocumentCategory[];
  }) => Promise<
    ActionResult<{
      request: DocumentAccessRequest;
      oneTimeAuthorizationCode: string;
      expiresAt: string;
      codeHint: string;
    }>
  >;
  rejectDocumentAccess: (requestId: string, reason?: string) => ActionResult<DocumentAccessRequest>;
  cancelDocumentAuthorization: (requestId: string) => ActionResult;
  verifyDocumentAuthorizationCode: (input: {
    patientId: string;
    rawCode: string;
    requestId?: string;
  }) => Promise<
    ActionResult<{
      session: DocumentAccessSession;
      documents: PatientDocument[];
    }>
  >;
  retrieveAuthorizedDocuments: (input: {
    sessionId: string;
    action?: 'LIST' | 'VIEW_DOCUMENT' | 'DOWNLOAD_DOCUMENT';
    documentId?: string;
  }) => ActionResult<{
    session: DocumentAccessSession;
    documents: PatientDocument[];
    document?: PatientDocument;
  }>;
  revokeDocumentAccess: (sessionId: string, reason?: string) => ActionResult<DocumentAccessSession>;
  expireDocumentSessionsNow: () => void;
  updateDocumentAccessPolicy: (updates: Partial<DocumentAccessPolicy>) => ActionResult;

  // Module 2: Smart Pharmacy Management & Medicine Ordering
  submitSmartPharmacyOrder: (input: {
    patientId: string;
    hospitalId: string;
    branchId: string;
    pharmacyId: string;
    orderMethod: 'UPLOAD_PRESCRIPTION' | 'SEARCH_MEDICINES';
    fulfilmentMode: PharmacyFulfilmentMode;
    prescriptionFile?: {
      fileName: string;
      mimeType: string;
      fileSizeBytes: number;
      previewDataUrl?: string;
    };
    requestedItems?: Array<{ inventoryItemId: string; quantity: number }>;
    patientInstructions?: string;
    deliveryAddress?: string;
    deliveryContactPhone?: string;
    deliveryInstructions?: string;
  }) => ActionResult<SmartPharmacyOrder>;
  startPrescriptionReview: (orderId: string) => ActionResult<SmartPharmacyOrder>;
  requestPharmacyClarification: (orderId: string, message: string) => ActionResult<SmartPharmacyOrder>;
  approveOrPartialApprovePharmacyOrder: (input: {
    orderId: string;
    approvedItems: Array<{ inventoryItemId: string; approvedQty: number; availabilityNote?: string }>;
    discountAmount?: number;
    pharmacistNotes?: string;
    confirmDeliveryAvailable?: boolean;
  }) => ActionResult<{ order: SmartPharmacyOrder; bill: PharmacyBillRecord }>;
  rejectPharmacyOrder: (orderId: string, reason: string) => ActionResult<SmartPharmacyOrder>;
  cancelPharmacyOrder: (orderId: string, reason?: string) => ActionResult<SmartPharmacyOrder>;
  processPharmacyPayment: (input: {
    orderId: string;
    method: PharmacyPaymentRecord['method'];
    idempotencyKey?: string;
  }) => ActionResult<{
    order: SmartPharmacyOrder;
    payment: PharmacyPaymentRecord;
    bill: PharmacyBillRecord;
  }>;
  startPreparingPharmacyOrder: (orderId: string) => ActionResult<SmartPharmacyOrder>;
  markPharmacyOrderReadyForPickup: (orderId: string, pickupInstructions?: string) => ActionResult<SmartPharmacyOrder>;
  dispatchPharmacyDeliveryOrder: (input: {
    orderId: string;
    personnelName: string;
    personnelPhone: string;
  }) => ActionResult<SmartPharmacyOrder>;
  completePharmacyOrder: (orderId: string) => ActionResult<SmartPharmacyOrder>;
  adjustPharmacyInventory: (input: {
    inventoryItemId: string;
    quantityDelta: number;
    reason: string;
    batchNumber?: string;
    expiryDate?: string;
    unitPrice?: number;
  }) => ActionResult<PharmacyInventoryItem>;
  addPharmacyInventoryMedicine: (input: {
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
    reorderLevel: number;
    unitPrice: number;
    requiresPrescription: boolean;
  }) => ActionResult<PharmacyInventoryItem>;
}

const MediFlowContext = createContext<MediFlowContextValue | null>(null);

const MONOGRAM_COLORS = ['#0F7655', '#1D6B52', '#1F5E4B', '#16654A', '#275948', '#2E6A56', '#14533D'];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

const UI_PREFS_KEY = 'mediflow_ui_prefs_v1';

function loadUiPreferences(): { activeHospitalId?: string; activeBranchId?: string } {
  try {
    const raw = localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { activeHospitalId?: string; activeBranchId?: string };
    return {
      activeHospitalId: typeof parsed.activeHospitalId === 'string' ? parsed.activeHospitalId : undefined,
      activeBranchId: typeof parsed.activeBranchId === 'string' ? parsed.activeBranchId : undefined,
    };
  } catch {
    return {};
  }
}

const STAFF_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const PATIENT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function purgeSensitiveBrowserStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore storage restrictions
  }
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore storage restrictions
  }
}

function loadInitialState(): MediFlowState {
  // Security policy: NEVER read or persist PHI, clinical records, or auth tokens in localStorage/sessionStorage.
  purgeSensitiveBrowserStorage();
  if (!IS_DEMO_MODE) {
    const empty = createEmptyLiveState();
    const prefs = loadUiPreferences();
    return {
      ...empty,
      activeHospitalId: prefs.activeHospitalId || empty.activeHospitalId,
      activeBranchId: prefs.activeBranchId || empty.activeBranchId,
    };
  }
  return createSeedData();
}

function loadInitialSession(): AuthSession | null {
  // Security policy: NEVER restore authentication sessions or tokens from localStorage/sessionStorage.
  purgeSensitiveBrowserStorage();
  return null;
}

function createNotification(
  params: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>
): NotificationItem {
  return {
    ...params,
    id: makeId('notif'),
    createdAt: new Date().toISOString(),
    read: false,
  };
}

function appendUniqueNotifications(
  existing: NotificationItem[],
  incoming: NotificationItem[]
): NotificationItem[] {
  const existingKeys = new Set(existing.map((n) => n.dedupeKey).filter(Boolean));
  const accepted: NotificationItem[] = [];
  for (const item of incoming) {
    if (item.dedupeKey && existingKeys.has(item.dedupeKey)) continue;
    if (item.dedupeKey) existingKeys.add(item.dedupeKey);
    accepted.push(item);
  }
  return [...accepted, ...existing];
}

export const MediFlowProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<MediFlowState>(() => loadInitialState());
  const [session, setSession] = useState<AuthSession | null>(() => {
    if (!IS_DEMO_MODE) return null;
    const initialState = loadInitialState();
    return validateSessionAgainstState(loadInitialSession(), initialState);
  });
  const [authInitializing, setAuthInitializing] = useState<boolean>(!IS_DEMO_MODE);
  const [databaseReady, setDatabaseReady] = useState<boolean>(false);
  const databaseReadyRef = useRef<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // WaitLessTurn Isolated Server-Side Demo Environment State (token kept strictly in memory)
  const [isLiveDemoSession, setIsLiveDemoSession] = useState<boolean>(false);
  const isLiveDemoSessionRef = useRef<boolean>(false);
  const [demoDashboardOpen, setDemoDashboardOpen] = useState<boolean>(false);
  const [demoOverview, setDemoOverview] = useState<DemoOverviewResponse | null>(null);
  const [demoServerState, setDemoServerState] = useState<DemoServerState | null>(null);
  const demoServerStateRef = useRef<DemoServerState | null>(null);
  const demoAccountKeyRef = useRef<DemoAccountKey | null>(null);
  const [pendingOtps, setPendingOtps] = useState<Record<string, { otp: string; patientId?: string }>>({});

  const isDemoSessionActive = (): boolean => IS_DEMO_MODE || isLiveDemoSessionRef.current;

  // Keep latest state ref for atomic concurrency-safe queue transitions
  const stateRef = useRef<MediFlowState>(state);
  stateRef.current = state;

  const realtimeAdapter = useMemo(() => createQueueRealtimeAdapter(STORAGE_KEY), []);
  const pendingReconcileTablesRef = useRef<Set<string>>(new Set());
  const reconcileTimerRef = useRef<number | null>(null);

  const hydrateFromPostgres = async (idTokenOverride?: string): Promise<boolean> => {
    if (isDemoSessionActive()) return false;
    const res = await fetchWorkspaceBootstrap(idTokenOverride);
    if (res.ok && res.data?.configured && res.data.tables) {
      databaseReadyRef.current = true;
      setDatabaseReady(true);
      setState((prev) => {
        const next = applyWorkspaceTables(prev, res.data!.tables);
        stateRef.current = next;
        return next;
      });
      return true;
    }
    if (res.status === 503) {
      databaseReadyRef.current = false;
      setDatabaseReady(false);
    }
    return false;
  };

  const scheduleReconcileTables = (tables: string[]) => {
    if (isDemoSessionActive() || tables.length === 0) return;
    for (const t of tables) pendingReconcileTablesRef.current.add(t);
    if (reconcileTimerRef.current !== null) return;
    reconcileTimerRef.current = window.setTimeout(() => {
      reconcileTimerRef.current = null;
      const batch = Array.from(pendingReconcileTablesRef.current);
      pendingReconcileTablesRef.current.clear();
      if (batch.length === 0) return;
      void reconcileWorkspaceTables(batch).then((res) => {
        if (res.ok && res.data?.configured && res.data.tables) {
          databaseReadyRef.current = true;
          setDatabaseReady(true);
          setState((prev) => {
            const next = applyWorkspaceTables(prev, res.data!.tables);
            stateRef.current = next;
            return next;
          });
        }
      });
    }, 180);
  };

  useEffect(() => {
    // Security policy: NEVER write clinical state (PHI) or tokens to localStorage/sessionStorage.
    // Only non-sensitive UI hospital/branch dropdown preferences are kept in UI_PREFS_KEY.
    if (IS_DEMO_MODE) return;
    try {
      localStorage.setItem(
        UI_PREFS_KEY,
        JSON.stringify({
          activeHospitalId: state.activeHospitalId,
          activeBranchId: state.activeBranchId,
        })
      );
    } catch {
      // ignore storage restrictions
    }
  }, [state.activeHospitalId, state.activeBranchId]);

  // Subscribe to authenticated Supabase Realtime updates and reconcile affected PostgreSQL tables
  useEffect(() => {
    if ((!IS_DEMO_MODE && !session) || isLiveDemoSession) {
      return undefined;
    }

    const resolveRealtimeToken = async (): Promise<string | null> => {
      if (isDemoSessionActive()) return null;
      const bridge = await fetchRealtimeBridgeToken();
      if (bridge.ok && bridge.data?.token) {
        return bridge.data.token;
      }
      return getFreshIdToken(false);
    };

    const unsub = realtimeAdapter.subscribe(
      (msg) => {
        if (msg.type === 'SUPABASE_TABLE_CHANGE' && msg.table) {
          // NEVER trust Realtime payloads directly as authorization; reconcile affected tables from PostgreSQL API.
          const related: string[] = [msg.table];
          if (msg.table === 'queue_entries' || msg.table === 'queue_sessions') {
            related.push('queue_entries', 'queue_sessions', 'notifications');
          } else if (msg.table === 'appointments') {
            related.push('appointments', 'notifications');
          } else if (msg.table === 'pharmacy_orders') {
            related.push('pharmacy_orders', 'pharmacy_bills', 'pharmacy_payments', 'notifications');
          } else if (msg.table === 'document_access_sessions' || msg.table === 'document_access_requests') {
            related.push('document_access_sessions', 'document_access_requests', 'patient_medical_documents');
          }
          scheduleReconcileTables(related);
          return;
        }

        if (IS_DEMO_MODE && msg.type === 'QUEUE_STATE_SYNC') {
          const remote = readPersistedQueueState(STORAGE_KEY, STATE_VERSION);
          if (remote && remote.lastUpdated !== stateRef.current.lastUpdated) {
            stateRef.current = remote;
            setState(remote);
          }
        }
      },
      {
        role: session?.role,
        hospitalId: session?.hospitalId,
        branchId: session?.branchId,
        doctorId: session?.role === 'doctor' ? session.userId : undefined,
        patientId: session?.role === 'patient' ? session.userId : undefined,
        enableLocalFallback: IS_DEMO_MODE,
        getRealtimeAuthToken: IS_DEMO_MODE ? undefined : resolveRealtimeToken,
        onStatusChange: (status) => {
          if (status === 'RECONNECTED' && !isDemoSessionActive()) {
            void hydrateFromPostgres();
          }
        },
      }
    );

    return () => {
      unsub();
      if (reconcileTimerRef.current !== null) {
        window.clearTimeout(reconcileTimerRef.current);
        reconcileTimerRef.current = null;
      }
      pendingReconcileTablesRef.current.clear();
    };
  }, [realtimeAdapter, session?.hospitalId, session?.branchId, session?.role, session?.userId, isLiveDemoSession]);

  // Periodic expiry sweep for document authorization codes (5m) and access sessions (60m)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = engineExpireDocumentSessions(stateRef.current);
      if (next !== stateRef.current) {
        stateRef.current = next;
        setState(next);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Enforce client-side idle session timeout (15 min staff, 30 min patient)
  useEffect(() => {
    if (!session || isLiveDemoSession) return undefined;
    const timeoutMs =
      session.role === 'patient' ? PATIENT_IDLE_TIMEOUT_MS : STAFF_IDLE_TIMEOUT_MS;
    let idleTimer: number | null = null;
    let lastResetAt = 0;

    const triggerIdleLogout = () => {
      notifyToast(
        `Session timed out after ${Math.round(timeoutMs / 60000)} minutes of inactivity. Please sign in again.`,
        'warning'
      );
      void auditLogoutApi().finally(() => {
        void signOutFirebaseClient();
      });
      purgeSensitiveBrowserStorage();
      setSession(null);
      const empty = createEmptyLiveState();
      stateRef.current = empty;
      setState(empty);
      setPendingOtps({});
      databaseReadyRef.current = false;
      setDatabaseReady(false);
    };

    const resetTimer = () => {
      const now = Date.now();
      if (now - lastResetAt < 1000 && idleTimer !== null) return;
      lastResetAt = now;
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(triggerIdleLogout, timeoutMs);
    };

    resetTimer();
    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'mousedown',
      'touchstart',
      'scroll',
    ];
    for (const evt of events) {
      window.addEventListener(evt, resetTimer, { passive: true });
    }
    return () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      for (const evt of events) {
        window.removeEventListener(evt, resetTimer);
      }
    };
  }, [session?.role, session?.userId, isLiveDemoSession]);

  const activeHospital = useMemo(
    () =>
      state.hospitals.find((h) => h.id === state.activeHospitalId) ??
      state.hospitals[0] ??
      EMPTY_HOSPITAL_PLACEHOLDER,
    [state.hospitals, state.activeHospitalId]
  );

  const activeBranch = useMemo(
    () =>
      activeHospital.branches.find((b) => b.id === state.activeBranchId) ??
      activeHospital.branches[0] ??
      EMPTY_BRANCH_PLACEHOLDER,
    [activeHospital, state.activeBranchId]
  );

  const metrics = useMemo(() => computeDashboardMetrics(state), [state]);

  const notifyToast = (title: string, tone: ToastMessage['tone'] = 'success') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.filter((x) => x.title !== title).slice(-2), { id, title, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Authoritative RBAC enforcement helper for mutations (rejects unauthorized actions in business logic)
  const guardAction = (
    action: ProtectedAction,
    scope: PermissionScope = {}
  ): { ok: true } | { ok: false; result: ActionResult<never> } => {
    const check = checkActionPermission(session, action, scope);
    if (!check.allowed) {
      const msg = check.reason ?? 'Permission denied for this operation.';
      notifyToast(msg, 'error');
      return { ok: false, result: { ok: false, message: msg } };
    }
    return { ok: true };
  };

  // In live mode, refuse silent local-only mutations when PostgreSQL is not configured.
  const requireLiveDatabaseOrFail = (actionLabel: string): ActionResult<never> | null => {
    if (isDemoSessionActive()) return null;
    if (!databaseReadyRef.current) {
      const msg = `Cannot ${actionLabel}: PostgreSQL database is not configured. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`;
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }
    return null;
  };

  // Persists a live-mode mutation to PostgreSQL, reconciling authoritative rows on success
  // and rolling back optimistic UI state with an honest error toast if PostgreSQL rejects.
  const syncLiveMutation = (
    requestPromise: Promise<ApiResponse<unknown>>,
    reconcileTables: string[],
    rollbackState: MediFlowState,
    actionLabel: string
  ) => {
    if (isDemoSessionActive()) return;
    void requestPromise.then((res) => {
      if (!res.ok) {
        stateRef.current = rollbackState;
        setState(rollbackState);
        notifyToast(res.error || `PostgreSQL rejected ${actionLabel}. Change rolled back.`, 'error');
        return;
      }
      if (reconcileTables.length > 0) {
        scheduleReconcileTables(reconcileTables);
      }
    });
  };

  // Converts 24-hour UI slot strings (e.g. "14:30") to 12-hour server demo slot strings ("02:30 PM").
  const toDemoSlotLabel = (rawSlot: string): string => {
    const trimmed = rawSlot.trim();
    if (/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(trimmed)) {
      return trimmed.toUpperCase();
    }
    const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
    if (!match) return trimmed;
    const h24 = Number(match[1]);
    const mins = match[2];
    const period = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${String(h12).padStart(2, '0')}:${mins} ${period}`;
  };

  // Persists an isolated server-side Live Demo mutation and reconciles via /api/demo/state.
  const syncDemoMutation = (
    requestPromise: Promise<{ ok: boolean; error?: string }>,
    rollbackState: MediFlowState,
    actionLabel: string
  ) => {
    if (!isLiveDemoSessionRef.current) return;
    void requestPromise.then((res) => {
      if (!res.ok) {
        stateRef.current = rollbackState;
        setState(rollbackState);
        notifyToast(res.error || `Demo server rejected ${actionLabel}. Change rolled back.`, 'error');
        return;
      }
      void refreshDemoServerState();
    });
  };

  // --- REAL-TIME FIREBASE AUTH VERIFICATION & SESSION RESTORATION ---
  const mapServerRoleToUiRole = (role: ServerAuthProfile['platformRole']): UserRole => {
    switch (role) {
      case 'platform_super_admin':
        return 'super-admin';
      case 'hospital_admin':
        return 'admin';
      default:
        return role;
    }
  };

  const resolveFirebaseProfileToSession = (
    profile: ServerAuthProfile,
    expectedRole?: UserRole
  ): ActionResult<AuthSession> => {
    const cleanEmail = (profile.email || '').trim().toLowerCase();
    const serverUiRole = mapServerRoleToUiRole(profile.platformRole);

    if (profile.databaseConfigured === true) {
      databaseReadyRef.current = true;
      setDatabaseReady(true);
    } else if (profile.databaseConfigured === false) {
      databaseReadyRef.current = false;
      setDatabaseReady(false);
    }

    // 1. Platform Super Admin (strictly verified server-side via PLATFORM_SUPER_ADMIN_EMAIL + Firebase UID)
    if (expectedRole === 'super-admin' || (!expectedRole && serverUiRole === 'super-admin')) {
      if (profile.platformRole !== 'platform_super_admin' || !profile.emailVerified) {
        return {
          ok: false,
          message:
            'Access denied: Platform Super Admin is strictly restricted to the verified platform creator account.',
        };
      }
      const nextSession: AuthSession = {
        role: 'super-admin',
        userId: PLATFORM_SUPER_ADMIN_USER_ID,
        name: profile.fullName || 'Platform Super Admin (Owner)',
        email: cleanEmail,
        loggedInAt: new Date().toISOString(),
        emailVerified: true,
        mfaVerified: true,
        firebaseUid: profile.uid,
        mode: 'firebase-auth',
      };
      return { ok: true, message: 'Verified Platform Super Admin session.', data: nextSession };
    }

    // ALL non-super-admin live roles MUST come strictly from trusted server-side PostgreSQL records.
    // Zero fallback to local client state or demo records is permitted in live mode.
    const targetRole = expectedRole || serverUiRole;
    if (profile.databaseConfigured === false) {
      return {
        ok: false,
        message:
          'Authoritative PostgreSQL database is not configured. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to verify roles and memberships.',
      };
    }

    if (targetRole === 'admin') {
      const serverMem = profile.memberships.find(
        (m) => m.role === 'hospital_admin' && m.active && m.hospitalOperationalActive && m.hospitalStatus === 'APPROVED'
      );
      if (serverMem) {
        return {
          ok: true,
          message: 'Signed in as Hospital Admin.',
          data: {
            role: 'admin',
            userId: profile.uid,
            name: profile.fullName || cleanEmail,
            email: cleanEmail,
            hospitalId: serverMem.hospitalId,
            branchId: serverMem.branchId ?? undefined,
            loggedInAt: new Date().toISOString(),
            emailVerified: profile.emailVerified,
            mfaVerified: true,
            firebaseUid: profile.uid,
            mode: 'firebase-auth',
          },
        };
      }
      return {
        ok: false,
        message:
          'No active Hospital Admin database membership found for this Firebase account. Ask the Platform Super Admin to approve your hospital and assign your account.',
      };
    }

    if (targetRole === 'receptionist') {
      const serverMem = profile.memberships.find(
        (m) =>
          m.role === 'receptionist' &&
          m.active &&
          Boolean(m.branchId) &&
          m.hospitalOperationalActive &&
          m.hospitalStatus === 'APPROVED'
      );
      if (serverMem) {
        return {
          ok: true,
          message: 'Signed in as Receptionist.',
          data: {
            role: 'receptionist',
            userId: profile.uid,
            name: profile.fullName || cleanEmail,
            email: cleanEmail,
            hospitalId: serverMem.hospitalId,
            branchId: serverMem.branchId ?? undefined,
            loggedInAt: new Date().toISOString(),
            emailVerified: profile.emailVerified,
            firebaseUid: profile.uid,
            mode: 'firebase-auth',
          },
        };
      }
      return {
        ok: false,
        message:
          'No active branch Receptionist membership found in PostgreSQL for this account. Your Hospital Admin must activate your branch membership first.',
      };
    }

    if (targetRole === 'doctor') {
      const serverMem = profile.memberships.find(
        (m) =>
          m.role === 'doctor' &&
          m.active &&
          Boolean(m.branchId) &&
          m.hospitalOperationalActive &&
          m.hospitalStatus === 'APPROVED'
      );
      if (serverMem && profile.doctorId) {
        return {
          ok: true,
          message: 'Signed in as Doctor.',
          data: {
            role: 'doctor',
            userId: profile.doctorId,
            name: profile.fullName || cleanEmail,
            email: cleanEmail,
            hospitalId: serverMem.hospitalId,
            branchId: serverMem.branchId ?? undefined,
            loggedInAt: new Date().toISOString(),
            emailVerified: profile.emailVerified,
            firebaseUid: profile.uid,
            mode: 'firebase-auth',
          },
        };
      }
      return {
        ok: false,
        message:
          'No active Doctor profile and branch membership found in PostgreSQL for this account.',
      };
    }

    if (targetRole === 'pharmacist') {
      const serverMem = profile.memberships.find(
        (m) =>
          m.role === 'pharmacist' &&
          m.active &&
          Boolean(m.branchId) &&
          m.hospitalOperationalActive &&
          m.hospitalStatus === 'APPROVED'
      );
      if (serverMem) {
        return {
          ok: true,
          message: 'Signed in as Pharmacist.',
          data: {
            role: 'pharmacist',
            userId: profile.uid,
            name: profile.fullName || cleanEmail,
            email: cleanEmail,
            hospitalId: serverMem.hospitalId,
            branchId: serverMem.branchId ?? undefined,
            loggedInAt: new Date().toISOString(),
            emailVerified: profile.emailVerified,
            firebaseUid: profile.uid,
            mode: 'firebase-auth',
          },
        };
      }
      return {
        ok: false,
        message:
          'No active Pharmacy Branch membership found in PostgreSQL for this account.',
      };
    }

    // 3. Patient portal: strictly backed by database patient profile (`profile.patientId`)
    if (!profile.patientId) {
      return {
        ok: false,
        message:
          profile.platformRole !== 'patient'
            ? `This account has platform role "${profile.platformRole}" and does not have a patient profile.`
            : 'No verified database patient profile exists for this account. Ensure PostgreSQL is configured and connected.',
      };
    }

    const nextSession: AuthSession = {
      role: 'patient',
      userId: profile.patientId,
      name: profile.fullName || cleanEmail || 'Verified Patient',
      email: cleanEmail,
      hospitalId: stateRef.current.activeHospitalId || undefined,
      branchId: stateRef.current.activeBranchId || undefined,
      loggedInAt: new Date().toISOString(),
      emailVerified: profile.emailVerified,
      firebaseUid: profile.uid,
      mode: 'firebase-auth',
    };
    return { ok: true, message: `Welcome, ${nextSession.name}`, data: nextSession };
  };

  const authenticateWithFirebase: MediFlowContextValue['authenticateWithFirebase'] = async ({
    expectedRole,
    idToken,
    displayName,
    phone,
  }) => {
    const res = await fetchAuthenticatedProfile(idToken);
    if (!res.ok || !res.data) {
      const msg = res.error || 'Unable to verify Firebase authentication token with MediFlow server.';
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }

    if ((displayName || phone) && res.data.databaseConfigured) {
      await updateAuthenticatedProfileApi({ fullName: displayName, phone });
    }

    const resolved = resolveFirebaseProfileToSession(res.data, expectedRole);
    if (!resolved.ok || !resolved.data) {
      notifyToast(resolved.message, 'error');
      return resolved;
    }
    const nextSession = resolved.data;
    if (nextSession.hospitalId) {
      setState((prev) => ({
        ...prev,
        activeHospitalId: nextSession.hospitalId || prev.activeHospitalId,
        activeBranchId: nextSession.branchId || prev.activeBranchId,
        ...(nextSession.role === 'doctor' ? { selectedDoctorId: nextSession.userId } : {}),
        ...(nextSession.role === 'patient' ? { selectedPatientId: nextSession.userId } : {}),
      }));
    } else if (nextSession.role === 'patient') {
      setState((prev) => ({ ...prev, selectedPatientId: nextSession.userId }));
    }
    setSession(nextSession);
    if (res.data.newDeviceAlert?.detected) {
      notifyToast(
        res.data.newDeviceAlert.message ||
          'New device sign-in detected on your account. Revoke all sessions if unrecognized.',
        'warning'
      );
    }
    if (res.data.mfaRequired) {
      notifyToast(
        t("Multi-Factor Authentication (MFA) is required for staff operations. Enroll TOTP or phone MFA before proceeding."),
        'warning'
      );
    }
    await hydrateFromPostgres(idToken);
    notifyToast(resolved.message, 'success');
    return resolved;
  };

  // Restore verified Firebase Auth session automatically on page load (never trusting localStorage)
  useEffect(() => {
    if (IS_DEMO_MODE) {
      setAuthInitializing(false);
      return;
    }
    let cancelled = false;
    const unsub = subscribeToFirebaseAuth(async (fbUser) => {
      if (cancelled || isLiveDemoSessionRef.current) {
        if (!cancelled) setAuthInitializing(false);
        return;
      }
      if (!fbUser) {
        setSession(null);
        const freshEmpty = createEmptyLiveState();
        stateRef.current = freshEmpty;
        setState(freshEmpty);
        setAuthInitializing(false);
        return;
      }
      try {
        const token = await fbUser.getIdToken();
        const res = await fetchAuthenticatedProfile(token);
        if (!cancelled && res.ok && res.data) {
          const resolved = resolveFirebaseProfileToSession(res.data);
          if (resolved.ok && resolved.data) {
            setSession(resolved.data);
            await hydrateFromPostgres(token);
          } else {
            setSession(null);
          }
        }
      } catch {
        if (!cancelled) setSession(null);
      } finally {
        if (!cancelled) setAuthInitializing(false);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  // --- SEPARATE ROLE AUTHENTICATION ---
  const loginAsSuperAdmin: MediFlowContextValue['loginAsSuperAdmin'] = (input) => {
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanEmail) {
      const msg =
        'Access denied: Platform Super Admin is exclusively restricted to the single application creator account.';
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }
    if (input.emailVerified === false) {
      return {
        ok: false,
        message: 'Verified email authentication is required for Platform Super Admin access.',
      };
    }
    if (input.mode !== 'firebase-auth') {
      if (!IS_DEMO_MODE) {
        return {
          ok: false,
          message: 'Real-time Firebase Authentication is required. Simulated local login is disabled.',
        };
      }
      if (!input.passphrase || input.passphrase.trim().length < 4) {
        return {
          ok: false,
          message: 'Enter your Platform Super Admin access credential or sign in with Google (Firebase Auth).',
        };
      }
    }

    const nextSession: AuthSession = {
      role: 'super-admin',
      userId: PLATFORM_SUPER_ADMIN_USER_ID,
      name: input.name?.trim() || 'Platform Super Admin (Owner)',
      email: cleanEmail,
      loggedInAt: new Date().toISOString(),
      emailVerified: true,
      mfaVerified: input.mode === 'firebase-auth',
      firebaseUid: input.firebaseUid,
      mode: input.mode === 'firebase-auth' ? 'firebase-auth' : 'simulated-demo',
    };
    setSession(nextSession);
    notifyToast(t("Signed in to Waitless Turn Platform Super Admin Console"));
    return { ok: true, message: 'Signed in as Platform Super Admin.', data: nextSession };
  };

  const loginAsAdmin = (email: string, password: string): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Demo login is disabled. Sign in with your verified Firebase credentials.',
      };
    }
    const cleanEmail = email.trim().toLowerCase();

    // First check active invited Hospital Admins (requires verified email + MFA + approved active hospital)
    const invitedAdmin = (stateRef.current.hospitalAdminInvitations ?? []).find(
      (inv) => inv.email.toLowerCase() === cleanEmail
    );
    if (invitedAdmin) {
      if (invitedAdmin.status === 'REVOKED') {
        return {
          ok: false,
          message: 'This Hospital Admin account was revoked by the Platform Super Admin.',
        };
      }
      if (invitedAdmin.status !== 'ACTIVE' || !invitedAdmin.emailVerified || !invitedAdmin.mfaEnrolled) {
        return {
          ok: false,
          message: 'Complete email verification and MFA setup on your invitation before signing in.',
        };
      }
      if (password.trim().length < 4) {
        return { ok: false, message: 'Enter your Hospital Admin password.' };
      }
      const opAccess = checkHospitalOperationalAccess(stateRef.current, invitedAdmin.hospitalId);
      if (!opAccess.allowed) {
        return { ok: false, message: opAccess.reason || 'Hospital is not operationally active.' };
      }
      const hosp = stateRef.current.hospitals.find((h) => h.id === invitedAdmin.hospitalId)!;
      const nextSession: AuthSession = {
        role: 'admin',
        userId: invitedAdmin.id,
        name: `${invitedAdmin.inviteeName} (Hospital Admin)`,
        email: invitedAdmin.email,
        hospitalId: hosp.id,
        branchId: hosp.branches[0]?.id,
        loggedInAt: new Date().toISOString(),
        emailVerified: true,
        mfaVerified: true,
        mode: 'simulated-demo',
      };
      setState((prev) => ({
        ...prev,
        activeHospitalId: hosp.id,
        activeBranchId: hosp.branches[0]?.id ?? prev.activeBranchId,
      }));
      setSession(nextSession);
      notifyToast(`Signed in to ${hosp.name} — Hospital Admin Portal`);
      return { ok: true, message: 'Signed in.', data: nextSession };
    }

    const validAdmins = [
      'admin@verdantvalley-demo.org',
      'operations@verdantvalley-demo.org',
      'director@mediflow-demo.org',
    ];
    if (!validAdmins.includes(cleanEmail) || password.trim().length < 4) {
      return {
        ok: false,
        message: 'Invalid hospital administrator credentials. Use admin@verdantvalley-demo.org / AdminDemo2026.',
      };
    }
    const targetHospId = 'hosp-verdant-01';
    const opAccess = checkHospitalOperationalAccess(stateRef.current, targetHospId);
    if (!opAccess.allowed) {
      return { ok: false, message: opAccess.reason || 'Hospital is currently suspended or not approved.' };
    }
    const hosp = stateRef.current.hospitals.find((h) => h.id === targetHospId) ?? activeHospital;
    const nextSession: AuthSession = {
      role: 'admin',
      userId: 'admin-01',
      name: 'Elena Rostova (Hospital Admin)',
      email: cleanEmail,
      hospitalId: hosp.id,
      branchId: hosp.branches[0]?.id ?? activeBranch.id,
      loggedInAt: new Date().toISOString(),
      emailVerified: true,
      mfaVerified: true,
      mode: 'simulated-demo',
    };
    setState((prev) => ({
      ...prev,
      activeHospitalId: hosp.id,
      activeBranchId: hosp.branches[0]?.id ?? prev.activeBranchId,
    }));
    setSession(nextSession);
    notifyToast(`Signed in to ${hosp.name} — Hospital Administrator Portal`);
    return { ok: true, message: 'Signed in.', data: nextSession };
  };

  const loginAsReceptionist = (email: string, password: string): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Demo login is disabled. Sign in with your verified Firebase credentials.',
      };
    }
    const cleanEmail = email.trim().toLowerCase();
    const staff = stateRef.current.staff.find(
      (s) => s.email.toLowerCase() === cleanEmail && s.staffRole === 'Receptionist'
    );
    if (!staff) {
      return {
        ok: false,
        message:
          'No Receptionist account matches that email. Use rachel.a@verdantvalley-demo.org / ReceptionDemo2026 or sign in with an Admin-created receptionist account.',
      };
    }
    if (!staff.active) {
      return {
        ok: false,
        message: 'This receptionist account has been deactivated by hospital administration.',
      };
    }
    const expectedPass = staff.demoPassword ?? 'ReceptionDemo2026';
    if (password.trim() !== expectedPass && password.trim().length < 4) {
      return {
        ok: false,
        message: 'Enter a valid receptionist password (demo: ReceptionDemo2026).',
      };
    }
    if (staff.demoPassword && password.trim() !== staff.demoPassword) {
      return {
        ok: false,
        message: 'Incorrect receptionist password. Check the credentials issued by your hospital administrator.',
      };
    }
    const hosp = stateRef.current.hospitals.find((h) => h.id === staff.hospitalId) ?? activeHospital;
    const branch = hosp?.branches.find((b) => b.id === staff.branchId) ?? activeBranch;
    const nextSession: AuthSession = {
      role: 'receptionist',
      userId: staff.id,
      name: staff.name,
      email: staff.email,
      hospitalId: staff.hospitalId,
      branchId: staff.branchId,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setState((prev) => ({
      ...prev,
      activeHospitalId: staff.hospitalId,
      activeBranchId: staff.branchId,
    }));
    setSession(nextSession);
    notifyToast(`Signed in to Reception Desk — ${branch?.name ?? 'Assigned Branch'}`);
    return { ok: true, message: 'Signed in.', data: nextSession };
  };

  const loginAsPharmacist = (email: string, password: string): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Demo login is disabled. Sign in with your verified Firebase credentials.',
      };
    }
    const cleanEmail = email.trim().toLowerCase();
    const store = state.pharmacyStores.find(
      (s) => s.pharmacistEmail.toLowerCase() === cleanEmail
    );
    if (!store || password.trim().length < 4) {
      return {
        ok: false,
        message:
          'Invalid pharmacy staff credentials. Use pharmacy.main@verdantvalley-demo.org / PharmacyDemo2026.',
      };
    }
    const nextSession: AuthSession = {
      role: 'pharmacist',
      userId: `pharm-user-${store.branchId}`,
      name: store.pharmacistName,
      email: store.pharmacistEmail,
      hospitalId: store.hospitalId,
      branchId: store.branchId,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setState((prev) => ({
      ...prev,
      activeHospitalId: store.hospitalId,
      activeBranchId: store.branchId,
    }));
    setSession(nextSession);
    notifyToast(`Signed in to ${store.name}`);
    return { ok: true, message: 'Signed in.', data: nextSession };
  };

  const loginAsDoctor = (identifier: string, password: string): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Demo login is disabled. Sign in with your verified Firebase credentials.',
      };
    }
    const clean = identifier.trim().toLowerCase();
    const doc = state.doctors.find(
      (d) =>
        d.email.toLowerCase() === clean ||
        d.phone.replace(/\D/g, '') === clean.replace(/\D/g, '')
    );
    if (!doc) {
      return {
        ok: false,
        message: 'No invited/active doctor matches that email or phone number.',
      };
    }
    if (!doc.active) {
      return { ok: false, message: 'This doctor account is currently deactivated by administration.' };
    }
    if (password.trim().length < 4) {
      return { ok: false, message: 'Enter your doctor password (demo: DoctorDemo2026).' };
    }

    const nextSession: AuthSession = {
      role: 'doctor',
      userId: doc.id,
      name: doc.name,
      email: doc.email,
      hospitalId: doc.hospitalId,
      branchId: doc.branchId,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setState((prev) => ({ ...prev, selectedDoctorId: doc.id }));
    setSession(nextSession);
    notifyToast(`Signed in as ${doc.name}`);
    return { ok: true, message: 'Signed in.', data: nextSession };
  };

  const activateDoctorInvitation = (
    token: string,
    password: string
  ): ActionResult<AuthSession> => {
    const cleanToken = token.trim().toUpperCase();
    const inv = state.doctorInvitations.find(
      (i) => i.token.toUpperCase() === cleanToken && i.status === 'pending'
    );
    if (!inv) {
      return { ok: false, message: 'Invalid or already used hospital invitation token.' };
    }
    if (password.trim().length < 6) {
      return { ok: false, message: 'Please set an activation password of at least 6 characters.' };
    }

    const nowISO = new Date().toISOString();
    const newDoctor: Doctor = {
      id: makeId('doc'),
      hospitalId: inv.hospitalId,
      branchId: inv.branchId,
      departmentId: inv.departmentId,
      name: inv.name,
      email: inv.email,
      phone: inv.phone,
      specialization: inv.specialization,
      experience: 8,
      registrationNumber: `MED-INV-${Math.floor(1000 + Math.random() * 8999)}`,
      consultationDuration: 15,
      consultationFee: 140,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      startTime: '09:00',
      endTime: '17:00',
      availability: 'available',
      active: true,
      activated: true,
      monogramBg: MONOGRAM_COLORS[state.doctors.length % MONOGRAM_COLORS.length],
      roomNumber: `Suite ${220 + state.doctors.length}`,
      bio: 'Activated through MediFlow hospital invitation workflow.',
      demoPassword: password,
    };

    setState((prev) => ({
      ...prev,
      doctors: [newDoctor, ...prev.doctors],
      doctorInvitations: prev.doctorInvitations.map((item) =>
        item.id === inv.id
          ? { ...item, status: 'activated', activatedAt: nowISO, doctorId: newDoctor.id }
          : item
      ),
      queueMeta: {
        ...prev.queueMeta,
        [newDoctor.id]: {
          doctorId: newDoctor.id,
          branchId: newDoctor.branchId,
          isPaused: false,
          delayMinutes: 0,
          lastUpdated: nowISO,
          nextTokenSequence: 1,
        },
      },
      selectedDoctorId: newDoctor.id,
      lastUpdated: nowISO,
    }));

    const nextSession: AuthSession = {
      role: 'doctor',
      userId: newDoctor.id,
      name: newDoctor.name,
      email: newDoctor.email,
      hospitalId: newDoctor.hospitalId,
      branchId: newDoctor.branchId,
      loggedInAt: nowISO,
      mode: 'simulated-demo',
    };
    setSession(nextSession);
    notifyToast(`Account activated! Welcome, ${newDoctor.name}`);
    return { ok: true, message: 'Doctor invitation activated.', data: nextSession };
  };

  const requestPatientOtp = (
    identifier: string
  ): ActionResult<{ otp: string; patientName?: string }> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Simulated OTP is disabled. Use real Firebase Phone SMS OTP verification.',
      };
    }
    const clean = identifier.trim().toLowerCase();
    if (!clean) return { ok: false, message: 'Enter your registered mobile number or email.' };
    const cleanDigits = clean.replace(/\D/g, '');
    const match = state.patients.find(
      (p) =>
        p.email.toLowerCase() === clean ||
        (cleanDigits.length >= 7 && p.phone.replace(/\D/g, '').endsWith(cleanDigits.slice(-7)))
    );
    if (!match) {
      return {
        ok: false,
        message: 'Account not found. Register a new patient account.',
      };
    }
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    setPendingOtps((prev) => ({ ...prev, [clean]: { otp, patientId: match.id } }));
    return {
      ok: true,
      message: `Demo OTP generated for ${match.name}.`,
      data: { otp, patientName: match.name },
    };
  };

  const verifyPatientOtp = (identifier: string, otp: string): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Simulated OTP verification is disabled. Verify via real Firebase Phone SMS OTP.',
      };
    }
    const clean = identifier.trim().toLowerCase();
    const record = pendingOtps[clean];
    const cleanDigits = clean.replace(/\D/g, '');
    const match =
      state.patients.find((p) => p.id === record?.patientId) ??
      state.patients.find(
        (p) =>
          p.email.toLowerCase() === clean ||
          (cleanDigits.length >= 7 && p.phone.replace(/\D/g, '').endsWith(cleanDigits.slice(-7)))
      );

    if (!match) return { ok: false, message: 'Patient account not found.' };
    if (!record || record.otp !== otp.trim()) {
      return { ok: false, message: 'Invalid OTP code.' };
    }

    const nextSession: AuthSession = {
      role: 'patient',
      userId: match.id,
      name: match.name,
      email: match.email,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setState((prev) => ({ ...prev, selectedPatientId: match.id }));
    setSession(nextSession);
    notifyToast(`Welcome back, ${match.name}`);
    return { ok: true, message: 'Authenticated.', data: nextSession };
  };

  const loginAsPatientDemo = (identifier: string): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Demo login is disabled. Sign in with your verified Firebase credentials.',
      };
    }
    const clean = identifier.trim().toLowerCase();
    const cleanDigits = clean.replace(/\D/g, '');
    const match = stateRef.current.patients.find(
      (p) =>
        p.id.toLowerCase() === clean ||
        p.email.toLowerCase() === clean ||
        (cleanDigits.length >= 7 && p.phone.replace(/\D/g, '').endsWith(cleanDigits.slice(-7)))
    );
    if (!match) {
      return { ok: false, message: 'Demo patient account not found.' };
    }
    const nextSession: AuthSession = {
      role: 'patient',
      userId: match.id,
      name: match.name,
      email: match.email,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setState((prev) => ({ ...prev, selectedPatientId: match.id }));
    setSession(nextSession);
    notifyToast(`Signed in as ${match.name} (${match.mrn}) — Patient Portal`);
    return { ok: true, message: 'Authenticated.', data: nextSession };
  };

  const createPatientRecordInternal = (
    input: Omit<
      Patient,
      'id' | 'mrn' | 'createdAt' | 'consentDataSharing' | 'consentNotifications' | 'caregivers'
    >
  ): Patient => {
    const nextNum = 1001 + stateRef.current.patients.length + Math.floor(Math.random() * 5);
    const newPatient: Patient = {
      ...input,
      id: makeId('pat'),
      mrn: `MRN-${nextNum}`,
      consentDataSharing: true,
      consentNotifications: true,
      caregivers: [],
      createdAt: getTodayISO(),
    };
    const nextState: MediFlowState = {
      ...stateRef.current,
      patients: [newPatient, ...stateRef.current.patients],
      lastUpdated: new Date().toISOString(),
    };
    stateRef.current = nextState;
    setState(nextState);
    return newPatient;
  };

  const registerAndLoginPatient = (input: {
    name: string;
    phone: string;
    email: string;
    age: number;
    gender: Patient['gender'];
  }): ActionResult<AuthSession> => {
    if (!IS_DEMO_MODE) {
      return {
        ok: false,
        message: 'Live mode requires real Firebase Authentication (Email, Google, or Phone SMS OTP) to create a verified patient account.',
      };
    }
    if (!input.name.trim() || (!input.phone.trim() && !input.email.trim())) {
      return { ok: false, message: 'Enter your name and mobile number or email.' };
    }
    const pat = createPatientRecordInternal({
      name: input.name.trim(),
      phone: input.phone.trim() || '(503) 555-9000',
      email: input.email.trim() || `${input.name.trim().toLowerCase().replace(/\s+/g, '.')}@demo-mail.org`,
      age: Number(input.age) || 30,
      gender: input.gender,
      bloodGroup: 'O+',
      dateOfBirth: '1995-01-01',
      address: 'Portland, OR',
      emergencyContact: 'Not specified yet',
      preferredLanguage: 'English',
    });
    const nextSession: AuthSession = {
      role: 'patient',
      userId: pat.id,
      name: pat.name,
      email: pat.email,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setState((prev) => ({ ...prev, selectedPatientId: pat.id }));
    setSession(nextSession);
    notifyToast(`Patient account created for ${pat.name} (${pat.mrn})`);
    return { ok: true, message: 'Registered and signed in.', data: nextSession };
  };

  const logout = () => {
    purgeSensitiveBrowserStorage();
    isLiveDemoSessionRef.current = false;
    setIsLiveDemoSession(false);
    demoServerStateRef.current = null;
    setSession(null);
    setPendingOtps({});
    setDemoServerState(null);
    setDemoOverview(null);
    setToasts([]);
    databaseReadyRef.current = false;
    setDatabaseReady(false);
    const cleared = IS_DEMO_MODE ? createSeedData() : createEmptyLiveState();
    stateRef.current = cleared;
    setState(cleared);
    notifyToast(t("Signed out securely"), 'info');
  };

  // --- CONTEXT SELECTORS ---
  const setActiveHospitalBranch = (hospitalId: string, branchId: string) => {
    setState((prev) => ({ ...prev, activeHospitalId: hospitalId, activeBranchId: branchId }));
  };
  const setSelectedDoctorId = (id: string) => {
    setState((prev) => ({ ...prev, selectedDoctorId: id }));
  };
  const setSelectedPatientId = (id: string) => {
    setState((prev) => ({ ...prev, selectedPatientId: id }));
  };

  // --- HOSPITALS & BRANCHES ---
  const addHospital = (hInput: Omit<Hospital, 'id' | 'branches' | 'imageUrl'>): ActionResult<Hospital> => {
    const auth = guardAction('manage_hospital_config');
    if (!auth.ok) return auth.result;
    const id = makeId('hosp');
    const branchId = makeId('br');
    const newHospital: Hospital = {
      ...hInput,
      id,
      imageUrl: '/src/assets/images/hospital_exterior_1795874484160.jpg',
      branches: [
        {
          id: branchId,
          hospitalId: id,
          name: `${hInput.name} — Main Campus`,
          code: `${hInput.name.slice(0, 2).toUpperCase()}-MAIN`,
          address: hInput.address,
          city: hInput.city,
          phone: hInput.phone,
          opdHours: hInput.opdHours,
          emergencyHours: hInput.emergencyHours,
          floors: ['Ground', 'Floor 1', 'Floor 2'],
          entrances: ['Main Lobby Entrance'],
          exits: ['Main Lobby Exit'],
          parkingInfo: 'Campus parking deck adjacent to Main Lobby',
          buildings: ['Main Clinical Pavilion'],
          active: true,
        },
      ],
    };
    setState((prev) => ({
      ...prev,
      hospitals: [...prev.hospitals, newHospital],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Added hospital ${newHospital.name}`);
    return { ok: true, message: 'Hospital added.', data: newHospital };
  };

  const updateHospital = (id: string, updates: Partial<Hospital>): ActionResult => {
    const auth = guardAction('manage_hospital_config', { hospitalId: id });
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      hospitals: prev.hospitals.map((h) => (h.id === id ? { ...h, ...updates } : h)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Hospital details saved"));
    return { ok: true, message: 'Hospital updated.' };
  };

  const addBranch = (
    hospitalId: string,
    branchInput: Omit<HospitalBranch, 'id' | 'hospitalId'>
  ): ActionResult<HospitalBranch> => {
    const auth = guardAction('manage_branches', { hospitalId });
    if (!auth.ok) return auth.result;
    const dbBlock = requireLiveDatabaseOrFail('create branch');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const newBranch: HospitalBranch = { ...branchInput, id: makeId('br'), hospitalId };
    setState((prev) => ({
      ...prev,
      hospitals: prev.hospitals.map((h) =>
        h.id === hospitalId ? { ...h, branches: [...h.branches, newBranch] } : h
      ),
      lastUpdated: new Date().toISOString(),
    }));
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        createBranchApi(hospitalId, {
          name: branchInput.name,
          code: branchInput.code,
          address: branchInput.address,
          city: branchInput.city,
          phone: branchInput.phone,
          opdHours: branchInput.opdHours,
          emergencyHours: branchInput.emergencyHours,
        }),
        ['hospitals'],
        rollback,
        'create branch'
      );
    }
    notifyToast(`Added branch ${newBranch.name}`);
    return { ok: true, message: 'Branch added.', data: newBranch };
  };

  const updateBranch = (
    hospitalId: string,
    branchId: string,
    updates: Partial<HospitalBranch>
  ): ActionResult => {
    const auth = guardAction('manage_branches', { hospitalId, branchId });
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      hospitals: prev.hospitals.map((h) =>
        h.id === hospitalId
          ? {
              ...h,
              branches: h.branches.map((b) => (b.id === branchId ? { ...b, ...updates } : b)),
            }
          : h
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Branch configuration updated"));
    return { ok: true, message: 'Branch updated.' };
  };

  // --- DOCTORS & INVITATIONS ---
  const addDoctor = (
    docInput: Omit<Doctor, 'id' | 'monogramBg' | 'activated'>
  ): ActionResult<Doctor> => {
    const auth = guardAction('manage_doctors', { hospitalId: docInput.hospitalId, branchId: docInput.branchId });
    if (!auth.ok) return auth.result;
    const dbBlock = requireLiveDatabaseOrFail('add doctor');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const newDoc: Doctor = {
      ...docInput,
      id: makeId('doc'),
      activated: true,
      monogramBg: MONOGRAM_COLORS[state.doctors.length % MONOGRAM_COLORS.length],
    };
    const nowISO = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      doctors: [newDoc, ...prev.doctors],
      queueMeta: {
        ...prev.queueMeta,
        [newDoc.id]: {
          doctorId: newDoc.id,
          branchId: newDoc.branchId,
          isPaused: false,
          delayMinutes: 0,
          lastUpdated: nowISO,
          nextTokenSequence: 1,
        },
      },
      lastUpdated: nowISO,
    }));
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        createDoctorApi(docInput.hospitalId, {
          branchId: docInput.branchId,
          departmentId: docInput.departmentId,
          fullName: docInput.name,
          email: docInput.email,
          phone: docInput.phone,
          specialization: docInput.specialization,
          consultationFee: docInput.consultationFee,
          roomNumber: docInput.roomNumber,
        }),
        ['doctors', 'queue_sessions'],
        rollback,
        'add doctor'
      );
    }
    notifyToast(`Added ${newDoc.name} to active directory`);
    return { ok: true, message: 'Doctor added.', data: newDoc };
  };

  const updateDoctor = (id: string, updates: Partial<Doctor>): ActionResult => {
    const targetDoc = state.doctors.find((d) => d.id === id);
    const isSelfDoctorProfileUpdate = session?.role === 'doctor' && session.userId === id;
    if (!isSelfDoctorProfileUpdate) {
      const auth = guardAction('manage_doctors', { hospitalId: targetDoc?.hospitalId, branchId: targetDoc?.branchId });
      if (!auth.ok) return auth.result;
    }
    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) => (d.id === id ? { ...d, ...updates } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Doctor record updated"));
    return { ok: true, message: 'Doctor updated.' };
  };

  const toggleDoctorActive = (id: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === id);
    if (!doc) return { ok: false, message: 'Doctor not found.' };
    const auth = guardAction('manage_doctors', { hospitalId: doc.hospitalId, branchId: doc.branchId });
    if (!auth.ok) return auth.result;
    const nextActive = !doc.active;
    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) =>
        d.id === id
          ? { ...d, active: nextActive, availability: nextActive ? 'available' : 'off-duty' }
          : d
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`${doc.name} is now ${nextActive ? 'active' : 'inactive'}`, 'info');
    return { ok: true, message: 'Status updated.' };
  };

  const setDoctorAvailability = (id: string, availability: DoctorAvailability): ActionResult => {
    const isSelfDoctor = session?.role === 'doctor' && session.userId === id;
    if (!isSelfDoctor) {
      const auth = guardAction('manage_doctors');
      if (!auth.ok) return auth.result;
    }
    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) => (d.id === id ? { ...d, availability } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Availability set to ${availability.replace('-', ' ')}`, 'info');
    return { ok: true, message: 'Availability updated.' };
  };

  const removeDoctor = (id: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === id);
    if (!doc) return { ok: false, message: 'Doctor not found.' };
    const auth = guardAction('manage_doctors', { hospitalId: doc.hospitalId, branchId: doc.branchId });
    if (!auth.ok) return auth.result;
    const activeEntries = state.queueEntries.filter(
      (q) => q.doctorId === id && (q.status === 'waiting' || q.status === 'in-consultation')
    );
    if (activeEntries.length > 0) {
      const msg = `Cannot remove ${doc.name}: ${activeEntries.length} active queue entry/consultation exists. Resolve those records first.`;
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }
    setState((prev) => {
      const remaining = prev.doctors.filter((d) => d.id !== id);
      const nextMeta = { ...prev.queueMeta };
      delete nextMeta[id];
      return {
        ...prev,
        doctors: remaining,
        queueMeta: nextMeta,
        selectedDoctorId:
          prev.selectedDoctorId === id ? remaining[0]?.id ?? '' : prev.selectedDoctorId,
        lastUpdated: new Date().toISOString(),
      };
    });
    notifyToast(`Removed ${doc.name}`, 'warning');
    return { ok: true, message: 'Doctor removed.' };
  };

  const inviteDoctor = (input: {
    name: string;
    email: string;
    phone: string;
    specialization: string;
    departmentId: string;
    branchId: string;
  }): ActionResult<DoctorInvitation> => {
    const auth = guardAction('manage_doctors', { hospitalId: activeHospital.id, branchId: input.branchId });
    if (!auth.ok) return auth.result;
    const token = `INV-VV-${Math.floor(1000 + Math.random() * 8999)}`;
    const inv: DoctorInvitation = {
      id: makeId('inv'),
      token,
      hospitalId: activeHospital.id,
      ...input,
      status: 'pending',
      createdAt: getTodayISO(),
    };
    setState((prev) => ({
      ...prev,
      doctorInvitations: [inv, ...prev.doctorInvitations],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Invitation ${token} generated for ${input.name}`);
    return { ok: true, message: `Invitation ${token} created.`, data: inv };
  };

  // --- STAFF ---
  const addStaff = (input: Omit<StaffMember, 'id'>): ActionResult<StaffMember> => {
    const auth = guardAction('manage_staff', { hospitalId: input.hospitalId, branchId: input.branchId });
    if (!auth.ok) return auth.result;
    const dbBlock = requireLiveDatabaseOrFail('add staff member');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const staff: StaffMember = {
      ...input,
      demoPassword:
        input.demoPassword?.trim() ||
        (input.staffRole === 'Receptionist' ? 'ReceptionDemo2026' : undefined),
      id: makeId('st'),
    };
    setState((prev) => ({
      ...prev,
      staff: [staff, ...prev.staff],
      lastUpdated: new Date().toISOString(),
    }));
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        createStaffApi(input.hospitalId, {
          branchId: input.branchId,
          fullName: input.name,
          email: input.email,
          phone: input.phone,
          staffRole: input.staffRole,
        }),
        ['staff'],
        rollback,
        'add staff member'
      );
    }
    notifyToast(`Added staff member ${staff.name}`);
    return { ok: true, message: 'Staff added.', data: staff };
  };

  const toggleStaffActive = (id: string): ActionResult => {
    const auth = guardAction('manage_staff');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      staff: prev.staff.map((s) => (s.id === id ? { ...s, active: !s.active } : s)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Staff status updated"), 'info');
    return { ok: true, message: 'Staff toggled.' };
  };

  // --- DEPARTMENTS ---
  const addDepartment = (deptInput: Omit<Department, 'id'>): ActionResult<Department> => {
    const auth = guardAction('manage_departments', { hospitalId: deptInput.hospitalId });
    if (!auth.ok) return auth.result;
    const dbBlock = requireLiveDatabaseOrFail('create department');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const newDept: Department = { ...deptInput, id: makeId('dept') };
    setState((prev) => ({
      ...prev,
      departments: [...prev.departments, newDept],
      lastUpdated: new Date().toISOString(),
    }));
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        createDepartmentApi(deptInput.hospitalId, {
          branchId: deptInput.branchId,
          name: deptInput.name,
          floor: deptInput.floor,
          wing: deptInput.wing,
          description: deptInput.description,
        }),
        ['departments'],
        rollback,
        'create department'
      );
    }
    notifyToast(`Added department ${newDept.name}`);
    return { ok: true, message: 'Department created.', data: newDept };
  };

  const updateDepartment = (id: string, updates: Partial<Department>): ActionResult => {
    const auth = guardAction('manage_departments');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      departments: prev.departments.map((d) => (d.id === id ? { ...d, ...updates } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Department updated"));
    return { ok: true, message: 'Department updated.' };
  };

  const removeDepartment = (id: string): ActionResult => {
    const auth = guardAction('manage_departments');
    if (!auth.ok) return auth.result;
    const assigned = state.doctors.filter((d) => d.departmentId === id);
    if (assigned.length > 0) {
      const msg = `Cannot remove department: ${assigned.length} doctor(s) assigned.`;
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }
    setState((prev) => ({
      ...prev,
      departments: prev.departments.filter((d) => d.id !== id),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Department removed"), 'warning');
    return { ok: true, message: 'Removed.' };
  };

  const assignDoctorToDepartment = (doctorId: string, departmentId: string): ActionResult => {
    const auth = guardAction('manage_doctors');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) => (d.id === doctorId ? { ...d, departmentId } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Doctor assigned to department"));
    return { ok: true, message: 'Assigned.' };
  };

  // --- PATIENTS ---
  const addPatient = (
    input: Omit<
      Patient,
      'id' | 'mrn' | 'createdAt' | 'consentDataSharing' | 'consentNotifications' | 'caregivers'
    >
  ): ActionResult<Patient> => {
    const auth = guardAction('register_patient');
    if (!auth.ok) return auth.result;
    const newPatient = createPatientRecordInternal(input);
    notifyToast(`Registered ${newPatient.name} (${newPatient.mrn})`);
    return { ok: true, message: 'Patient registered.', data: newPatient };
  };

  const updatePatient = (id: string, updates: Partial<Patient>): ActionResult => {
    const auth = guardAction('update_patient_demographics', { patientId: id });
    if (!auth.ok) return auth.result;
    const dbBlock = requireLiveDatabaseOrFail('update patient profile');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    setState((prev) => ({
      ...prev,
      patients: prev.patients.map((p) => (p.id === id ? { ...p, ...updates } : p)),
      lastUpdated: new Date().toISOString(),
    }));
    if (!isDemoSessionActive() && (updates.name || updates.phone)) {
      syncLiveMutation(
        updateAuthenticatedProfileApi({ fullName: updates.name, phone: updates.phone }),
        ['patients'],
        rollback,
        'update patient profile'
      );
    }
    notifyToast(t("Patient profile updated"));
    return { ok: true, message: 'Updated.' };
  };

  const addCaregiver = (
    patientId: string,
    caregiver: Omit<CaregiverAccess, 'id' | 'authorizedAt'>
  ): ActionResult => {
    const newCg: CaregiverAccess = {
      ...caregiver,
      id: makeId('cg'),
      authorizedAt: getTodayISO(),
    };
    setState((prev) => ({
      ...prev,
      patients: prev.patients.map((p) =>
        p.id === patientId ? { ...p, caregivers: [...p.caregivers, newCg] } : p
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Authorized caregiver ${newCg.name}`);
    return { ok: true, message: 'Caregiver added.' };
  };

  const removeCaregiver = (patientId: string, caregiverId: string): ActionResult => {
    setState((prev) => ({
      ...prev,
      patients: prev.patients.map((p) =>
        p.id === patientId
          ? { ...p, caregivers: p.caregivers.filter((c) => c.id !== caregiverId) }
          : p
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Caregiver access revoked"), 'info');
    return { ok: true, message: 'Removed.' };
  };

  // --- APPOINTMENTS (CREATES LINKED VISIT RECORD) ---
  const bookAppointment = (input: {
    hospitalId?: string;
    branchId?: string;
    departmentId: string;
    doctorId: string;
    patientId: string;
    date: string;
    timeSlot: string;
    reason: string;
  }): ActionResult<{ appointment: Appointment; visit: VisitRecord }> => {
    const doctor = state.doctors.find((d) => d.id === input.doctorId);
    const patient = state.patients.find((p) => p.id === input.patientId);
    const dept = state.departments.find((d) => d.id === input.departmentId);
    if (!doctor || !patient) return { ok: false, message: 'Select a valid doctor and patient.' };
    if (!doctor.active) return { ok: false, message: `${doctor.name} is inactive.` };

    const targetHospitalId = input.hospitalId ?? doctor.hospitalId;
    const targetBranchId = input.branchId ?? doctor.branchId;
    const auth = guardAction('book_appointment', {
      hospitalId: targetHospitalId,
      branchId: targetBranchId,
      doctorId: doctor.id,
      patientId: patient.id,
    });
    if (!auth.ok) return auth.result;
    const dbBlock = requireLiveDatabaseOrFail('book appointment');
    if (dbBlock) return dbBlock;

    const doctorConflict = state.appointments.some(
      (a) =>
        a.doctorId === input.doctorId &&
        a.date === input.date &&
        a.timeSlot === input.timeSlot &&
        a.status !== 'cancelled'
    );
    if (doctorConflict) {
      const msg = `${doctor.name} already has a booking on ${input.date} at ${input.timeSlot}.`;
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }

    const patientConflict = state.appointments.some(
      (a) =>
        a.patientId === input.patientId &&
        a.date === input.date &&
        a.timeSlot === input.timeSlot &&
        a.status !== 'cancelled'
    );
    if (patientConflict) {
      const msg = `${patient.name} already has an appointment on ${input.date} at ${input.timeSlot}.`;
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }

    const rollback = stateRef.current;
    const nowISO = new Date().toISOString();
    const visitNum = 1016 + state.visits.length;
    const visitId = makeId('vis');
    const visitCode = `VIS-${visitNum}`;
    const apptId = makeId('apt');
    const bookingCode = `MF-${2401 + state.appointments.length}`;

    const newAppt: Appointment = {
      id: apptId,
      bookingCode,
      hospitalId: targetHospitalId,
      branchId: targetBranchId,
      departmentId: input.departmentId,
      doctorId: input.doctorId,
      patientId: input.patientId,
      date: input.date,
      timeSlot: input.timeSlot,
      reason: input.reason.trim() || 'Outpatient consultation',
      status: 'confirmed',
      createdAt: nowISO,
      visitId,
    };

    const newVisit: VisitRecord = {
      id: visitId,
      visitCode,
      hospitalId: newAppt.hospitalId,
      branchId: newAppt.branchId,
      departmentId: newAppt.departmentId,
      doctorId: newAppt.doctorId,
      patientId: newAppt.patientId,
      visitType: 'appointment',
      appointmentId: apptId,
      visitStatus: 'SCHEDULED',
      consultationStatus: 'BOOKED',
      reason: newAppt.reason,
      createdAt: nowISO,
    };

    const notif = createNotification({
      category: 'appointment',
      type: 'appointment-confirmation',
      title: `Appointment Confirmed — ${bookingCode}`,
      message: `${patient.name} booked ${doctor.name} (${dept?.name ?? 'OPD'}) on ${input.date} at ${input.timeSlot}. Please check in at the reception desk upon arrival to enter the live queue.`,
      recipientRole: 'patient',
      patientId: patient.id,
      doctorId: doctor.id,
      visitId,
      dedupeKey: `${apptId}-confirm`,
      channel: 'Email (Simulated)',
    });

    setState((prev) => ({
      ...prev,
      appointments: [newAppt, ...prev.appointments],
      visits: [newVisit, ...prev.visits],
      notifications: appendUniqueNotifications(prev.notifications, [notif]),
      lastUpdated: nowISO,
    }));

    if (isLiveDemoSessionRef.current) {
      const demoSlot = toDemoSlotLabel(input.timeSlot);
      const demoDoc = demoServerStateRef.current?.doctors.find((d) => d.id === input.doctorId);
      const canSyncDemoSlot = !demoDoc || demoDoc.workingSlots.includes(demoSlot);
      if (canSyncDemoSlot) {
        syncDemoMutation(
          demoBookAppointmentApi({
            doctorId: input.doctorId,
            patientId: input.patientId,
            date: input.date,
            timeSlot: demoSlot,
            reason: newAppt.reason,
          }),
          rollback,
          'book appointment'
        );
      }
    } else if (!IS_DEMO_MODE) {
      syncLiveMutation(
        createAppointmentApi(targetHospitalId, targetBranchId, {
          departmentId: input.departmentId,
          doctorId: input.doctorId,
          patientId: input.patientId,
          appointmentDate: input.date,
          timeSlot: input.timeSlot,
          reason: newAppt.reason,
        }),
        ['appointments', 'visits', 'notifications'],
        rollback,
        'book appointment'
      );
    }

    notifyToast(`Booked ${bookingCode} · Check in at reception on arrival`);
    return { ok: true, message: 'Appointment confirmed.', data: { appointment: newAppt, visit: newVisit } };
  };

  const rescheduleAppointment = (
    appointmentId: string,
    newDate: string,
    newTimeSlot: string,
    newDoctorId?: string
  ): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('reschedule appointment');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const appt = current.appointments.find((a) => a.id === appointmentId);
    const res = commitQueueEngineResult(
      engineReassignAppointmentDoctorQueue(current, session, {
        appointmentId,
        newDate,
        newTimeSlot,
        newDoctorId,
      }),
      { doctorId: newDoctorId ?? appt?.doctorId, errorTone: 'error' }
    );
    if (res.ok && !isDemoSessionActive() && appt) {
      syncLiveMutation(
        updateAppointmentApi(appt.hospitalId, appt.branchId, appointmentId, {
          appointmentDate: newDate,
          timeSlot: newTimeSlot,
        }),
        ['appointments', 'queue_entries', 'queue_sessions'],
        current,
        'reschedule appointment'
      );
    }
    if (IS_DEMO_MODE && res.ok && res.data?.affectedDoctorIds && res.data.affectedDoctorIds.length > 1) {
      for (const affectedDocId of res.data.affectedDoctorIds) {
        const meta = res.nextState.queueMeta[affectedDocId];
        realtimeAdapter.publishSync({
          doctorId: affectedDocId,
          hospitalId: meta?.hospitalId ?? res.nextState.activeHospitalId,
          sessionId: meta?.sessionId,
          revision: meta?.revision,
        });
      }
    }
    return { ok: res.ok, message: res.message };
  };

  const cancelAppointment = (appointmentId: string): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('cancel appointment');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const appt = current.appointments.find((a) => a.id === appointmentId);
    const res = commitQueueEngineResult(
      engineCancelAppointmentQueueEntry(current, session, appointmentId),
      { doctorId: appt?.doctorId, successTone: 'warning', errorTone: 'error' }
    );
    if (res.ok && appt) {
      if (isLiveDemoSessionRef.current) {
        syncDemoMutation(demoCancelAppointmentApi(appointmentId), current, 'cancel appointment');
      } else if (!IS_DEMO_MODE) {
        syncLiveMutation(
          updateAppointmentApi(appt.hospitalId, appt.branchId, appointmentId, {
            status: 'cancelled',
          }),
          ['appointments', 'queue_entries', 'queue_sessions', 'notifications'],
          current,
          'cancel appointment'
        );
      }
    }
    return { ok: res.ok, message: res.message };
  };

  // --- ATOMIC QUEUE ENGINE EXECUTOR + CROSS-TAB REALTIME BROADCAST (DEMO ONLY) ---
  const commitQueueEngineResult = <T,>(
    res: QueueEngineResult<T>,
    opts: { doctorId?: string; successTone?: ToastMessage['tone']; errorTone?: ToastMessage['tone'] } = {}
  ): QueueEngineResult<T> => {
    if (!res.ok) {
      notifyToast(res.message, opts.errorTone ?? 'warning');
      return res;
    }
    stateRef.current = res.nextState;
    setState(res.nextState);
    if (IS_DEMO_MODE) {
      const meta = opts.doctorId ? res.nextState.queueMeta[opts.doctorId] : undefined;
      realtimeAdapter.publishSync({
        doctorId: opts.doctorId,
        hospitalId: meta?.hospitalId ?? res.nextState.activeHospitalId,
        sessionId: meta?.sessionId,
        revision: meta?.revision,
      });
    }
    notifyToast(res.message, opts.successTone ?? 'success');
    return res;
  };

  // --- MANUAL RECEPTIONIST CHECK-IN (ACTIVATES LIVE DOCTOR QUEUE ENTRY) ---
  const checkInAppointment = (
    appointmentId: string,
    staffName?: string
  ): ActionResult<QueueEntry> => {
    const dbBlock = requireLiveDatabaseOrFail('check in appointment');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const appt = current.appointments.find((a) => a.id === appointmentId);
    const res = commitQueueEngineResult(
      engineCheckInAppointment(
        current,
        session,
        appointmentId,
        staffName ?? session?.name ?? 'Reception Desk'
      ),
      { doctorId: appt?.doctorId, errorTone: 'error' }
    );
    if (res.ok && appt) {
      if (isLiveDemoSessionRef.current) {
        syncDemoMutation(demoCheckInAppointmentApi(appointmentId), current, 'check in appointment');
      } else if (!IS_DEMO_MODE) {
        const sessionId = current.queueMeta[appt.doctorId]?.sessionId || res.data?.queueEntry?.sessionId;
        if (sessionId) {
          syncLiveMutation(
            queueEnqueueApi(appt.hospitalId, appt.branchId, sessionId, {
              patientId: appt.patientId,
              entryType: 'appointment',
              appointmentId: appt.id,
              visitId: appt.visitId,
              reason: appt.reason,
            }),
            ['queue_entries', 'queue_sessions', 'appointments', 'notifications'],
            current,
            'check in appointment'
          );
        }
      }
    }
    return { ok: res.ok, message: res.message, data: res.data?.queueEntry };
  };

  const sendAppointmentUpdateNotification = (
    appointmentId: string,
    message: string
  ): ActionResult => {
    const cleanMsg = message.trim();
    if (!cleanMsg) {
      return { ok: false, message: 'Enter an appointment update message before sending.' };
    }
    const appt = stateRef.current.appointments.find((a) => a.id === appointmentId);
    if (!appt) return { ok: false, message: 'Appointment not found.' };
    const auth = guardAction('send_appointment_update', {
      hospitalId: appt.hospitalId,
      branchId: appt.branchId,
      doctorId: appt.doctorId,
      patientId: appt.patientId,
    });
    if (!auth.ok) return auth.result;

    const pat = stateRef.current.patients.find((p) => p.id === appt.patientId);
    const doc = stateRef.current.doctors.find((d) => d.id === appt.doctorId);
    const hosp = stateRef.current.hospitals.find((h) => h.id === appt.hospitalId);
    const branch = hosp?.branches.find((b) => b.id === appt.branchId);
    const nowISO = new Date().toISOString();

    const notif = createNotification({
      category: 'appointment',
      type: 'appointment-confirmation',
      title: `Appointment Update — ${appt.bookingCode}`,
      message: `${session?.name ?? 'Front Desk'}: ${cleanMsg}`,
      recipientRole: 'patient',
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      doctorName: doc?.name,
      hospitalId: appt.hospitalId,
      hospitalName: hosp?.name,
      branchId: appt.branchId,
      branchName: branch?.name,
      appointmentId: appt.id,
      visitId: appt.visitId,
      channel: 'SMS (Simulated)',
    });

    setState((prev) => ({
      ...prev,
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Sent appointment update to ${pat?.name ?? 'patient'}`);
    return { ok: true, message: 'Appointment update sent.' };
  };

  // --- RECEPTIONIST-MANAGED WALK-IN REGISTRATION ---
  const registerWalkIn = (input: {
    patientId: string;
    doctorId: string;
    reason: string;
    priority?: 'normal' | 'emergency';
  }): ActionResult<{ queueEntry: QueueEntry; visit: VisitRecord }> => {
    const dbBlock = requireLiveDatabaseOrFail('register walk-in');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doctor = current.doctors.find((d) => d.id === input.doctorId);
    if (!doctor) {
      notifyToast(t("Select a valid doctor."), 'error');
      return { ok: false, message: 'Select a valid doctor.' };
    }
    const res = commitQueueEngineResult(
      engineRegisterWalkIn(current, session, {
        hospitalId: doctor.hospitalId,
        branchId: doctor.branchId,
        departmentId: doctor.departmentId,
        doctorId: doctor.id,
        patientId: input.patientId,
        reason: input.reason,
        priority: input.priority ?? 'normal',
        staffName: session?.name ?? 'Walk-in Registration Desk',
      }),
      { doctorId: doctor.id, errorTone: 'warning' }
    );
    if (res.ok && !isDemoSessionActive()) {
      const sessionId = current.queueMeta[doctor.id]?.sessionId || res.data?.queueEntry?.sessionId;
      if (sessionId) {
        syncLiveMutation(
          queueEnqueueApi(doctor.hospitalId, doctor.branchId, sessionId, {
            patientId: input.patientId,
            entryType: 'walk-in',
            priority: input.priority ?? 'normal',
            reason: input.reason,
          }),
          ['queue_entries', 'queue_sessions', 'visits', 'notifications'],
          current,
          'register walk-in'
        );
      }
    }
    return { ok: res.ok, message: res.message, data: res.data };
  };

  // --- LIVE QUEUE CONTROLS (EXPLICIT CALL -> START -> COMPLETE) ---
  const callNextPatient = (doctorId: string, entryId?: string): ActionResult<QueueEntry> => {
    const dbBlock = requireLiveDatabaseOrFail('call next patient');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineCallNextPatient(current, session, doctorId, { entryId }),
      { doctorId, successTone: 'info', errorTone: 'warning' }
    );
    if (res.ok) {
      if (isLiveDemoSessionRef.current) {
        syncDemoMutation(demoCallNextApi(doctorId), current, 'call next patient');
      } else if (!IS_DEMO_MODE && doc && meta?.sessionId) {
        syncLiveMutation(
          queueCallNextApi(doc.hospitalId, doc.branchId, meta.sessionId, entryId),
          ['queue_entries', 'queue_sessions', 'notifications'],
          current,
          'call next patient'
        );
      }
    }
    return { ok: res.ok, message: res.message, data: res.data?.calledEntry };
  };

  const startConsultation = (doctorId: string, entryId?: string): ActionResult<QueueEntry> => {
    const dbBlock = requireLiveDatabaseOrFail('start consultation');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineStartConsultation(current, session, doctorId, { entryId }),
      { doctorId, successTone: 'success', errorTone: 'warning' }
    );
    if (res.ok && !isDemoSessionActive() && doc && meta?.sessionId) {
      syncLiveMutation(
        queueTransitionApi(doc.hospitalId, doc.branchId, meta.sessionId, 'start', entryId),
        ['queue_entries', 'queue_sessions'],
        current,
        'start consultation'
      );
    }
    return { ok: res.ok, message: res.message, data: res.data?.activeEntry };
  };

  const completeConsultation = (doctorId: string): ActionResult<QueueEntry> => {
    const dbBlock = requireLiveDatabaseOrFail('complete consultation');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineCompleteConsultation(current, session, doctorId),
      { doctorId, successTone: 'success', errorTone: 'info' }
    );
    if (res.ok) {
      if (isLiveDemoSessionRef.current && res.data?.completedEntry?.id) {
        syncDemoMutation(
          demoCompleteQueueApi(res.data.completedEntry.id),
          current,
          'complete consultation'
        );
      } else if (!IS_DEMO_MODE && doc && meta?.sessionId) {
        syncLiveMutation(
          queueTransitionApi(doc.hospitalId, doc.branchId, meta.sessionId, 'complete', res.data?.completedEntry?.id),
          ['queue_entries', 'queue_sessions', 'notifications'],
          current,
          'complete consultation'
        );
      }
    }
    return { ok: res.ok, message: res.message, data: res.data?.completedEntry };
  };

  const skipPatient = (doctorId: string, entryId: string): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('skip patient');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineSkipPatient(current, session, doctorId, entryId),
      { doctorId, successTone: 'warning', errorTone: 'error' }
    );
    if (res.ok && !isDemoSessionActive() && doc && meta?.sessionId) {
      syncLiveMutation(
        queueTransitionApi(doc.hospitalId, doc.branchId, meta.sessionId, 'skip', entryId),
        ['queue_entries', 'queue_sessions'],
        current,
        'skip patient'
      );
    }
    return { ok: res.ok, message: res.message };
  };

  const markPatientAbsent = (doctorId: string, entryId: string): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('mark patient no-show');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineMarkNoShow(current, session, doctorId, entryId),
      { doctorId, successTone: 'warning', errorTone: 'error' }
    );
    if (res.ok && !isDemoSessionActive() && doc && meta?.sessionId) {
      syncLiveMutation(
        queueTransitionApi(doc.hospitalId, doc.branchId, meta.sessionId, 'no-show', entryId),
        ['queue_entries', 'queue_sessions'],
        current,
        'mark no-show'
      );
    }
    return { ok: res.ok, message: res.message };
  };

  const pauseQueue = (doctorId: string, reason = 'Temporary clinical pause'): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('pause queue');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      enginePauseQueue(current, session, doctorId, reason),
      { doctorId, successTone: 'warning', errorTone: 'error' }
    );
    if (res.ok && !isDemoSessionActive() && doc && meta?.sessionId) {
      syncLiveMutation(
        queuePauseStateApi(doc.hospitalId, doc.branchId, meta.sessionId, { isPaused: true }),
        ['queue_sessions', 'notifications'],
        current,
        'pause queue'
      );
    }
    return { ok: res.ok, message: res.message };
  };

  const resumeQueue = (doctorId: string): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('resume queue');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineResumeQueue(current, session, doctorId),
      { doctorId, successTone: 'success', errorTone: 'error' }
    );
    if (res.ok && !isDemoSessionActive() && doc && meta?.sessionId) {
      syncLiveMutation(
        queuePauseStateApi(doc.hospitalId, doc.branchId, meta.sessionId, { isPaused: false }),
        ['queue_sessions', 'notifications'],
        current,
        'resume queue'
      );
    }
    return { ok: res.ok, message: res.message };
  };

  const reportDoctorDelay = (
    doctorId: string,
    delayMinutes: number,
    reason: string
  ): ActionResult => {
    const dbBlock = requireLiveDatabaseOrFail('report doctor delay');
    if (dbBlock) return dbBlock;
    const current = stateRef.current;
    const doc = current.doctors.find((d) => d.id === doctorId);
    const meta = current.queueMeta[doctorId];
    const res = commitQueueEngineResult(
      engineReportDelay(current, session, doctorId, delayMinutes, reason),
      {
        doctorId,
        successTone: delayMinutes > 0 ? 'warning' : 'success',
        errorTone: 'error',
      }
    );
    if (res.ok && !isDemoSessionActive() && doc && meta?.sessionId) {
      syncLiveMutation(
        queuePauseStateApi(doc.hospitalId, doc.branchId, meta.sessionId, { delayMinutes }),
        ['queue_sessions', 'notifications'],
        current,
        'update doctor delay'
      );
    }
    return { ok: res.ok, message: res.message };
  };

  const updateQueuePolicy = (updates: Partial<QueuePolicy>): ActionResult => {
    const auth = guardAction('manage_queue_policy');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      queuePolicy: { ...prev.queuePolicy, ...updates },
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Queue policy configuration saved"));
    return { ok: true, message: 'Policy updated.' };
  };

  // --- BED & ROOM MANAGEMENT ---
  const addBed = (bedInput: Omit<BedRecord, 'id' | 'lastUpdated'>): ActionResult<BedRecord> => {
    const auth = guardAction('manage_beds');
    if (!auth.ok) return auth.result;
    const newBed: BedRecord = { ...bedInput, id: makeId('bed'), lastUpdated: new Date().toISOString() };
    setState((prev) => ({ ...prev, beds: [...prev.beds, newBed], lastUpdated: new Date().toISOString() }));
    notifyToast(`Added bed ${newBed.code}`);
    return { ok: true, message: 'Bed added.', data: newBed };
  };

  const updateBedStatus = (bedId: string, status: BedStatus): ActionResult => {
    const auth = guardAction('manage_beds');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      beds: prev.beds.map((b) =>
        b.id === bedId
          ? {
              ...b,
              status,
              patientId: status === 'AVAILABLE' || status === 'CLEANING' || status === 'MAINTENANCE' ? undefined : b.patientId,
              admissionId: status === 'AVAILABLE' || status === 'CLEANING' || status === 'MAINTENANCE' ? undefined : b.admissionId,
              lastUpdated: new Date().toISOString(),
            }
          : b
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Bed status updated to ${status}`);
    return { ok: true, message: 'Bed status updated.' };
  };

  // --- ADMISSIONS & DISCHARGE ---
  const createAdmissionRequest = (input: {
    patientId: string;
    departmentId: string;
    attendingDoctorId: string;
    reason: string;
    expectedDischargeDate: string;
    estimatedDepositDemo: number;
  }): ActionResult<AdmissionRecord> => {
    const auth = guardAction('manage_admissions');
    if (!auth.ok) return auth.result;
    const pat = state.patients.find((p) => p.id === input.patientId);
    const adm: AdmissionRecord = {
      id: makeId('adm'),
      admissionCode: `ADM-${501 + state.admissions.length}`,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      ...input,
      status: 'REQUESTED',
      admittedAt: getTodayISO(),
      depositStatus: 'PENDING',
      checklist: {
        idVerified: true,
        consentSigned: false,
        insuranceChecked: false,
        billingCleared: false,
        dischargeSummaryReady: false,
      },
    };
    const notif = createNotification({
      category: 'admission',
      type: 'admission-update',
      title: `Admission Request Created — ${adm.admissionCode}`,
      message: `Simulated Alert: Admission request initiated for ${pat?.name ?? 'Patient'}. Bed assignment pending.`,
      recipientRole: 'patient',
      patientId: input.patientId,
      doctorId: input.attendingDoctorId,
      channel: 'App Push (Simulated)',
    });
    setState((prev) => ({
      ...prev,
      admissions: [adm, ...prev.admissions],
      notifications: [notif, ...prev.notifications],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Admission request ${adm.admissionCode} created`);
    return { ok: true, message: 'Created.', data: adm };
  };

  const assignBedAndAdmit = (admissionId: string, bedId: string): ActionResult => {
    const adm = state.admissions.find((a) => a.id === admissionId);
    const bed = state.beds.find((b) => b.id === bedId);
    if (!adm || !bed) return { ok: false, message: 'Admission or bed not found.' };
    const pat = state.patients.find((p) => p.id === adm.patientId);
    const nowISO = new Date().toISOString();

    const notif = createNotification({
      category: 'admission',
      type: 'admission-update',
      title: `Room Assigned — ${bed.roomNumber} (${adm.admissionCode})`,
      message: `Simulated Alert: ${pat?.name} admitted to ${bed.roomNumber} (${bed.floor}, ${bed.wing}). Use Waitless Turn Navigate for room directions.`,
      recipientRole: 'patient',
      patientId: adm.patientId,
      channel: 'SMS (Simulated)',
    });

    setState((prev) => ({
      ...prev,
      admissions: prev.admissions.map((a) =>
        a.id === admissionId
          ? { ...a, bedId: bed.id, roomNumber: bed.roomNumber, floor: bed.floor, status: 'ADMITTED' }
          : a
      ),
      beds: prev.beds.map((b) =>
        b.id === bedId
          ? { ...b, status: 'OCCUPIED', patientId: adm.patientId, admissionId: adm.id, lastUpdated: nowISO }
          : b
      ),
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Admitted ${pat?.name} to ${bed.roomNumber}`);
    return { ok: true, message: 'Admitted.' };
  };

  const updateAdmissionChecklist = (
    admissionId: string,
    key: keyof AdmissionRecord['checklist'],
    value: boolean
  ): ActionResult => {
    setState((prev) => ({
      ...prev,
      admissions: prev.admissions.map((a) =>
        a.id === admissionId ? { ...a, checklist: { ...a.checklist, [key]: value } } : a
      ),
      lastUpdated: new Date().toISOString(),
    }));
    return { ok: true, message: 'Checklist updated.' };
  };

  const updateAdmissionDeposit = (
    admissionId: string,
    status: AdmissionRecord['depositStatus']
  ): ActionResult => {
    setState((prev) => ({
      ...prev,
      admissions: prev.admissions.map((a) =>
        a.id === admissionId ? { ...a, depositStatus: status } : a
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Deposit status set to ${status.replace('_', ' ')}`);
    return { ok: true, message: 'Deposit updated.' };
  };

  const advanceAdmissionStatus = (
    admissionId: string,
    nextStatus: AdmissionRecord['status'],
    dischargeSummaryText?: string,
    followUpDate?: string
  ): ActionResult => {
    const adm = state.admissions.find((a) => a.id === admissionId);
    if (!adm) return { ok: false, message: 'Admission not found.' };
    const pat = state.patients.find((p) => p.id === adm.patientId);
    const nowISO = new Date().toISOString();

    const notif = createNotification({
      category: nextStatus === 'DISCHARGED' || nextStatus === 'DISCHARGE_IN_PROGRESS' ? 'discharge' : 'admission',
      type: nextStatus === 'DISCHARGED' || nextStatus === 'DISCHARGE_IN_PROGRESS' ? 'discharge-update' : 'admission-update',
      title: `Admission ${adm.admissionCode} — ${nextStatus.replace(/_/g, ' ')}`,
      message: `Simulated Alert: ${pat?.name}’s inpatient status updated to ${nextStatus.replace(/_/g, ' ')}.${followUpDate ? ` Follow-up scheduled for ${followUpDate}.` : ''}`,
      recipientRole: 'patient',
      patientId: adm.patientId,
      channel: 'App Push (Simulated)',
    });

    setState((prev) => ({
      ...prev,
      admissions: prev.admissions.map((a) =>
        a.id === admissionId
          ? {
              ...a,
              status: nextStatus,
              dischargedAt: nextStatus === 'DISCHARGED' ? getTodayISO() : a.dischargedAt,
              dischargeSummaryText: dischargeSummaryText ?? a.dischargeSummaryText,
              followUpDate: followUpDate ?? a.followUpDate,
              checklist:
                nextStatus === 'DISCHARGED'
                  ? { ...a.checklist, billingCleared: true, dischargeSummaryReady: true }
                  : a.checklist,
            }
          : a
      ),
      // Release bed to CLEANING when discharged
      beds:
        nextStatus === 'DISCHARGED' && adm.bedId
          ? prev.beds.map((b) =>
              b.id === adm.bedId
                ? { ...b, status: 'CLEANING', patientId: undefined, admissionId: undefined, lastUpdated: nowISO }
                : b
            )
          : prev.beds,
      documents:
        nextStatus === 'DISCHARGED'
          ? [
              {
                id: makeId('docfile'),
                patientId: adm.patientId,
                title: `Discharge Summary — ${adm.admissionCode} (DEMO)`,
                category: 'Discharge Summary',
                date: getTodayISO(),
                issuedBy: state.doctors.find((d) => d.id === adm.attendingDoctorId)?.name ?? 'Attending Physician',
                summary:
                  dischargeSummaryText ||
                  'Fictional demo discharge summary finalized and authorized for patient portal access.',
                authorizedForPatient: true,
              },
              ...prev.documents,
            ]
          : prev.documents,
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Admission ${adm.admissionCode} updated to ${nextStatus.replace(/_/g, ' ')}`);
    return { ok: true, message: 'Updated.' };
  };

  // --- SURGERY COORDINATION ---
  const scheduleSurgery = (input: Omit<SurgeryRecord, 'id' | 'caseCode'>): ActionResult<SurgeryRecord> => {
    const auth = guardAction('manage_surgery');
    if (!auth.ok) return auth.result;
    const rec: SurgeryRecord = {
      ...input,
      id: makeId('surg'),
      caseCode: `OT-${301 + state.surgeries.length}`,
    };
    setState((prev) => ({
      ...prev,
      surgeries: [rec, ...prev.surgeries],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Scheduled surgery ${rec.caseCode} in ${rec.theatreRoom}`);
    return { ok: true, message: 'Scheduled.', data: rec };
  };

  const updateSurgeryStatus = (surgeryId: string, status: SurgeryPrepStatus): ActionResult => {
    const auth = guardAction('manage_surgery');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      surgeries: prev.surgeries.map((s) => (s.id === surgeryId ? { ...s, prepStatus: status } : s)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Surgery status set to ${status.replace(/_/g, ' ')}`);
    return { ok: true, message: 'Updated.' };
  };

  const toggleSurgeryChecklist = (
    surgeryId: string,
    key: keyof SurgeryRecord['preOpChecklist']
  ): ActionResult => {
    setState((prev) => ({
      ...prev,
      surgeries: prev.surgeries.map((s) =>
        s.id === surgeryId
          ? { ...s, preOpChecklist: { ...s.preOpChecklist, [key]: !s.preOpChecklist[key] } }
          : s
      ),
      lastUpdated: new Date().toISOString(),
    }));
    return { ok: true, message: 'Checklist toggled.' };
  };

  const sendSurgeryFamilyUpdate = (surgeryId: string, message: string): ActionResult => {
    const surg = state.surgeries.find((s) => s.id === surgeryId);
    if (!surg) return { ok: false, message: 'Surgery record not found.' };
    const nowISO = new Date().toISOString();
    const notif = createNotification({
      category: 'admission',
      type: 'admission-update',
      title: `Approved Family Update — ${surg.caseCode}`,
      message: `Simulated Alert: ${message}`,
      recipientRole: 'patient',
      patientId: surg.patientId,
      channel: 'SMS (Simulated)',
    });
    setState((prev) => ({
      ...prev,
      surgeries: prev.surgeries.map((s) =>
        s.id === surgeryId ? { ...s, familyStatusMessage: message, familyNotifiedAt: nowISO } : s
      ),
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(t("Approved family status notification sent (Simulated)"));
    return { ok: true, message: 'Family notified.' };
  };

  // --- LABORATORY & PHARMACY ---
  const bookLabTest = (input: {
    patientId: string;
    testId: string;
    doctorId?: string;
    visitId?: string;
  }): ActionResult<LabOrder> => {
    const test = state.labCatalog.find((t) => t.id === input.testId);
    if (!test) return { ok: false, message: 'Test not found.' };
    const nowISO = new Date().toISOString();
    const order: LabOrder = {
      id: makeId('lo'),
      orderCode: `LAB-${701 + state.labOrders.length}`,
      patientId: input.patientId,
      doctorId: input.doctorId,
      visitId: input.visitId,
      branchId: activeBranch.id,
      testId: test.id,
      testName: test.name,
      category: test.category,
      priceDemo: test.priceDemo,
      status: 'BOOKED',
      orderedAt: nowISO,
      updatedAt: nowISO,
    };
    const notif = createNotification({
      category: 'laboratory',
      type: 'lab-report-ready',
      title: `Lab Test Booked — ${order.orderCode}`,
      message: `Simulated Alert: ${test.name} booked at Central Diagnostic Laboratory (Ground Floor).`,
      recipientRole: 'patient',
      patientId: input.patientId,
      channel: 'App Push (Simulated)',
    });
    setState((prev) => ({
      ...prev,
      labOrders: [order, ...prev.labOrders],
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Booked ${test.name} (${order.orderCode})`);
    return { ok: true, message: 'Lab test booked.', data: order };
  };

  const advanceLabOrderStatus = (
    orderId: string,
    status: LabOrderStatus,
    reportSummary?: string
  ): ActionResult => {
    const order = state.labOrders.find((o) => o.id === orderId);
    if (!order) return { ok: false, message: 'Lab order not found.' };
    const nowISO = new Date().toISOString();
    const notif =
      status === 'REPORT_READY'
        ? createNotification({
            category: 'laboratory',
            type: 'lab-report-ready',
            title: `Lab Report Ready — ${order.orderCode}`,
            message: `Simulated Alert: Your ${order.testName} report is now ready for review in Lab Reports & My Documents.`,
            recipientRole: 'patient',
            patientId: order.patientId,
            channel: 'WhatsApp (Simulated)',
          })
        : null;

    setState((prev) => ({
      ...prev,
      labOrders: prev.labOrders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status,
              updatedAt: nowISO,
              reportSummary:
                reportSummary ??
                (status === 'REPORT_READY'
                  ? 'Fictional demo lab report finalized and shared for authorized clinician review.'
                  : o.reportSummary),
            }
          : o
      ),
      documents:
        status === 'REPORT_READY'
          ? [
              {
                id: makeId('docfile'),
                patientId: order.patientId,
                title: `${order.testName} Report — ${order.orderCode} (DEMO)`,
                category: 'Lab Report',
                date: getTodayISO(),
                issuedBy: 'Verdant Central Laboratory',
                summary:
                  reportSummary ??
                  'Fictional laboratory report uploaded. Please consult your doctor for clinical interpretation.',
                authorizedForPatient: true,
              },
              ...prev.documents,
            ]
          : prev.documents,
      notifications: notif ? [notif, ...prev.notifications] : prev.notifications,
      lastUpdated: nowISO,
    }));
    notifyToast(`Lab order ${order.orderCode} → ${status.replace(/_/g, ' ')}`);
    return { ok: true, message: 'Lab order updated.' };
  };

  const createPharmacyOrder = (input: {
    patientId: string;
    prescriptionRef: string;
    items: Array<{ name: string; qty: number; priceDemo: number }>;
    visitId?: string;
  }): ActionResult<PharmacyOrder> => {
    const nowISO = new Date().toISOString();
    const totalDemo = input.items.reduce((sum, i) => sum + i.qty * i.priceDemo, 0);
    const order: PharmacyOrder = {
      id: makeId('ph'),
      orderCode: `PH-${401 + state.pharmacyOrders.length}`,
      patientId: input.patientId,
      visitId: input.visitId,
      branchId: activeBranch.id,
      prescriptionRef: input.prescriptionRef.trim() || `RX-DEMO-${Math.floor(100 + Math.random() * 899)}`,
      items: input.items,
      totalDemo,
      status: 'SUBMITTED',
      paymentStatus: 'PENDING',
      createdAt: nowISO,
      updatedAt: nowISO,
    };
    const notif = createNotification({
      category: 'pharmacy',
      type: 'pharmacy-order-update',
      title: `Pharmacy Order Submitted — ${order.orderCode}`,
      message: `Simulated Alert: Order ${order.orderCode} received by Ground Floor Central Pharmacy.`,
      recipientRole: 'patient',
      patientId: input.patientId,
      channel: 'SMS (Simulated)',
    });
    setState((prev) => ({
      ...prev,
      pharmacyOrders: [order, ...prev.pharmacyOrders],
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Pharmacy order ${order.orderCode} submitted`);
    return { ok: true, message: 'Order submitted.', data: order };
  };

  const advancePharmacyOrderStatus = (
    orderId: string,
    status: PharmacyOrderStatus
  ): ActionResult => {
    const order = state.pharmacyOrders.find((o) => o.id === orderId);
    if (!order) return { ok: false, message: 'Order not found.' };
    const nowISO = new Date().toISOString();
    const notif =
      status === 'READY_FOR_PICKUP' || status === 'COLLECTED'
        ? createNotification({
            category: 'pharmacy',
            type: 'pharmacy-order-update',
            title: `Pharmacy ${order.orderCode} — ${status.replace(/_/g, ' ')}`,
            message:
              status === 'READY_FOR_PICKUP'
                ? `Simulated Alert: Order ${order.orderCode} is packed and ready at Ground Floor Central Pharmacy.`
                : `Simulated Alert: Order ${order.orderCode} has been collected.`,
            recipientRole: 'patient',
            patientId: order.patientId,
            channel: 'SMS (Simulated)',
          })
        : null;

    setState((prev) => ({
      ...prev,
      pharmacyOrders: prev.pharmacyOrders.map((o) =>
        o.id === orderId ? { ...o, status, updatedAt: nowISO } : o
      ),
      notifications: notif ? [notif, ...prev.notifications] : prev.notifications,
      lastUpdated: nowISO,
    }));
    notifyToast(`Pharmacy ${order.orderCode} → ${status.replace(/_/g, ' ')}`);
    return { ok: true, message: 'Updated.' };
  };

  const markPharmacyOrderPaid = (orderId: string): ActionResult => {
    setState((prev) => ({
      ...prev,
      pharmacyOrders: prev.pharmacyOrders.map((o) =>
        o.id === orderId ? { ...o, paymentStatus: 'PAID', updatedAt: new Date().toISOString() } : o
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Pharmacy order marked PAID (Demo)"));
    return { ok: true, message: 'Paid.' };
  };

  // --- PACKAGES & SERVICES ---
  const addPackage = (pkgInput: Omit<HospitalPackage, 'id'>): ActionResult<HospitalPackage> => {
    const auth = guardAction('manage_packages');
    if (!auth.ok) return auth.result;
    const pkg: HospitalPackage = { ...pkgInput, id: makeId('pkg') };
    setState((prev) => ({
      ...prev,
      packages: [pkg, ...prev.packages],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Added package ${pkg.name}`);
    return { ok: true, message: 'Package added.', data: pkg };
  };

  const updatePackage = (id: string, updates: Partial<HospitalPackage>): ActionResult => {
    const auth = guardAction('manage_packages');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      packages: prev.packages.map((p) => (p.id === id ? { ...p, ...updates } : p)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Package updated"));
    return { ok: true, message: 'Updated.' };
  };

  const togglePackageActive = (id: string): ActionResult => {
    const auth = guardAction('manage_packages');
    if (!auth.ok) return auth.result;
    setState((prev) => ({
      ...prev,
      packages: prev.packages.map((p) => (p.id === id ? { ...p, active: !p.active } : p)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(t("Package availability updated"), 'info');
    return { ok: true, message: 'Toggled.' };
  };

  const submitPackageEnquiry = (input: {
    packageId: string;
    patientId: string;
    type: 'enquiry' | 'booking';
    preferredDate: string;
    notes: string;
  }): ActionResult<PackageEnquiry> => {
    const pkg = state.packages.find((p) => p.id === input.packageId);
    const pat = state.patients.find((p) => p.id === input.patientId);
    if (!pkg || !pat) return { ok: false, message: 'Package or patient not found.' };
    const nowISO = new Date().toISOString();
    const enquiry: PackageEnquiry = {
      id: makeId('enq'),
      packageId: pkg.id,
      packageName: pkg.name,
      patientId: pat.id,
      patientName: pat.name,
      type: input.type,
      preferredDate: input.preferredDate,
      notes: input.notes,
      status: input.type === 'booking' ? 'CONFIRMED' : 'RECEIVED',
      createdAt: nowISO,
    };
    const notif = createNotification({
      category: 'package',
      type: 'package-enquiry',
      title: `${input.type === 'booking' ? 'Package Booking' : 'Package Enquiry'} — ${pkg.name}`,
      message: `Simulated Alert: ${pat.name} submitted a ${input.type} for ${pkg.name} (${pkg.priceDisplayDemo}) targeting ${input.preferredDate}.`,
      recipientRole: 'patient',
      patientId: pat.id,
      channel: 'Email (Simulated)',
    });
    setState((prev) => ({
      ...prev,
      packageEnquiries: [enquiry, ...prev.packageEnquiries],
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`${input.type === 'booking' ? 'Booked' : 'Enquiry sent for'} ${pkg.name}`);
    return { ok: true, message: 'Submitted.', data: enquiry };
  };

  // --- NOTIFICATIONS & RESET ---
  const markNotificationRead = (id: string) => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    }));
    if (!isDemoSessionActive() && databaseReadyRef.current) {
      void markNotificationReadApi(id);
    }
  };

  const markAllNotificationsRead = (scope?: {
    patientId?: string;
    doctorId?: string;
    branchId?: string;
    category?: NotificationCategory;
    allowedCategories?: NotificationCategory[];
    recipientRole?: NotificationItem['recipientRole'];
  }) => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => {
        if (scope?.patientId) {
          const isOwnPatientNotif =
            n.patientId === scope.patientId &&
            (n.recipientRole === 'patient' || n.recipientRole === 'all');
          return isOwnPatientNotif ? { ...n, read: true } : n;
        }
        if (scope?.doctorId && n.doctorId !== scope.doctorId) return n;
        if (scope?.branchId && n.branchId && n.branchId !== scope.branchId) return n;
        if (scope?.category && n.category !== scope.category) return n;
        if (scope?.allowedCategories && !scope.allowedCategories.includes(n.category)) return n;
        if (
          scope?.recipientRole &&
          n.recipientRole !== scope.recipientRole &&
          n.recipientRole !== 'all'
        ) {
          return n;
        }
        return { ...n, read: true };
      }),
    }));
    notifyToast(t("Notifications marked read"), 'info');
  };

  const triggerDemoNotification = (type: NotificationType, doctorId?: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === (doctorId ?? state.selectedDoctorId)) ?? state.doctors[0];
    const pat = state.patients.find((p) => p.id === state.selectedPatientId) ?? state.patients[0];
    const hosp = state.hospitals.find((h) => h.id === doc?.hospitalId) ?? activeHospital;
    const br = hosp?.branches.find((b) => b.id === doc?.branchId) ?? activeBranch;
    const categoryMap: Record<NotificationType, NotificationCategory> = {
      'appointment-confirmation': 'appointment',
      'appointment-cancellation': 'appointment',
      'patient-checkin': 'checkin',
      'queue-position-updated': 'queue',
      'five-ahead': 'queue',
      'three-ahead': 'queue',
      'two-ahead': 'queue',
      'one-ahead': 'queue',
      'your-turn': 'queue',
      'wait-estimate-updated': 'queue',
      'queue-paused': 'queue',
      'queue-resumed': 'queue',
      'doctor-delay': 'delay',
      'consultation-started': 'consultation',
      'consultation-completed': 'consultation',
      'admission-update': 'admission',
      'discharge-update': 'discharge',
      'lab-report-ready': 'laboratory',
      'pharmacy-order-update': 'pharmacy',
      'package-enquiry': 'package',
      'hospital-announcement': 'announcement',
      'document-access-requested': 'medical-records',
      'document-access-approved': 'medical-records',
      'document-access-rejected': 'medical-records',
      'document-access-revoked': 'medical-records',
      'document-uploaded': 'medical-records',
    };
    const notif = createNotification({
      category: categoryMap[type],
      type,
      title: `Simulated ${type.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      message: `Simulated Alert: Demo notification generated for ${pat?.name ?? 'Patient'} (${doc?.name ?? 'Hospital Desk'}). No real SMS/WhatsApp message was sent.`,
      recipientRole: 'patient',
      patientId: pat?.id,
      doctorId: doc?.id,
      doctorName: doc?.name,
      hospitalId: hosp?.id,
      hospitalName: hosp?.name,
      branchId: br?.id,
      branchName: br?.name,
      channel: 'App Push (Simulated)',
    });
    setState((prev) => ({
      ...prev,
      notifications: [notif, ...prev.notifications],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Generated simulated notification (${type})`, 'info');
    return { ok: true, message: 'Generated.' };
  };

  const resetDemoData = () => {
    const auth = guardAction('reset_demo_data');
    if (!auth.ok) return;
    if (isLiveDemoSessionRef.current) {
      void resetServerDemoEnvironment();
      return;
    }
    if (!IS_DEMO_MODE) {
      void hydrateFromPostgres();
      notifyToast(t("Refreshed authoritative state from PostgreSQL"), 'info');
      return;
    }
    const fresh = createSeedData();
    stateRef.current = fresh;
    setState(fresh);
    try {
      realtimeAdapter.publishSync({ hospitalId: fresh.activeHospitalId });
    } catch {
      // ignore
    }
    notifyToast(t("All demo hospital data reset to initial seed"), 'info');
  };

  const populateDemoDataToSupabase = async (): Promise<
    ActionResult<PopulateDemoSupabaseReport>
  > => {
    if (!IS_DEMO_MODE) {
      const msg =
        'Supabase demo population is disabled when VITE_ENABLE_DEMO_MODE is not set to "true".';
      notifyToast(msg, 'warning');
      return { ok: false, message: msg };
    }
    const report = await populateDemoDataInSupabase();
    notifyToast(report.message, report.ok ? 'success' : 'warning');
    return {
      ok: report.ok,
      message: report.message,
      data: report,
    };
  };

  // --- HELPER: CURRENT SESSION ACTOR & ATOMIC COMMIT ---
  // Never fall back to 'admin' when session is null; unauthenticated actors are safely rejected by engines.
  const getCurrentActor = (roleOverride?: 'receptionist'): ActorContext => {
    if (session) {
      return {
        userId: session.userId,
        name: session.name,
        role: session.role === 'admin' && roleOverride ? roleOverride : session.role,
        hospitalId: session.hospitalId ?? activeHospital.id,
        branchId: session.branchId ?? activeBranch.id,
      };
    }
    return {
      userId: 'unauthenticated',
      name: 'Unauthenticated',
      role: 'patient',
    };
  };

  const getPharmacyActor = (): PharmacyActor => {
    if (session) {
      return {
        userId: session.userId,
        name: session.name,
        role: session.role,
        hospitalId: session.hospitalId ?? activeHospital.id,
        branchId: session.branchId ?? activeBranch.id,
      };
    }
    return {
      userId: 'unauthenticated',
      name: 'Unauthenticated',
      role: 'patient',
    };
  };

  const commitState = (next: MediFlowState) => {
    stateRef.current = next;
    setState(next);
    if (IS_DEMO_MODE) {
      try {
        realtimeAdapter.publishSync({ hospitalId: next.activeHospitalId });
      } catch {
        // ignore
      }
    }
  };

  // --- MODULE 1: MEDICAL RECORDS & PATIENT-CONTROLLED DOCUMENT ACCESS ---
  const uploadMedicalDocument: MediFlowContextValue['uploadMedicalDocument'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('upload private medical document');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const targetHospitalId = input.hospitalId ?? activeHospital.id;
    const targetBranchId = input.branchId ?? activeBranch.id;
    const res = engineUploadPatientDocument(rollback, {
      actor: getCurrentActor(input.uploaderRoleOverride),
      patientId: input.patientId,
      hospitalId: targetHospitalId,
      branchId: targetBranchId,
      category: input.category,
      title: input.title,
      documentDate: input.documentDate,
      summary: input.summary,
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSizeBytes: input.fileSizeBytes,
      previewDataUrl: input.previewDataUrl,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        uploadPrivateMedicalDocApi({
          hospitalId: targetHospitalId,
          branchId: targetBranchId,
          patientId: input.patientId,
          category: input.category,
          title: input.title,
          summary: input.summary,
          fileName: input.fileName,
          mimeType: input.mimeType,
          base64Data: input.previewDataUrl || '',
        }),
        ['patient_medical_documents'],
        rollback,
        'upload medical document'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const requestDocumentAccess: MediFlowContextValue['requestDocumentAccess'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('request medical document access');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const actor = getCurrentActor();
    const res = engineRequestDocumentAccess(rollback, {
      actor,
      ...input,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        requestMedicalDocAccessApi({
          hospitalId: res.data.hospitalId,
          branchId: res.data.branchId,
          departmentId: res.data.departmentId,
          patientId: input.patientId,
          requestedCategories: input.requestedCategories,
          reason: input.reason,
        }),
        ['document_access_requests', 'notifications'],
        rollback,
        'request medical record access'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const approveDocumentAccess: MediFlowContextValue['approveDocumentAccess'] = async (input) => {
    const dbBlock = requireLiveDatabaseOrFail('approve medical record access');
    if (dbBlock) return dbBlock;

    if (!isDemoSessionActive()) {
      const apiRes = await approveMedicalDocAccessApi(input.requestId, input.approvedCategories);
      if (!apiRes.ok || !apiRes.data) {
        const msg = apiRes.error || 'Failed to approve document access in PostgreSQL.';
        notifyToast(msg, 'error');
        return { ok: false, message: msg };
      }
      scheduleReconcileTables(['document_access_requests', 'notifications']);
      const reqItem = stateRef.current.documentAccessRequests.find((r) => r.id === input.requestId);
      const code = apiRes.data.oneTimeAuthorizationCode;
      notifyToast(t("Authorization code generated by server"), 'success');
      return {
        ok: true,
        message: 'One-time authorization code generated.',
        data: {
          request: reqItem
            ? { ...reqItem, status: 'CODE_GENERATED', approvedCategories: input.approvedCategories }
            : ({
                id: input.requestId,
                patientId: session?.userId || '',
                doctorId: '',
                doctorName: 'Doctor',
                departmentId: '',
                departmentName: '',
                hospitalId: activeHospital.id,
                hospitalName: activeHospital.name,
                branchId: activeBranch.id,
                branchName: activeBranch.name,
                requestedCategories: input.approvedCategories,
                approvedCategories: input.approvedCategories,
                reason: '',
                status: 'CODE_GENERATED',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              } as DocumentAccessRequest),
          oneTimeAuthorizationCode: code,
          expiresAt: apiRes.data.expiresAt,
          codeHint: `${code.slice(0, 5)}***`,
        },
      };
    }

    const res = await engineApproveDocumentAccess(stateRef.current, {
      actor: getCurrentActor(),
      ...input,
    });
    if (!res.ok || !res.data) {
      commitState(res.state);
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    notifyToast(res.message, 'success');
    return {
      ok: true,
      message: res.message,
      data: {
        request: res.data.request,
        oneTimeAuthorizationCode: res.data.oneTimeAuthorizationCode,
        expiresAt: res.data.expiresAt,
        codeHint: res.data.codeRecord.codeHint,
      },
    };
  };

  const rejectDocumentAccess: MediFlowContextValue['rejectDocumentAccess'] = (requestId, reason) => {
    const dbBlock = requireLiveDatabaseOrFail('reject document access');
    if (dbBlock) return dbBlock;
    const res = engineRejectDocumentAccess(stateRef.current, {
      actor: getCurrentActor(),
      requestId,
      rejectionReason: reason,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message, data: res.data };
  };

  const cancelDocumentAuthorization: MediFlowContextValue['cancelDocumentAuthorization'] = (
    requestId
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('cancel document authorization');
    if (dbBlock) return dbBlock;
    const res = engineCancelAuthorizationBeforeRetrieval(stateRef.current, {
      actor: getCurrentActor(),
      requestId,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    notifyToast(res.message, 'warning');
    return { ok: true, message: res.message };
  };

  const verifyDocumentAuthorizationCode: MediFlowContextValue['verifyDocumentAuthorizationCode'] =
    async (input) => {
      const dbBlock = requireLiveDatabaseOrFail('verify document authorization code');
      if (dbBlock) return dbBlock;

      if (!isDemoSessionActive()) {
        const targetReqId =
          input.requestId ||
          stateRef.current.documentAccessRequests.find(
            (r) =>
              r.patientId === input.patientId &&
              (r.status === 'CODE_GENERATED' || r.status === 'APPROVED')
          )?.id;
        if (!targetReqId) {
          const msg = 'No active pending document access request found for this patient.';
          notifyToast(msg, 'error');
          return { ok: false, message: msg };
        }
        const apiRes = await verifyMedicalDocCodeApi(targetReqId, input.rawCode);
        if (!apiRes.ok || !apiRes.data) {
          const msg = apiRes.error || 'Authorization code verification failed.';
          notifyToast(msg, 'error');
          return { ok: false, message: msg };
        }
        await reconcileWorkspaceTables([
          'document_access_sessions',
          'document_access_requests',
          'patient_medical_documents',
        ]).then((rec) => {
          if (rec.ok && rec.data?.tables) {
            setState((prev) => {
              const next = applyWorkspaceTables(prev, rec.data!.tables);
              stateRef.current = next;
              return next;
            });
          }
        });
        const activeSession = stateRef.current.documentAccessSessions.find(
          (s) => s.requestId === targetReqId && s.status === 'ACTIVE'
        );
        const docs = stateRef.current.documents.filter((d) => d.patientId === input.patientId);
        notifyToast(t("Patient authorization code verified"), 'success');
        return {
          ok: true,
          message: 'Authorization verified.',
          data: {
            session:
              activeSession ||
              ({
                id: String((apiRes.data.session as Record<string, unknown>)?.id || ''),
                requestId: targetReqId,
                approvalId: '',
                authCodeId: '',
                patientId: input.patientId,
                doctorId: session?.userId || '',
                doctorName: session?.name || 'Doctor',
                departmentName: '',
                hospitalId: session?.hospitalId || activeHospital.id,
                hospitalName: activeHospital.name,
                branchId: session?.branchId || activeBranch.id,
                branchName: activeBranch.name,
                approvedCategories: [],
                retrievedDocumentIds: docs.map((d) => d.id),
                retrievedAt: new Date().toISOString(),
                expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                status: 'ACTIVE',
              } as DocumentAccessSession),
            documents: docs,
          },
        };
      }

      const res = await engineVerifyAuthorizationCode(stateRef.current, {
        actor: getCurrentActor(),
        ...input,
      });
      commitState(res.state);
      if (!res.ok || !res.data) {
        notifyToast(res.message, 'error');
        return { ok: false, message: res.message };
      }
      notifyToast(res.message, 'success');
      return { ok: true, message: res.message, data: res.data };
    };

  const retrieveAuthorizedDocuments: MediFlowContextValue['retrieveAuthorizedDocuments'] = (
    input
  ) => {
    const res = engineRetrieveAuthorizedDocuments(stateRef.current, {
      actor: getCurrentActor(),
      ...input,
    });
    if (res.state !== stateRef.current) {
      commitState(res.state);
    }
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    return { ok: true, message: res.message, data: res.data };
  };

  const revokeDocumentAccess: MediFlowContextValue['revokeDocumentAccess'] = (
    sessionId,
    reason
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('revoke document access');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineRevokeDocumentAccess(rollback, {
      actor: getCurrentActor(),
      sessionId,
      reason,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        revokeMedicalDocSessionApi(sessionId, reason),
        ['document_access_sessions', 'document_access_requests', 'patient_medical_documents'],
        rollback,
        'revoke document access session'
      );
    }
    notifyToast(res.message, 'warning');
    return { ok: true, message: res.message, data: res.data };
  };

  const expireDocumentSessionsNow = () => {
    const next = engineExpireDocumentSessions(stateRef.current);
    if (next !== stateRef.current) {
      commitState(next);
    }
  };

  const updateDocumentAccessPolicy: MediFlowContextValue['updateDocumentAccessPolicy'] = (
    updates
  ) => {
    if (session?.role !== 'admin') {
      return { ok: false, message: 'Only hospital administrators may change document access policy.' };
    }
    const next: MediFlowState = {
      ...stateRef.current,
      documentAccessPolicy: {
        ...stateRef.current.documentAccessPolicy,
        ...updates,
      },
      lastUpdated: new Date().toISOString(),
    };
    commitState(next);
    notifyToast(t("Updated document access policy"), 'success');
    return { ok: true, message: 'Updated.' };
  };

  // --- MODULE 2: SMART PHARMACY MANAGEMENT & MEDICINE ORDERING ---
  const submitSmartPharmacyOrder: MediFlowContextValue['submitSmartPharmacyOrder'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('submit pharmacy order');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineSubmitPharmacyOrder(rollback, {
      actor: getPharmacyActor(),
      ...input,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        submitPharmacyOrderApi(input.hospitalId, input.branchId, {
          pharmacyStoreId: input.pharmacyId,
          patientId: input.patientId,
          fulfilmentMode: input.fulfilmentMode,
          orderMethod: input.orderMethod,
          notes: input.patientInstructions,
        }),
        ['pharmacy_orders', 'notifications'],
        rollback,
        'submit pharmacy order'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const startPrescriptionReview: MediFlowContextValue['startPrescriptionReview'] = (orderId) => {
    const dbBlock = requireLiveDatabaseOrFail('start prescription review');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineStartPrescriptionReview(rollback, {
      actor: getPharmacyActor(),
      orderId,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'UNDER_REVIEW',
        }),
        ['pharmacy_orders'],
        rollback,
        'start prescription review'
      );
    }
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message, data: res.data };
  };

  const requestPharmacyClarification: MediFlowContextValue['requestPharmacyClarification'] = (
    orderId,
    message
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('request pharmacy clarification');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineRequestPharmacyClarification(rollback, {
      actor: getPharmacyActor(),
      orderId,
      message,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'UNDER_REVIEW',
          pharmacistNotes: message,
        }),
        ['pharmacy_orders', 'notifications'],
        rollback,
        'request pharmacy clarification'
      );
    }
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message, data: res.data };
  };

  const approveOrPartialApprovePharmacyOrder: MediFlowContextValue['approveOrPartialApprovePharmacyOrder'] =
    (input) => {
      const dbBlock = requireLiveDatabaseOrFail('approve pharmacy order');
      if (dbBlock) return dbBlock;
      const rollback = stateRef.current;
      const res = engineApproveOrPartialApproveOrder(rollback, {
        actor: getPharmacyActor(),
        ...input,
      });
      if (!res.ok) {
        notifyToast(res.message, 'error');
        return { ok: false, message: res.message };
      }
      commitState(res.state);
      if (!isDemoSessionActive() && res.data) {
        syncLiveMutation(
          updatePharmacyOrderStatusApi(res.data.order.hospitalId, res.data.order.branchId, input.orderId, {
            status: res.data.order.status,
            pharmacistNotes: input.pharmacistNotes,
          }),
          ['pharmacy_orders', 'pharmacy_inventory_items', 'notifications'],
          rollback,
          'approve pharmacy order'
        );
      }
      notifyToast(res.message, 'success');
      return { ok: true, message: res.message, data: res.data };
    };

  const rejectPharmacyOrder: MediFlowContextValue['rejectPharmacyOrder'] = (orderId, reason) => {
    const dbBlock = requireLiveDatabaseOrFail('reject pharmacy order');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineRejectPharmacyOrder(rollback, {
      actor: getPharmacyActor(),
      orderId,
      reason,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'REJECTED',
          pharmacistNotes: reason,
        }),
        ['pharmacy_orders', 'notifications'],
        rollback,
        'reject pharmacy order'
      );
    }
    notifyToast(res.message, 'warning');
    return { ok: true, message: res.message, data: res.data };
  };

  const cancelPharmacyOrder: MediFlowContextValue['cancelPharmacyOrder'] = (orderId, reason) => {
    const dbBlock = requireLiveDatabaseOrFail('cancel pharmacy order');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineCancelPharmacyOrder(rollback, {
      actor: getPharmacyActor(),
      orderId,
      reason,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'CANCELLED',
          pharmacistNotes: reason,
        }),
        ['pharmacy_orders', 'pharmacy_inventory_items'],
        rollback,
        'cancel pharmacy order'
      );
    }
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message, data: res.data };
  };

  const processPharmacyPayment: MediFlowContextValue['processPharmacyPayment'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('record pharmacy payment');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineProcessPharmacyPayment(rollback, {
      actor: getPharmacyActor(),
      ...input,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        recordPharmacyPaymentApi(res.data.order.hospitalId, res.data.order.branchId, {
          billId: res.data.bill.id,
          patientId: res.data.order.patientId,
          amountCents: Math.round(res.data.payment.amount * 100),
          paymentMethod: input.method,
          idempotencyKey: res.data.payment.idempotencyKey,
        }),
        ['pharmacy_orders', 'pharmacy_bills', 'pharmacy_payments'],
        rollback,
        'record pharmacy payment'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const startPreparingPharmacyOrder: MediFlowContextValue['startPreparingPharmacyOrder'] = (
    orderId
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('prepare pharmacy order');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineStartPreparingOrder(rollback, {
      actor: getPharmacyActor(),
      orderId,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'PREPARING',
        }),
        ['pharmacy_orders'],
        rollback,
        'start preparing pharmacy order'
      );
    }
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message, data: res.data };
  };

  const markPharmacyOrderReadyForPickup: MediFlowContextValue['markPharmacyOrderReadyForPickup'] = (
    orderId,
    pickupInstructions
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('mark pharmacy order ready');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineMarkOrderReadyForPickup(rollback, {
      actor: getPharmacyActor(),
      orderId,
      pickupInstructions,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'READY_FOR_PICKUP',
          pharmacistNotes: pickupInstructions,
        }),
        ['pharmacy_orders', 'notifications'],
        rollback,
        'mark pharmacy order ready for pickup'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const dispatchPharmacyDeliveryOrder: MediFlowContextValue['dispatchPharmacyDeliveryOrder'] = (
    input
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('dispatch pharmacy delivery');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineDispatchDeliveryOrder(rollback, {
      actor: getPharmacyActor(),
      ...input,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, input.orderId, {
          status: 'OUT_FOR_DELIVERY',
        }),
        ['pharmacy_orders', 'notifications'],
        rollback,
        'dispatch pharmacy delivery'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const completePharmacyOrder: MediFlowContextValue['completePharmacyOrder'] = (orderId) => {
    const dbBlock = requireLiveDatabaseOrFail('complete pharmacy order');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineCompletePharmacyOrder(rollback, {
      actor: getPharmacyActor(),
      orderId,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        updatePharmacyOrderStatusApi(res.data.hospitalId, res.data.branchId, orderId, {
          status: 'COMPLETED',
        }),
        ['pharmacy_orders', 'pharmacy_inventory_items'],
        rollback,
        'complete pharmacy order'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const adjustPharmacyInventory: MediFlowContextValue['adjustPharmacyInventory'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('adjust pharmacy inventory');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineAdjustPharmacyInventory(rollback, {
      actor: getPharmacyActor(),
      ...input,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        adjustPharmacyInventoryApi(res.data.hospitalId, res.data.branchId, input.inventoryItemId, {
          quantityDelta: input.quantityDelta,
          changeType: input.quantityDelta >= 0 ? 'RESTOCK' : 'ADJUSTMENT',
          notes: input.reason,
        }),
        ['pharmacy_inventory_items'],
        rollback,
        'adjust pharmacy inventory'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const addPharmacyInventoryMedicine: MediFlowContextValue['addPharmacyInventoryMedicine'] = (
    input
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('add pharmacy medicine');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineAddPharmacyInventoryMedicine(rollback, {
      actor: getPharmacyActor(),
      ...input,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.state);
    if (!isDemoSessionActive() && res.data) {
      syncLiveMutation(
        addPharmacyInventoryApi(res.data.hospitalId, res.data.branchId, {
          pharmacyStoreId: input.pharmacyId,
          medicineName: input.name,
          genericName: input.genericName,
          batchNumber: input.batchNumber,
          expiryDate: input.expiryDate,
          quantityOnHand: input.availableQuantity,
          reorderThreshold: input.reorderLevel,
          unitPriceCents: Math.round(input.unitPrice * 100),
          prescriptionRequired: input.requiresPrescription,
        }),
        ['pharmacy_inventory_items'],
        rollback,
        'add pharmacy medicine'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  // ========================================================================
  // PLATFORM SUPER ADMIN, HOSPITAL ONBOARDING & PROMOTIONS ACTIONS
  // ========================================================================

  const requestBackendHospitalIds = async (): Promise<Partial<BackendIssuedHospitalIds> | undefined> => {
    if (!session || session.role !== 'super-admin') return undefined;
    try {
      const res = await generateHospitalIdsApi();
      if (!res.ok || !res.data) return undefined;
      return res.data;
    } catch {
      return undefined;
    }
  };

  const saveOrSubmitHospitalApplication: MediFlowContextValue['saveOrSubmitHospitalApplication'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('submit hospital registration application');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineSaveOrSubmitHospitalApplication(rollback, input);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        submitHospitalApplicationApi({
          legalName: input.legalName,
          displayName: input.displayName,
          hospitalType: input.hospitalType,
          governmentRegNumber: input.governmentRegNumber,
          registrationAuthority: input.registrationAuthority,
          address: input.address,
          state: input.state,
          district: input.district,
          pinCode: input.pinCode,
          officialEmail: input.officialEmail,
          officialPhone: input.officialPhone,
          applicantName: input.representativeName,
          applicantRole: input.representativeDesignation,
          applicantPhone: input.representativePhone,
          status: res.data?.application.status === 'DRAFT' ? 'DRAFT' : 'SUBMITTED',
        }),
        ['hospital_applications'],
        rollback,
        'submit hospital application'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const uploadHospitalVerificationDocument: MediFlowContextValue['uploadHospitalVerificationDocument'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('upload hospital verification document');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineUploadHospitalDocument(rollback, input);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive() && input.privatePreviewDataUrl) {
      syncLiveMutation(
        uploadPrivateVerificationDocApi({
          applicationId: input.applicationId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          base64Data: input.privatePreviewDataUrl,
          documentType: input.documentType,
        }),
        ['hospital_documents'],
        rollback,
        'upload verification document'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const authorizeHospitalDocumentPreview: MediFlowContextValue['authorizeHospitalDocumentPreview'] = (
    documentId,
    applicantVerificationEmail
  ) => engineAuthorizeHospitalDocumentAccess(stateRef.current, session, documentId, applicantVerificationEmail);

  const updateHospitalApplicationReview: MediFlowContextValue['updateHospitalApplicationReview'] = (
    applicationId,
    updates
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('update hospital application review');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineUpdateApplicationReview(rollback, session, applicationId, updates);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive() && updates.status === 'PENDING_REVIEW') {
      syncLiveMutation(
        decideHospitalApplicationApi(applicationId, 'PENDING_REVIEW', updates.reviewerNotes),
        ['hospital_applications'],
        rollback,
        'update application review'
      );
    }
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message, data: res.data };
  };

  const verifyHospitalDocument: MediFlowContextValue['verifyHospitalDocument'] = (
    documentId,
    status,
    reviewerNotes
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('verify hospital document');
    if (dbBlock) return dbBlock;
    const res = engineVerifyHospitalDocument(stateRef.current, session, documentId, status, reviewerNotes);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const requestAdditionalHospitalDocuments: MediFlowContextValue['requestAdditionalHospitalDocuments'] = (
    applicationId,
    note
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('request additional hospital documents');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineRequestAdditionalDocuments(rollback, session, applicationId, note);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        decideHospitalApplicationApi(applicationId, 'ADDITIONAL_DOCUMENTS_REQUIRED', note),
        ['hospital_applications'],
        rollback,
        'request additional documents'
      );
    }
    notifyToast(res.message, 'warning');
    return { ok: true, message: res.message, data: res.data };
  };

  const approveHospitalApplication: MediFlowContextValue['approveHospitalApplication'] = async (
    applicationId,
    reviewerNotes
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('approve hospital application');
    if (dbBlock) return dbBlock;

    if (!isDemoSessionActive()) {
      const apiRes = await decideHospitalApplicationApi(applicationId, 'APPROVED', reviewerNotes);
      if (!apiRes.ok || !apiRes.data) {
        const msg = apiRes.error || 'Failed to approve hospital application in PostgreSQL.';
        notifyToast(msg, 'error');
        return { ok: false, message: msg };
      }
      await reconcileWorkspaceTables(['hospitals', 'hospital_applications']).then((rec) => {
        if (rec.ok && rec.data?.tables) {
          setState((prev) => {
            const next = applyWorkspaceTables(prev, rec.data!.tables);
            stateRef.current = next;
            return next;
          });
        }
      });
      const hospId = String((apiRes.data.hospital as Record<string, unknown>)?.id || '');
      const hosp = stateRef.current.hospitals.find((h) => h.id === hospId) || stateRef.current.hospitals[0];
      const app = stateRef.current.hospitalApplications.find((a) => a.id === applicationId);
      notifyToast(t("Hospital application approved and provisioned in PostgreSQL"), 'success');
      return {
        ok: true,
        message: 'Hospital approved.',
        data: hosp && app ? { hospital: hosp, application: app } : undefined,
      };
    }

    const backendIssuedIds = await requestBackendHospitalIds();
    const res = engineApproveHospitalApplication(stateRef.current, session, applicationId, {
      reviewerNotes,
      backendIssuedIds,
    });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const rejectHospitalApplication: MediFlowContextValue['rejectHospitalApplication'] = (
    applicationId,
    rejectionReason
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('reject hospital application');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineRejectHospitalApplication(rollback, session, applicationId, rejectionReason);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        decideHospitalApplicationApi(applicationId, 'REJECTED', rejectionReason),
        ['hospital_applications'],
        rollback,
        'reject hospital application'
      );
    }
    notifyToast(res.message, 'warning');
    return { ok: true, message: res.message, data: res.data };
  };

  const createHospitalDirect: MediFlowContextValue['createHospitalDirect'] = async (input) => {
    const dbBlock = requireLiveDatabaseOrFail('create hospital directly');
    if (dbBlock) return dbBlock;
    const backendIssuedIds = await requestBackendHospitalIds();
    const res = engineCreateHospitalDirect(stateRef.current, session, input, { backendIssuedIds });
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const setHospitalOperationalStatus: MediFlowContextValue['setHospitalOperationalStatus'] = (
    hospitalId,
    action,
    reason
  ) => {
    const dbBlock = requireLiveDatabaseOrFail('update hospital status');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineSetHospitalOperationalStatus(rollback, session, hospitalId, action, reason);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        setHospitalStatusApi(hospitalId, action, reason),
        ['hospitals'],
        rollback,
        `hospital ${action.toLowerCase()}`
      );
    }
    notifyToast(res.message, action === 'ACTIVATE' ? 'success' : 'warning');
    return { ok: true, message: res.message, data: res.data };
  };

  const assignHospitalAdmin: MediFlowContextValue['assignHospitalAdmin'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('assign hospital admin');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineAssignHospitalAdmin(rollback, session, input);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        assignHospitalAdminApi({
          hospitalId: input.hospitalId,
          targetUid: input.email.trim().toLowerCase(),
        }),
        ['hospital_admin_invitations'],
        rollback,
        'assign hospital admin'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const activateHospitalAdminInvitation: MediFlowContextValue['activateHospitalAdminInvitation'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('activate hospital admin invitation');
    if (dbBlock) return dbBlock;
    const res = engineActivateHospitalAdminInvitation(stateRef.current, input);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const revokeHospitalAdmin: MediFlowContextValue['revokeHospitalAdmin'] = (invitationId, reason) => {
    const dbBlock = requireLiveDatabaseOrFail('revoke hospital admin');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineRevokeHospitalAdmin(rollback, session, invitationId, reason);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        revokeHospitalAdminApi(invitationId),
        ['hospital_admin_invitations'],
        rollback,
        'revoke hospital admin'
      );
    }
    notifyToast(res.message, 'warning');
    return { ok: true, message: res.message, data: res.data };
  };

  const attemptPromoteSuperAdmin: MediFlowContextValue['attemptPromoteSuperAdmin'] = (targetEmail) => {
    const res = engineAttemptPromoteSuperAdmin(stateRef.current, session, targetEmail);
    commitState(res.nextState);
    notifyToast(res.message, 'error');
    return { ok: false, message: res.message };
  };

  const createHospitalPromotion: MediFlowContextValue['createHospitalPromotion'] = (input) => {
    const dbBlock = requireLiveDatabaseOrFail('create hospital promotion');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const res = engineCreateHospitalPromotion(rollback, session, input);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive()) {
      syncLiveMutation(
        createPromotionApi(input.hospitalId, {
          branchId: input.branchId,
          title: input.title,
          description: input.description,
          category: input.category,
          ctaLabel: input.ctaLabel,
          validFrom: input.validFrom,
          validUntil: input.validUntil,
        }),
        ['hospital_promotions'],
        rollback,
        'create hospital promotion'
      );
    }
    notifyToast(res.message, 'success');
    return { ok: true, message: res.message, data: res.data };
  };

  const toggleHospitalPromotion: MediFlowContextValue['toggleHospitalPromotion'] = (promotionId, active) => {
    const dbBlock = requireLiveDatabaseOrFail('toggle hospital promotion');
    if (dbBlock) return dbBlock;
    const res = engineToggleHospitalPromotion(stateRef.current, session, promotionId, active);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message };
  };

  const deleteHospitalPromotion: MediFlowContextValue['deleteHospitalPromotion'] = (promotionId) => {
    const dbBlock = requireLiveDatabaseOrFail('delete hospital promotion');
    if (dbBlock) return dbBlock;
    const rollback = stateRef.current;
    const promo = rollback.hospitalPromotions.find((p) => p.id === promotionId);
    const res = engineDeleteHospitalPromotion(rollback, session, promotionId);
    if (!res.ok) {
      notifyToast(res.message, 'error');
      return { ok: false, message: res.message };
    }
    commitState(res.nextState);
    if (!isDemoSessionActive() && promo) {
      syncLiveMutation(
        deletePromotionApi(promo.hospitalId, promotionId),
        ['hospital_promotions'],
        rollback,
        'delete hospital promotion'
      );
    }
    notifyToast(res.message, 'info');
    return { ok: true, message: res.message };
  };

  const refreshDemoServerState: MediFlowContextValue['refreshDemoServerState'] = async () => {
    const overviewRes = await fetchDemoOverviewApi();
    if (overviewRes.ok && overviewRes.data) {
      setDemoOverview(overviewRes.data);
    }
    if (getInMemoryDemoToken()) {
      const stateRes = await fetchDemoStateApi();
      if (stateRes.ok && stateRes.data) {
        demoServerStateRef.current = stateRes.data;
        setDemoServerState(stateRes.data);
        const mapped = buildMediFlowStateFromDemoServer(stateRes.data);
        commitState(mapped);
      }
    }
  };

  const openDemoDashboard: MediFlowContextValue['openDemoDashboard'] = async () => {
    setDemoDashboardOpen(true);
    await refreshDemoServerState();
  };

  const closeDemoDashboard: MediFlowContextValue['closeDemoDashboard'] = () => {
    setDemoDashboardOpen(false);
  };

  const enterDemoPortal: MediFlowContextValue['enterDemoPortal'] = async (accountKey) => {
    const res = await createDemoSessionApi(accountKey);
    if (!res.ok || !res.data) {
      const msg = res.error || 'Unable to start server-side demo session.';
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }
    demoAccountKeyRef.current = accountKey;
    isLiveDemoSessionRef.current = true;
    demoServerStateRef.current = res.data.state;
    setIsLiveDemoSession(true);
    setDemoServerState(res.data.state);
    const mappedState = buildMediFlowStateFromDemoServer(res.data.state);
    const mappedSession = mapDemoSessionToAuthSession(res.data.session);
    commitState(mappedState);
    setSession(mappedSession);
    setDemoDashboardOpen(false);
    // Refresh public overview counts in background
    void fetchDemoOverviewApi().then((ov) => {
      if (ov.ok && ov.data) setDemoOverview(ov.data);
    });
    notifyToast(
      `Signed into Demo Mode as ${res.data.session.name} (${res.data.session.portalLabel})`,
      'success'
    );
    return { ok: true, message: 'Demo portal session initialized.', data: mappedSession };
  };

  const resetServerDemoEnvironment: MediFlowContextValue['resetServerDemoEnvironment'] = async () => {
    const res = await resetDemoEnvironmentApi();
    if (!res.ok || !res.data) {
      const msg = res.error || 'Failed to reset Demo Mode environment.';
      notifyToast(msg, 'error');
      return { ok: false, message: msg };
    }
    setDemoOverview(res.data.overview);
    // If currently signed into a demo portal, refresh that portal's state from server
    if (isLiveDemoSessionRef.current && demoAccountKeyRef.current) {
      const freshState = await fetchDemoStateApi();
      if (freshState.ok && freshState.data) {
        demoServerStateRef.current = freshState.data;
        setDemoServerState(freshState.data);
        commitState(buildMediFlowStateFromDemoServer(freshState.data));
      }
    }
    notifyToast(
      t("Demo Environment reset safely to Sunrise Multispeciality Hospital defaults. Production data untouched."),
      'success'
    );
    return { ok: true, message: 'Demo environment reset successfully.' };
  };

  const exitDemoMode: MediFlowContextValue['exitDemoMode'] = () => {
    setInMemoryDemoToken(null);
    demoAccountKeyRef.current = null;
    isLiveDemoSessionRef.current = false;
    demoServerStateRef.current = null;
    setIsLiveDemoSession(false);
    setDemoDashboardOpen(false);
    setDemoServerState(null);
    logout();
  };

  // Subscribe to Server-Sent Events (/api/demo/events) whenever Demo Dashboard or Live Demo Session is open
  useEffect(() => {
    if (!isLiveDemoSession && !demoDashboardOpen) return;
    const unsubscribe = subscribeToDemoEvents(() => {
      void refreshDemoServerState();
    });
    return () => {
      unsubscribe();
    };
  }, [isLiveDemoSession, demoDashboardOpen]);

  const logoutWithCleanup = () => {
    if (isLiveDemoSession) {
      exitDemoMode();
      return;
    }
    void auditLogoutApi().finally(() => {
      void signOutFirebaseClient();
    });
    logout();
  };

  const signOutAllDevices = async (): Promise<void> => {
    if (!isLiveDemoSession) {
      try {
        await revokeAllSessionsApi('USER_REQUESTED_SIGN_OUT_ALL');
      } catch {
        // still complete local sign-out & memory wipe
      }
    }
    logoutWithCleanup();
    notifyToast(t("All active sessions across all devices have been revoked."), 'info');
  };

  return (
    <MediFlowContext.Provider
      value={{
        state,
        activeHospital,
        activeBranch,
        metrics,
        session,
        authInitializing,
        isDemoMode: IS_DEMO_MODE,
        databaseReady,
        isLiveDemoSession,
        demoDashboardOpen,
        demoOverview,
        demoServerState,
        openDemoDashboard,
        closeDemoDashboard,
        enterDemoPortal,
        refreshDemoServerState,
        syncLiveQueue: () => scheduleReconcileTables(['queue_entries', 'queue_sessions', 'appointments', 'notifications']),
        resetServerDemoEnvironment,
        exitDemoMode,
        toasts,
        dismissToast,
        notifyToast,
        authenticateWithFirebase,
        loginAsSuperAdmin,
        loginAsAdmin,
        loginAsReceptionist,
        loginAsPharmacist,
        loginAsDoctor,
        loginAsPatientDemo,
        activateDoctorInvitation,
        requestPatientOtp,
        verifyPatientOtp,
        registerAndLoginPatient,
        logout: logoutWithCleanup,
        signOutAllDevices,
        saveOrSubmitHospitalApplication,
        uploadHospitalVerificationDocument,
        authorizeHospitalDocumentPreview,
        updateHospitalApplicationReview,
        verifyHospitalDocument,
        requestAdditionalHospitalDocuments,
        approveHospitalApplication,
        rejectHospitalApplication,
        createHospitalDirect,
        setHospitalOperationalStatus,
        assignHospitalAdmin,
        activateHospitalAdminInvitation,
        revokeHospitalAdmin,
        attemptPromoteSuperAdmin,
        createHospitalPromotion,
        toggleHospitalPromotion,
        deleteHospitalPromotion,
        setActiveHospitalBranch,
        setSelectedDoctorId,
        setSelectedPatientId,
        addHospital,
        updateHospital,
        addBranch,
        updateBranch,
        addDoctor,
        updateDoctor,
        toggleDoctorActive,
        setDoctorAvailability,
        removeDoctor,
        inviteDoctor,
        addStaff,
        toggleStaffActive,
        addDepartment,
        updateDepartment,
        removeDepartment,
        assignDoctorToDepartment,
        addPatient,
        updatePatient,
        addCaregiver,
        removeCaregiver,
        bookAppointment,
        rescheduleAppointment,
        cancelAppointment,
        checkInAppointment,
        sendAppointmentUpdateNotification,
        registerWalkIn,
        callNextPatient,
        startConsultation,
        completeConsultation,
        skipPatient,
        markPatientAbsent,
        pauseQueue,
        resumeQueue,
        reportDoctorDelay,
        updateQueuePolicy,
        addBed,
        updateBedStatus,
        createAdmissionRequest,
        assignBedAndAdmit,
        updateAdmissionChecklist,
        updateAdmissionDeposit,
        advanceAdmissionStatus,
        scheduleSurgery,
        updateSurgeryStatus,
        toggleSurgeryChecklist,
        sendSurgeryFamilyUpdate,
        bookLabTest,
        advanceLabOrderStatus,
        createPharmacyOrder,
        advancePharmacyOrderStatus,
        markPharmacyOrderPaid,
        addPackage,
        updatePackage,
        togglePackageActive,
        submitPackageEnquiry,
        markNotificationRead,
        markAllNotificationsRead,
        triggerDemoNotification,
        resetDemoData,
        populateDemoDataToSupabase,
        uploadMedicalDocument,
        requestDocumentAccess,
        approveDocumentAccess,
        rejectDocumentAccess,
        cancelDocumentAuthorization,
        verifyDocumentAuthorizationCode,
        retrieveAuthorizedDocuments,
        revokeDocumentAccess,
        expireDocumentSessionsNow,
        updateDocumentAccessPolicy,
        submitSmartPharmacyOrder,
        startPrescriptionReview,
        requestPharmacyClarification,
        approveOrPartialApprovePharmacyOrder,
        rejectPharmacyOrder,
        cancelPharmacyOrder,
        processPharmacyPayment,
        startPreparingPharmacyOrder,
        markPharmacyOrderReadyForPickup,
        dispatchPharmacyDeliveryOrder,
        completePharmacyOrder,
        adjustPharmacyInventory,
        addPharmacyInventoryMedicine,
      }}
    >
      {children}
    </MediFlowContext.Provider>
  );
};

export function useMediFlow(): MediFlowContextValue {
  const ctx = useContext(MediFlowContext);
  if (!ctx) throw new Error('useMediFlow must be used inside MediFlowProvider');
  return ctx;
}
