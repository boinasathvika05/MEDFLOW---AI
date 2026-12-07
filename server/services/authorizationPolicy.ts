import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  getPlatformSuperAdminEmail,
  getSuperAdminAllowedIps,
  isSuperAdminHardwareKeyRequired,
} from '../config/env';
import type { DemoAccountKey, DemoRole, VerifiedDemoSession } from './demoAuthService';
import { isIpAllowedForSuperAdmin } from './sessionSecurityService';
import { inspectJsonComplexity } from '../utils/security';

export type ServerPlatformRole =
  | 'platform_super_admin'
  | 'hospital_admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

export type StaffOperationalRole = Exclude<ServerPlatformRole, 'platform_super_admin' | 'patient'>;

export type MembershipLifecycleStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'REVOKED';

export interface TrustedHospitalMembership {
  id: string;
  hospitalId: string;
  branchId: string | null;
  role: Exclude<ServerPlatformRole, 'platform_super_admin'>;
  active: boolean;
  membershipStatus?: MembershipLifecycleStatus;
  allBranchesAccess?: boolean;
  permissions?: Record<string, boolean>;
  hospitalStatus: string;
  hospitalOperationalActive: boolean;
  hospitalName?: string;
  hospitalCode?: string;
  branchName?: string;
}

export interface TrustedPatientHospitalRegistration {
  id: string;
  hospitalId: string;
  primaryBranchId: string | null;
  patientId: string;
  hospitalMrn?: string | null;
  registrationStatus: MembershipLifecycleStatus;
  active: boolean;
  hospitalStatus: string;
  hospitalOperationalActive: boolean;
  hospitalName?: string;
  hospitalCode?: string;
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  phone?: string | null;
  platformRole: ServerPlatformRole;
  active: boolean;
  memberships: TrustedHospitalMembership[];
  branchMemberships?: TrustedHospitalMembership[];
  patientRegistrations?: TrustedPatientHospitalRegistration[];
  patientId?: string | null;
  doctorId?: string | null;
  mfaVerified?: boolean;
  mfaFactor?: string | null;
  signInProvider?: string | null;
  authTimeSec?: number;
  sessionRevokedBefore?: string | null;
  authSource: 'firebase-id-token';
  databaseConfigured?: boolean;
}

export const HARDWARE_KEY_FACTORS = new Set(['webauthn', 'security_key', 'passkey', 'fido2']);

export function isMembershipOperational(m: TrustedHospitalMembership): boolean {
  const status = m.membershipStatus ?? (m.active ? 'APPROVED' : 'REVOKED');
  return (
    m.active &&
    status === 'APPROVED' &&
    m.hospitalStatus === 'APPROVED' &&
    m.hospitalOperationalActive
  );
}

export function isPatientRegistrationOperational(reg: TrustedPatientHospitalRegistration): boolean {
  return (
    reg.active &&
    reg.registrationStatus === 'APPROVED' &&
    reg.hospitalStatus === 'APPROVED' &&
    reg.hospitalOperationalActive
  );
}

export function getPatientRegistrationForHospital(
  user: AuthenticatedUser,
  hospitalId: string
): TrustedPatientHospitalRegistration | undefined {
  return (user.patientRegistrations || []).find((r) => r.hospitalId === hospitalId);
}

export function hasApprovedPatientHospitalAccess(
  user: AuthenticatedUser,
  hospitalId: string
): boolean {
  if (!hospitalId) return false;
  return (user.patientRegistrations || []).some(
    (r) => r.hospitalId === hospitalId && isPatientRegistrationOperational(r)
  );
}

export function getAllUserMemberships(user: AuthenticatedUser): TrustedHospitalMembership[] {
  return [...(user.memberships || []), ...(user.branchMemberships || [])];
}

export function getAuthorizedHospitalIds(user: AuthenticatedUser): string[] {
  return Array.from(
    new Set(
      getAllUserMemberships(user)
        .filter((m) => isMembershipOperational(m))
        .map((m) => m.hospitalId)
    )
  );
}

export function getAllAuthorizedBranchIds(user: AuthenticatedUser): string[] {
  return Array.from(
    new Set(
      getAllUserMemberships(user)
        .filter((m) => isMembershipOperational(m) && m.branchId)
        .map((m) => m.branchId as string)
    )
  );
}

/**
 * Returns branch scope for a specific hospital.
 * If `allBranches` is true, caller is authorized for every active branch of `hospitalId`.
 * Otherwise caller is strictly limited to `branchIds`.
 */
export function getAuthorizedBranchScopeForHospital(
  user: AuthenticatedUser,
  hospitalId: string,
  allowedRoles?: Array<Exclude<ServerPlatformRole, 'platform_super_admin'>>
): { allBranches: boolean; branchIds: string[] } {
  const operational = getAllUserMemberships(user).filter(
    (m) =>
      isMembershipOperational(m) &&
      m.hospitalId === hospitalId &&
      (!allowedRoles || allowedRoles.includes(m.role))
  );
  const allBranches = operational.some(
    (m) => Boolean(m.allBranchesAccess) || (m.role === 'hospital_admin' && m.branchId === null)
  );
  const branchIds = Array.from(
    new Set(operational.map((m) => m.branchId).filter((b): b is string => Boolean(b)))
  );
  return { allBranches, branchIds };
}

export function resolveEffectiveHospitalRole(
  user: AuthenticatedUser,
  hospitalId: string,
  allowedRoles: Array<Exclude<ServerPlatformRole, 'platform_super_admin'>>,
  branchId?: string | null
): StaffOperationalRole | 'platform_super_admin' | null {
  if (isSuperAdminOwnerValid(user)) {
    return 'platform_super_admin';
  }
  const matches = getAllUserMemberships(user).filter((m) => {
    if (!isMembershipOperational(m)) return false;
    if (m.hospitalId !== hospitalId) return false;
    if (!allowedRoles.includes(m.role)) return false;
    if (!branchId) return true;
    return (
      Boolean(m.allBranchesAccess) ||
      (m.role === 'hospital_admin' && m.branchId === null) ||
      m.branchId === branchId
    );
  });

  for (const preferred of ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'] as const) {
    if (allowedRoles.includes(preferred) && matches.some((m) => m.role === preferred)) {
      return preferred;
    }
  }
  return null;
}

export function isSuperAdminOwnerValid(
  user: AuthenticatedUser | null | undefined,
  options?: { ipAddress?: string | null; requireMfa?: boolean; requireHardwareKey?: boolean }
): boolean {
  if (!user || !user.active || user.platformRole !== 'platform_super_admin') return false;
  const configuredOwner = getPlatformSuperAdminEmail();
  if (!configuredOwner || user.email.trim().toLowerCase() !== configuredOwner || !user.emailVerified) {
    return false;
  }
  if (options?.ipAddress !== undefined) {
    const allowedIps = getSuperAdminAllowedIps();
    if (!isIpAllowedForSuperAdmin(options.ipAddress, allowedIps)) return false;
  }
  if (options?.requireMfa && !user.mfaVerified) {
    return false;
  }
  if (
    (options?.requireHardwareKey ?? true) &&
    isSuperAdminHardwareKeyRequired() &&
    !HARDWARE_KEY_FACTORS.has(String(user.mfaFactor || '').toLowerCase())
  ) {
    return false;
  }
  return true;
}

// ============================================================================
// CENTRAL AUTHORIZATION POLICY FUNCTION: can(user, action, resource)
// ============================================================================

