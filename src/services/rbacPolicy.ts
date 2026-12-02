import {
  AdminTab,
  AuthSession,
  DoctorTab,
  MediFlowState,
  PatientTab,
  PharmacistTab,
  ReceptionistTab,
  UserRole,
} from '../types/mediflow';

export type PortalLoginTarget =
  | 'admin-login'
  | 'receptionist-login'
  | 'doctor-login'
  | 'pharmacist-login'
  | 'patient-login';

export const PORTAL_BASE_PATHS: Record<UserRole, string> = {
  admin: '/admin',
  receptionist: '/receptionist',
  doctor: '/doctor',
  pharmacist: '/pharmacist',
  patient: '/patient',
};

export const LOGIN_PATHS: Record<PortalLoginTarget, string> = {
  'admin-login': '/admin/login',
  'receptionist-login': '/receptionist/login',
  'doctor-login': '/doctor/login',
  'pharmacist-login': '/pharmacist/login',
  'patient-login': '/patient/login',
};

export const ROLE_TO_LOGIN_TARGET: Record<UserRole, PortalLoginTarget> = {
  admin: 'admin-login',
  receptionist: 'receptionist-login',
  doctor: 'doctor-login',
  pharmacist: 'pharmacist-login',
  patient: 'patient-login',
};

const VALID_ADMIN_TABS: ReadonlySet<string> = new Set<AdminTab>([
  'overview',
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
  'notifications',
  'analytics',
  'ai-assistant',
  'settings',
]);

const VALID_RECEPTIONIST_TABS: ReadonlySet<string> = new Set<ReceptionistTab>([
  'dashboard',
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
  'home',
  'hospital',
  'doctors',
  'departments',
  'booking',
  'appointments',
  'queue',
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
}

/**
 * Evaluates a direct URL pathname against the current authenticated session.
 * Prevents direct URL bypass across Admin, Receptionist, Doctor, Pharmacist, and Patient portals.
 */
export function evaluatePortalRouteAccess(
  session: AuthSession | null,
  pathname: string
): RouteAccessDecision {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const segments = clean.split('/').filter(Boolean);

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
  'manage_doc_policy',
  'reset_demo_data',
]);

/**
 * Authoritative action-level permission enforcement.
 * Rejects unauthorized actions in business logic (never relies solely on UI hiding).
 */
export function checkActionPermission(
  session: AuthSession | null,
  action: ProtectedAction,
  scope: PermissionScope = {}
): PermissionCheckResult {
  // Allow public patient self-registration during unauthenticated onboarding only when explicitly handled via registerAndLoginPatient
  if (!session) {
    return { allowed: false, reason: 'Authentication required to perform this action.' };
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

  // Strictly Admin-only operations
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

const VALID_DEMO_ADMIN_EMAILS = new Set([
  'admin@verdantvalley-demo.org',
  'operations@verdantvalley-demo.org',
  'director@mediflow-demo.org',
]);

/**
 * Re-validates a persisted client session against authoritative state records
 * so tampering with localStorage (e.g., changing role to 'admin' or spoofing branchId) is rejected.
 */
export function validateSessionAgainstState(
  session: AuthSession | null,
  state: MediFlowState
): AuthSession | null {
  if (!session || !session.role || !session.userId || !session.email) return null;
  const email = session.email.trim().toLowerCase();

  switch (session.role) {
    case 'admin': {
      if (!VALID_DEMO_ADMIN_EMAILS.has(email) || session.userId !== 'admin-01') {
        return null;
      }
      const hosp = state.hospitals.find((h) => h.id === session.hospitalId) ?? state.hospitals[0];
      if (!hosp) return null;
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
      if (!staff) return null;
      // Enforce authoritative hospitalId & branchId from staff directory (never trust tampered storage)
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
      if (!doc) return null;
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
      if (!store) return null;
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
