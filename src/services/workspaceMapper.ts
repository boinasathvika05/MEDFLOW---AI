import type {
  Appointment,
  Department,
  Doctor,
  DoctorQueueMeta,
  DocumentAccessRequest,
  DocumentAccessSession,
  ExtendedQueueStatus,
  Hospital,
  HospitalAdminInvitation,
  HospitalApplication,
  HospitalBranch,
  HospitalPromotion,
  HospitalVerificationDocument,
  MediFlowState,
  MedicalDocumentCategory,
  NotificationCategory,
  NotificationItem,
  NotificationType,
  Patient,
  PatientDocument,
  PharmacyBranchStore,
  PharmacyInventoryItem,
  PromotionCategory,
  QueueEntry,
  QueueEntryStatus,
  SmartPharmacyOrder,
  SmartPharmacyOrderStatus,
  StaffMember,
  VisitRecord,
} from '../types/mediflow';

type Row = Record<string, any>;

const MONOGRAM_PALETTE = ['#0F7655', '#1D6B52', '#1F5E4B', '#16654A', '#275948', '#2E6A56', '#14533D'];

function pickMonogram(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length];
}

function mapBranchRow(r: Row): HospitalBranch {
  return {
    id: String(r.id),
    hospitalId: String(r.hospital_id),
    name: String(r.name || 'Main Branch'),
    code: String(r.branch_code || r.code || 'BR-01'),
    address: String(r.address || ''),
    city: String(r.city || ''),
    phone: String(r.phone || ''),
    opdHours: String(r.opd_hours || '08:00 AM – 08:00 PM'),
    emergencyHours: String(r.emergency_hours || '24×7'),
    floors: Array.isArray(r.floors) ? r.floors : ['Ground', 'Floor 1'],
    entrances: Array.isArray(r.entrances) ? r.entrances : ['Main Entrance'],
    exits: Array.isArray(r.exits) ? r.exits : ['Main Exit'],
    parkingInfo: String(r.parking_info || 'On-campus parking available'),
    buildings: Array.isArray(r.buildings) ? r.buildings : ['Main Block'],
    active: r.active !== false,
  };
}

function mapHospitalRow(r: Row): Hospital {
  const branches: HospitalBranch[] = Array.isArray(r.hospital_branches)
    ? r.hospital_branches.map(mapBranchRow)
    : [];
  return {
    id: String(r.id),
    mediflowRegNumber: r.mediflow_reg_number ? String(r.mediflow_reg_number) : undefined,
    legalName: r.legal_name ? String(r.legal_name) : undefined,
    name: String(r.display_name || r.legal_name || 'Hospital'),
    hospitalType: r.hospital_type ? String(r.hospital_type) : undefined,
    governmentRegNumber: r.government_reg_number ? String(r.government_reg_number) : undefined,
    registrationAuthority: r.registration_authority ? String(r.registration_authority) : undefined,
    tagline: String(r.tagline || r.hospital_type || 'Multi-Specialty Care'),
    address: String(r.address || ''),
    city: String(r.district || r.city || ''),
    state: r.state ? String(r.state) : undefined,
    district: r.district ? String(r.district) : undefined,
    pinCode: r.pin_code ? String(r.pin_code) : undefined,
    phone: String(r.official_phone || ''),
    email: String(r.official_email || ''),
    website: String(r.website || ''),
    opdHours: String(r.opd_hours || '08:00 AM – 08:00 PM'),
    emergencyHours: String(r.emergency_hours || '24×7 Emergency'),
    bedCount: Number(r.bed_count) || 0,
    accreditation: String(r.accreditation || r.registration_authority || 'Verified'),
    imageUrl: String(r.image_url || ''),
    facilities: Array.isArray(r.facilities) ? r.facilities : [],
    branches,
    onboardingStatus: (r.onboarding_status || 'APPROVED') as Hospital['onboardingStatus'],
    operationalActive: r.operational_active !== false,
    approvedAt: r.approved_at ? String(r.approved_at) : undefined,
    approvedByEmail: r.approved_by_email ? String(r.approved_by_email) : undefined,
  };
}

