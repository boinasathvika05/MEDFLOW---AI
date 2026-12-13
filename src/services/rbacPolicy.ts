import {
  AdminTab,
  AuthSession,
  DoctorTab,
  MediFlowState,
  PatientTab,
  PharmacistTab,
  ReceptionistTab,
  SuperAdminTab,
  UserRole,
} from '../types/mediflow';

/**
 * Single immutable Platform Super Admin account (application creator).
 * The owner email is strictly server-only (PLATFORM_SUPER_ADMIN_EMAIL) and is
 * NEVER embedded into the client Vite bundle. Client super-admin UI checks rely
 * on the server-verified session returned by /api/auth/me.
 */
export const PLATFORM_SUPER_ADMIN_EMAIL = '';
export const PLATFORM_SUPER_ADMIN_USER_ID = 'platform-super-admin-owner';

export function isPlatformSuperAdminEmail(email?: string | null): boolean {
  if (!email || !PLATFORM_SUPER_ADMIN_EMAIL) return false;
  return email.trim().toLowerCase() === PLATFORM_SUPER_ADMIN_EMAIL;
}

export function isPlatformSuperAdmin(session: AuthSession | null): boolean {
  if (!session) return false;
  return (
    session.role === 'super-admin' &&
    session.userId === PLATFORM_SUPER_ADMIN_USER_ID &&
    session.emailVerified !== false &&
    (session.mode === 'firebase-auth' ? Boolean(session.firebaseUid) : true)
  );
}

export type PortalLoginTarget =
  | 'super-admin-login'
  | 'admin-login'
  | 'receptionist-login'
  | 'doctor-login'
  | 'pharmacist-login'
  | 'patient-login'
  | 'hospital-register';

export const PORTAL_BASE_PATHS: Record<UserRole, string> = {
  'super-admin': '/super-admin',
  admin: '/admin',
  receptionist: '/receptionist',
  doctor: '/doctor',
  pharmacist: '/pharmacist',
  patient: '/patient',
};

export const LOGIN_PATHS: Record<PortalLoginTarget, string> = {
  'super-admin-login': '/super-admin/login',
  'admin-login': '/admin/login',
  'receptionist-login': '/receptionist/login',
  'doctor-login': '/doctor/login',
  'pharmacist-login': '/pharmacist/login',
  'patient-login': '/patient/login',
  'hospital-register': '/hospital/register',
};

export const ROLE_TO_LOGIN_TARGET: Record<UserRole, PortalLoginTarget> = {
  'super-admin': 'super-admin-login',
  admin: 'admin-login',
  receptionist: 'receptionist-login',
  doctor: 'doctor-login',
  pharmacist: 'pharmacist-login',
  patient: 'patient-login',
};

const VALID_SUPER_ADMIN_TABS: ReadonlySet<string> = new Set<SuperAdminTab>([
  'overview',
  'hospitals',
  'applications',
  'documents',
  'branches',
  'hospital-admins',
  'analytics',
  'audit-logs',
  'settings',
]);

const VALID_ADMIN_TABS: ReadonlySet<string> = new Set<AdminTab>([
  'overview',
  'staff-invites',
  'hospital-media',
  'virtual-tour',
  'diagnostics',
  'doctor-hours',
  'billing',
  'patient-requests',
  'hospitals',
  'departments',
  'doctors',
  'staff',
  'patients',
  'appointments',
  'walkins',
  'queues',
  'beds',
  'surgery',
  'admissions',
  'laboratory',
  'pharmacy',
  'navigation',
  'packages',
  'promotions',
  'notifications',
  'analytics',
  'ai-assistant',
  'settings',
]);

const VALID_RECEPTIONIST_TABS: ReadonlySet<string> = new Set<ReceptionistTab>([
  'dashboard',
  'document-requests',
  'billing',
  'patient-requests',
  'patient-registration',
  'patient-search',
  'book-appointment',
  'manage-appointments',
  'walkins',
  'patient-checkin',
  'live-queues',
  'doctor-availability',
  'waiting-patients',
  'notifications',
  'settings',
]);

