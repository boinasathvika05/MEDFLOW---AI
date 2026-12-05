import {
  Appointment,
  AuthSession,
  Department,
  Doctor,
  DoctorQueueMeta,
  Hospital,
  HospitalBranch,
  MediFlowState,
  NotificationItem,
  Patient,
  PatientDocument,
  PharmacyBranchStore,
  PharmacyInventoryItem,
  PlatformAuditLog,
  QueueEntry,
  SmartPharmacyOrder,
  StaffMember,
  UserRole,
  VisitRecord,
} from '../types/mediflow';
import { createSeedData, getTodayISO } from '../data/seedData';
import type { DemoRole, DemoServerState } from './demoApiClient';

export function mapDemoRoleToUiRole(role: DemoRole): UserRole {
  switch (role) {
    case 'platform_super_admin':
      return 'super-admin';
    case 'hospital_admin':
      return 'admin';
    case 'receptionist':
      return 'receptionist';
    case 'doctor':
      return 'doctor';
    case 'pharmacist':
      return 'pharmacist';
    case 'patient':
    default:
      return 'patient';
  }
}

export function mapDemoSessionToAuthSession(
  demoSession: DemoServerState['session']
): AuthSession {
  const uiRole = mapDemoRoleToUiRole(demoSession.role);
  const userId =
    uiRole === 'doctor'
      ? demoSession.doctorId || demoSession.uid
      : uiRole === 'patient'
        ? demoSession.patientId || demoSession.uid
        : demoSession.uid;

  return {
    role: uiRole,
    userId,
    name: demoSession.name,
    email: demoSession.email,
    hospitalId: demoSession.hospitalId,
    branchId: demoSession.branchId,
    loggedInAt: new Date().toISOString(),
    emailVerified: true,
    mfaVerified: true,
    firebaseUid: demoSession.uid,
    mode: 'simulated-demo',
  };
}

/**
 * Hydrates the full MediFlowState with Sunrise Multispeciality Hospital live server demo data
 * so all 6 existing portals (Super Admin, Hospital Admin, Receptionist, Doctor, Pharmacist, Patient)
 * immediately display and operate on WaitLessTurn's isolated demo tenant.
 */