export type PolicyAction =
  | 'platform:view_health'
  | 'platform:generate_hospital_id'
  | 'platform:manage_hospitals'
  | 'platform:list_hospitals'
  | 'platform:list_applications'
  | 'platform:create_application'
  | 'platform:decide_application'
  | 'platform:assign_admin'
  | 'platform:revoke_admin'
  | 'platform:upload_application_doc'
  | 'platform:view_application_doc'
  | 'platform:delete_application_doc'
  | 'platform:view_audit_logs'
  | 'platform:promote_super_admin'
  | 'control_center:access'
  | 'hospital:view_analytics'
  | 'hospital:export_analytics'
  | 'hospital:upload_logo'
  | 'hospital:list_memberships'
  | 'hospital:create_membership'
  | 'hospital:decide_membership'
  | 'hospital:manage_branch_membership'
  | 'hospital:decide_branch_membership'
  | 'hospital:list_patient_registrations'
  | 'hospital:decide_patient_registration'
  | 'hospital:create_branch'
  | 'hospital:create_department'
  | 'hospital:create_staff'
  | 'hospital:create_doctor'
  | 'hospital:view_promotions'
  | 'hospital:manage_promotions'
  | 'navigation:view_graph'
  | 'navigation:manage'
  | 'patient:request_hospital_registration'
  | 'patient:list_own_registrations'
  | 'patient:view_queue_status'
  | 'patient:upload_avatar'
  | 'clinical:register_patient'
  | 'appointment:list'
  | 'appointment:create'
  | 'appointment:update'
  | 'queue:enqueue'
  | 'queue:call_next'
  | 'queue:start'
  | 'queue:complete'
  | 'queue:skip'
  | 'queue:no_show'
  | 'queue:pause_state'
  | 'notification:list'
  | 'notification:mark_read'
  | 'pharmacy:view_inventory'
  | 'pharmacy:create_inventory'
  | 'pharmacy:adjust_inventory'
  | 'pharmacy:list_orders'
  | 'pharmacy:create_order'
  | 'pharmacy:update_order_status'
  | 'pharmacy:upload_prescription'
  | 'pharmacy:view_prescription_url'
  | 'pharmacy:record_payment'
  | 'medical_record:upload'
  | 'medical_record:request_access'
  | 'medical_record:approve_request'
  | 'medical_record:verify_code'
  | 'medical_record:view_signed_url'
  | 'medical_record:revoke_session'
  | 'medical_record:revoke_document'
  | 'workspace:read'
  | 'auth:switch_context'
  | 'auth:request_realtime_token'
  | 'auth:revoke_sessions'
  | 'auth:update_own_profile'
  | 'ai:chat';

export interface PolicyResource {
  hospitalId?: string | null;
  branchId?: string | null;
  patientId?: string | null;
  doctorId?: string | null;
  applicantUid?: string | null;
  targetUid?: string | null;
  targetRole?: string | null;
  allBranchesAccess?: boolean;
  hasActiveConsentSession?: boolean;
  /** True when evaluating a persisted DB record so cross-tenant mismatches return 404 */
  recordScoped?: boolean;
  ipAddress?: string | null;
  /** Optional branch ID already resolved from DB (e.g. a registration's primary_branch_id or session's branch_id) */
  resourceHospitalId?: string | null;
  resourceBranchId?: string | null;
  resourcePatientId?: string | null;
  resourceDoctorId?: string | null;
  allowedStatuses?: string[];
  requestedStatus?: string | null;
}

export interface PolicyDecision {
  allowed: boolean;
  status: 200 | 401 | 403 | 404;
  code: string;
  reason: string;
  effectiveRole?: ServerPlatformRole;
}

function allow(effectiveRole?: ServerPlatformRole): PolicyDecision {
  return { allowed: true, status: 200, code: 'OK', reason: 'Authorized', effectiveRole };
}

function deny(status: 401 | 403 | 404, code: string, reason: string): PolicyDecision {
  return { allowed: false, status, code, reason };
}

function evaluateHospitalStaffScope(
  user: AuthenticatedUser,
  hospitalId: string,
  allowedRoles: Array<Exclude<ServerPlatformRole, 'platform_super_admin'>>,
  options?: { branchId?: string | null; allowSuperAdmin?: boolean; ipAddress?: string | null }
): PolicyDecision {
  if (options?.allowSuperAdmin && user.platformRole === 'platform_super_admin') {
    if (
      !isSuperAdminOwnerValid(user, {
        ipAddress: options.ipAddress,
        requireMfa: process.env.NODE_ENV === 'production',
        requireHardwareKey: true,
      })
    ) {
      return deny(403, 'FORBIDDEN_SUPER_ADMIN_ONLY', 'Forbidden: verified Platform Super Admin owner is required.');
    }
    if (options?.ipAddress !== undefined) {
      const allowedIps = getSuperAdminAllowedIps();
      if (!isIpAllowedForSuperAdmin(options.ipAddress, allowedIps)) {
        return deny(403, 'FORBIDDEN_SUPER_ADMIN_IP', 'Forbidden: Super Admin access denied from this IP address.');
      }
    }
    return allow('platform_super_admin');
  }

  const allMemberships = getAllUserMemberships(user);
  const matching = allMemberships.filter((m) => {
    if (m.hospitalId !== hospitalId) return false;
    if (!allowedRoles.includes(m.role)) return false;
    if (!options?.branchId) return true;
    return (
      Boolean(m.allBranchesAccess) ||
      (m.role === 'hospital_admin' && m.branchId === null) ||
      m.branchId === options.branchId
    );
  });

  if (matching.length === 0) {
    return deny(
      403,
      options?.branchId ? 'FORBIDDEN_BRANCH_SCOPE' : 'FORBIDDEN_HOSPITAL_SCOPE',
      options?.branchId
        ? 'Forbidden: branch isolation prohibits accessing an unauthorized branch.'
        : 'Forbidden: you do not have an authorized role for this hospital.'
    );
  }

  const operational = matching.find((m) => isMembershipOperational(m));
  if (!operational) {
    const primary = matching[0];
    const status = primary.membershipStatus ?? (primary.active ? 'APPROVED' : 'REVOKED');
    if (!primary.active || status !== 'APPROVED') {
      return deny(
        403,
        status === 'PENDING'
          ? 'FORBIDDEN_PENDING_MEMBERSHIP'
          : status === 'SUSPENDED'
            ? 'FORBIDDEN_SUSPENDED_MEMBERSHIP'
            : 'FORBIDDEN_REVOKED_MEMBERSHIP',
        `Forbidden: your ${options?.branchId ? 'branch ' : 'hospital '}membership status is ${status}.`
      );
    }
    return deny(
      403,
      'FORBIDDEN_HOSPITAL_SUSPENDED',
      'Forbidden: this hospital is suspended or not approved for live operations.'
    );
  }

  // Prefer highest authority role among operational matches
  for (const preferred of ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'] as const) {
    if (
      allowedRoles.includes(preferred) &&
      matching.some((m) => m.role === preferred && isMembershipOperational(m))
    ) {
      return allow(preferred);
    }
  }
  return allow(operational.role);
}

function evaluatePatientHospitalScope(
  user: AuthenticatedUser,
  hospitalId: string
): PolicyDecision {
  const reg = getPatientRegistrationForHospital(user, hospitalId);
  if (!reg || !isPatientRegistrationOperational(reg)) {
    const status = reg ? reg.registrationStatus : 'NOT_REGISTERED';
    const code =
      status === 'PENDING'
        ? 'FORBIDDEN_PATIENT_REGISTRATION_PENDING'
        : status === 'REJECTED'
          ? 'FORBIDDEN_PATIENT_REGISTRATION_REJECTED'
          : status === 'SUSPENDED'
            ? 'FORBIDDEN_PATIENT_REGISTRATION_SUSPENDED'
            : status === 'REVOKED'
              ? 'FORBIDDEN_PATIENT_REGISTRATION_REVOKED'
              : reg && (!reg.hospitalOperationalActive || reg.hospitalStatus !== 'APPROVED')
                ? 'FORBIDDEN_HOSPITAL_SUSPENDED'
                : 'FORBIDDEN_PATIENT_NOT_REGISTERED';

    return deny(
      403,
      code,
      status === 'NOT_REGISTERED'
        ? 'Forbidden: Hospital Admin approval is required before accessing this hospital.'
        : `Forbidden: your patient registration for this hospital is ${status}.`
    );
  }
  return allow('patient');
}