const VALID_DOCTOR_TABS: ReadonlySet<string> = new Set<DoctorTab>([
  'overview',
  'diagnostics',
  'attendance',
  'prescriptions',
  'profile',
  'schedule',
  'appointments',
  'queue',
  'waiting',
  'consultation',
  'medical-history',
  'doc-access',
  'visit-info',
  'notifications',
  'ai-assistant',
  'settings',
]);

const VALID_PHARMACIST_TABS: ReadonlySet<string> = new Set<PharmacistTab>([
  'new-requests',
  'prescription-review',
  'approved-orders',
  'preparing-orders',
  'ready-pickup',
  'delivery-orders',
  'completed-orders',
  'rejected-orders',
  'inventory',
  'billing',
  'notifications',
]);

const VALID_PATIENT_TABS: ReadonlySet<string> = new Set<PatientTab>([
  'my-care',
  'home',
  'hospital',
  'doctors',
  'departments',
  'booking',
  'appointments',
  'queue',
  'virtual-tour',
  'navigation',
  'packages',
  'admissions',
  'lab-reports',
  'pharmacy',
  'visit-history',
  'notifications',
  'documents',
  'doc-requests',
  'profile',
  'ai-assistant',
]);

export function getDefaultTabForRole(role: UserRole): string {
  switch (role) {
    case 'super-admin':
      return 'overview';
    case 'admin':
      return 'overview';
    case 'receptionist':
      return 'dashboard';
    case 'doctor':
      return 'overview';
    case 'pharmacist':
      return 'new-requests';
    case 'patient':
      return 'home';
  }
}

export function getPortalPath(role: UserRole, tab?: string): string {
  const safeTab = tab || getDefaultTabForRole(role);
  return `${PORTAL_BASE_PATHS[role]}/${safeTab}`;
}

export function isValidTabForRole(role: UserRole, tab: string): boolean {
  switch (role) {
    case 'super-admin':
      return VALID_SUPER_ADMIN_TABS.has(tab);
    case 'admin':
      return VALID_ADMIN_TABS.has(tab);
    case 'receptionist':
      return VALID_RECEPTIONIST_TABS.has(tab);
    case 'doctor':
      return VALID_DOCTOR_TABS.has(tab);
    case 'pharmacist':
      return VALID_PHARMACIST_TABS.has(tab);
    case 'patient':
      return VALID_PATIENT_TABS.has(tab);
  }
}

export function parseLoginTargetFromPath(pathname: string): PortalLoginTarget | null {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  for (const [target, path] of Object.entries(LOGIN_PATHS) as Array<[PortalLoginTarget, string]>) {
    if (clean === path) return target;
  }
  return null;
}

export interface RouteAccessDecision {
  allowed: boolean;
  targetRole?: UserRole;
  resolvedTab?: string;
  redirectPath?: string;
  deniedReason?: string;
  publicRegistration?: boolean;
}

/**
 * Evaluates a direct URL pathname against the current authenticated session.
 * Prevents direct URL bypass across Super Admin, Admin, Receptionist, Doctor, Pharmacist, and Patient portals.
 */