export function buildMediFlowStateFromDemoServer(
  serverState: DemoServerState
): MediFlowState {
  const base = createSeedData();
  const h = serverState.hospital;
  const today = getTodayISO();

  const branch: HospitalBranch = {
    id: h.branchId,
    hospitalId: h.id,
    name: h.branchName,
    code: 'HYD-MAIN',
    address: h.address,
    city: 'Hyderabad',
    phone: '+91 40 2300 1000',
    opdHours: h.operatingHours,
    emergencyHours: '24/7 Emergency Care',
    floors: ['Ground Floor', 'Floor 1', 'Floor 2'],
    entrances: ['Main Outpatient Entrance', 'Emergency Entrance'],
    exits: ['Main Atrium Exit', 'Pharmacy Wing Exit'],
    parkingInfo: 'Multi-level patient & visitor parking (Gate 2)',
    buildings: ['Main Clinical Block'],
    active: true,
  };

  const hospital: Hospital = {
    id: h.id,
    mediflowRegNumber: h.registrationNumber,
    legalName: `${h.name} Pvt. Ltd.`,
    name: h.name,
    hospitalType: 'Multispeciality Hospital',
    governmentRegNumber: 'TS-MED-2026-88421',
    registrationAuthority: 'Telangana Clinical Establishments Authority',
    tagline: 'WaitLessTurn Live Demo — Smart Queue & Multi-Portal Healthcare Operations',
    address: h.address,
    city: 'Hyderabad',
    state: 'Telangana',
    district: 'Hyderabad',
    pinCode: '500081',
    phone: '+91 40 2300 1000',
    email: 'admin.demo@waitlessturn.test',
    website: 'https://waitlessturn.test',
    opdHours: h.operatingHours,
    emergencyHours: '24/7 Emergency & Trauma',
    bedCount: 180,
    accreditation: 'NABH Accredited (Demo Tenant)',
    imageUrl: base.hospitals[0]?.imageUrl || '',
    facilities: [
      'Live Queue Management',
      'Outpatient Clinics',
      '24/7 Pharmacy',
      'Digital Medical Records',
      'Diagnostics & Lab',
    ],
    branches: [branch],
    onboardingStatus: 'APPROVED',
    operationalActive: true,
    approvedAt: serverState.lastResetAt,
    approvedByEmail: 'platform.demo@waitlessturn.test',
    primaryAdminEmail: 'admin.demo@waitlessturn.test',
  };

  const departments: Department[] = h.departments.map((d) => ({
    id: d.id,
    hospitalId: d.hospitalId,
    branchId: d.branchId,
    name: d.name,
    code: d.code,
    floor: d.floor,
    wing: d.wing,
    description: d.description,
  }));

  const doctorMonograms = ['#2563EB', '#0F766E', '#7C3AED', '#EA580C'];
  const doctors: Doctor[] = serverState.doctors.map((d, idx) => ({
    id: d.id,
    hospitalId: d.hospitalId,
    branchId: d.branchId,
    name: d.name,
    email: d.email,
    phone: d.phone,
    specialization: d.specialization,
    departmentId: d.departmentId,
    experience: 9 + idx * 2,
    registrationNumber: `TSMC-${20150 + idx}`,
    consultationDuration: d.avgConsultationMinutes,
    consultationFee: d.consultationFeeInr,
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    startTime: '09:00',
    endTime: '20:00',
    availability:
      d.availability === 'In Consultation'
        ? 'busy'
        : d.availability === 'On Break'
          ? 'on-break'
          : d.availability === 'Off Duty'
            ? 'off-duty'
            : 'available',
    active: true,
    activated: true,
    monogramBg: doctorMonograms[idx % doctorMonograms.length],
    roomNumber: d.roomNumber,
  }));

  const staff: StaffMember[] = [
    {
      id: 'demo-staff-reception',
      hospitalId: h.id,
      branchId: h.branchId,
      name: 'Priya Sharma',
      email: 'reception.demo@waitlessturn.test',
      phone: '+91 40 2300 1101',
      staffRole: 'Receptionist',
      shift: '09:00 AM – 08:00 PM',
      active: true,
    },
    {
      id: 'demo-staff-pharmacy',
      hospitalId: h.id,
      branchId: h.branchId,
      name: 'Rahul Verma',
      email: 'pharmacy.demo@waitlessturn.test',
      phone: '+91 40 2300 1102',
      staffRole: 'Pharmacist',
      departmentId: 'demo-dept-pharm',
      shift: '09:00 AM – 08:00 PM',
      active: true,
    },
  ];

  // Include placeholder queue patients (Demo Patient 3/4/5) if referenced in live queue
  const queueExtraPatients: Patient[] = [
    { id: 'demo-pat-queue-3', mrn: 'PAT-Q003', name: 'Demo Patient 3', email: 'demo.p3@waitlessturn.test', phone: '9000000013' },
    { id: 'demo-pat-queue-4', mrn: 'PAT-Q004', name: 'Demo Patient 4', email: 'demo.p4@waitlessturn.test', phone: '9000000014' },
    { id: 'demo-pat-queue-5', mrn: 'PAT-Q005', name: 'Demo Patient 5', email: 'demo.p5@waitlessturn.test', phone: '9000000015' },
  ].map((p) => ({
    ...p,
    age: 35,
    gender: 'Male' as const,
    bloodGroup: 'O+',
    dateOfBirth: '1991-05-12',
    address: 'Hyderabad, Telangana, India',
    emergencyContact: '9000000099',
    consentDataSharing: true,
    consentNotifications: true,
    caregivers: [],
    createdAt: serverState.lastResetAt,
  }));

  const patients: Patient[] = [
    ...serverState.patients.map((p) => ({
      id: p.id,
      mrn: p.code,
      name: p.name,
      email: p.email,
      phone: p.phone,
      age: p.age,
      gender: p.gender,
      bloodGroup: p.bloodGroup,
      dateOfBirth: `${new Date().getFullYear() - p.age}-04-15`,
      address: 'Hyderabad, Telangana, India',
      emergencyContact: '9000000099',
      notes: `Registration Status: ${p.approvalStatus}${p.rejectionOrSuspensionReason ? ` — ${p.rejectionOrSuspensionReason}` : ''}`,
      consentDataSharing: p.approvalStatus === 'Approved',
      consentNotifications: true,
      caregivers: [],
      createdAt: p.createdAt,
    })),
    ...(serverState.session.role !== 'patient' ? queueExtraPatients : []),
  ];

  const appointments: Appointment[] = serverState.appointments.map((a) => ({
    id: a.id,
    bookingCode: a.bookingCode,
    hospitalId: a.hospitalId,
    branchId: a.branchId,
    departmentId: a.departmentId,
    doctorId: a.doctorId,
    patientId: a.patientId,
    date: a.date,
    timeSlot: a.timeSlot,
    reason: a.reason,
    status:
      a.status === 'Checked In'
        ? 'checked-in'
        : a.status === 'In Consultation'
          ? 'in-consultation'
          : a.status === 'Completed'
            ? 'completed'
            : a.status === 'Cancelled'
              ? 'cancelled'
              : 'confirmed',
    createdAt: a.createdAt,
    queueEntryId: a.queueEntryId,
  }));

  const queueEntries: QueueEntry[] = serverState.queueEntries
    .filter((q) => q.status !== 'Cancelled')
    .map((q) => ({
      id: q.id,
      sessionDate: today,
      tokenNumber: q.token,
      tokenSequence: q.tokenSequence,
      hospitalId: q.hospitalId,
      branchId: q.branchId,
      doctorId: q.doctorId,
      departmentId:
        departments.find((d) => d.name === q.departmentName)?.id || 'demo-dept-genmed',
      patientId: q.patientId,
      type: q.appointmentId ? 'appointment' : 'walk-in',
      priority: 'normal',
      appointmentId: q.appointmentId,
      status:
        q.status === 'In Consultation'
          ? 'in-consultation'
          : q.status === 'Completed'
            ? 'completed'
            : 'waiting',
      extendedStatus:
        q.status === 'In Consultation'
          ? 'IN_CONSULTATION'
          : q.status === 'Completed'
            ? 'COMPLETED'
            : q.queuePosition === 1
              ? 'APPROACHING'
              : 'WAITING',
      reason: 'Outpatient Consultation',
      checkedInAt: q.checkedInAt,
      startedAt: q.startedAt,
      completedAt: q.completedAt,
    }));

  const queueMeta: Record<string, DoctorQueueMeta> = {};
  for (const doc of doctors) {
    queueMeta[doc.id] = {
      doctorId: doc.id,
      hospitalId: h.id,
      branchId: h.branchId,
      sessionDate: today,
      sessionLabel: 'OPD Morning & Evening',
      isPaused: false,
      delayMinutes: 0,
      lastUpdated: new Date().toISOString(),
      nextTokenSequence: queueEntries.length + 1,
    };
  }

  const visits: VisitRecord[] = appointments.map((a) => ({
    id: `vis-${a.id}`,
    visitCode: a.bookingCode,
    hospitalId: a.hospitalId,
    branchId: a.branchId,
    departmentId: a.departmentId,
    doctorId: a.doctorId,
    patientId: a.patientId,
    visitType: 'appointment',
    appointmentId: a.id,
    queueEntryId: a.queueEntryId,
    visitStatus:
      a.status === 'completed'
        ? 'COMPLETED'
        : a.status === 'cancelled'
          ? 'CANCELLED'
          : a.status === 'checked-in' || a.status === 'in-consultation'
            ? 'CHECKED_IN'
            : 'SCHEDULED',
    consultationStatus:
      a.status === 'completed'
        ? 'COMPLETED'
        : a.status === 'in-consultation'
          ? 'IN_CONSULTATION'
          : a.status === 'checked-in'
            ? 'WAITING'
            : 'BOOKED',
    reason: a.reason,
    createdAt: a.createdAt,
  }));

  const pharmacyStore: PharmacyBranchStore = {
    id: 'demo-pharmacy-store-hyd',
    hospitalId: h.id,
    branchId: h.branchId,
    name: 'Sunrise Central Pharmacy — Hyderabad Main',
    counterLocation: 'Ground Floor, Main Atrium',
    phone: '+91 40 2300 1102',
    operatingHours: h.operatingHours,
    homeDeliveryEnabled: true,
    deliveryFeeDemo: 30,
    taxRatePercent: 5,
    pharmacistName: 'Rahul Verma',
    pharmacistEmail: 'pharmacy.demo@waitlessturn.test',
  };

  const pharmacyInventory: PharmacyInventoryItem[] = serverState.pharmacyInventory.map((inv) => ({
    id: inv.id,
    medicineId: inv.id,
    hospitalId: inv.hospitalId,
    branchId: inv.branchId,
    pharmacyId: pharmacyStore.id,
    name: inv.name,
    genericName: inv.name,
    brand: 'Sunrise Formulary',
    category: inv.category,
    strength: inv.name.split(' ').slice(-1)[0] || 'Standard',
    dosageForm: 'Tablet',
    batchNumber: `SRH-${inv.id.slice(-4).toUpperCase()}`,
    expiryDate: '2027-12-31',
    availableQuantity: inv.stock,
    reservedQuantity: 0,
    reorderLevel: inv.reorderLevel,
    unitPrice: inv.priceInr,
    requiresPrescription: true,
    updatedAt: inv.updatedAt,
  }));

  const smartPharmacyOrders: SmartPharmacyOrder[] = serverState.pharmacyOrders.map((ord) => ({
    id: ord.id,
    orderNumber: ord.orderCode,
    patientId: ord.patientId,
    patientName: ord.patientName,
    hospitalId: h.id,
    branchId: h.branchId,
    pharmacyId: pharmacyStore.id,
    pharmacyName: pharmacyStore.name,
    orderMethod: 'UPLOAD_PRESCRIPTION',
    fulfilmentMode: 'PICKUP',
    status:
      ord.status === 'Dispensed'
        ? 'COMPLETED'
        : ord.status === 'Preparing'
          ? 'PREPARING'
          : ord.status === 'In Review'
            ? 'UNDER_REVIEW'
            : 'REQUESTED',
    items: ord.items.map((item, idx) => ({
      id: `${ord.id}-item-${idx}`,
      inventoryItemId: item.inventoryItemId,
      medicineId: item.inventoryItemId,
      medicineName: item.medicineName,
      genericName: item.medicineName,
      strength: item.dosage,
      dosageForm: 'Tablet',
      requiresPrescription: true,
      requestedQty: item.quantity,
      approvedQty: item.quantity,
      unitPrice: item.unitPriceInr,
      lineTotal: item.quantity * item.unitPriceInr,
    })),
    pharmacistNotes: ord.notes,
    paymentStatus: ord.status === 'Dispensed' ? 'PAID' : 'UNPAID',
    stockReserved: ord.status === 'Preparing',
    stockDeducted: ord.status === 'Dispensed',
    createdAt: ord.createdAt,
    updatedAt: ord.updatedAt,
    history: [
      {
        id: `${ord.id}-hist-1`,
        status: ord.status === 'Dispensed' ? 'COMPLETED' : 'REQUESTED',
        actorName: ord.dispensedBy || ord.doctorName,
        actorRole: ord.dispensedBy ? 'pharmacist' : 'doctor',
        note: `Rx ${ord.rxNumber} · Status: ${ord.status}`,
        timestampUtc: ord.updatedAt,
      },
    ],
  }));

  const documents: PatientDocument[] = serverState.documents.map((doc) => ({
    id: doc.id,
    patientId: doc.patientId,
    hospitalId: doc.hospitalId,
    branchId: doc.branchId,
    title: doc.title,
    category: 'Laboratory Reports',
    normalizedCategory: 'Laboratory Reports',
    date: doc.createdAt.slice(0, 10),
    uploadedAt: doc.createdAt,
    issuedBy: h.name,
    uploadedById: doc.uploadedByUid,
    uploadedByName: doc.uploadedByName,
    uploadedByRole: 'patient',
    summary: `Private encrypted demo record (${doc.fileName}) · Authorized doctors: ${doc.authorizedDoctorIds.length}`,
    fileName: doc.fileName,
    fileSizeBytes: doc.fileSizeBytes,
    storagePath: doc.storageKey,
    isPrivate: true,
    authorizedForPatient: true,
  }));

  const notifications: NotificationItem[] = serverState.notifications.map((n) => ({
    id: n.id,
    category:
      n.eventType.includes('PHARMACY') || n.eventType.includes('PRESCRIPTION') || n.eventType.includes('MEDICINES')
        ? 'pharmacy'
        : n.eventType.includes('QUEUE') || n.eventType.includes('TURN')
          ? 'queue'
          : n.eventType.includes('CONSULTATION')
            ? 'consultation'
            : n.eventType.includes('CHECKED_IN')
              ? 'checkin'
              : 'appointment',
    type: 'queue-position-updated',
    title: n.title,
    message: n.message,
    recipientRole: n.recipientRoles.includes('patient')
      ? 'patient'
      : n.recipientRoles.includes('pharmacist')
        ? 'pharmacist'
        : n.recipientRoles.includes('doctor')
          ? 'doctor'
          : n.recipientRoles.includes('receptionist')
            ? 'receptionist'
            : 'admin',
    patientId: n.patientId,
    doctorId: n.doctorId,
    hospitalId: h.id,
    hospitalName: h.name,
    branchId: h.branchId,
    branchName: h.branchName,
    createdAt: n.createdAt,
    read: n.readByUids.includes(serverState.session.uid),
    channel: 'App Push (Simulated)',
  }));

  const platformAuditLogs: PlatformAuditLog[] = serverState.auditLogs.map((l) => ({
    id: l.id,
    actorEmail: l.actorEmail,
    actorRole: mapDemoRoleToUiRole(l.actorRole),
    action: l.action,
    targetType: 'security',
    targetId: l.targetId,
    hospitalId: h.id,
    summary: l.summary,
    createdAt: l.createdAt,
  }));

  return {
    ...base,
    hospitals: [hospital],
    activeHospitalId: h.id,
    activeBranchId: h.branchId,
    departments,
    doctors,
    staff,
    patients,
    appointments,
    visits,
    queueEntries,
    queueMeta,
    pharmacyStores: [pharmacyStore],
    pharmacyInventory,
    smartPharmacyOrders,
    documents,
    notifications,
    platformAuditLogs,
    selectedDoctorId: serverState.session.doctorId || doctors[0]?.id || 'demo-doc-ananya',
    selectedPatientId: serverState.session.patientId || patients[0]?.id || 'demo-pat-kiran',
    lastUpdated: new Date().toISOString(),
  };
}