function checkTenantRecordMatch(
  user: AuthenticatedUser,
  resource: PolicyResource,
  allowedStaffRoles: StaffOperationalRole[],
  options?: { allowSuperAdmin?: boolean; requireSameDoctor?: boolean }
): PolicyDecision | null {
  const { hospitalId, branchId, resourceHospitalId, resourceBranchId, resourcePatientId, resourceDoctorId } =
    resource;
  if (resourceHospitalId && hospitalId && resourceHospitalId !== hospitalId) {
    return deny(404, 'RESOURCE_NOT_FOUND', 'Resource not found in this hospital.');
  }
  if (resourceBranchId && branchId && resourceBranchId !== branchId) {
    return deny(404, 'RESOURCE_NOT_FOUND', 'Resource not found in this branch.');
  }

  if (options?.allowSuperAdmin && isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress })) {
    return allow('platform_super_admin');
  }

  if (user.platformRole === 'patient') {
    if (!user.patientId || (resourcePatientId && resourcePatientId !== user.patientId)) {
      return deny(404, 'RESOURCE_NOT_FOUND', 'Resource not found.');
    }
    if (resourceHospitalId && !hasApprovedPatientHospitalAccess(user, resourceHospitalId)) {
      return deny(404, 'RESOURCE_NOT_FOUND', 'Resource not found.');
    }
    return allow('patient');
  }

  const targetHosp = resourceHospitalId || hospitalId || '';
  const targetBranch = resourceBranchId || branchId || null;
  if (!targetHosp) {
    return deny(404, 'RESOURCE_NOT_FOUND', 'Resource not found.');
  }

  const staffEval = evaluateHospitalStaffScope(user, targetHosp, allowedStaffRoles, {
    branchId: targetBranch,
    allowSuperAdmin: options?.allowSuperAdmin,
    ipAddress: resource.ipAddress,
  });
  if (!staffEval.allowed) {
    return resource.recordScoped
      ? deny(404, 'RESOURCE_NOT_FOUND', 'Resource not found in your authorized hospital or branch.')
      : staffEval;
  }

  if (
    options?.requireSameDoctor &&
    staffEval.effectiveRole === 'doctor' &&
    resourceDoctorId &&
    user.doctorId &&
    resourceDoctorId !== user.doctorId
  ) {
    return deny(
      resource.recordScoped ? 404 : 403,
      resource.recordScoped ? 'RESOURCE_NOT_FOUND' : 'FORBIDDEN_DOCTOR_SCOPE',
      resource.recordScoped
        ? 'Resource not found for this doctor.'
        : 'Forbidden: doctors may only operate on their own assigned records.'
    );
  }

  return staffEval;
}

/**
 * Central deny-by-default authorization engine used across every Express middleware & route.
 * Never trusts client-supplied roles or UIDs; evaluates verified token user + PostgreSQL scope.
 */
