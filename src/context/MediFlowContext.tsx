import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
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
  Hospital,
  HospitalBranch,
  HospitalPackage,
  LabOrder,
  LabOrderStatus,
  MediFlowState,
  NotificationCategory,
  NotificationItem,
  NotificationType,
  PackageEnquiry,
  Patient,
  PharmacyOrder,
  PharmacyOrderStatus,
  QueueEntry,
  QueuePolicy,
  StaffMember,
  SurgeryPrepStatus,
  SurgeryRecord,
  VisitRecord,
} from '../types/mediflow';
import {
  AUTH_STORAGE_KEY,
  createSeedData,
  formatToken,
  getTodayISO,
  STATE_VERSION,
  STORAGE_KEY,
} from '../data/seedData';
import {
  computeDashboardMetrics,
  DashboardMetrics,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../utils/queueCalculations';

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

  // Separate Role Authentication (Simulated Demo Auth)
  loginAsAdmin: (email: string, password: string) => ActionResult<AuthSession>;
  loginAsDoctor: (identifier: string, password: string) => ActionResult<AuthSession>;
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
  rescheduleAppointment: (appointmentId: string, newDate: string, newTimeSlot: string) => ActionResult;
  cancelAppointment: (appointmentId: string) => ActionResult;
  checkInAppointment: (appointmentId: string, staffName?: string) => ActionResult<QueueEntry>;

  // Walk-in Registration
  registerWalkIn: (input: {
    patientId: string;
    doctorId: string;
    reason: string;
    priority?: 'normal' | 'emergency';
  }) => ActionResult<{ queueEntry: QueueEntry; visit: VisitRecord }>;

  // Intelligent Queue Controls
  callNextPatient: (doctorId: string) => ActionResult<QueueEntry>;
  startConsultation: (doctorId: string, entryId: string) => ActionResult;
  completeConsultation: (doctorId: string) => ActionResult;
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
  markAllNotificationsRead: () => void;
  triggerDemoNotification: (type: NotificationType, doctorId?: string) => ActionResult;
  resetDemoData: () => void;
}

const MediFlowContext = createContext<MediFlowContextValue | null>(null);

const MONOGRAM_COLORS = ['#0F7655', '#1D6B52', '#1F5E4B', '#16654A', '#275948', '#2E6A56', '#14533D'];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function loadInitialState(): MediFlowState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createSeedData();
    const parsed = JSON.parse(raw) as MediFlowState;
    if (!parsed || parsed.version !== STATE_VERSION || !Array.isArray(parsed.hospitals)) {
      return createSeedData();
    }
    return parsed;
  } catch {
    return createSeedData();
  }
}

function loadInitialSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.role || !parsed?.userId) return null;
    return parsed;
  } catch {
    return null;
  }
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

function buildQueueThresholdNotifications(
  nextState: MediFlowState,
  doctorId: string
): NotificationItem[] {
  const doctor = nextState.doctors.find((d) => d.id === doctorId);
  if (!doctor) return [];
  const dept = nextState.departments.find((d) => d.id === doctor.departmentId);
  const meta = nextState.queueMeta[doctorId];
  const delay = meta?.delayMinutes ?? 0;

  const snap = getDoctorQueueSnapshot(nextState, doctorId);
  if (!snap) return [];

  const generated: NotificationItem[] = [];

  if (snap.currentEntry) {
    const pat = nextState.patients.find((p) => p.id === snap.currentEntry!.patientId);
    generated.push(
      createNotification({
        category: 'queue',
        type: 'your-turn',
        title: `Patient Called — Token ${snap.currentEntry.tokenNumber}`,
        message: `Simulated Alert: ${pat?.name ?? 'Patient'} (Token ${snap.currentEntry.tokenNumber}), please proceed to ${doctor.roomNumber} for ${doctor.name} (${dept?.name ?? 'OPD'}).`,
        recipientRole: 'patient',
        patientId: snap.currentEntry.patientId,
        doctorId: doctor.id,
        visitId: snap.currentEntry.visitId,
        tokenNumber: snap.currentEntry.tokenNumber,
        dedupeKey: `${snap.currentEntry.id}-called`,
        channel: 'SMS (Simulated)',
      })
    );
  }

  snap.waitingEntries.forEach((entry, idx) => {
    const patientsAhead = idx + (snap.currentEntry ? 1 : 0);
    const estWait = patientsAhead * doctor.consultationDuration + delay;
    const pat = nextState.patients.find((p) => p.id === entry.patientId);

    if (patientsAhead === 1) {
      generated.push(
        createNotification({
          category: 'queue',
          type: 'one-ahead',
          title: `1 Patient Ahead — Token ${entry.tokenNumber}`,
          message: `Simulated Alert: ${pat?.name ?? 'Patient'}, you are next in line for ${doctor.name} (${doctor.roomNumber}). Estimated wait: ~${estWait} min (approximate).`,
          recipientRole: 'patient',
          patientId: entry.patientId,
          doctorId: doctor.id,
          visitId: entry.visitId,
          tokenNumber: entry.tokenNumber,
          dedupeKey: `${entry.id}-one-ahead`,
          channel: 'App Push (Simulated)',
        })
      );
    } else if (patientsAhead === 3) {
      generated.push(
        createNotification({
          category: 'queue',
          type: 'three-ahead',
          title: `3 Patients Ahead — Token ${entry.tokenNumber}`,
          message: `Simulated Alert: ${pat?.name ?? 'Patient'}, 3 patients remain ahead for ${doctor.name}. Estimated wait: ~${estWait} min (approximate).`,
          recipientRole: 'patient',
          patientId: entry.patientId,
          doctorId: doctor.id,
          visitId: entry.visitId,
          tokenNumber: entry.tokenNumber,
          dedupeKey: `${entry.id}-three-ahead`,
          channel: 'WhatsApp (Simulated)',
        })
      );
    } else if (patientsAhead === 5) {
      generated.push(
        createNotification({
          category: 'queue',
          type: 'five-ahead',
          title: `5 Patients Ahead — Token ${entry.tokenNumber}`,
          message: `Simulated Alert: ${pat?.name ?? 'Patient'}, 5 patients are ahead of Token ${entry.tokenNumber} with ${doctor.name}. Estimated wait: ~${estWait} min.`,
          recipientRole: 'patient',
          patientId: entry.patientId,
          doctorId: doctor.id,
          visitId: entry.visitId,
          tokenNumber: entry.tokenNumber,
          dedupeKey: `${entry.id}-five-ahead`,
          channel: 'App Push (Simulated)',
        })
      );
    }
  });

  return generated;
}