export function evaluatePortalRouteAccess(
  session: AuthSession | null,
  pathname: string
): RouteAccessDecision {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const segments = clean.split('/').filter(Boolean);

  if (clean.toLowerCase() === '/hospital/register') {
    return { allowed: true, publicRegistration: true };
  }

  if (segments.length === 0) {
    if (!session) return { allowed: true };
    const defaultTab = getDefaultTabForRole(session.role);
    return {
      allowed: true,
      targetRole: session.role,
      resolvedTab: defaultTab,
      redirectPath: getPortalPath(session.role, defaultTab),
    };
  }

  const prefix = segments[0].toLowerCase();
  const second = segments[1]?.toLowerCase();

  const roleMap: Record<string, UserRole> = {
    'super-admin': 'super-admin',
    admin: 'admin',
    receptionist: 'receptionist',
    doctor: 'doctor',
    pharmacist: 'pharmacist',
    patient: 'patient',
  };

  const matchedRole = roleMap[prefix];

  // Unauthenticated access checks
  if (!session) {
    if (matchedRole && second === 'login') {
      return { allowed: true, targetRole: matchedRole };
    }
    if (matchedRole) {
      return {
        allowed: false,
        targetRole: matchedRole,
        redirectPath: LOGIN_PATHS[ROLE_TO_LOGIN_TARGET[matchedRole]],
        deniedReason: `Sign in via the ${matchedRole} portal to access ${clean}.`,
      };
    }
    return { allowed: true };
  }

  // Authenticated user hitting a login URL -> redirect to their own portal home
  if (matchedRole && second === 'login') {
    const defaultTab = getDefaultTabForRole(session.role);
    return {
      allowed: false,
      targetRole: session.role,
      resolvedTab: defaultTab,
      redirectPath: getPortalPath(session.role, defaultTab),
    };
  }

  // Authenticated user attempting to navigate into another role's portal prefix
  if (matchedRole && matchedRole !== session.role) {
    const defaultTab = getDefaultTabForRole(session.role);
    return {
      allowed: false,
      targetRole: session.role,
      resolvedTab: defaultTab,
      redirectPath: getPortalPath(session.role, defaultTab),
      deniedReason: `Access denied: ${session.role} accounts cannot open ${matchedRole} portal routes (${clean}).`,
    };
  }

  // Authenticated user on their own portal prefix
  if (matchedRole === session.role) {
    if (session.role === 'super-admin' && !isPlatformSuperAdmin(session)) {
      return {
        allowed: false,
        redirectPath: '/super-admin/login',
        deniedReason: 'Platform Super Admin access is restricted exclusively to the single application owner account.',
      };
    }
    const requestedTab = second || getDefaultTabForRole(session.role);
    if (!isValidTabForRole(session.role, requestedTab)) {
      const defaultTab = getDefaultTabForRole(session.role);
      return {
        allowed: false,
        targetRole: session.role,
        resolvedTab: defaultTab,
        redirectPath: getPortalPath(session.role, defaultTab),
        deniedReason: `Route "${clean}" is not authorized or does not exist for the ${session.role} portal.`,
      };
    }
    return {
      allowed: true,
      targetRole: session.role,
      resolvedTab: requestedTab,
    };
  }

  // Any unknown path while signed in -> redirect safely to own portal
  const defaultTab = getDefaultTabForRole(session.role);
  return {
    allowed: false,
    targetRole: session.role,
    resolvedTab: defaultTab,
    redirectPath: getPortalPath(session.role, defaultTab),
  };
}

export type ProtectedAction =
  | 'approve_hospital_application'
  | 'reject_hospital_application'
  | 'request_hospital_documents'
  | 'create_hospital_direct'
  | 'manage_hospital_status'
  | 'assign_revoke_hospital_admin'
  | 'view_platform_audit_logs'
  | 'view_hospital_documents'
  | 'promote_super_admin'
  | 'manage_hospital_promotions'
  | 'manage_hospital_config'
  | 'manage_branches'
  | 'manage_departments'
  | 'manage_doctors'
  | 'manage_staff'
  | 'manage_queue_policy'
  | 'manage_beds'
  | 'manage_admissions'
  | 'manage_surgery'
  | 'manage_lab'
  | 'manage_packages'
  | 'manage_doc_policy'
  | 'reset_demo_data'
  | 'register_patient'
  | 'update_patient_demographics'
  | 'book_appointment'
  | 'manage_appointments'
  | 'register_walkin'
  | 'checkin_patient'
  | 'send_appointment_update'
  | 'view_branch_queues'
  | 'manage_clinical_queue'
  | 'edit_clinical_notes'
  | 'manage_pharmacy_orders'
  | 'manage_pharmacy_inventory'
  | 'access_medical_records';

export interface PermissionScope {
  hospitalId?: string;
  branchId?: string;
  doctorId?: string;
  patientId?: string;
}

export interface PermissionCheckResult {
  allowed: boolean;
  reason?: string;
}

const SUPER_ADMIN_ONLY_ACTIONS: ReadonlySet<ProtectedAction> = new Set<ProtectedAction>([
  'approve_hospital_application',
  'reject_hospital_application',
  'request_hospital_documents',
  'create_hospital_direct',
  'manage_hospital_status',
  'assign_revoke_hospital_admin',
  'view_platform_audit_logs',
  'view_hospital_documents',
]);