export function can(
  user: AuthenticatedUser | null | undefined,
  action: PolicyAction,
  resource: PolicyResource = {}
): PolicyDecision {
  if (!user || !user.active) {
    return deny(401, 'UNAUTHENTICATED', 'Authentication required.');
  }

  switch (action) {
    case 'platform:promote_super_admin':
      return deny(
        403,
        'FORBIDDEN_SUPER_ADMIN_PROMOTION',
        'Platform Super Admin promotion is permanently disabled.'
      );

    case 'platform:view_health':
    case 'platform:generate_hospital_id':
    case 'platform:manage_hospitals':
    case 'platform:decide_application':
    case 'platform:assign_admin':
    case 'platform:revoke_admin':
    case 'platform:view_application_doc':
    case 'platform:delete_application_doc':
    case 'platform:view_audit_logs':
    case 'control_center:access': {
      if (
        !isSuperAdminOwnerValid(user, {
          ipAddress: resource.ipAddress,
          requireMfa: true,
          requireHardwareKey: true,
        })
      ) {
        return deny(
          403,
          'FORBIDDEN_SUPER_ADMIN_ONLY',
          'Forbidden: verified Platform Super Admin owner with MFA is required.'
        );
      }
      return allow('platform_super_admin');
    }

    case 'platform:list_hospitals':
    case 'platform:list_applications':
    case 'platform:create_application':
    case 'workspace:read':
    case 'auth:update_own_profile':
    case 'ai:chat':
      return allow(user.platformRole);

    case 'platform:upload_application_doc': {
      if (isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress })) {
        return allow('platform_super_admin');
      }
      if (!resource.applicantUid || resource.applicantUid !== user.uid) {
        return deny(404, 'APPLICATION_NOT_FOUND', 'Hospital application not found.');
      }
      return allow(user.platformRole);
    }

    case 'auth:revoke_sessions': {
      if (resource.targetUid && resource.targetUid !== user.uid) {
        if (!isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress })) {
          return deny(
            403,
            'FORBIDDEN_SUPER_ADMIN_ONLY',
            'Forbidden: only Platform Super Admin may revoke another user session.'
          );
        }
      }
      return allow(user.platformRole);
    }

    case 'auth:switch_context':
    case 'auth:request_realtime_token': {
      const hId = resource.hospitalId;
      const bId = resource.branchId;
      if (!hId) return allow(user.platformRole);
      if (user.platformRole === 'platform_super_admin') {
        if (!isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress })) {
          return deny(403, 'FORBIDDEN_SUPER_ADMIN_ONLY', 'Forbidden: Super Admin owner validation failed.');
        }
        return allow('platform_super_admin');
      }
      if (user.platformRole === 'patient') {
        return evaluatePatientHospitalScope(user, hId);
      }
      return evaluateHospitalStaffScope(
        user,
        hId,
        ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
        { branchId: bId, allowSuperAdmin: false }
      );
    }

    case 'hospital:view_analytics':
    case 'hospital:export_analytics': {
      if (!resource.hospitalId) {
        return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'hospitalId is required.');
      }
      return evaluateHospitalStaffScope(user, resource.hospitalId, ['hospital_admin'], {
        branchId: resource.branchId,
        allowSuperAdmin: true,
        ipAddress: resource.ipAddress,
      });
    }

    case 'hospital:upload_logo':
    case 'hospital:list_memberships':
    case 'hospital:list_patient_registrations':
    case 'hospital:create_branch': {
      if (!resource.hospitalId) return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'hospitalId required.');
      return evaluateHospitalStaffScope(user, resource.hospitalId, ['hospital_admin'], {
        allowSuperAdmin: true,
        ipAddress: resource.ipAddress,
      });
    }

    case 'hospital:create_membership':
    case 'hospital:decide_membership':
    case 'hospital:manage_branch_membership':
    case 'hospital:decide_branch_membership': {
      if (!resource.hospitalId) return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'hospitalId required.');
      const isSuper = isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress });
      if (!isSuper) {
        if (resource.targetRole === 'hospital_admin') {
          return deny(
            403,
            'FORBIDDEN_SUPER_ADMIN_ONLY',
            'Forbidden: only Platform Super Admin may create or modify hospital_admin memberships.'
          );
        }
        if (resource.allBranchesAccess) {
          const scope = getAuthorizedBranchScopeForHospital(user, resource.hospitalId, ['hospital_admin']);
          if (!scope.allBranches) {
            return deny(
              403,
              'FORBIDDEN_BRANCH_SCOPE',
              'Forbidden: branch-restricted hospital admins cannot grant all-branch access.'
            );
          }
        }
      }
      return evaluateHospitalStaffScope(user, resource.hospitalId, ['hospital_admin'], {
        branchId: resource.branchId || null,
        allowSuperAdmin: true,
        ipAddress: resource.ipAddress,
      });
    }

    case 'hospital:decide_patient_registration':
    case 'hospital:create_department':
    case 'hospital:create_staff':
    case 'hospital:create_doctor':
    case 'hospital:manage_promotions': {
      if (!resource.hospitalId) return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'hospitalId required.');
      const allowSA =
        action === 'hospital:decide_patient_registration' ||
        action === 'hospital:create_department' ||
        action === 'hospital:manage_promotions';
      return evaluateHospitalStaffScope(user, resource.hospitalId, ['hospital_admin'], {
        branchId: resource.branchId || resource.resourceBranchId || null,
        allowSuperAdmin: allowSA,
        ipAddress: resource.ipAddress,
      });
    }

    case 'hospital:view_promotions': {
      if (!resource.hospitalId) return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'hospitalId required.');
      if (user.platformRole === 'patient') {
        return evaluatePatientHospitalScope(user, resource.hospitalId);
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
        { allowSuperAdmin: true, ipAddress: resource.ipAddress }
      );
    }

    case 'navigation:view_graph': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      if (user.platformRole === 'patient') {
        return evaluatePatientHospitalScope(user, resource.hospitalId);
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
        { branchId: resource.branchId, allowSuperAdmin: true, ipAddress: resource.ipAddress }
      );
    }

    case 'navigation:manage': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(user, resource.hospitalId, ['hospital_admin'], {
        branchId: resource.branchId,
        allowSuperAdmin: true,
        ipAddress: resource.ipAddress,
      });
    }

    case 'patient:request_hospital_registration':
    case 'patient:list_own_registrations': {
      if (user.platformRole !== 'patient' || !user.patientId) {
        return deny(403, 'FORBIDDEN_PATIENT_ONLY', 'Forbidden: patient account required.');
      }
      return allow('patient');
    }

    case 'patient:view_queue_status':
    case 'patient:upload_avatar': {
      if (user.platformRole === 'patient') {
        const target = resource.patientId || '';
        if (!target || (user.patientId !== target && user.uid !== target)) {
          return deny(
            403,
            'FORBIDDEN_PATIENT_OWNERSHIP',
            'Forbidden: patients may only access their own records.'
          );
        }
        return allow('patient');
      }
      if (isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress })) {
        return allow('platform_super_admin');
      }
      if (action === 'patient:upload_avatar') {
        return deny(403, 'FORBIDDEN_PATIENT_OWNERSHIP', 'Forbidden: only the owning patient may upload an avatar.');
      }
      return deny(403, 'FORBIDDEN_PATIENT_OWNERSHIP', 'Forbidden: unauthorized patient queue status query.');
    }

    case 'clinical:register_patient': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'receptionist'],
        { branchId: resource.branchId, allowSuperAdmin: false }
      );
    }

    case 'appointment:list':
    case 'appointment:create': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      if (user.platformRole === 'patient') {
        if (
          action === 'appointment:create' &&
          resource.patientId &&
          resource.patientId !== user.patientId &&
          resource.patientId !== user.uid
        ) {
          return deny(403, 'FORBIDDEN_PATIENT_OWNERSHIP', 'Patients can only book appointments for themselves.');
        }
        return evaluatePatientHospitalScope(user, resource.hospitalId);
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'receptionist', 'doctor'],
        { branchId: resource.branchId, allowSuperAdmin: true, ipAddress: resource.ipAddress }
      );
    }

    case 'appointment:update': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      if (resource.recordScoped) {
        if (user.platformRole === 'patient') {
          if (
            resource.requestedStatus &&
            resource.requestedStatus !== 'cancelled'
          ) {
            return deny(
              403,
              'FORBIDDEN_APPOINTMENT_STATUS_TRANSITION',
              'Patients may only reschedule or cancel their own appointment.'
            );
          }
        }
        const match = checkTenantRecordMatch(
          user,
          resource,
          ['hospital_admin', 'receptionist', 'doctor'],
          { allowSuperAdmin: true, requireSameDoctor: true }
        );
        return match ?? allow();
      }
      if (user.platformRole === 'patient') {
        return evaluatePatientHospitalScope(user, resource.hospitalId);
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'receptionist', 'doctor'],
        { branchId: resource.branchId, allowSuperAdmin: true, ipAddress: resource.ipAddress }
      );
    }

    case 'queue:enqueue': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'receptionist', 'doctor'],
        { branchId: resource.branchId, allowSuperAdmin: false }
      );
    }

    case 'queue:call_next':
    case 'queue:start':
    case 'queue:complete':
    case 'queue:pause_state': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'doctor'],
        { branchId: resource.branchId, allowSuperAdmin: false }
      );
    }

    case 'queue:skip':
    case 'queue:no_show': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'doctor', 'receptionist'],
        { branchId: resource.branchId, allowSuperAdmin: false }
      );
    }

    case 'notification:list':
    case 'notification:mark_read': {
      if (user.platformRole === 'platform_super_admin') {
        if (!isSuperAdminOwnerValid(user, { ipAddress: resource.ipAddress })) {
          return deny(403, 'FORBIDDEN_SUPER_ADMIN_ONLY', 'Unauthorized Super Admin context.');
        }
        return allow('platform_super_admin');
      }
      if (user.platformRole === 'patient') {
        if (!user.patientId) {
          return deny(403, 'FORBIDDEN_PATIENT_OWNERSHIP', 'Missing patient profile identity.');
        }
        if (resource.recordScoped && resource.resourcePatientId !== user.patientId) {
          return deny(404, 'RESOURCE_NOT_FOUND', 'Notification not found.');
        }
        return allow('patient');
      }
      if (user.platformRole === 'doctor') {
        if (!user.doctorId) {
          return deny(403, 'FORBIDDEN_DOCTOR_SCOPE', 'Missing doctor profile identity.');
        }
        const hospIds = getAuthorizedHospitalIds(user);
        if (hospIds.length === 0) {
          return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'No active operational hospital membership.');
        }
        if (
          resource.recordScoped &&
          (resource.resourceDoctorId !== user.doctorId ||
            (resource.resourceHospitalId && !hospIds.includes(resource.resourceHospitalId)))
        ) {
          return deny(404, 'RESOURCE_NOT_FOUND', 'Notification not found.');
        }
        return allow('doctor');
      }
      const hospIds = getAuthorizedHospitalIds(user);
      if (hospIds.length === 0) {
        return deny(403, 'FORBIDDEN_HOSPITAL_SCOPE', 'No active operational hospital membership.');
      }
      if (resource.recordScoped) {
        return (
          checkTenantRecordMatch(user, resource, ['hospital_admin', 'receptionist', 'pharmacist']) ??
          allow()
        );
      }
      return allow(user.platformRole);
    }

    case 'pharmacy:view_inventory':
    case 'pharmacy:create_inventory':
    case 'pharmacy:adjust_inventory':
    case 'pharmacy:list_orders':
    case 'pharmacy:update_order_status':
    case 'pharmacy:record_payment': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'pharmacist'],
        { branchId: resource.branchId, allowSuperAdmin: false }
      );
    }

    case 'pharmacy:create_order': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      if (user.platformRole === 'patient') {
        if (
          resource.patientId &&
          resource.patientId !== user.patientId &&
          resource.patientId !== user.uid
        ) {
          return deny(403, 'FORBIDDEN_PATIENT_OWNERSHIP', 'Patients can only place pharmacy orders for themselves.');
        }
        return evaluatePatientHospitalScope(user, resource.hospitalId);
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'pharmacist'],
        { branchId: resource.branchId, allowSuperAdmin: true, ipAddress: resource.ipAddress }
      );
    }

    case 'pharmacy:upload_prescription':
    case 'pharmacy:view_prescription_url': {
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      if (user.platformRole === 'patient') {
        const regDecision = evaluatePatientHospitalScope(user, resource.hospitalId);
        if (!regDecision.allowed) {
          return deny(
            403,
            'FORBIDDEN_PATIENT_NOT_APPROVED',
            'Forbidden: approved patient hospital registration is required.'
          );
        }
        if (
          !user.patientId ||
          (resource.patientId && resource.patientId !== user.patientId) ||
          (resource.resourcePatientId && resource.resourcePatientId !== user.patientId)
        ) {
          return deny(
            resource.recordScoped ? 404 : 403,
            resource.recordScoped ? 'RESOURCE_NOT_FOUND' : 'FORBIDDEN_PATIENT_OWNERSHIP',
            resource.recordScoped ? 'Order not found.' : 'Forbidden: cannot access another patient prescription.'
          );
        }
        return allow('patient');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['hospital_admin', 'pharmacist'],
        { branchId: resource.branchId, allowSuperAdmin: true, ipAddress: resource.ipAddress }
      );
    }

    case 'medical_record:upload': {
      if (
        user.platformRole === 'pharmacist' ||
        user.platformRole === 'receptionist' ||
        user.platformRole === 'platform_super_admin'
      ) {
        return deny(
          403,
          'FORBIDDEN_CLINICAL_RECORD_MODIFICATION',
          `Forbidden: ${user.platformRole} accounts cannot upload or modify private patient medical records.`
        );
      }
      if (user.platformRole === 'patient') {
        if (
          resource.patientId &&
          resource.patientId !== user.patientId &&
          resource.patientId !== user.uid
        ) {
          return deny(
            403,
            'FORBIDDEN_PATIENT_OWNERSHIP',
            'Forbidden: patients can only upload to their own medical records.'
          );
        }
        if (resource.hospitalId && !hasApprovedPatientHospitalAccess(user, resource.hospitalId)) {
          return deny(
            403,
            'FORBIDDEN_PATIENT_NOT_APPROVED',
            'Forbidden: Hospital Admin approval is required before uploading medical records to this hospital.'
          );
        }
        return allow('patient');
      }
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(
        user,
        resource.hospitalId,
        ['doctor', 'hospital_admin'],
        { branchId: resource.branchId, allowSuperAdmin: false }
      );
    }

    case 'medical_record:request_access': {
      if (user.platformRole !== 'doctor' || !user.doctorId) {
        return deny(
          403,
          'FORBIDDEN_DOCTOR_ONLY',
          'Forbidden: only verified doctors may request patient medical records.'
        );
      }
      if (!resource.hospitalId || !resource.branchId) {
        return deny(403, 'FORBIDDEN_BRANCH_SCOPE', 'hospitalId and branchId required.');
      }
      return evaluateHospitalStaffScope(user, resource.hospitalId, ['doctor'], {
        branchId: resource.branchId,
        allowSuperAdmin: false,
      });
    }

    case 'medical_record:approve_request': {
      if (user.platformRole !== 'patient' || !user.patientId) {
        return deny(
          403,
          'FORBIDDEN_PATIENT_ONLY',
          'Only the owning patient can approve medical record access requests.'
        );
      }
      if (resource.recordScoped && resource.resourcePatientId !== user.patientId) {
        return deny(404, 'RESOURCE_NOT_FOUND', 'Medical record access request not found.');
      }
      return allow('patient');
    }

    case 'medical_record:verify_code': {
      if (user.platformRole !== 'doctor' || !user.doctorId) {
        return deny(
          403,
          'FORBIDDEN_DOCTOR_ONLY',
          'Only the requesting licensed doctor may verify patient authorization codes.'
        );
      }
      if (resource.recordScoped) {
        if (resource.resourceDoctorId !== user.doctorId) {
          return deny(404, 'RESOURCE_NOT_FOUND', 'No active authorization code exists for this request.');
        }
        if (resource.resourceHospitalId) {
          const scope = evaluateHospitalStaffScope(user, resource.resourceHospitalId, ['doctor'], {
            branchId: resource.resourceBranchId || null,
            allowSuperAdmin: false,
          });
          if (!scope.allowed) {
            return deny(404, 'RESOURCE_NOT_FOUND', 'No active authorization code exists for this request.');
          }
        }
      }
      return allow('doctor');
    }

    case 'medical_record:view_signed_url': {
      if (
        user.platformRole === 'pharmacist' ||
        user.platformRole === 'receptionist' ||
        user.platformRole === 'platform_super_admin'
      ) {
        return deny(
          403,
          'FORBIDDEN_CLINICAL_RECORD_ACCESS',
          'Forbidden: unauthorized role for private medical documents.'
        );
      }
      if (!resource.recordScoped) {
        return allow(user.platformRole);
      }
      if (user.platformRole === 'patient') {
        if (!user.patientId || resource.resourcePatientId !== user.patientId) {
          return deny(404, 'RESOURCE_NOT_FOUND', 'Medical document not found.');
        }
        return allow('patient');
      }
      if (user.platformRole === 'doctor' && user.doctorId) {
        const docHosp = resource.resourceHospitalId || '';
        const docBranch = resource.resourceBranchId || null;
        const staffScope = evaluateHospitalStaffScope(user, docHosp, ['doctor'], {
          branchId: docBranch,
          allowSuperAdmin: false,
        });
        if (!staffScope.allowed) {
          // Cross-hospital or unauthorized branch document ID must return 404 (prevents IDOR probing)
          return deny(404, 'RESOURCE_NOT_FOUND', 'Medical document not found.');
        }
        if (!resource.hasActiveConsentSession) {
          return deny(
            403,
            'FORBIDDEN_NO_ACTIVE_CONSENT_SESSION',
            'Forbidden: active patient authorization session is required to view this private medical document.'
          );
        }
        return allow('doctor');
      }
      return deny(404, 'RESOURCE_NOT_FOUND', 'Medical document not found.');
    }

    case 'medical_record:revoke_session': {
      if (user.platformRole !== 'patient' || !user.patientId) {
        return deny(
          403,
          'FORBIDDEN_PATIENT_ONLY',
          'Only the owning patient may revoke a document access session.'
        );
      }
      if (resource.recordScoped && resource.resourcePatientId !== user.patientId) {
        return deny(404, 'RESOURCE_NOT_FOUND', 'Medical record access session not found.');
      }
      return allow('patient');
    }

    case 'medical_record:revoke_document': {
      if (user.platformRole !== 'patient' && user.platformRole !== 'hospital_admin') {
        return deny(
          403,
          'FORBIDDEN_CLINICAL_RECORD_MODIFICATION',
          'Only the patient owner or Hospital Admin may revoke medical documents.'
        );
      }
      if (!resource.recordScoped) return allow(user.platformRole);
      if (user.platformRole === 'patient') {
        if (!user.patientId || resource.resourcePatientId !== user.patientId) {
          return deny(404, 'RESOURCE_NOT_FOUND', 'Medical document not found.');
        }
        return allow('patient');
      }
      const adminScope = evaluateHospitalStaffScope(
        user,
        resource.resourceHospitalId || '',
        ['hospital_admin'],
        { branchId: resource.resourceBranchId || null, allowSuperAdmin: false }
      );
      if (!adminScope.allowed) {
        return deny(404, 'RESOURCE_NOT_FOUND', 'Medical document not found.');
      }
      return allow('hospital_admin');
    }
  }
}