function mapDepartmentRow(r: Row): Department {
  return {
    id: String(r.id),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    name: String(r.name || 'Department'),
    code: String(r.code || String(r.name || 'DEPT').slice(0, 4).toUpperCase()),
    floor: String(r.floor || 'Ground'),
    wing: String(r.wing || 'Main'),
    description: String(r.description || ''),
    headDoctorId: r.head_doctor_id ? String(r.head_doctor_id) : undefined,
  };
}

function mapDoctorRow(r: Row): Doctor {
  const id = String(r.id);
  return {
    id,
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    name: String(r.full_name || r.name || 'Doctor'),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    specialization: String(r.specialization || 'General Medicine'),
    departmentId: String(r.department_id),
    experience: Number(r.experience_years ?? r.experience ?? 5),
    registrationNumber: String(r.registration_number || ''),
    consultationDuration: Number(r.consultation_duration_minutes ?? r.consultation_duration ?? 15),
    consultationFee: Number(r.consultation_fee ?? 100),
    workingDays: Array.isArray(r.working_days) ? r.working_days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    startTime: String(r.start_time || '09:00'),
    endTime: String(r.end_time || '17:00'),
    availability: (r.availability || 'available') as Doctor['availability'],
    active: r.active !== false,
    activated: r.active !== false,
    monogramBg: pickMonogram(id),
    roomNumber: String(r.room_number || 'OPD-1'),
  };
}

function mapStaffRow(r: Row): StaffMember {
  return {
    id: String(r.id),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    name: String(r.full_name || r.name || 'Staff Member'),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    staffRole: (r.staff_role || 'Receptionist') as StaffMember['staffRole'],
    departmentId: r.department_id ? String(r.department_id) : undefined,
    shift: String(r.shift || 'Morning (08:00 - 16:00)'),
    active: r.active !== false,
  };
}

function mapPatientRow(r: Row): Patient {
  return {
    id: String(r.id),
    mrn: String(r.hospital_mrn || r.global_mrn || `MRN-${String(r.id).slice(0, 6).toUpperCase()}`),
    name: String(r.full_name || r.name || 'Patient'),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    age: Number(r.age ?? 30),
    gender: (r.gender === 'Male' || r.gender === 'Non-binary' ? r.gender : 'Female') as Patient['gender'],
    bloodGroup: String(r.blood_group || 'Unknown'),
    dateOfBirth: String(r.date_of_birth || ''),
    address: String(r.address || ''),
    emergencyContact: String(r.emergency_contact || ''),
    preferredLanguage: (r.preferred_language || 'English') as Patient['preferredLanguage'],
    consentDataSharing: r.consent_data_sharing !== false,
    consentNotifications: r.consent_notifications !== false,
    caregivers: [],
    createdAt: String(r.created_at || new Date().toISOString()),
  };
}

function mapAppointmentRow(r: Row): Appointment {
  return {
    id: String(r.id),
    bookingCode: String(r.booking_code || `APT-${String(r.id).slice(0, 6).toUpperCase()}`),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    departmentId: String(r.department_id),
    doctorId: String(r.doctor_id),
    patientId: String(r.patient_id),
    date: String(r.appointment_date || ''),
    timeSlot: String(r.time_slot || ''),
    reason: String(r.reason || ''),
    status: (r.status || 'confirmed') as Appointment['status'],
    createdAt: String(r.created_at || new Date().toISOString()),
    queueEntryId: r.queue_entry_id ? String(r.queue_entry_id) : undefined,
    visitId: r.visit_id ? String(r.visit_id) : undefined,
  };
}

function mapVisitRow(r: Row): VisitRecord {
  return {
    id: String(r.id),
    visitCode: String(r.visit_code || `VIS-${String(r.id).slice(0, 6).toUpperCase()}`),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    departmentId: String(r.department_id),
    doctorId: String(r.doctor_id),
    patientId: String(r.patient_id),
    visitType: (r.visit_type === 'walk-in' ? 'walk-in' : 'appointment') as VisitRecord['visitType'],
    appointmentId: r.appointment_id ? String(r.appointment_id) : undefined,
    queueEntryId: r.queue_entry_id ? String(r.queue_entry_id) : undefined,
    visitStatus: (r.visit_status || 'SCHEDULED') as VisitRecord['visitStatus'],
    consultationStatus: (r.consultation_status || 'BOOKED') as ExtendedQueueStatus,
    reason: String(r.reason || ''),
    createdAt: String(r.created_at || new Date().toISOString()),
    checkedInAt: r.checked_in_at ? String(r.checked_in_at) : undefined,
    consultationCompletedAt: r.consultation_completed_at ? String(r.consultation_completed_at) : undefined,
  };
}