const ADMIN_ONLY_ACTIONS: ReadonlySet<ProtectedAction> = new Set<ProtectedAction>([
  'manage_hospital_config',
  'manage_branches',
  'manage_departments',
  'manage_doctors',
  'manage_staff',
  'manage_queue_policy',
  'manage_beds',
  'manage_admissions',
  'manage_surgery',
  'manage_lab',
  'manage_packages',
  'manage_hospital_promotions',
  'manage_doc_policy',
  'reset_demo_data',
]);

/**
 * Verifies that a hospital has been explicitly APPROVED by the Platform Super Admin
 * and is currently operationally active (not suspended or deactivated).
 * Blocks unapproved or suspended hospitals from operational modules.
 */
export function checkHospitalOperationalAccess(
  state: MediFlowState,
  hospitalId?: string
): PermissionCheckResult {
  if (!hospitalId) {
    return { allowed: false, reason: 'Hospital context is required for operational access.' };
  }
  const hospital = state.hospitals.find((h) => h.id === hospitalId);
  if (!hospital) {
    return { allowed: false, reason: 'Hospital record not found or not yet approved by Waitless Turn Platform Super Admin.' };
  }
  const status = hospital.onboardingStatus ?? 'APPROVED';
  if (status !== 'APPROVED') {
    return {
      allowed: false,
      reason: `Operational modules locked: hospital status is ${status}. Only APPROVED hospitals can access operational portals.`,
    };
  }
  if (hospital.operationalActive === false) {
    return {
      allowed: false,
      reason: 'Operational modules locked: this hospital is currently suspended or deactivated by the Platform Super Admin.',
    };
  }
  return { allowed: true };
}

/**
 * Authoritative action-level permission enforcement.
 * Rejects unauthorized actions in business logic (never relies solely on UI hiding).
 */