export function canDemo(
  demoUser: VerifiedDemoSession | null | undefined,
  allowedRoles: DemoRole[],
  resource?: { hospitalId?: string; branchId?: string; patientId?: string }
): { allowed: boolean; status: 200 | 401 | 403 | 404; code: string; reason: string } {
  if (!demoUser) {
    return { allowed: false, status: 401, code: 'DEMO_AUTH_REQUIRED', reason: 'Demo authentication required.' };
  }
  if (!allowedRoles.includes(demoUser.role)) {
    return {
      allowed: false,
      status: 403,
      code: 'FORBIDDEN_DEMO_ROLE',
      reason: `Forbidden: Demo role "${demoUser.role}" cannot perform this action.`,
    };
  }
  if (resource?.hospitalId && resource.hospitalId !== demoUser.hospitalId) {
    return {
      allowed: false,
      status: 404,
      code: 'DEMO_RESOURCE_NOT_FOUND',
      reason: 'Resource not found in Sunrise Multispeciality Hospital demo tenant.',
    };
  }
  if (resource?.branchId && resource.branchId !== demoUser.branchId) {
    return {
      allowed: false,
      status: 404,
      code: 'DEMO_RESOURCE_NOT_FOUND',
      reason: 'Resource not found in authorized demo branch.',
    };
  }
  if (
    demoUser.role === 'patient' &&
    resource?.patientId &&
    demoUser.patientId &&
    resource.patientId !== demoUser.patientId
  ) {
    return {
      allowed: false,
      status: 403,
      code: 'FORBIDDEN_PATIENT_OWNERSHIP',
      reason: 'Patients may only access their own demo records.',
    };
  }
  return { allowed: true, status: 200, code: 'OK', reason: 'Authorized' };
}

// ============================================================================
// STRICT ZOD VALIDATION SCHEMAS & MIDDLEWARE (MASS-ASSIGNMENT PREVENTION)
// ============================================================================

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const uuidSchema = z.string().trim().regex(UUID_REGEX, 'Valid UUID is required.');
const nonEmptyString = (max = 200) => z.string().trim().min(1).max(max);
const optionalString = (max = 500) => z.string().trim().max(max).optional();
const dateIsoSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date format.');