function mapQueueStatus(dbStatus: string): QueueEntryStatus {
  if (dbStatus === 'no-show') return 'absent';
  if (
    dbStatus === 'waiting' ||
    dbStatus === 'called' ||
    dbStatus === 'in-consultation' ||
    dbStatus === 'completed' ||
    dbStatus === 'skipped' ||
    dbStatus === 'absent'
  ) {
    return dbStatus;
  }
  return 'waiting';
}

function mapExtendedQueueStatus(dbStatus: string): ExtendedQueueStatus {
  const upper = dbStatus.toUpperCase().replace(/-/g, '_');
  const valid: ExtendedQueueStatus[] = [
    'BOOKED',
    'CHECKED_IN',
    'WAITING',
    'APPROACHING',
    'CALLED',
    'IN_CONSULTATION',
    'COMPLETED',
    'CANCELLED',
    'NO_SHOW',
    'SKIPPED',
    'PAUSED',
  ];
  return (valid.includes(upper as ExtendedQueueStatus) ? upper : 'WAITING') as ExtendedQueueStatus;
}

function mapQueueEntryRow(r: Row): QueueEntry {
  return {
    id: String(r.id),
    visitId: r.visit_id ? String(r.visit_id) : undefined,
    sessionId: r.session_id ? String(r.session_id) : undefined,
    tokenNumber: String(r.token_number || '001'),
    tokenSequence: Number(r.token_sequence ?? 1),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    doctorId: String(r.doctor_id),
    departmentId: String(r.department_id),
    patientId: String(r.patient_id),
    type: r.entry_type === 'walk-in' ? 'walk-in' : 'appointment',
    priority: r.priority === 'emergency' ? 'emergency' : 'normal',
    appointmentId: r.appointment_id ? String(r.appointment_id) : undefined,
    status: mapQueueStatus(String(r.status || 'waiting')),
    extendedStatus: mapExtendedQueueStatus(String(r.extended_status || r.status || 'WAITING')),
    reason: String(r.reason || ''),
    checkedInAt: String(r.checked_in_at || r.created_at || new Date().toISOString()),
    calledAt: r.called_at ? String(r.called_at) : undefined,
    startedAt: r.started_at ? String(r.started_at) : undefined,
    completedAt: r.completed_at ? String(r.completed_at) : undefined,
  };
}

function mapQueueSessionRows(rows: Row[]): Record<string, DoctorQueueMeta> {
  const out: Record<string, DoctorQueueMeta> = {};
  for (const r of rows) {
    const doctorId = String(r.doctor_id);
    out[doctorId] = {
      doctorId,
      hospitalId: String(r.hospital_id),
      branchId: String(r.branch_id),
      sessionId: String(r.id),
      sessionDate: r.session_date ? String(r.session_date) : undefined,
      sessionLabel: r.session_label ? String(r.session_label) : undefined,
      isPaused: Boolean(r.is_paused),
      pauseReason: r.pause_reason ? String(r.pause_reason) : undefined,
      pausedAt: r.paused_at ? String(r.paused_at) : undefined,
      delayMinutes: Number(r.delay_minutes ?? 0),
      delayReason: r.delay_reason ? String(r.delay_reason) : undefined,
      lastUpdated: String(r.updated_at || new Date().toISOString()),
      nextTokenSequence: Number(r.next_token_sequence ?? 0),
      revision: Number(r.revision ?? 0),
    };
  }
  return out;
}