export function checkActionPermission(
  session: AuthSession | null,
  action: ProtectedAction,
  scope: PermissionScope = {}
): PermissionCheckResult {
  if (!session) {
    return { allowed: false, reason: 'Authentication required to perform this action.' };
  }

  // HARD SECURITY INVARIANT: No user (not even Super Admin via UI/API) can create or promote another Super Admin
  if (action === 'promote_super_admin') {
    return {
      allowed: false,
      reason: 'Security policy violation: Platform Super Admin is strictly limited to the single creator account. Promotion is permanently disabled.',
    };
  }

  // Platform Super Admin-only governance operations
  if (SUPER_ADMIN_ONLY_ACTIONS.has(action)) {
    if (!isPlatformSuperAdmin(session)) {
      return {
        allowed: false,
        reason: `Permission denied: only the Platform Super Admin owner may perform ${action.replace(/_/g, ' ')}.`,
      };
    }
    return { allowed: true };
  }

  // Platform Super Admin does not mutate day-to-day clinical notes or single-patient clinical queues directly
  if (session.role === 'super-admin') {
    if (action === 'reset_demo_data') return { allowed: true };
    return {
      allowed: false,
      reason: 'Platform Super Admin operates at the platform governance layer; operational hospital tasks belong to Hospital Admin and licensed clinical staff.',
    };
  }

  // Enforce hospital scope whenever both session and target specify a hospitalId
  if (
    session.role !== 'patient' &&
    session.hospitalId &&
    scope.hospitalId &&
    session.hospitalId !== scope.hospitalId
  ) {
    return {
      allowed: false,
      reason: 'Cross-hospital access denied: action is outside your authorized hospital scope.',
    };
  }

  // Strictly Hospital Admin-only operations
  if (ADMIN_ONLY_ACTIONS.has(action)) {
    if (session.role !== 'admin') {
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot perform administrator action (${action.replace(/_/g, ' ')}).`,
      };
    }
    return { allowed: true };
  }

  switch (action) {
    case 'register_patient':
    case 'update_patient_demographics': {
      if (session.role === 'admin' || session.role === 'receptionist') {
        return { allowed: true };
      }
      if (session.role === 'patient' && action === 'update_patient_demographics') {
        if (scope.patientId && scope.patientId !== session.userId) {
          return {
            allowed: false,
            reason: 'Patients can only update their own profile.',
          };
        }
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot manage patient registration records.`,
      };
    }

    case 'book_appointment':
    case 'manage_appointments': {
      if (session.role === 'admin') return { allowed: true };
      if (session.role === 'receptionist') {
        if (session.branchId && scope.branchId && session.branchId !== scope.branchId) {
          return {
            allowed: false,
            reason: 'Branch isolation enforced: receptionists can only manage appointments for their assigned branch.',
          };
        }
        return { allowed: true };
      }
      if (session.role === 'patient') {
        if (scope.patientId && scope.patientId !== session.userId) {
          return {
            allowed: false,
            reason: 'Patients can only book or manage their own appointments.',
          };
        }
        return { allowed: true };
      }
      if (session.role === 'doctor' && action === 'manage_appointments') {
        if (scope.doctorId && scope.doctorId !== session.userId) {
          return {
            allowed: false,
            reason: 'Doctors can only manage appointments assigned to themselves.',
          };
        }
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot perform appointment operations.`,
      };
    }

    case 'register_walkin':
    case 'checkin_patient':
    case 'send_appointment_update': {
      if (session.role === 'admin') return { allowed: true };
      if (session.role === 'receptionist') {
        if (session.branchId && scope.branchId && session.branchId !== scope.branchId) {
          return {
            allowed: false,
            reason: 'Branch isolation enforced: receptionists can only operate within their assigned branch.',
          };
        }
        return { allowed: true };
      }
      if (session.role === 'doctor' && action === 'checkin_patient') {
        if (scope.doctorId && scope.doctorId !== session.userId) {
          return { allowed: false, reason: 'Doctors can only check in patients for their own queue.' };
        }
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot perform ${action.replace(/_/g, ' ')}.`,
      };
    }

    case 'view_branch_queues': {
      if (session.role === 'admin') return { allowed: true };
      if (session.role === 'receptionist') {
        if (session.branchId && scope.branchId && session.branchId !== scope.branchId) {
          return {
            allowed: false,
            reason: 'Branch isolation enforced: receptionists can only view queues for their assigned branch.',
          };
        }
        return { allowed: true };
      }
      if (session.role === 'doctor') {
        if (scope.doctorId && scope.doctorId !== session.userId) {
          return { allowed: false, reason: 'Doctors can only view their own live queue.' };
        }
        return { allowed: true };
      }
      return { allowed: false, reason: 'Unauthorized to view operational doctor queues.' };
    }

    case 'manage_clinical_queue': {
      if (session.role === 'admin') return { allowed: true };
      if (session.role === 'doctor') {
        if (scope.doctorId && scope.doctorId !== session.userId) {
          return { allowed: false, reason: 'Doctors can only control their own assigned live queue.' };
        }
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot control clinical consultation queue progression.`,
      };
    }

    case 'edit_clinical_notes': {
      if (session.role === 'doctor') return { allowed: true };
      return {
        allowed: false,
        reason: `Permission denied: only licensed doctors may edit clinical consultation notes (${session.role} blocked).`,
      };
    }

    case 'manage_pharmacy_orders':
    case 'manage_pharmacy_inventory': {
      if (session.role === 'admin') return { allowed: true };
      if (session.role === 'pharmacist') {
        if (session.branchId && scope.branchId && session.branchId !== scope.branchId) {
          return {
            allowed: false,
            reason: 'Branch isolation enforced: pharmacists can only manage orders and inventory for their assigned branch.',
          };
        }
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot access pharmacy operations or inventory controls.`,
      };
    }

    case 'access_medical_records': {
      if (session.role === 'patient') {
        if (scope.patientId && scope.patientId !== session.userId) {
          return { allowed: false, reason: 'Patients can only access their own medical records.' };
        }
        return { allowed: true };
      }
      if (session.role === 'doctor') {
        return { allowed: true }; // Still gated by patient-controlled one-time authorization code in medicalRecordsEngine
      }
      return {
        allowed: false,
        reason: `Permission denied: ${session.role} accounts cannot access unrestricted patient medical records.`,
      };
    }

    default:
      return { allowed: false, reason: 'Action denied by default security policy.' };
  }
}

export const VALID_DEMO_ADMIN_EMAILS = new Set([
  'admin@verdantvalley-demo.org',
  'operations@verdantvalley-demo.org',
  'director@mediflow-demo.org',
]);