export const ALLOWED_RECORD_CATEGORIES = [
  'Prescription',
  'Lab Report',
  'Radiology / Imaging',
  'Discharge Summary',
  'Vaccination Record',
  'Insurance / Referral',
  'Previous Clinical Summary',
  'Other',
] as const;

export const LIFECYCLE_DECISION_ENUM = z.enum(['APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED']);

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 4)
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}

export function validateRequest(schemas: {
  params?: z.ZodTypeAny;
  query?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({
          error: `Invalid route parameters: ${formatZodError(parsed.error)}`,
          code: 'VALIDATION_ERROR',
        });
        return;
      }
      req.params = parsed.data as Record<string, string>;
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: `Invalid query parameters: ${formatZodError(parsed.error)}`,
          code: 'VALIDATION_ERROR',
        });
        return;
      }
    }

    if (schemas.body) {
      const complexity = inspectJsonComplexity(req.body, {
        maxDepth: 16,
        maxKeys: 2500,
        maxArrayLength: 500,
      });
      if (!complexity.ok) {
        res.status(400).json({
          error: complexity.reason,
          code: 'PAYLOAD_TOO_COMPLEX',
        });
        return;
      }
      const parsed = schemas.body.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: `Invalid request payload: ${formatZodError(parsed.error)}`,
          code: 'VALIDATION_ERROR',
        });
        return;
      }
      req.body = parsed.data;
    }

    next();
  };
}