function mapNotificationRow(r: Row): NotificationItem {
  return {
    id: String(r.id),
    category: (r.category || 'queue') as NotificationCategory,
    type: (r.notification_type || 'queue-position-updated') as NotificationType,
    title: String(r.title || 'Notification'),
    message: String(r.message || ''),
    recipientRole: (r.recipient_role === 'hospital_admin' ? 'admin' : r.recipient_role || 'patient') as NotificationItem['recipientRole'],
    patientId: r.patient_id ? String(r.patient_id) : undefined,
    doctorId: r.doctor_id ? String(r.doctor_id) : undefined,
    hospitalId: r.hospital_id ? String(r.hospital_id) : undefined,
    branchId: r.branch_id ? String(r.branch_id) : undefined,
    visitId: r.visit_id ? String(r.visit_id) : undefined,
    appointmentId: r.appointment_id ? String(r.appointment_id) : undefined,
    queueEntryId: r.queue_entry_id ? String(r.queue_entry_id) : undefined,
    tokenNumber: r.token_number ? String(r.token_number) : undefined,
    dedupeKey: r.dedupe_key ? String(r.dedupe_key) : undefined,
    createdAt: String(r.created_at || new Date().toISOString()),
    read: Boolean(r.read),
    channel: 'App Push (Simulated)',
  };
}

function mapPharmacyStoreRow(r: Row): PharmacyBranchStore {
  return {
    id: String(r.id),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    name: String(r.name || 'Hospital Pharmacy'),
    counterLocation: String(r.counter_location || 'Ground Floor'),
    phone: String(r.phone || ''),
    operatingHours: String(r.operating_hours || '08:00 AM – 10:00 PM'),
    homeDeliveryEnabled: r.home_delivery_enabled !== false,
    deliveryFeeDemo: Number(r.delivery_fee_cents ?? 0) / 100,
    taxRatePercent: Number(r.tax_rate_percent ?? 5),
    pharmacistName: String(r.pharmacist_name || 'Branch Pharmacist'),
    pharmacistEmail: String(r.pharmacist_email || ''),
  };
}