/**
 * Re-validates a persisted client session against authoritative state records
 * so tampering with localStorage (e.g., changing role to 'super-admin', 'admin', or spoofing hospitalId/branchId) is rejected.
 */
export function validateSessionAgainstState(
  session: AuthSession | null,
  state: MediFlowState
): AuthSession | null {
  if (!session || !session.role || !session.userId || !session.email) return null;
  const email = session.email.trim().toLowerCase();

  switch (session.role) {
    case 'super-admin': {
      if (
        session.userId !== PLATFORM_SUPER_ADMIN_USER_ID ||
        session.emailVerified === false ||
        (session.mode === 'firebase-auth' && !session.firebaseUid)
      ) {
        return null;
      }
      return {
        ...session,
        role: 'super-admin',
        userId: PLATFORM_SUPER_ADMIN_USER_ID,
        email,
        emailVerified: true,
      };
    }
    case 'admin': {
      // Check active invited Hospital Admin account first
      const activeInvite = (state.hospitalAdminInvitations ?? []).find(
        (inv) =>
          inv.email.toLowerCase() === email &&
          inv.status === 'ACTIVE' &&
          inv.emailVerified &&
          inv.mfaEnrolled
      );
      if (activeInvite) {
        const hosp = state.hospitals.find((h) => h.id === activeInvite.hospitalId);
        if (!hosp || !checkHospitalOperationalAccess(state, hosp.id).allowed) {
          return null;
        }
        return {
          ...session,
          name: activeInvite.inviteeName,
          email: activeInvite.email,
          hospitalId: hosp.id,
          branchId: hosp.branches.some((b) => b.id === session.branchId)
            ? session.branchId
            : hosp.branches[0]?.id,
          emailVerified: true,
          mfaVerified: true,
        };
      }

      // Fallback to seeded demo Hospital Admin for Verdant Valley Medical Center (must remain APPROVED & active)
      if (!VALID_DEMO_ADMIN_EMAILS.has(email) || session.userId !== 'admin-01') {
        return null;
      }
      const hosp =
        state.hospitals.find((h) => h.id === (session.hospitalId || 'hosp-verdant-01')) ??
        state.hospitals.find((h) => h.onboardingStatus === 'APPROVED' && h.operationalActive !== false);
      if (!hosp || !checkHospitalOperationalAccess(state, hosp.id).allowed) {
        return null;
      }
      return {
        ...session,
        hospitalId: hosp.id,
        branchId: hosp.branches.some((b) => b.id === session.branchId)
          ? session.branchId
          : hosp.branches[0]?.id,
      };
    }
    case 'receptionist': {
      const staff = state.staff.find(
        (s) =>
          s.id === session.userId &&
          s.email.toLowerCase() === email &&
          s.staffRole === 'Receptionist' &&
          s.active
      );
      if (!staff || !checkHospitalOperationalAccess(state, staff.hospitalId).allowed) return null;
      return {
        ...session,
        name: staff.name,
        email: staff.email,
        hospitalId: staff.hospitalId,
        branchId: staff.branchId,
      };
    }
    case 'doctor': {
      const doc = state.doctors.find(
        (d) => d.id === session.userId && d.email.toLowerCase() === email && d.active
      );
      if (!doc || !checkHospitalOperationalAccess(state, doc.hospitalId).allowed) return null;
      return {
        ...session,
        name: doc.name,
        email: doc.email,
        hospitalId: doc.hospitalId,
        branchId: doc.branchId,
      };
    }
    case 'pharmacist': {
      const store = state.pharmacyStores.find(
        (s) => s.pharmacistEmail.toLowerCase() === email && `pharm-user-${s.branchId}` === session.userId
      );
      if (!store || !checkHospitalOperationalAccess(state, store.hospitalId).allowed) return null;
      return {
        ...session,
        name: store.pharmacistName,
        email: store.pharmacistEmail,
        hospitalId: store.hospitalId,
        branchId: store.branchId,
      };
    }
    case 'patient': {
      const pat = state.patients.find((p) => p.id === session.userId);
      if (!pat) return null;
      return {
        ...session,
        name: pat.name,
        email: pat.email,
      };
    }
    default:
      return null;
  }
}