export const RouteSchemas = {
  // Param schemas
  hospitalParam: z.object({ hospitalId: uuidSchema }).strict(),
  hospitalBranchParams: z.object({ hospitalId: uuidSchema, branchId: uuidSchema }).strict(),
  hospitalBranchNodeParams: z
    .object({ hospitalId: uuidSchema, branchId: uuidSchema, nodeId: uuidSchema })
    .strict(),
  hospitalBranchItemParams: z
    .object({ hospitalId: uuidSchema, branchId: uuidSchema, itemId: uuidSchema })
    .strict(),
  hospitalBranchOrderParams: z
    .object({ hospitalId: uuidSchema, branchId: uuidSchema, orderId: uuidSchema })
    .strict(),
  hospitalBranchSessionParams: z
    .object({ hospitalId: uuidSchema, branchId: uuidSchema, sessionId: uuidSchema })
    .strict(),
  hospitalBranchAppointmentParams: z
    .object({ hospitalId: uuidSchema, branchId: uuidSchema, appointmentId: uuidSchema })
    .strict(),
  hospitalMembershipParams: z
    .object({ hospitalId: uuidSchema, membershipId: uuidSchema })
    .strict(),
  hospitalRegistrationParams: z
    .object({ hospitalId: uuidSchema, registrationId: uuidSchema })
    .strict(),
  hospitalPromotionParams: z
    .object({ hospitalId: uuidSchema, promotionId: uuidSchema })
    .strict(),
  patientParam: z.object({ patientId: uuidSchema }).strict(),
  notificationParam: z.object({ notificationId: uuidSchema }).strict(),
  requestParam: z.object({ requestId: uuidSchema }).strict(),
  sessionParam: z.object({ sessionId: uuidSchema }).strict(),
  documentParam: z.object({ documentId: uuidSchema }).strict(),
  applicationParam: z.object({ applicationId: uuidSchema }).strict(),
  docIdParam: z.object({ docId: uuidSchema }).strict(),
  membershipIdParam: z.object({ membershipId: uuidSchema }).strict(),

  // Query schemas
  emptyQuery: z.object({}).strict(),
  paginationQuery: z
    .object({
      limit: z.coerce.number().int().min(1).max(200).optional(),
      offset: z.coerce.number().int().min(0).max(100000).optional(),
    })
    .strict(),
  meQuery: z
    .object({
      surface: z.enum(['hospital-app', 'control-center']).optional(),
    })
    .strict(),
  reconcileQuery: z
    .object({
      tables: z
        .string()
        .trim()
        .max(500)
        .regex(/^[a-z0-9_,\s]+$/i, 'Invalid tables filter format.')
        .optional(),
    })
    .strict(),
  patientRegListQuery: z
    .object({
      status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED']).optional(),
    })
    .strict(),
  analyticsQuery: z
    .object({
      period: z.enum(['daily', 'monthly', 'annual']).optional(),
      startDate: dateIsoSchema.optional(),
      endDate: dateIsoSchema.optional(),
      branchId: uuidSchema.optional(),
    })
    .strict(),
  analyticsExportQuery: z
    .object({
      branchId: uuidSchema.optional(),
    })
    .strict(),
  controlCenterAuditQuery: z
    .object({
      limit: z.coerce.number().int().min(10).max(200).optional(),
      action: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .regex(/^[A-Za-z0-9_.: \-]+$/, 'Action filter contains unsupported characters.')
        .optional(),
    })
    .strict(),

  // Empty body schema
  emptyBody: z.object({}).strict(),

  // Auth bodies
  authPreflightBody: z
    .object({
      channel: z.string().trim().max(32).optional(),
      accountIdentifier: optionalString(200).nullable(),
      email: optionalString(200).nullable(),
      phone: optionalString(40).nullable(),
      appCheckToken: optionalString(4096).nullable(),
    })
    .strict(),
  authFailureBody: z
    .object({
      channel: z.string().trim().max(32).optional(),
      accountIdentifier: optionalString(200).nullable(),
      email: optionalString(200).nullable(),
      phone: optionalString(40).nullable(),
    })
    .strict(),
  switchContextBody: z
    .object({
      hospitalId: uuidSchema,
      branchId: uuidSchema.nullable().optional(),
    })
    .strict(),
  revokeSessionsBody: z
    .object({
      targetUid: z.string().trim().min(1).max(128).optional(),
      reason: z.string().trim().max(120).optional(),
    })
    .strict(),
  createMembershipBody: z
    .object({
      userUid: z.string().trim().min(1).max(128),
      role: z.enum(['hospital_admin', 'doctor', 'receptionist', 'pharmacist']),
      branchId: uuidSchema.nullable().optional(),
      allBranchesAccess: z.boolean().optional(),
      autoApprove: z.boolean().optional(),
    })
    .strict(),
  membershipDecisionBody: z
    .object({
      status: LIFECYCLE_DECISION_ENUM,
      reason: z.string().trim().max(300).optional(),
    })
    .strict(),
  patientRegistrationDecisionBody: z
    .object({
      status: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED']),
      reason: z.string().trim().max(300).optional(),
      identityVerified: z.boolean().optional(),
    })
    .strict(),
  branchMembershipBody: z
    .object({
      userUid: z.string().trim().min(1).max(128),
      branchId: uuidSchema,
      role: z.enum(['hospital_admin', 'doctor', 'receptionist', 'pharmacist']),
      autoApprove: z.boolean().optional(),
    })
    .strict(),
  patientSelfRegistrationBody: z
    .object({
      hospitalId: uuidSchema,
      branchId: uuidSchema.optional(),
      primaryBranchId: uuidSchema.optional(),
    })
    .strict()
    .refine((d) => Boolean(d.branchId || d.primaryBranchId), {
      message: 'branchId or primaryBranchId is required.',
    }),
  realtimeTokenBody: z
    .object({
      hospitalId: uuidSchema.nullable().optional(),
      branchId: uuidSchema.nullable().optional(),
    })
    .strict(),
  updateOwnProfileBody: z
    .object({
      fullName: z.string().trim().min(1).max(120).optional(),
      phone: z.string().trim().min(3).max(30).optional(),
    })
    .strict()
    .refine((d) => Boolean(d.fullName || d.phone), {
      message: 'Provide fullName or phone to update.',
    }),

  // Platform bodies
  hospitalStatusBody: z
    .object({
      action: z.enum(['ACTIVATE', 'SUSPEND', 'DEACTIVATE']),
      reason: z.string().trim().max(300).optional(),
    })
    .strict(),
  createApplicationBody: z
    .object({
      legalName: nonEmptyString(200),
      displayName: nonEmptyString(200),
      hospitalType: optionalString(100),
      governmentRegNumber: nonEmptyString(120),
      registrationAuthority: optionalString(150),
      address: optionalString(400),
      state: optionalString(100),
      district: optionalString(100),
      pinCode: optionalString(20),
      officialEmail: optionalString(200),
      officialPhone: optionalString(40),
      applicantName: optionalString(150),
      applicantRole: optionalString(100),
      applicantPhone: optionalString(40),
      representativeName: optionalString(150),
      representativeDesignation: optionalString(100),
      representativeEmail: optionalString(200),
      representativePhone: optionalString(40),
      branchCount: z.coerce.number().int().min(1).max(500).optional(),
      status: z.enum(['DRAFT', 'SUBMITTED', 'RESUBMITTED']).optional(),
    })
    .strict(),
  applicationDecisionBody: z
    .object({
      decision: z.enum(['APPROVED', 'REJECTED', 'ADDITIONAL_DOCUMENTS_REQUIRED', 'PENDING_REVIEW']),
      notes: z.string().trim().max(1000).optional(),
    })
    .strict(),
  assignAdminBody: z
    .object({
      hospitalId: uuidSchema,
      targetUid: z.string().trim().min(1).max(128),
      branchId: uuidSchema.optional(),
    })
    .strict(),
  superAdminPromoteAttemptBody: z
    .object({
      email: z.string().trim().max(200).optional(),
      targetUid: z.string().trim().max(128).optional(),
    })
    .strict(),
  uploadPlatformDocBody: z
    .object({
      applicationId: uuidSchema,
      fileName: nonEmptyString(255),
      mimeType: nonEmptyString(120),
      base64Data: z.string().min(4).max(15_000_000),
      documentType: optionalString(100),
    })
    .strict(),
  uploadBinaryAssetBody: z
    .object({
      fileName: nonEmptyString(255),
      mimeType: nonEmptyString(120),
      base64Data: z.string().min(4).max(15_000_000),
    })
    .strict(),
  controlCenterSubscriptionBody: z
    .object({
      planTier: z.string().trim().min(1).max(40).optional(),
      status: z.enum(['ACTIVE', 'TRIAL', 'PAST_DUE', 'SUSPENDED', 'CANCELLED']).optional(),
      seatLimit: z.coerce.number().int().min(1).max(100000).optional(),
      branchLimit: z.coerce.number().int().min(1).max(1000).optional(),
      monthlyPriceCents: z.coerce.number().int().min(0).max(100000000).optional(),
    })
    .strict(),

  // Navigation bodies
  indoorFloorBody: z
    .object({
      floorNumber: z.coerce.number().int().min(-10).max(150).default(0),
      floorName: nonEmptyString(120),
      mapWidthMeters: z.coerce.number().min(10).max(5000).optional(),
      mapHeightMeters: z.coerce.number().min(10).max(5000).optional(),
      floorPlanFileName: optionalString(255),
      floorPlanMimeType: optionalString(120),
      floorPlanBase64: z.string().min(4).max(15_000_000).optional(),
    })
    .strict(),
  indoorNodeBody: z
    .object({
      floorId: uuidSchema,
      locationName: nonEmptyString(160),
      locationType: z.string().trim().min(1).max(60).optional(),
      x: z.coerce.number().min(0).max(100),
      y: z.coerce.number().min(0).max(100),
      description: z.string().trim().max(400).optional(),
      wheelchairAccessible: z.boolean().optional(),
      isPublic: z.boolean().optional(),
      landmarkFileName: optionalString(255),
      landmarkMimeType: optionalString(120),
      landmarkBase64: z.string().min(4).max(15_000_000).optional(),
    })
    .strict(),
  indoorEdgeBody: z
    .object({
      fromNodeId: uuidSchema,
      toNodeId: uuidSchema,
      distanceMeters: z.coerce.number().min(0.5).max(5000).optional(),
      transitionType: z.enum(['WALKWAY', 'ELEVATOR', 'STAIRS', 'RAMP']).optional(),
      wheelchairAccessible: z.boolean().optional(),
      bidirectional: z.boolean().optional(),
    })
    .strict(),
  indoorBeaconBody: z
    .object({
      floorId: uuidSchema,
      nodeId: uuidSchema.nullable().optional(),
      hardwareIdentifier: nonEmptyString(160),
      protocol: z.enum(['BLE_IBEACON', 'BLE_EDDYSTONE', 'WIFI_RTT', 'UWB']).optional(),
      x: z.coerce.number().min(0).max(100).optional(),
      y: z.coerce.number().min(0).max(100).optional(),
      txPowerDbm: z.coerce.number().min(-120).max(20).optional(),
    })
    .strict(),

  // Workspace bodies
  createBranchBody: z
    .object({
      name: nonEmptyString(160),
      code: nonEmptyString(40),
      address: optionalString(300),
      city: optionalString(100),
      phone: optionalString(40),
      opdHours: optionalString(100),
      emergencyHours: optionalString(100),
    })
    .strict(),
  createDepartmentBody: z
    .object({
      branchId: uuidSchema,
      code: optionalString(20),
      name: nonEmptyString(120),
      floor: optionalString(40),
      wing: optionalString(60),
      description: optionalString(400),
    })
    .strict(),
  createStaffBody: z
    .object({
      branchId: uuidSchema,
      fullName: nonEmptyString(150),
      email: z.string().trim().email().max(200),
      phone: optionalString(40),
      staffRole: nonEmptyString(60),
      userUid: z.string().trim().min(1).max(128).optional(),
    })
    .strict(),
  createDoctorBody: z
    .object({
      branchId: uuidSchema,
      departmentId: uuidSchema,
      fullName: nonEmptyString(150),
      email: z.string().trim().email().max(200),
      phone: optionalString(40),
      specialization: optionalString(120),
      licenseNumber: optionalString(80),
      consultationFee: z.coerce.number().min(0).max(1000000).optional(),
      roomNumber: optionalString(40),
    })
    .strict(),
  createAppointmentBody: z
    .object({
      departmentId: uuidSchema,
      doctorId: uuidSchema,
      patientId: uuidSchema.optional(),
      appointmentDate: dateIsoSchema.optional(),
      date: dateIsoSchema.optional(),
      timeSlot: nonEmptyString(40),
      reason: optionalString(400),
    })
    .strict()
    .refine((d) => Boolean(d.appointmentDate || d.date), {
      message: 'appointmentDate is required.',
    }),
  updateAppointmentBody: z
    .object({
      status: z.enum(['confirmed', 'checked-in', 'completed', 'cancelled', 'no-show', 'rescheduled']).optional(),
      appointmentDate: dateIsoSchema.optional(),
      timeSlot: optionalString(40),
      cancellationReason: optionalString(300),
    })
    .strict(),
  queueActionBody: z
    .object({
      entryId: uuidSchema.optional(),
    })
    .strict(),
  queuePauseBody: z
    .object({
      isPaused: z.boolean().optional(),
      delayMinutes: z.coerce.number().int().min(0).max(480).optional(),
    })
    .strict(),
  createPromotionBody: z
    .object({
      branchId: uuidSchema.optional(),
      title: nonEmptyString(160),
      description: nonEmptyString(1000),
      category: optionalString(80),
      ctaLabel: optionalString(60),
      validFrom: dateIsoSchema.optional(),
      validUntil: dateIsoSchema.optional(),
    })
    .strict(),

  // Clinical bodies
  registerPatientBody: z
    .object({
      fullName: nonEmptyString(150),
      phone: nonEmptyString(40),
      email: z.string().trim().email().max(200).optional(),
      dateOfBirth: dateIsoSchema.optional(),
      gender: optionalString(40),
    })
    .strict(),
  queueEnqueueBody: z
    .object({
      patientId: uuidSchema,
      entryType: z.enum(['appointment', 'walk-in']),
      priority: z.enum(['normal', 'emergency']).optional(),
      appointmentId: uuidSchema.optional(),
      visitId: uuidSchema.optional(),
      reason: optionalString(300),
    })
    .strict(),

  // Pharmacy bodies
  adjustInventoryBody: z
    .object({
      quantityDelta: z.number().int().min(-100000).max(100000),
      changeType: z.enum(['RESTOCK', 'DISPENSED', 'RETURNED', 'EXPIRED_WRITEOFF', 'MANUAL_ADJUSTMENT']),
      notes: optionalString(300),
      referenceOrderId: uuidSchema.optional(),
    })
    .strict(),
  createPharmacyOrderBody: z
    .object({
      pharmacyStoreId: uuidSchema,
      patientId: uuidSchema.optional(),
      fulfilmentMode: z.enum(['BRANCH_PICKUP', 'HOME_DELIVERY', 'DELIVERY', 'PICKUP']).optional(),
      orderMethod: optionalString(60),
      deliveryAddress: optionalString(300),
      notes: optionalString(500),
      items: z.array(z.unknown()).max(100).optional(),
    })
    .strict(),
  updatePharmacyOrderStatusBody: z
    .object({
      status: z.enum([
        'REQUESTED',
        'IN_REVIEW',
        'CLARIFICATION_REQUIRED',
        'READY_FOR_PAYMENT',
        'PAID',
        'PREPARING',
        'READY_FOR_PICKUP',
        'OUT_FOR_DELIVERY',
        'DISPENSED',
        'COMPLETED',
        'CANCELLED',
        'REJECTED',
      ]),
      pharmacistNotes: optionalString(500),
    })
    .strict(),
  createPharmacyInventoryBody: z
    .object({
      pharmacyStoreId: uuidSchema,
      sku: optionalString(60),
      medicineName: nonEmptyString(200),
      genericName: optionalString(200),
      dosageForm: optionalString(80),
      strength: optionalString(80),
      batchNumber: optionalString(80),
      expiryDate: dateIsoSchema.optional(),
      quantityOnHand: z.coerce.number().int().min(0).max(1000000),
      reorderThreshold: z.coerce.number().int().min(0).max(100000).optional(),
      reorderLevel: z.coerce.number().int().min(0).max(100000).optional(),
      unitPriceCents: z.coerce.number().int().min(0).max(100000000).optional(),
      prescriptionRequired: z.boolean().optional(),
    })
    .strict(),
  uploadPrescriptionBody: z
    .object({
      patientId: uuidSchema.optional(),
      orderId: uuidSchema.optional(),
      fileName: nonEmptyString(255),
      mimeType: nonEmptyString(120),
      base64Data: z.string().min(4).max(15_000_000),
    })
    .strict(),
  pharmacyPaymentBody: z
    .object({
      billId: uuidSchema.optional(),
      patientId: uuidSchema.optional(),
      paymentMethod: z.enum(['CARD', 'UPI', 'INSURANCE', 'CASH', 'NETBANKING']),
      gatewayTransactionRef: optionalString(160),
      amountCents: z.coerce.number().int().positive().max(100000000),
      idempotencyKey: optionalString(160),
    })
    .strict(),

  // Medical Records bodies
  uploadMedicalRecordBody: z
    .object({
      hospitalId: uuidSchema,
      branchId: uuidSchema,
      patientId: uuidSchema,
      category: z.enum(ALLOWED_RECORD_CATEGORIES).optional(),
      title: nonEmptyString(200),
      summary: optionalString(1000),
      fileName: nonEmptyString(255),
      mimeType: nonEmptyString(120),
      base64Data: z.string().min(4).max(15_000_000),
    })
    .strict(),
  requestMedicalDocAccessBody: z
    .object({
      hospitalId: uuidSchema,
      branchId: uuidSchema,
      departmentId: uuidSchema,
      patientId: uuidSchema,
      requestedCategories: z.array(z.enum(ALLOWED_RECORD_CATEGORIES)).min(1).max(ALLOWED_RECORD_CATEGORIES.length),
      reason: optionalString(400),
    })
    .strict(),
  approveMedicalDocBody: z
    .object({
      approvedCategories: z.array(z.enum(ALLOWED_RECORD_CATEGORIES)).min(1).max(ALLOWED_RECORD_CATEGORIES.length),
    })
    .strict(),
  verifyMedicalDocCodeBody: z
    .object({
      rawCode: z.string().trim().min(3).max(32),
    })
    .strict(),
  revokeSessionBody: z
    .object({
      reason: optionalString(300),
    })
    .strict(),

  // AI body
  aiChatBody: z
    .object({
      message: z.string().trim().min(1).max(4000),
      history: z
        .array(
          z
            .object({
              role: z.enum(['user', 'assistant']),
              content: z.string().max(4000),
            })
            .strict()
        )
        .max(20)
        .optional(),
      language: z.string().trim().max(40).optional(),
    })
    .strict(),

  // Demo schemas
  demoSessionBody: z
    .object({
      accountKey: z.string().trim().min(1).max(60),
    })
    .strict(),
  demoResetBody: z
    .object({
      confirm: z.boolean(),
    })
    .strict(),
  demoRegistrationBody: z
    .object({
      name: optionalString(150),
      email: optionalString(200),
      phone: optionalString(40),
      age: z.coerce.number().int().min(0).max(130).optional(),
      gender: optionalString(40),
      bloodGroup: optionalString(20),
      hospitalId: optionalString(80),
    })
    .strict(),
  demoRegistrationDecisionBody: z
    .object({
      decision: z.enum(['Approved', 'Rejected', 'Suspended']),
      reason: optionalString(300),
    })
    .strict(),
  demoSlotsQuery: z
    .object({
      doctorId: nonEmptyString(80),
      date: dateIsoSchema.optional(),
    })
    .strict(),
  demoBookAppointmentBody: z
    .object({
      hospitalId: optionalString(80),
      doctorId: nonEmptyString(80),
      patientId: optionalString(80),
      date: optionalString(40),
      timeSlot: nonEmptyString(40),
      reason: optionalString(400),
    })
    .strict(),
  demoCancelBody: z
    .object({
      reason: optionalString(300),
    })
    .strict(),
  demoVerifyPaymentBody: z
    .object({
      paymentMethodNote: optionalString(200),
    })
    .strict(),
  demoCallNextBody: z
    .object({
      doctorId: optionalString(80),
    })
    .strict(),
  demoConsultationBody: z
    .object({
      patientId: nonEmptyString(80),
      appointmentId: optionalString(80),
      queueEntryId: optionalString(80),
      clinicalNotes: z.string().max(4000).optional(),
      diagnosis: z.string().max(500).optional(),
      completeQueue: z.boolean().optional(),
      prescriptionItems: z
        .array(
          z
            .object({
              inventoryItemId: nonEmptyString(80),
              dosage: optionalString(200),
              quantity: z.coerce.number().int().min(1).max(1000),
            })
            .strict()
        )
        .max(50)
        .optional(),
    })
    .strict(),
  demoPharmacyStatusBody: z
    .object({
      status: z.enum(['In Review', 'Preparing', 'Dispensed']),
      notes: optionalString(400),
    })
    .strict(),
  demoFollowUpBody: z
    .object({
      patientId: nonEmptyString(80),
      recommendedDate: optionalString(40),
      recommendedSlot: nonEmptyString(40),
      reason: optionalString(400),
    })
    .strict(),
  demoFollowUpRespondBody: z
    .object({
      action: z.enum([
        'accept',
        'decline',
        'reschedule',
        'Accept',
        'Decline',
        'Reschedule',
        'Reschedule Requested',
      ]),
      note: optionalString(400),
      preferredDate: optionalString(40),
      preferredSlot: optionalString(40),
    })
    .strict(),
  demoUploadDocBody: z
    .object({
      title: nonEmptyString(200),
      category: optionalString(80),
      fileName: optionalString(255),
      contentText: z.string().max(20000).optional(),
      authorizedDoctorIds: z.array(z.string().trim().max(80)).max(20).optional(),
    })
    .strict(),
  demoDocDownloadQuery: z
    .object({
      token: nonEmptyString(2000),
    })
    .strict(),
  demoIdParam: z.object({ id: nonEmptyString(120) }).strict(),
  demoPatientParam: z.object({ patientId: nonEmptyString(120) }).strict(),
  demoEntryParam: z.object({ entryId: nonEmptyString(120) }).strict(),
};

export function isValidDemoAccountKey(key: string, registry: Record<DemoAccountKey, unknown>): boolean {
  return Object.prototype.hasOwnProperty.call(registry, key);
}