export const MediFlowProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<MediFlowState>(() => loadInitialState());
  const [session, setSession] = useState<AuthSession | null>(() => loadInitialSession());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pendingOtps, setPendingOtps] = useState<Record<string, { otp: string; patientId?: string }>>({});

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage restrictions
    }
  }, [state]);

  useEffect(() => {
    try {
      if (session) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, [session]);

  const activeHospital = useMemo(
    () => state.hospitals.find((h) => h.id === state.activeHospitalId) ?? state.hospitals[0],
    [state.hospitals, state.activeHospitalId]
  );

  const activeBranch = useMemo(
    () =>
      activeHospital?.branches.find((b) => b.id === state.activeBranchId) ??
      activeHospital?.branches[0],
    [activeHospital, state.activeBranchId]
  );

  const metrics = useMemo(() => computeDashboardMetrics(state), [state]);

  const notifyToast = (title: string, tone: ToastMessage['tone'] = 'success') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, title, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // --- SEPARATE ROLE AUTHENTICATION (SIMULATED DEMO) ---
  const loginAsAdmin = (email: string, password: string): ActionResult<AuthSession> => {
    const cleanEmail = email.trim().toLowerCase();
    const validAdmins = [
      'admin@verdantvalley-demo.org',
      'operations@verdantvalley-demo.org',
      'director@mediflow-demo.org',
    ];
    if (!validAdmins.includes(cleanEmail) || password.trim().length < 4) {
      return {
        ok: false,
        message: 'Invalid demo administrator credentials. Use admin@verdantvalley-demo.org / AdminDemo2026.',
      };
    }
    const nextSession: AuthSession = {
      role: 'admin',
      userId: 'admin-01',
      name: 'Elena Rostova (Hospital Admin)',
      email: cleanEmail,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      loggedInAt: new Date().toISOString(),
      mode: 'simulated-demo',
    };
    setSession(nextSession);
    notifyToast('Signed in to Hospital Administrator Command Center');
    return { ok: true, message: 'Signed in.', data: nextSession };
  };

  const loginAsDoctor = (identifier: string, password: string): ActionResult<AuthSession> => {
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
        message: 'Account not found. Try Demo Login (maya.patel@demo-mail.org) or Register a new patient account.',
      };
    }
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    setPendingOtps((prev) => ({ ...prev, [clean]: { otp, patientId: match.id } }));
    return {
      ok: true,
      message: `Simulated DEMO OTP generated for ${match.name}.`,
      data: { otp, patientName: match.name },
    };
  };

  const verifyPatientOtp = (identifier: string, otp: string): ActionResult<AuthSession> => {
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
    if (otp.trim() !== '482910' && (!record || record.otp !== otp.trim())) {
      return { ok: false, message: 'Invalid OTP code. Enter the simulated OTP displayed above.' };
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

  const registerAndLoginPatient = (input: {
    name: string;
    phone: string;
    email: string;
    age: number;
    gender: Patient['gender'];
  }): ActionResult<AuthSession> => {
    if (!input.name.trim() || (!input.phone.trim() && !input.email.trim())) {
      return { ok: false, message: 'Enter your name and mobile number or email.' };
    }
    const created = addPatient({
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
    if (!created.ok || !created.data) return { ok: false, message: created.message };
    const pat = created.data;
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
    setSession(null);
    notifyToast('Signed out securely', 'info');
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
    setState((prev) => ({
      ...prev,
      hospitals: prev.hospitals.map((h) => (h.id === id ? { ...h, ...updates } : h)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Hospital details saved');
    return { ok: true, message: 'Hospital updated.' };
  };

  const addBranch = (
    hospitalId: string,
    branchInput: Omit<HospitalBranch, 'id' | 'hospitalId'>
  ): ActionResult<HospitalBranch> => {
    const newBranch: HospitalBranch = { ...branchInput, id: makeId('br'), hospitalId };
    setState((prev) => ({
      ...prev,
      hospitals: prev.hospitals.map((h) =>
        h.id === hospitalId ? { ...h, branches: [...h.branches, newBranch] } : h
      ),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Added branch ${newBranch.name}`);
    return { ok: true, message: 'Branch added.', data: newBranch };
  };

  const updateBranch = (
    hospitalId: string,
    branchId: string,
    updates: Partial<HospitalBranch>
  ): ActionResult => {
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
    notifyToast('Branch configuration updated');
    return { ok: true, message: 'Branch updated.' };
  };

  // --- DOCTORS & INVITATIONS ---
  const addDoctor = (
    docInput: Omit<Doctor, 'id' | 'monogramBg' | 'activated'>
  ): ActionResult<Doctor> => {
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
    notifyToast(`Added ${newDoc.name} to active directory`);
    return { ok: true, message: 'Doctor added.', data: newDoc };
  };

  const updateDoctor = (id: string, updates: Partial<Doctor>): ActionResult => {
    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) => (d.id === id ? { ...d, ...updates } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Doctor record updated');
    return { ok: true, message: 'Doctor updated.' };
  };

  const toggleDoctorActive = (id: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === id);
    if (!doc) return { ok: false, message: 'Doctor not found.' };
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
    const staff: StaffMember = { ...input, id: makeId('st') };
    setState((prev) => ({
      ...prev,
      staff: [staff, ...prev.staff],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Added staff member ${staff.name}`);
    return { ok: true, message: 'Staff added.', data: staff };
  };

  const toggleStaffActive = (id: string): ActionResult => {
    setState((prev) => ({
      ...prev,
      staff: prev.staff.map((s) => (s.id === id ? { ...s, active: !s.active } : s)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Staff status updated', 'info');
    return { ok: true, message: 'Staff toggled.' };
  };

  // --- DEPARTMENTS ---
  const addDepartment = (deptInput: Omit<Department, 'id'>): ActionResult<Department> => {
    const newDept: Department = { ...deptInput, id: makeId('dept') };
    setState((prev) => ({
      ...prev,
      departments: [...prev.departments, newDept],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Added department ${newDept.name}`);
    return { ok: true, message: 'Department created.', data: newDept };
  };

  const updateDepartment = (id: string, updates: Partial<Department>): ActionResult => {
    setState((prev) => ({
      ...prev,
      departments: prev.departments.map((d) => (d.id === id ? { ...d, ...updates } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Department updated');
    return { ok: true, message: 'Department updated.' };
  };

  const removeDepartment = (id: string): ActionResult => {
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
    notifyToast('Department removed', 'warning');
    return { ok: true, message: 'Removed.' };
  };

  const assignDoctorToDepartment = (doctorId: string, departmentId: string): ActionResult => {
    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) => (d.id === doctorId ? { ...d, departmentId } : d)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Doctor assigned to department');
    return { ok: true, message: 'Assigned.' };
  };

  // --- PATIENTS ---
  const addPatient = (
    input: Omit<
      Patient,
      'id' | 'mrn' | 'createdAt' | 'consentDataSharing' | 'consentNotifications' | 'caregivers'
    >
  ): ActionResult<Patient> => {
    const nextNum = 1001 + state.patients.length + Math.floor(Math.random() * 5);
    const newPatient: Patient = {
      ...input,
      id: makeId('pat'),
      mrn: `MRN-${nextNum}`,
      consentDataSharing: true,
      consentNotifications: true,
      caregivers: [],
      createdAt: getTodayISO(),
    };
    setState((prev) => ({
      ...prev,
      patients: [newPatient, ...prev.patients],
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast(`Registered ${newPatient.name} (${newPatient.mrn})`);
    return { ok: true, message: 'Patient registered.', data: newPatient };
  };

  const updatePatient = (id: string, updates: Partial<Patient>): ActionResult => {
    setState((prev) => ({
      ...prev,
      patients: prev.patients.map((p) => (p.id === id ? { ...p, ...updates } : p)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Patient profile updated');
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
    notifyToast('Caregiver access revoked', 'info');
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

    const nowISO = new Date().toISOString();
    const visitNum = 1016 + state.visits.length;
    const visitId = makeId('vis');
    const visitCode = `VIS-${visitNum}`;
    const apptId = makeId('apt');
    const bookingCode = `MF-${2401 + state.appointments.length}`;

    const newAppt: Appointment = {
      id: apptId,
      bookingCode,
      hospitalId: input.hospitalId ?? doctor.hospitalId,
      branchId: input.branchId ?? doctor.branchId,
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
      message: `Simulated Alert: ${patient.name} booked ${doctor.name} (${dept?.name ?? 'OPD'}) on ${input.date} at ${input.timeSlot}. Please check in at the reception desk upon arrival to enter the live queue.`,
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

    notifyToast(`Booked ${bookingCode} · Check in at reception on arrival`);
    return { ok: true, message: 'Appointment confirmed.', data: { appointment: newAppt, visit: newVisit } };
  };

  const rescheduleAppointment = (
    appointmentId: string,
    newDate: string,
    newTimeSlot: string
  ): ActionResult => {
    const appt = state.appointments.find((a) => a.id === appointmentId);
    if (!appt) return { ok: false, message: 'Appointment not found.' };
    const conflict = state.appointments.some(
      (a) =>
        a.id !== appointmentId &&
        a.doctorId === appt.doctorId &&
        a.date === newDate &&
        a.timeSlot === newTimeSlot &&
        a.status !== 'cancelled'
    );
    if (conflict) {
      notifyToast('That slot is already taken.', 'error');
      return { ok: false, message: 'Slot already booked.' };
    }
    const nowISO = new Date().toISOString();
    const doc = state.doctors.find((d) => d.id === appt.doctorId);
    const pat = state.patients.find((p) => p.id === appt.patientId);
    const notif = createNotification({
      category: 'appointment',
      type: 'appointment-confirmation',
      title: `Appointment Rescheduled — ${appt.bookingCode}`,
      message: `Simulated Alert: ${pat?.name}’s visit with ${doc?.name} moved to ${newDate} at ${newTimeSlot}.`,
      recipientRole: 'patient',
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      visitId: appt.visitId,
      channel: 'SMS (Simulated)',
    });

    setState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((a) =>
        a.id === appointmentId ? { ...a, date: newDate, timeSlot: newTimeSlot, status: 'confirmed' } : a
      ),
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Rescheduled ${appt.bookingCode} to ${newDate} · ${newTimeSlot}`);
    return { ok: true, message: 'Rescheduled.' };
  };

  const cancelAppointment = (appointmentId: string): ActionResult => {
    const appt = state.appointments.find((a) => a.id === appointmentId);
    if (!appt) return { ok: false, message: 'Appointment not found.' };
    const nowISO = new Date().toISOString();
    const doc = state.doctors.find((d) => d.id === appt.doctorId);
    const pat = state.patients.find((p) => p.id === appt.patientId);

    const notif = createNotification({
      category: 'appointment',
      type: 'appointment-cancellation',
      title: `Appointment Cancelled — ${appt.bookingCode}`,
      message: `Simulated Alert: ${pat?.name}’s appointment with ${doc?.name} on ${appt.date} at ${appt.timeSlot} has been cancelled.`,
      recipientRole: 'patient',
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      visitId: appt.visitId,
      channel: 'SMS (Simulated)',
    });

    setState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((a) =>
        a.id === appointmentId ? { ...a, status: 'cancelled' } : a
      ),
      visits: appt.visitId
        ? prev.visits.map((v) =>
            v.id === appt.visitId
              ? { ...v, visitStatus: 'CANCELLED', consultationStatus: 'CANCELLED' }
              : v
          )
        : prev.visits,
      queueEntries: appt.queueEntryId
        ? prev.queueEntries.map((q) =>
            q.id === appt.queueEntryId && q.status === 'waiting'
              ? { ...q, status: 'absent', extendedStatus: 'CANCELLED' }
              : q
          )
        : prev.queueEntries,
      notifications: [notif, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Cancelled ${appt.bookingCode}`, 'warning');
    return { ok: true, message: 'Cancelled.' };
  };

  // --- MANUAL RECEPTIONIST CHECK-IN (ACTIVATES LIVE DOCTOR QUEUE ENTRY) ---
  const checkInAppointment = (
    appointmentId: string,
    staffName = 'Reception Desk'
  ): ActionResult<QueueEntry> => {
    const appt = state.appointments.find((a) => a.id === appointmentId);
    if (!appt) return { ok: false, message: 'Appointment not found.' };
    if (appt.status === 'cancelled') {
      notifyToast('Cancelled appointments cannot be checked in.', 'error');
      return { ok: false, message: 'Appointment was cancelled.' };
    }
    if (appt.status === 'checked-in' || appt.status === 'in-consultation' || appt.status === 'completed') {
      notifyToast('Patient is already checked in for this appointment.', 'warning');
      return { ok: false, message: 'Already checked in.' };
    }

    const doctor = state.doctors.find((d) => d.id === appt.doctorId);
    const patient = state.patients.find((p) => p.id === appt.patientId);
    const department = state.departments.find((d) => d.id === appt.departmentId);
    if (!doctor || !patient) return { ok: false, message: 'Doctor or patient record not found.' };
    if (!doctor.active) {
      notifyToast(`${doctor.name} is currently inactive.`, 'error');
      return { ok: false, message: `${doctor.name} is inactive.` };
    }

    const nowISO = new Date().toISOString();
    const meta = state.queueMeta[doctor.id] ?? {
      doctorId: doctor.id,
      branchId: doctor.branchId,
      isPaused: false,
      delayMinutes: 0,
      lastUpdated: nowISO,
      nextTokenSequence: 1,
    };

    const seq = meta.nextTokenSequence;
    const tokenNumber = formatToken(seq);
    const snap = getDoctorQueueSnapshot(state, doctor.id);
    const aheadCount = snap ? snap.activeCount : 0;
    const estWait = aheadCount * doctor.consultationDuration + meta.delayMinutes;
    const initialExtendedStatus = meta.isPaused
      ? ('PAUSED' as const)
      : aheadCount <= 1
        ? ('APPROACHING' as const)
        : ('WAITING' as const);

    const existingVisit = state.visits.find(
      (v) => v.id === appt.visitId || v.appointmentId === appt.id
    );
    const visitId = existingVisit?.id ?? makeId('vis');
    const visitCode = existingVisit?.visitCode ?? `VIS-${1016 + state.visits.length}`;

    const newQueueEntry: QueueEntry = {
      id: makeId('q'),
      visitId,
      tokenNumber,
      tokenSequence: seq,
      hospitalId: appt.hospitalId,
      branchId: appt.branchId,
      doctorId: doctor.id,
      departmentId: doctor.departmentId,
      patientId: patient.id,
      type: 'appointment',
      priority: 'normal',
      appointmentId: appt.id,
      status: 'waiting',
      extendedStatus: initialExtendedStatus,
      reason: appt.reason,
      checkedInAt: nowISO,
    };

    const updatedVisit: VisitRecord = existingVisit
      ? {
          ...existingVisit,
          visitStatus: 'CHECKED_IN',
          consultationStatus: initialExtendedStatus,
          checkedInAt: nowISO,
          checkedInBy: staffName,
          queueEntryId: newQueueEntry.id,
        }
      : {
          id: visitId,
          visitCode,
          hospitalId: appt.hospitalId,
          branchId: appt.branchId,
          departmentId: appt.departmentId,
          doctorId: doctor.id,
          patientId: patient.id,
          visitType: 'appointment',
          appointmentId: appt.id,
          queueEntryId: newQueueEntry.id,
          visitStatus: 'CHECKED_IN',
          consultationStatus: initialExtendedStatus,
          reason: appt.reason,
          createdAt: nowISO,
          checkedInAt: nowISO,
          checkedInBy: staffName,
        };

    const notif = createNotification({
      category: 'checkin',
      type: 'patient-checkin',
      title: `Check-in Confirmed — Token ${tokenNumber}`,
      message: `Simulated Alert: ${patient.name} checked in at reception (${appt.bookingCode}) for ${doctor.name} (${department?.name ?? 'OPD'}, ${doctor.roomNumber}). Patients ahead: ${aheadCount} · Approx. wait: ~${estWait} min.`,
      recipientRole: 'patient',
      patientId: patient.id,
      doctorId: doctor.id,
      visitId,
      tokenNumber,
      dedupeKey: `${visitId}-checkin`,
      channel: 'SMS (Simulated)',
    });

    setState((prev) => {
      const nextVisits = existingVisit
        ? prev.visits.map((v) => (v.id === visitId ? updatedVisit : v))
        : [updatedVisit, ...prev.visits];

      const draft: MediFlowState = {
        ...prev,
        visits: nextVisits,
        appointments: prev.appointments.map((a) =>
          a.id === appt.id
            ? { ...a, status: 'checked-in' as const, queueEntryId: newQueueEntry.id, visitId }
            : a
        ),
        queueEntries: [...prev.queueEntries, newQueueEntry],
        queueMeta: {
          ...prev.queueMeta,
          [doctor.id]: {
            ...meta,
            nextTokenSequence: seq + 1,
            lastUpdated: nowISO,
          },
        },
        lastUpdated: nowISO,
      };
      const thresholdNotifs = buildQueueThresholdNotifications(draft, doctor.id);
      return {
        ...draft,
        notifications: appendUniqueNotifications(prev.notifications, [notif, ...thresholdNotifs]),
      };
    });

    notifyToast(`Checked in ${patient.name} → Token #${tokenNumber} (${doctor.name})`);
    return { ok: true, message: `Checked in with Token #${tokenNumber}.`, data: newQueueEntry };
  };

  // --- RECEPTIONIST-MANAGED WALK-IN REGISTRATION ---
  const registerWalkIn = (input: {
    patientId: string;
    doctorId: string;
    reason: string;
    priority?: 'normal' | 'emergency';
  }): ActionResult<{ queueEntry: QueueEntry; visit: VisitRecord }> => {
    const doctor = state.doctors.find((d) => d.id === input.doctorId);
    const patient = state.patients.find((p) => p.id === input.patientId);
    if (!doctor || !patient) return { ok: false, message: 'Select a valid patient and doctor.' };
    if (!doctor.active) return { ok: false, message: `${doctor.name} is inactive.` };

    const alreadyQueued = state.queueEntries.find(
      (q) =>
        q.patientId === patient.id &&
        q.doctorId === doctor.id &&
        (q.status === 'waiting' || q.status === 'in-consultation')
    );
    if (alreadyQueued) {
      const msg = `${patient.name} already holds Token #${alreadyQueued.tokenNumber} for ${doctor.name}.`;
      notifyToast(msg, 'warning');
      return { ok: false, message: msg };
    }

    const nowISO = new Date().toISOString();
    const meta = state.queueMeta[doctor.id] ?? {
      doctorId: doctor.id,
      branchId: doctor.branchId,
      isPaused: false,
      delayMinutes: 0,
      lastUpdated: nowISO,
      nextTokenSequence: 1,
    };
    const visitNum = 1016 + state.visits.length;
    const visitId = makeId('vis');
    const visitCode = `VIS-${visitNum}`;
    const priority = input.priority ?? 'normal';

    const seq = meta.nextTokenSequence;
    const tokenNumber = formatToken(seq);
    const snap = getDoctorQueueSnapshot(state, doctor.id);
    const aheadCount = priority === 'emergency' ? (snap?.currentEntry ? 1 : 0) : snap?.activeCount ?? 0;
    const estWait = aheadCount * doctor.consultationDuration + meta.delayMinutes;
    const initialExtendedStatus = meta.isPaused
      ? ('PAUSED' as const)
      : aheadCount <= 1
        ? ('APPROACHING' as const)
        : ('WAITING' as const);

    const newEntry: QueueEntry = {
      id: makeId('q'),
      visitId,
      tokenNumber,
      tokenSequence: seq,
      hospitalId: doctor.hospitalId,
      branchId: doctor.branchId,
      doctorId: doctor.id,
      departmentId: doctor.departmentId,
      patientId: patient.id,
      type: 'walk-in',
      priority,
      status: 'waiting',
      extendedStatus: initialExtendedStatus,
      reason: input.reason.trim() || 'Walk-in outpatient consultation',
      checkedInAt: nowISO,
    };

    const newVisit: VisitRecord = {
      id: visitId,
      visitCode,
      hospitalId: doctor.hospitalId,
      branchId: doctor.branchId,
      departmentId: doctor.departmentId,
      doctorId: doctor.id,
      patientId: patient.id,
      visitType: 'walk-in',
      queueEntryId: newEntry.id,
      visitStatus: 'CHECKED_IN',
      consultationStatus: initialExtendedStatus,
      reason: newEntry.reason,
      createdAt: nowISO,
      checkedInAt: nowISO,
      checkedInBy: session?.name ?? 'Receptionist Desk',
    };

    const notif = createNotification({
      category: 'checkin',
      type: 'patient-checkin',
      title: `Walk-in Token ${tokenNumber} Issued (${visitCode})`,
      message: `Simulated Alert: ${patient.name} joined ${doctor.name}’s queue as Token ${tokenNumber}${priority === 'emergency' ? ' [PRIORITY]' : ''}. Patients ahead: ${aheadCount} · Approx. wait: ~${estWait} min.`,
      recipientRole: 'patient',
      patientId: patient.id,
      doctorId: doctor.id,
      visitId,
      tokenNumber,
      dedupeKey: `${visitId}-walkin`,
      channel: 'SMS (Simulated)',
    });

    setState((prev) => {
      const draft: MediFlowState = {
        ...prev,
        visits: [newVisit, ...prev.visits],
        queueEntries: [...prev.queueEntries, newEntry],
        queueMeta: {
          ...prev.queueMeta,
          [doctor.id]: { ...meta, nextTokenSequence: seq + 1, lastUpdated: nowISO },
        },
        lastUpdated: nowISO,
      };
      const thresholdNotifs = buildQueueThresholdNotifications(draft, doctor.id);
      return {
        ...draft,
        notifications: appendUniqueNotifications(prev.notifications, [notif, ...thresholdNotifs]),
      };
    });

    notifyToast(`Walk-in Token #${tokenNumber} issued for ${patient.name}`);
    return {
      ok: true,
      message: `Token #${tokenNumber} issued.`,
      data: { queueEntry: newEntry, visit: newVisit },
    };
  };

  // --- LIVE QUEUE CONTROLS & AUTOMATIC PROGRESSION ---
  const callNextPatient = (doctorId: string): ActionResult<QueueEntry> => {
    const snap = getDoctorQueueSnapshot(state, doctorId);
    if (!snap) return { ok: false, message: 'Doctor queue not found.' };
    if (snap.meta.isPaused) {
      notifyToast('Queue is paused. Resume queue first.', 'warning');
      return { ok: false, message: 'Queue paused.' };
    }
    if (snap.currentEntry) {
      const msg = `Token #${snap.currentEntry.tokenNumber} is currently in consultation.`;
      notifyToast(msg, 'warning');
      return { ok: false, message: msg };
    }
    const next = snap.waitingEntries[0];
    if (!next) {
      notifyToast('No waiting patients in this queue.', 'info');
      return { ok: false, message: 'No waiting patients.' };
    }

    const nowISO = new Date().toISOString();
    const waitMins = Math.max(1, Math.round((Date.now() - new Date(next.checkedInAt).getTime()) / 60_000));

    setState((prev) => {
      const updatedEntries = prev.queueEntries.map((q) =>
        q.id === next.id
          ? {
              ...q,
              status: 'in-consultation' as const,
              extendedStatus: 'IN_CONSULTATION' as const,
              startedAt: nowISO,
              actualWaitMinutes: waitMins,
            }
          : q
      );
      const updatedVisits = next.visitId
        ? prev.visits.map((v) =>
            v.id === next.visitId ? { ...v, consultationStatus: 'IN_CONSULTATION' as const } : v
          )
        : prev.visits;
      const updatedAppts = next.appointmentId
        ? prev.appointments.map((a) =>
            a.id === next.appointmentId ? { ...a, status: 'in-consultation' as const } : a
          )
        : prev.appointments;

      const draft: MediFlowState = {
        ...prev,
        doctors: prev.doctors.map((d) =>
          d.id === doctorId ? { ...d, availability: 'busy' as const } : d
        ),
        appointments: updatedAppts,
        visits: updatedVisits,
        queueEntries: updatedEntries,
        queueMeta: {
          ...prev.queueMeta,
          [doctorId]: { ...snap.meta, lastUpdated: nowISO },
        },
        lastUpdated: nowISO,
      };
      const newNotifs = buildQueueThresholdNotifications(draft, doctorId);
      return { ...draft, notifications: appendUniqueNotifications(prev.notifications, newNotifs) };
    });

    notifyToast(`Now serving Token #${next.tokenNumber}`);
    return { ok: true, message: 'Called next.', data: next };
  };

  const startConsultation = (doctorId: string, entryId: string): ActionResult => {
    const snap = getDoctorQueueSnapshot(state, doctorId);
    if (!snap) return { ok: false, message: 'Doctor queue not found.' };
    if (snap.meta.isPaused) {
      notifyToast('Resume queue before starting consultation.', 'warning');
      return { ok: false, message: 'Paused.' };
    }
    if (snap.currentEntry) {
      notifyToast(`Complete Token #${snap.currentEntry.tokenNumber} first.`, 'error');
      return { ok: false, message: 'Simultaneous consultation blocked.' };
    }
    const target = state.queueEntries.find((q) => q.id === entryId && q.doctorId === doctorId);
    if (!target) return { ok: false, message: 'Queue entry not found.' };

    const nowISO = new Date().toISOString();
    const waitMins = Math.max(1, Math.round((Date.now() - new Date(target.checkedInAt).getTime()) / 60_000));

    setState((prev) => {
      const draft: MediFlowState = {
        ...prev,
        doctors: prev.doctors.map((d) =>
          d.id === doctorId ? { ...d, availability: 'busy' as const } : d
        ),
        queueEntries: prev.queueEntries.map((q) =>
          q.id === entryId
            ? {
                ...q,
                status: 'in-consultation' as const,
                extendedStatus: 'IN_CONSULTATION' as const,
                startedAt: nowISO,
                actualWaitMinutes: waitMins,
              }
            : q
        ),
        visits: target.visitId
          ? prev.visits.map((v) =>
              v.id === target.visitId ? { ...v, consultationStatus: 'IN_CONSULTATION' as const } : v
            )
          : prev.visits,
        appointments: target.appointmentId
          ? prev.appointments.map((a) =>
              a.id === target.appointmentId ? { ...a, status: 'in-consultation' as const } : a
            )
          : prev.appointments,
        queueMeta: {
          ...prev.queueMeta,
          [doctorId]: { ...snap.meta, lastUpdated: nowISO },
        },
        lastUpdated: nowISO,
      };
      const newNotifs = buildQueueThresholdNotifications(draft, doctorId);
      return { ...draft, notifications: appendUniqueNotifications(prev.notifications, newNotifs) };
    });

    notifyToast(`Started consultation for Token #${target.tokenNumber}`);
    return { ok: true, message: 'Consultation started.' };
  };

  const completeConsultation = (doctorId: string): ActionResult => {
    const snap = getDoctorQueueSnapshot(state, doctorId);
    if (!snap || !snap.currentEntry) {
      notifyToast('No active consultation to complete.', 'info');
      return { ok: false, message: 'No active consultation.' };
    }

    const completedEntry = snap.currentEntry;
    const nextWaiting = !snap.meta.isPaused ? snap.waitingEntries[0] ?? null : null;
    const nowISO = new Date().toISOString();
    const completedPat = state.patients.find((p) => p.id === completedEntry.patientId);

    setState((prev) => {
      let updatedEntries = prev.queueEntries.map((q) =>
        q.id === completedEntry.id
          ? {
              ...q,
              status: 'completed' as const,
              extendedStatus: 'COMPLETED' as const,
              completedAt: nowISO,
            }
          : q
      );

      let updatedAppts = completedEntry.appointmentId
        ? prev.appointments.map((a) =>
            a.id === completedEntry.appointmentId ? { ...a, status: 'completed' as const } : a
          )
        : prev.appointments;

      let updatedVisits = completedEntry.visitId
        ? prev.visits.map((v) => {
            if (v.id !== completedEntry.visitId) return v;
            const startMs = v.checkedInAt
              ? new Date(v.checkedInAt).getTime()
              : Date.now() - 20 * 60_000;
            const totalDurationMinutes = Math.max(5, Math.round((Date.now() - startMs) / 60_000));
            return {
              ...v,
              visitStatus: 'COMPLETED' as const,
              consultationStatus: 'COMPLETED' as const,
              consultationCompletedAt: nowISO,
              totalDurationMinutes,
            };
          })
        : prev.visits;

      if (nextWaiting) {
        const waitMins = Math.max(
          1,
          Math.round((Date.now() - new Date(nextWaiting.checkedInAt).getTime()) / 60_000)
        );
        updatedEntries = updatedEntries.map((q) =>
          q.id === nextWaiting.id
            ? {
                ...q,
                status: 'in-consultation' as const,
                extendedStatus: 'IN_CONSULTATION' as const,
                startedAt: nowISO,
                actualWaitMinutes: waitMins,
              }
            : q
        );
        if (nextWaiting.appointmentId) {
          updatedAppts = updatedAppts.map((a) =>
            a.id === nextWaiting.appointmentId ? { ...a, status: 'in-consultation' as const } : a
          );
        }
        if (nextWaiting.visitId) {
          updatedVisits = updatedVisits.map((v) =>
            v.id === nextWaiting.visitId
              ? { ...v, consultationStatus: 'IN_CONSULTATION' as const }
              : v
          );
        }
      }

      // Refresh extendedStatus for remaining waiting patients in this doctor's queue
      const remainingWaitingIds = updatedEntries
        .filter((q) => q.doctorId === doctorId && q.status === 'waiting')
        .sort((a, b) => {
          if (a.priority !== b.priority) return a.priority === 'emergency' ? -1 : 1;
          return a.tokenSequence - b.tokenSequence;
        })
        .map((q) => q.id);

      const approachingId = remainingWaitingIds[0];
      updatedEntries = updatedEntries.map((q) => {
        if (q.doctorId !== doctorId || q.status !== 'waiting') return q;
        const nextExt = snap.meta.isPaused
          ? ('PAUSED' as const)
          : q.id === approachingId
            ? ('APPROACHING' as const)
            : ('WAITING' as const);
        return { ...q, extendedStatus: nextExt };
      });

      const draft: MediFlowState = {
        ...prev,
        doctors: prev.doctors.map((d) =>
          d.id === doctorId
            ? { ...d, availability: nextWaiting ? ('busy' as const) : ('available' as const) }
            : d
        ),
        appointments: updatedAppts,
        visits: updatedVisits,
        queueEntries: updatedEntries,
        queueMeta: {
          ...prev.queueMeta,
          [doctorId]: { ...snap.meta, lastUpdated: nowISO },
        },
        lastUpdated: nowISO,
      };

      const consultDoneNotif = createNotification({
        category: 'consultation',
        type: 'consultation-completed',
        title: `Consultation Completed — Token ${completedEntry.tokenNumber}`,
        message: `Simulated Alert: ${completedPat?.name ?? 'Patient'}’s consultation with ${snap.doctor.name} is complete. Visit summary saved to Visit History.`,
        recipientRole: 'patient',
        patientId: completedEntry.patientId,
        doctorId,
        visitId: completedEntry.visitId,
        tokenNumber: completedEntry.tokenNumber,
        dedupeKey: `${completedEntry.id}-consult-done`,
        channel: 'App Push (Simulated)',
      });

      const thresholdNotifs = buildQueueThresholdNotifications(draft, doctorId);
      return {
        ...draft,
        notifications: appendUniqueNotifications(prev.notifications, [
          consultDoneNotif,
          ...thresholdNotifs,
        ]),
      };
    });

    notifyToast(
      nextWaiting
        ? `Consultation #${completedEntry.tokenNumber} completed · Queue advanced to #${nextWaiting.tokenNumber}`
        : `Consultation #${completedEntry.tokenNumber} completed · Queue clear`
    );
    return { ok: true, message: 'Consultation completed.' };
  };

  const skipPatient = (doctorId: string, entryId: string): ActionResult => {
    const entry = state.queueEntries.find((q) => q.id === entryId && q.doctorId === doctorId);
    if (!entry) return { ok: false, message: 'Entry not found.' };
    const nowISO = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      queueEntries: prev.queueEntries.map((q) =>
        q.id === entryId ? { ...q, status: 'skipped', extendedStatus: 'SKIPPED' } : q
      ),
      visits: entry.visitId
        ? prev.visits.map((v) => (v.id === entry.visitId ? { ...v, consultationStatus: 'SKIPPED' } : v))
        : prev.visits,
      lastUpdated: nowISO,
    }));
    notifyToast(`Skipped Token #${entry.tokenNumber}`, 'warning');
    return { ok: true, message: 'Skipped.' };
  };

  const markPatientAbsent = (doctorId: string, entryId: string): ActionResult => {
    const entry = state.queueEntries.find((q) => q.id === entryId && q.doctorId === doctorId);
    if (!entry) return { ok: false, message: 'Entry not found.' };
    const nowISO = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      queueEntries: prev.queueEntries.map((q) =>
        q.id === entryId ? { ...q, status: 'absent', extendedStatus: 'NO_SHOW' } : q
      ),
      visits: entry.visitId
        ? prev.visits.map((v) => (v.id === entry.visitId ? { ...v, consultationStatus: 'NO_SHOW' } : v))
        : prev.visits,
      lastUpdated: nowISO,
    }));
    notifyToast(`Marked Token #${entry.tokenNumber} No-Show`, 'warning');
    return { ok: true, message: 'Marked no-show.' };
  };

  const pauseQueue = (doctorId: string, reason = 'Temporary clinical pause'): ActionResult => {
    const doc = state.doctors.find((d) => d.id === doctorId);
    if (!doc) return { ok: false, message: 'Doctor not found.' };
    const nowISO = new Date().toISOString();
    const meta = state.queueMeta[doctorId] ?? {
      doctorId,
      branchId: doc.branchId,
      isPaused: false,
      delayMinutes: 0,
      lastUpdated: nowISO,
      nextTokenSequence: 1,
    };
    const waiting = state.queueEntries.filter((q) => q.doctorId === doctorId && q.status === 'waiting');
    const notifs = waiting.map((w) =>
      createNotification({
        category: 'queue',
        type: 'queue-paused',
        title: `Queue Paused — ${doc.name}`,
        message: `Simulated Alert: ${doc.name}’s queue is paused (${reason}). Token ${w.tokenNumber} holds its position.`,
        recipientRole: 'patient',
        patientId: w.patientId,
        doctorId,
        tokenNumber: w.tokenNumber,
        channel: 'App Push (Simulated)',
      })
    );

    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) => (d.id === doctorId ? { ...d, availability: 'on-break' } : d)),
      queueEntries: prev.queueEntries.map((q) =>
        q.doctorId === doctorId && q.status === 'waiting'
          ? { ...q, extendedStatus: 'PAUSED' as const }
          : q
      ),
      queueMeta: {
        ...prev.queueMeta,
        [doctorId]: { ...meta, isPaused: true, pauseReason: reason, lastUpdated: nowISO },
      },
      notifications: [...notifs, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Paused queue for ${doc.name}`, 'warning');
    return { ok: true, message: 'Paused.' };
  };

  const resumeQueue = (doctorId: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === doctorId);
    if (!doc) return { ok: false, message: 'Doctor not found.' };
    const nowISO = new Date().toISOString();
    const meta = state.queueMeta[doctorId];
    const hasCurrent = state.queueEntries.some(
      (q) => q.doctorId === doctorId && q.status === 'in-consultation'
    );
    const waiting = state.queueEntries
      .filter((q) => q.doctorId === doctorId && q.status === 'waiting')
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority === 'emergency' ? -1 : 1;
        return a.tokenSequence - b.tokenSequence;
      });
    const firstWaitingId = waiting[0]?.id;
    const resumeNotifs = waiting.map((w) =>
      createNotification({
        category: 'queue',
        type: 'queue-resumed',
        title: `Queue Resumed — ${doc.name}`,
        message: `Simulated Alert: ${doc.name} has resumed consultations. Token ${w.tokenNumber} is active in queue.`,
        recipientRole: 'patient',
        patientId: w.patientId,
        doctorId,
        tokenNumber: w.tokenNumber,
        channel: 'App Push (Simulated)',
      })
    );

    setState((prev) => ({
      ...prev,
      doctors: prev.doctors.map((d) =>
        d.id === doctorId ? { ...d, availability: hasCurrent ? 'busy' : 'available' } : d
      ),
      queueEntries: prev.queueEntries.map((q) =>
        q.doctorId === doctorId && q.status === 'waiting'
          ? { ...q, extendedStatus: q.id === firstWaitingId ? ('APPROACHING' as const) : ('WAITING' as const) }
          : q
      ),
      queueMeta: meta
        ? { ...prev.queueMeta, [doctorId]: { ...meta, isPaused: false, pauseReason: undefined, lastUpdated: nowISO } }
        : prev.queueMeta,
      notifications: [...resumeNotifs, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(`Resumed queue for ${doc.name}`);
    return { ok: true, message: 'Resumed.' };
  };

  const reportDoctorDelay = (doctorId: string, delayMinutes: number, reason: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === doctorId);
    if (!doc) return { ok: false, message: 'Doctor not found.' };
    const nowISO = new Date().toISOString();
    const nextDelay = Math.max(0, delayMinutes);
    const meta = state.queueMeta[doctorId] ?? {
      doctorId,
      branchId: doc.branchId,
      isPaused: false,
      delayMinutes: 0,
      lastUpdated: nowISO,
      nextTokenSequence: 1,
    };
    const waiting = state.queueEntries.filter((q) => q.doctorId === doctorId && q.status === 'waiting');
    const notifs = waiting.map((w) => {
      const pos = getPatientQueuePosition(state, w.id);
      const updatedEst = (pos?.patientsAhead ?? 1) * doc.consultationDuration + nextDelay;
      return createNotification({
        category: 'delay',
        type: 'doctor-delay',
        title: nextDelay > 0 ? `Doctor Delay (+${nextDelay}m) — ${doc.name}` : `Schedule Back On Time — ${doc.name}`,
        message:
          nextDelay > 0
            ? `Simulated Alert: ${doc.name} reported a ${nextDelay}-minute delay (${reason || 'extended clinical review'}). Updated approximate wait for Token ${w.tokenNumber}: ~${updatedEst} min.`
            : `Simulated Alert: ${doc.name} cleared the clinic delay. Updated approximate wait for Token ${w.tokenNumber}: ~${updatedEst} min.`,
        recipientRole: 'patient',
        patientId: w.patientId,
        doctorId,
        tokenNumber: w.tokenNumber,
        channel: 'SMS (Simulated)',
      });
    });

    setState((prev) => ({
      ...prev,
      queueMeta: {
        ...prev.queueMeta,
        [doctorId]: {
          ...meta,
          delayMinutes: nextDelay,
          delayReason: nextDelay > 0 ? reason : undefined,
          lastUpdated: nowISO,
        },
      },
      notifications: [...notifs, ...prev.notifications],
      lastUpdated: nowISO,
    }));
    notifyToast(nextDelay > 0 ? `Reported +${nextDelay}m delay (${waiting.length} notified)` : 'Cleared delay', nextDelay > 0 ? 'warning' : 'success');
    return { ok: true, message: 'Delay updated.' };
  };

  const updateQueuePolicy = (updates: Partial<QueuePolicy>): ActionResult => {
    setState((prev) => ({
      ...prev,
      queuePolicy: { ...prev.queuePolicy, ...updates },
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Queue policy configuration saved');
    return { ok: true, message: 'Policy updated.' };
  };

  // --- BED & ROOM MANAGEMENT ---
  const addBed = (bedInput: Omit<BedRecord, 'id' | 'lastUpdated'>): ActionResult<BedRecord> => {
    const newBed: BedRecord = { ...bedInput, id: makeId('bed'), lastUpdated: new Date().toISOString() };
    setState((prev) => ({ ...prev, beds: [...prev.beds, newBed], lastUpdated: new Date().toISOString() }));
    notifyToast(`Added bed ${newBed.code}`);
    return { ok: true, message: 'Bed added.', data: newBed };
  };

  const updateBedStatus = (bedId: string, status: BedStatus): ActionResult => {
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
      message: `Simulated Alert: ${pat?.name} admitted to ${bed.roomNumber} (${bed.floor}, ${bed.wing}). Use MediFlow Navigate for room directions.`,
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
    notifyToast('Approved family status notification sent (Simulated)');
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
    notifyToast('Pharmacy order marked PAID (Demo)');
    return { ok: true, message: 'Paid.' };
  };

  // --- PACKAGES & SERVICES ---
  const addPackage = (pkgInput: Omit<HospitalPackage, 'id'>): ActionResult<HospitalPackage> => {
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
    setState((prev) => ({
      ...prev,
      packages: prev.packages.map((p) => (p.id === id ? { ...p, ...updates } : p)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Package updated');
    return { ok: true, message: 'Updated.' };
  };

  const togglePackageActive = (id: string): ActionResult => {
    setState((prev) => ({
      ...prev,
      packages: prev.packages.map((p) => (p.id === id ? { ...p, active: !p.active } : p)),
      lastUpdated: new Date().toISOString(),
    }));
    notifyToast('Package availability updated', 'info');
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
  };

  const markAllNotificationsRead = () => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
    notifyToast('All notifications marked read', 'info');
  };

  const triggerDemoNotification = (type: NotificationType, doctorId?: string): ActionResult => {
    const doc = state.doctors.find((d) => d.id === (doctorId ?? state.selectedDoctorId)) ?? state.doctors[0];
    const pat = state.patients.find((p) => p.id === state.selectedPatientId) ?? state.patients[0];
    const categoryMap: Record<NotificationType, NotificationCategory> = {
      'appointment-confirmation': 'appointment',
      'appointment-cancellation': 'appointment',
      'patient-checkin': 'checkin',
      'five-ahead': 'queue',
      'three-ahead': 'queue',
      'one-ahead': 'queue',
      'your-turn': 'queue',
      'wait-estimate-updated': 'queue',
      'queue-paused': 'queue',
      'queue-resumed': 'queue',
      'doctor-delay': 'delay',
      'consultation-completed': 'consultation',
      'admission-update': 'admission',
      'discharge-update': 'discharge',
      'lab-report-ready': 'laboratory',
      'pharmacy-order-update': 'pharmacy',
      'package-enquiry': 'package',
    };
    const notif = createNotification({
      category: categoryMap[type],
      type,
      title: `Simulated ${type.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      message: `Simulated Alert: Demo notification generated for ${pat?.name ?? 'Patient'} (${doc?.name ?? 'Hospital Desk'}). No real SMS/WhatsApp message was sent.`,
      recipientRole: 'patient',
      patientId: pat?.id,
      doctorId: doc?.id,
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
    const fresh = createSeedData();
    setState(fresh);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // ignore
    }
    notifyToast('All demo hospital data reset to initial seed', 'info');
  };

  return (
    <MediFlowContext.Provider
      value={{
        state,
        activeHospital,
        activeBranch,
        metrics,
        session,
        toasts,
        dismissToast,
        notifyToast,
        loginAsAdmin,
        loginAsDoctor,
        activateDoctorInvitation,
        requestPatientOtp,
        verifyPatientOtp,
        registerAndLoginPatient,
        logout,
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