function mapPharmacyInventoryRow(r: Row): PharmacyInventoryItem {
  return {
    id: String(r.id),
    medicineId: String(r.medicine_id || r.id),
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    pharmacyId: String(r.pharmacy_store_id),
    name: String(r.medicine_name || 'Medicine'),
    genericName: String(r.generic_name || r.medicine_name || ''),
    brand: String(r.brand || 'Hospital Formulary'),
    category: String(r.category || 'General'),
    strength: String(r.strength || ''),
    dosageForm: String(r.dosage_form || 'Tablet'),
    batchNumber: String(r.batch_number || 'BATCH-01'),
    expiryDate: String(r.expiry_date || ''),
    availableQuantity: Number(r.quantity_on_hand ?? 0),
    reservedQuantity: Number(r.reserved_quantity ?? 0),
    reorderLevel: Number(r.reorder_threshold ?? 10),
    unitPrice: Number(r.unit_price_cents ?? 0) / 100,
    requiresPrescription: Boolean(r.prescription_required),
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

function mapPharmacyOrderRow(r: Row, patients: Patient[], stores: PharmacyBranchStore[]): SmartPharmacyOrder {
  const patient = patients.find((p) => p.id === String(r.patient_id));
  const store = stores.find((s) => s.id === String(r.pharmacy_store_id));
  const rawStatus = String(r.status || 'REQUESTED');
  const statusMap: Record<string, SmartPharmacyOrderStatus> = {
    SUBMITTED: 'REQUESTED',
    REQUESTED: 'REQUESTED',
    UNDER_REVIEW: 'UNDER_REVIEW',
    APPROVED: 'APPROVED',
    PARTIALLY_APPROVED: 'PARTIALLY_APPROVED',
    REJECTED: 'REJECTED',
    AWAITING_PAYMENT: 'AWAITING_PAYMENT',
    PAID: 'PAID',
    PREPARING: 'PREPARING',
    READY_FOR_PICKUP: 'READY_FOR_PICKUP',
    OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
    COMPLETED: 'COMPLETED',
    CANCELLED: 'CANCELLED',
  };
  const items = Array.isArray(r.pharmacy_order_items)
    ? r.pharmacy_order_items.map((item: Row) => ({
        id: String(item.id),
        inventoryItemId: String(item.inventory_item_id || ''),
        medicineId: String(item.inventory_item_id || ''),
        medicineName: String(item.medicine_name || 'Medicine'),
        genericName: String(item.generic_name || ''),
        strength: String(item.strength || ''),
        dosageForm: String(item.dosage_form || 'Unit'),
        requiresPrescription: Boolean(item.prescription_required),
        requestedQty: Number(item.requested_quantity ?? 1),
        approvedQty: Number(item.approved_quantity ?? item.requested_quantity ?? 1),
        unitPrice: Number(item.unit_price_cents ?? 0) / 100,
        lineTotal: (Number(item.approved_quantity ?? item.requested_quantity ?? 1) * Number(item.unit_price_cents ?? 0)) / 100,
      }))
    : [];

  return {
    id: String(r.id),
    orderNumber: String(r.order_code || `RX-${String(r.id).slice(0, 6).toUpperCase()}`),
    patientId: String(r.patient_id),
    patientName: patient?.name || 'Patient',
    hospitalId: String(r.hospital_id),
    branchId: String(r.branch_id),
    pharmacyId: String(r.pharmacy_store_id),
    pharmacyName: store?.name || 'Hospital Pharmacy',
    orderMethod: r.order_method === 'UPLOAD_PRESCRIPTION' ? 'UPLOAD_PRESCRIPTION' : 'SEARCH_MEDICINES',
    fulfilmentMode: r.fulfilment_mode === 'HOME_DELIVERY' ? 'HOME_DELIVERY' : 'PICKUP',
    status: statusMap[rawStatus] || 'REQUESTED',
    items,
    patientInstructions: r.patient_notes ? String(r.patient_notes) : undefined,
    pharmacistNotes: r.pharmacist_notes ? String(r.pharmacist_notes) : undefined,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
    paymentStatus: r.payment_status === 'PAID' || rawStatus === 'PAID' || rawStatus === 'COMPLETED' ? 'PAID' : 'UNPAID',
    stockReserved: Boolean(r.stock_reserved),
    stockDeducted: Boolean(r.stock_deducted),
    createdAt: String(r.created_at || new Date().toISOString()),
    updatedAt: String(r.updated_at || r.created_at || new Date().toISOString()),
    history: [],
  };
}

function mapPatientDocumentRow(r: Row): PatientDocument {
  return {
    id: String(r.id),
    patientId: String(r.patient_id),
    hospitalId: r.hospital_id ? String(r.hospital_id) : undefined,
    branchId: r.branch_id ? String(r.branch_id) : undefined,
    title: String(r.title || r.file_name || 'Medical Record'),
    category: (r.category || 'Other Medical Documents') as PatientDocument['category'],
    date: String(r.document_date || String(r.created_at || '').slice(0, 10)),
    uploadedAt: String(r.created_at || new Date().toISOString()),
    issuedBy: String(r.uploaded_by_role || 'patient'),
    uploadedById: r.uploaded_by_uid ? String(r.uploaded_by_uid) : undefined,
    uploadedByRole: (r.uploaded_by_role === 'hospital_admin' ? 'admin' : r.uploaded_by_role || 'patient') as PatientDocument['uploadedByRole'],
    summary: String(r.summary || ''),
    fileName: r.file_name ? String(r.file_name) : undefined,
    mimeType: r.mime_type as PatientDocument['mimeType'],
    fileSizeBytes: Number(r.file_size_bytes ?? 0) || undefined,
    storagePath: r.storage_path ? String(r.storage_path) : undefined,
    isPrivate: r.is_private !== false,
    authorizedForPatient: true,
    doctorId: r.doctor_id ? String(r.doctor_id) : undefined,
  };
}

function mapDocRequestRow(
  r: Row,
  doctors: Doctor[],
  departments: Department[],
  hospitals: Hospital[]
): DocumentAccessRequest {
  const doc = doctors.find((d) => d.id === String(r.doctor_id));
  const dept = departments.find((d) => d.id === String(r.department_id));
  const hosp = hospitals.find((h) => h.id === String(r.hospital_id));
  const branch = hosp?.branches.find((b) => b.id === String(r.branch_id));
  const rawStatus = String(r.status || 'PENDING');
  return {
    id: String(r.id),
    patientId: String(r.patient_id),
    doctorId: String(r.doctor_id),
    doctorName: doc?.name || 'Doctor',
    departmentId: String(r.department_id || ''),
    departmentName: dept?.name || 'Clinical Department',
    hospitalId: String(r.hospital_id),
    hospitalName: hosp?.name || 'Hospital',
    branchId: String(r.branch_id),
    branchName: branch?.name || 'Branch',
    requestedCategories: (Array.isArray(r.requested_categories) ? r.requested_categories : []) as MedicalDocumentCategory[],
    approvedCategories: (Array.isArray(r.approved_categories) ? r.approved_categories : []) as MedicalDocumentCategory[],
    reason: String(r.reason || 'Clinical review'),
    status: (rawStatus === 'PENDING' ? 'PENDING_PATIENT_APPROVAL' : rawStatus) as DocumentAccessRequest['status'],
    createdAt: String(r.created_at || new Date().toISOString()),
    updatedAt: String(r.updated_at || r.created_at || new Date().toISOString()),
    patientRespondedAt: r.patient_responded_at ? String(r.patient_responded_at) : undefined,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
  };
}

function mapDocSessionRow(
  r: Row,
  doctors: Doctor[],
  hospitals: Hospital[]
): DocumentAccessSession {
  const doc = doctors.find((d) => d.id === String(r.doctor_id));
  const hosp = hospitals.find((h) => h.id === String(r.hospital_id));
  const branch = hosp?.branches.find((b) => b.id === String(r.branch_id));
  return {
    id: String(r.id),
    requestId: String(r.request_id),
    approvalId: String(r.approval_id || ''),
    authCodeId: String(r.auth_code_id || ''),
    patientId: String(r.patient_id),
    doctorId: String(r.doctor_id),
    doctorName: doc?.name || 'Doctor',
    departmentName: doc?.specialization || 'Clinical Department',
    hospitalId: String(r.hospital_id),
    hospitalName: hosp?.name || 'Hospital',
    branchId: String(r.branch_id),
    branchName: branch?.name || 'Branch',
    approvedCategories: (Array.isArray(r.approved_categories) ? r.approved_categories : []) as MedicalDocumentCategory[],
    retrievedDocumentIds: [],
    retrievedAt: String(r.verified_at || r.created_at || new Date().toISOString()),
    expiresAt: String(r.expires_at || new Date().toISOString()),
    revokedAt: r.revoked_at ? String(r.revoked_at) : undefined,
    status: (r.status || 'ACTIVE') as DocumentAccessSession['status'],
  };
}

function mapApplicationRow(r: Row): HospitalApplication {
  return {
    id: String(r.id),
    hospitalId: r.hospital_id ? String(r.hospital_id) : undefined,
    mediflowRegNumber: r.mediflow_reg_number ? String(r.mediflow_reg_number) : undefined,
    legalName: String(r.legal_name || ''),
    displayName: String(r.display_name || ''),
    hospitalType: String(r.hospital_type || 'Multi-Specialty Hospital'),
    governmentRegNumber: String(r.government_reg_number || ''),
    registrationAuthority: String(r.registration_authority || ''),
    address: String(r.address || ''),
    state: String(r.state || ''),
    district: String(r.district || ''),
    pinCode: String(r.pin_code || ''),
    officialEmail: String(r.official_email || ''),
    officialPhone: String(r.official_phone || ''),
    representativeName: String(r.applicant_name || ''),
    representativeDesignation: String(r.applicant_role || 'Director'),
    representativeEmail: String(r.applicant_email || r.official_email || ''),
    representativePhone: String(r.applicant_phone || r.official_phone || ''),
    branchCount: Number(r.branch_count ?? 1),
    status: (r.status || 'SUBMITTED') as HospitalApplication['status'],
    reviewerNotes: r.reviewer_notes ? String(r.reviewer_notes) : undefined,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
    additionalDocsRequestNote: r.additional_docs_requested_note ? String(r.additional_docs_requested_note) : undefined,
    checklist: {
      legalEntityVerified: Boolean(r.legal_entity_verified),
      registrationNumberVerified: Boolean(r.registration_number_verified),
      addressVerified: Boolean(r.address_verified),
      representativeAuthorized: Boolean(r.representative_authorized),
      licencesValid: Boolean(r.licences_valid),
    },
    createdAt: String(r.created_at || new Date().toISOString()),
    submittedAt: r.submitted_at ? String(r.submitted_at) : undefined,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : undefined,
    reviewedByEmail: r.reviewed_by_email ? String(r.reviewed_by_email) : undefined,
    updatedAt: String(r.updated_at || r.created_at || new Date().toISOString()),
  };
}

function mapHospitalDocRow(r: Row): HospitalVerificationDocument {
  return {
    id: String(r.id),
    applicationId: String(r.application_id),
    hospitalId: r.hospital_id ? String(r.hospital_id) : undefined,
    documentType: (r.document_type || 'HOSPITAL_REGISTRATION_CERTIFICATE') as HospitalVerificationDocument['documentType'],
    fileName: String(r.file_name || 'document.pdf'),
    mimeType: String(r.mime_type || 'application/pdf'),
    fileSizeBytes: Number(r.file_size_bytes ?? 0),
    storageBucket: String(r.storage_bucket || 'hospital-verification-docs'),
    storageKey: String(r.storage_path || ''),
    uploadedAt: String(r.uploaded_at || r.created_at || new Date().toISOString()),
    verificationStatus: (r.verification_status || 'PENDING_VERIFICATION') as HospitalVerificationDocument['verificationStatus'],
    reviewerNotes: r.reviewer_notes ? String(r.reviewer_notes) : undefined,
    versionNumber: Number(r.version_number ?? 1),
  };
}

function mapAdminInvitationRow(r: Row, hospitals: Hospital[]): HospitalAdminInvitation {
  const hosp = hospitals.find((h) => h.id === String(r.hospital_id));
  return {
    id: String(r.id),
    hospitalId: String(r.hospital_id),
    hospitalName: hosp?.name || 'Hospital',
    mediflowRegNumber: hosp?.mediflowRegNumber,
    email: String(r.email || ''),
    inviteeName: String(r.invitee_name || r.email || 'Hospital Admin'),
    inviteToken: String(r.invite_token || ''),
    requiresEmailVerification: true,
    requiresMfa: true,
    emailVerified: Boolean(r.email_verified),
    mfaEnrolled: Boolean(r.mfa_enrolled),
    status: (r.status || 'PENDING') as HospitalAdminInvitation['status'],
    invitedByEmail: String(r.invited_by_email || ''),
    invitedAt: String(r.created_at || new Date().toISOString()),
    expiresAt: String(r.expires_at || new Date(Date.now() + 7 * 86400_000).toISOString()),
    activatedAt: r.activated_at ? String(r.activated_at) : undefined,
    revokedAt: r.revoked_at ? String(r.revoked_at) : undefined,
  };
}

function mapPromotionRow(r: Row): HospitalPromotion {
  return {
    id: String(r.id),
    hospitalId: String(r.hospital_id),
    branchId: r.branch_id ? String(r.branch_id) : undefined,
    title: String(r.title || 'Hospital Announcement'),
    description: String(r.description || ''),
    category: (r.category || 'hospital-announcement') as PromotionCategory,
    imageUrl: r.image_url ? String(r.image_url) : undefined,
    ctaLabel: r.cta_label ? String(r.cta_label) : undefined,
    validFrom: String(r.valid_from || ''),
    validUntil: String(r.valid_until || ''),
    active: r.active !== false,
    createdByEmail: String(r.created_by_email || ''),
    createdAt: String(r.created_at || new Date().toISOString()),
  };
}

/**
 * Merges authoritative PostgreSQL rows returned by `/api/workspace/bootstrap` or
 * `/api/workspace/reconcile` into `MediFlowState` while leaving unrequested slices untouched.
 */
export function applyWorkspaceTables(
  prev: MediFlowState,
  tables: Record<string, unknown[]>
): MediFlowState {
  const next: MediFlowState = { ...prev, lastUpdated: new Date().toISOString() };

  if (Array.isArray(tables.hospitals)) {
    next.hospitals = (tables.hospitals as Row[]).map(mapHospitalRow);
  }

  if (Array.isArray(tables.hospital_branches)) {
    const branchesByHospital = new Map<string, HospitalBranch[]>();
    for (const row of tables.hospital_branches as Row[]) {
      const mapped = mapBranchRow(row);
      const list = branchesByHospital.get(mapped.hospitalId) || [];
      list.push(mapped);
      branchesByHospital.set(mapped.hospitalId, list);
    }
    next.hospitals = next.hospitals.map((h) => {
      const fetched = branchesByHospital.get(h.id);
      return fetched ? { ...h, branches: fetched } : h;
    });
  }

  if (Array.isArray(tables.hospitals) || Array.isArray(tables.hospital_branches)) {
    const hasActiveHosp = next.hospitals.some((h) => h.id === next.activeHospitalId);
    if (!hasActiveHosp && next.hospitals.length > 0) {
      next.activeHospitalId = next.hospitals[0].id;
      next.activeBranchId = next.hospitals[0].branches[0]?.id || '';
    } else if (hasActiveHosp) {
      const activeHosp = next.hospitals.find((h) => h.id === next.activeHospitalId);
      if (activeHosp && !activeHosp.branches.some((b) => b.id === next.activeBranchId)) {
        next.activeBranchId = activeHosp.branches[0]?.id || '';
      }
    }
  }

  if (Array.isArray(tables.departments)) {
    next.departments = (tables.departments as Row[]).map(mapDepartmentRow);
  }
  if (Array.isArray(tables.doctors)) {
    next.doctors = (tables.doctors as Row[]).map(mapDoctorRow);
  }
  if (Array.isArray(tables.staff)) {
    next.staff = (tables.staff as Row[]).map(mapStaffRow);
  }
  if (Array.isArray(tables.patients)) {
    next.patients = (tables.patients as Row[]).map(mapPatientRow);
  }
  if (Array.isArray(tables.appointments)) {
    next.appointments = (tables.appointments as Row[]).map(mapAppointmentRow);
  }
  if (Array.isArray(tables.visits)) {
    next.visits = (tables.visits as Row[]).map(mapVisitRow);
  }
  if (Array.isArray(tables.queue_sessions)) {
    next.queueMeta = mapQueueSessionRows(tables.queue_sessions as Row[]);
  }
  if (Array.isArray(tables.queue_entries)) {
    next.queueEntries = (tables.queue_entries as Row[]).map(mapQueueEntryRow);
  }
  if (Array.isArray(tables.notifications)) {
    next.notifications = (tables.notifications as Row[]).map(mapNotificationRow);
  }
  if (Array.isArray(tables.pharmacy_stores)) {
    next.pharmacyStores = (tables.pharmacy_stores as Row[]).map(mapPharmacyStoreRow);
  }
  if (Array.isArray(tables.pharmacy_inventory_items)) {
    next.pharmacyInventory = (tables.pharmacy_inventory_items as Row[]).map(mapPharmacyInventoryRow);
  }
  if (Array.isArray(tables.pharmacy_orders)) {
    next.smartPharmacyOrders = (tables.pharmacy_orders as Row[]).map((r) =>
      mapPharmacyOrderRow(r, next.patients, next.pharmacyStores)
    );
  }
  if (Array.isArray(tables.patient_medical_documents)) {
    next.documents = (tables.patient_medical_documents as Row[]).map(mapPatientDocumentRow);
  }
  if (Array.isArray(tables.document_access_requests)) {
    next.documentAccessRequests = (tables.document_access_requests as Row[]).map((r) =>
      mapDocRequestRow(r, next.doctors, next.departments, next.hospitals)
    );
  }
  if (Array.isArray(tables.document_access_sessions)) {
    next.documentAccessSessions = (tables.document_access_sessions as Row[]).map((r) =>
      mapDocSessionRow(r, next.doctors, next.hospitals)
    );
  }
  if (Array.isArray(tables.hospital_applications)) {
    next.hospitalApplications = (tables.hospital_applications as Row[]).map(mapApplicationRow);
  }
  if (Array.isArray(tables.hospital_documents)) {
    next.hospitalDocuments = (tables.hospital_documents as Row[]).map(mapHospitalDocRow);
  }
  if (Array.isArray(tables.hospital_admin_invitations)) {
    next.hospitalAdminInvitations = (tables.hospital_admin_invitations as Row[]).map((r) =>
      mapAdminInvitationRow(r, next.hospitals)
    );
  }
  if (Array.isArray(tables.hospital_promotions)) {
    next.hospitalPromotions = (tables.hospital_promotions as Row[]).map(mapPromotionRow);
  }

  return next;
}
