import type { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  ENV,
  getActiveFirebaseProjectId,
  getPlatformSuperAdminEmail,
  getSuperAdminAllowedIps,
  getSupabaseServerClient,
  isSuperAdminHardwareKeyRequired,
} from '../config/env';
import { recordAuditLog } from '../services/auditService';
import {
  checkAndTouchSessionActivity,
  isIpAllowedForSuperAdmin,
  isSessionRevoked,
  isStaffRole,
  SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC,
} from '../services/sessionSecurityService';

export type ServerPlatformRole =
  | 'platform_super_admin'
  | 'hospital_admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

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

/**
 * Strictly separated from staff memberships (`TrustedHospitalMembership`).
 * Represents a patient's per-hospital registration approval state (`patient_hospital_registrations`).
 * Approval here grants patient-scoped access to THAT hospital only and NEVER grants staff privileges.
 */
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

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

export interface DecodedFirebaseToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  phone_number?: string;
  exp?: number;
  auth_time?: number;
  firebase?: {
    sign_in_provider?: string;
    sign_in_second_factor?: string;
  };
}

export type TokenVerifierFn = (idToken: string, checkRevoked?: boolean) => Promise<DecodedFirebaseToken>;
export type ProfileResolverFn = (decoded: DecodedFirebaseToken) => Promise<AuthenticatedUser | null>;

/** Maximum session age (in seconds) allowed for Platform Control Center privileged operations (30 minutes). */
export const CONTROL_CENTER_MAX_SESSION_AGE_SEC = 30 * 60;

/** Second-factor identifiers accepted as hardware security keys / passkeys for Super Admin. */
const HARDWARE_KEY_FACTORS = new Set(['webauthn', 'security_key', 'passkey', 'fido2']);

/** Auth lifecycle routes allowed prior to completing staff MFA enrollment/challenge. */
const MFA_ENROLLMENT_ALLOWLIST = new Set([
  '/api/auth/me',
  '/api/auth/logout-audit',
  '/api/auth/revoke-sessions',
]);

/**
 * Helper to determine if a staff membership row is currently authorized for operational access.
 * Enforces explicit APPROVED lifecycle state (or backward-compatible active=true when
 * membershipStatus is omitted in legacy fixtures) AND approved/operational hospital.
 */
export function isMembershipOperational(m: TrustedHospitalMembership): boolean {
  const status = m.membershipStatus ?? (m.active ? 'APPROVED' : 'REVOKED');
  return (
    m.active &&
    status === 'APPROVED' &&
    m.hospitalStatus === 'APPROVED' &&
    m.hospitalOperationalActive
  );
}

/**
 * Helper to determine if a patient hospital registration grants access to that specific hospital.
 * PENDING, REJECTED, SUSPENDED, and REVOKED registrations NEVER grant hospital access.
 */
export function isPatientRegistrationOperational(reg: TrustedPatientHospitalRegistration): boolean {
  return (
    reg.active &&
    reg.registrationStatus === 'APPROVED' &&
    reg.hospitalStatus === 'APPROVED' &&
    reg.hospitalOperationalActive
  );
}

/**
 * Checks whether a patient user has an APPROVED, active registration for a specific hospital
 * (and that the hospital itself is APPROVED and operationally active).
 */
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

/**
 * Combines hospital-level and explicit branch-level staff memberships into a unified evaluation list.
 * Never includes patient registrations.
 */
export function getAllUserMemberships(user: AuthenticatedUser): TrustedHospitalMembership[] {
  return [...(user.memberships || []), ...(user.branchMemberships || [])];
}

// Initialize Firebase Admin SDK with projectId only — verifyIdToken(token) needs ZERO IAM
// and works on both Google-hosted Starter Tier and user-owned projects.
export function ensureFirebaseAdminInitialized(): boolean {
  const projectId = getActiveFirebaseProjectId();
  if (!projectId) return false;
  if (!getApps().length) {
    initializeApp({ projectId });
  }
  return true;
}

const defaultVerifyFirebaseToken: TokenVerifierFn = async (
  idToken: string,
  checkRevoked = true
) => {
  if (!ensureFirebaseAdminInitialized()) {
    throw new Error('Firebase Admin SDK is not initialized.');
  }
  const decoded = await getAuth().verifyIdToken(idToken, checkRevoked);
  return {
    uid: decoded.uid,
    email: decoded.email,
    email_verified: decoded.email_verified,
    name: decoded.name,
    phone_number: decoded.phone_number,
    exp: decoded.exp,
    auth_time: decoded.auth_time,
    firebase: decoded.firebase
      ? {
          sign_in_provider: decoded.firebase.sign_in_provider,
          sign_in_second_factor: (decoded.firebase as { sign_in_second_factor?: string })
            .sign_in_second_factor,
        }
      : undefined,
  };
};

/**
 * Resolves a verified Firebase UID against PostgreSQL `user_profiles`, `hospital_memberships`,
 * `user_branch_memberships`, `user_session_revocations`, `patients`, and `doctors`.
 * NEVER trusts frontend role, hospitalId, branchId, or userId.
 */
const defaultResolveUserProfile: ProfileResolverFn = async (decoded: DecodedFirebaseToken) => {
  const email = (decoded.email || '').trim().toLowerCase();
  const configuredOwnerEmail = getPlatformSuperAdminEmail();
  const isOwnerEmail = Boolean(configuredOwnerEmail && email && email === configuredOwnerEmail);
  const mfaFactor = decoded.firebase?.sign_in_second_factor ?? null;
  const tokenHasSecondFactor = Boolean(mfaFactor);
  const signInProvider = decoded.firebase?.sign_in_provider ?? null;

  const sb = getSupabaseServerClient();
  if (sb) {
    const { data: profile, error: profileErr } = await sb
      .from('user_profiles')
      .select('firebase_uid, email, full_name, phone, platform_role, email_verified, mfa_enrolled, active')
      .eq('firebase_uid', decoded.uid)
      .maybeSingle();

    if (profileErr) {
      throw new Error(`Profile resolution error: ${profileErr.message}`);
    }

    let resolvedProfile = profile;
    // First-time sign-in bootstrap into user_profiles (only owner email gets platform_super_admin;
    // everyone else defaults strictly to 'patient' until approved for a hospital membership)
    if (!resolvedProfile) {
      const assignedRole: ServerPlatformRole =
        isOwnerEmail && decoded.email_verified === true ? 'platform_super_admin' : 'patient';
      const { data: inserted, error: insertErr } = await sb
        .from('user_profiles')
        .insert({
          firebase_uid: decoded.uid,
          email: email || `${decoded.uid}@phone.mediflow.local`,
          full_name: decoded.name || (isOwnerEmail ? 'Platform Super Admin' : 'MediFlow User'),
          phone: decoded.phone_number || null,
          platform_role: assignedRole,
          email_verified: Boolean(decoded.email_verified),
          active: true,
        })
        .select('firebase_uid, email, full_name, phone, platform_role, email_verified, mfa_enrolled, active')
        .single();

      if (insertErr || !inserted) {
        throw new Error(`Unable to create trusted user profile: ${insertErr?.message || 'unknown'}`);
      }
      resolvedProfile = inserted;
    }

    // Hard server invariant: only the single configured owner email may hold platform_super_admin
    if (resolvedProfile.platform_role === 'platform_super_admin' && !isOwnerEmail) {
      return null;
    }

    // Query hospital_memberships (attempt extended Migration 005 columns, fall back cleanly to 001)
    let membershipsRaw: any[] = [];
    const extQuery = await sb
      .from('hospital_memberships')
      .select(
        'id, hospital_id, branch_id, role, active, membership_status, all_branches_access, permissions, revoked_at, hospitals(display_name, mediflow_reg_number, onboarding_status, operational_active)'
      )
      .eq('user_uid', decoded.uid);

    if (!extQuery.error && extQuery.data) {
      membershipsRaw = extQuery.data;
    } else {
      const legacyQuery = await sb
        .from('hospital_memberships')
        .select(
          'id, hospital_id, branch_id, role, active, revoked_at, hospitals(display_name, mediflow_reg_number, onboarding_status, operational_active)'
        )
        .eq('user_uid', decoded.uid);
      membershipsRaw = legacyQuery.data || [];
    }

    const memberships: TrustedHospitalMembership[] = membershipsRaw.map((m: any) => {
      const status: MembershipLifecycleStatus =
        m.membership_status || (m.revoked_at ? 'REVOKED' : m.active ? 'APPROVED' : 'SUSPENDED');
      return {
        id: m.id,
        hospitalId: m.hospital_id,
        branchId: m.branch_id ?? null,
        role: m.role,
        active: Boolean(m.active) && !m.revoked_at && status === 'APPROVED',
        membershipStatus: status,
        allBranchesAccess:
          typeof m.all_branches_access === 'boolean'
            ? m.all_branches_access
            : m.role === 'hospital_admin' && !m.branch_id,
        permissions: (m.permissions as Record<string, boolean>) || {},
        hospitalStatus: m.hospitals?.onboarding_status ?? 'SUBMITTED',
        hospitalOperationalActive: Boolean(m.hospitals?.operational_active),
        hospitalName: m.hospitals?.display_name ?? undefined,
        hospitalCode: m.hospitals?.mediflow_reg_number ?? undefined,
      };
    });

    // Query granular multi-branch memberships (Migration 005 table; gracefully empty if not yet applied)
    let branchMemberships: TrustedHospitalMembership[] = [];
    const branchQuery = await sb
      .from('user_branch_memberships')
      .select(
        'id, hospital_id, branch_id, role, active, membership_status, permissions, revoked_at, hospitals(display_name, mediflow_reg_number, onboarding_status, operational_active), hospital_branches(name)'
      )
      .eq('user_uid', decoded.uid);

    if (!branchQuery.error && branchQuery.data) {
      branchMemberships = branchQuery.data.map((bm: any) => {
        const status: MembershipLifecycleStatus =
          bm.membership_status || (bm.revoked_at ? 'REVOKED' : bm.active ? 'APPROVED' : 'SUSPENDED');
        return {
          id: bm.id,
          hospitalId: bm.hospital_id,
          branchId: bm.branch_id,
          role: bm.role,
          active: Boolean(bm.active) && !bm.revoked_at && status === 'APPROVED',
          membershipStatus: status,
          allBranchesAccess: false,
          permissions: (bm.permissions as Record<string, boolean>) || {},
          hospitalStatus: bm.hospitals?.onboarding_status ?? 'SUBMITTED',
          hospitalOperationalActive: Boolean(bm.hospitals?.operational_active),
          hospitalName: bm.hospitals?.display_name ?? undefined,
          hospitalCode: bm.hospitals?.mediflow_reg_number ?? undefined,
          branchName: bm.hospital_branches?.name ?? undefined,
        };
      });
    }

    // Check server-side session revocation timestamp (Migration 005 table)
    let sessionRevokedBefore: string | null = null;
    const revQuery = await sb
      .from('user_session_revocations')
      .select('revoked_before')
      .eq('user_uid', decoded.uid)
      .maybeSingle();
    if (!revQuery.error && revQuery.data?.revoked_before) {
      sessionRevokedBefore = revQuery.data.revoked_before;
    }

    const [{ data: existingPatientRow }, { data: doctorRow }] = await Promise.all([
      sb.from('patients').select('id').eq('user_uid', decoded.uid).maybeSingle(),
      sb.from('doctors').select('id').eq('user_uid', decoded.uid).maybeSingle(),
    ]);

    let patientId = existingPatientRow?.id ?? null;
    if (!patientId && resolvedProfile.platform_role === 'patient') {
      const { data: createdPatient } = await sb
        .from('patients')
        .insert({
          user_uid: decoded.uid,
          full_name: resolvedProfile.full_name || 'Verified Patient',
          email: resolvedProfile.email || null,
          phone: resolvedProfile.phone || null,
          active: true,
        })
        .select('id')
        .single();
      patientId = createdPatient?.id ?? null;
    }

    // Query patient_hospital_registrations strictly separately from staff memberships
    let patientRegistrations: TrustedPatientHospitalRegistration[] = [];
    if (patientId) {
      let regRows: any[] = [];
      const extRegQuery = await sb
        .from('patient_hospital_registrations')
        .select(
          'id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, revoked_at, hospitals(display_name, mediflow_reg_number, onboarding_status, operational_active)'
        )
        .eq('patient_id', patientId);

      if (!extRegQuery.error && extRegQuery.data) {
        regRows = extRegQuery.data;
      } else {
        const legacyRegQuery = await sb
          .from('patient_hospital_registrations')
          .select(
            'id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, hospitals(display_name, mediflow_reg_number, onboarding_status, operational_active)'
          )
          .eq('patient_id', patientId);
        regRows = legacyRegQuery.data || [];
      }

      patientRegistrations = regRows.map((r: any) => {
        const rawStatus = String(r.registration_status || 'PENDING').toUpperCase();
        const normalizedStatus: MembershipLifecycleStatus =
          rawStatus === 'ACTIVE' || rawStatus === 'APPROVED'
            ? 'APPROVED'
            : rawStatus === 'PENDING' ||
                rawStatus === 'REJECTED' ||
                rawStatus === 'SUSPENDED' ||
                rawStatus === 'REVOKED'
              ? (rawStatus as MembershipLifecycleStatus)
              : 'REVOKED';
        const activeFlag =
          typeof r.active === 'boolean'
            ? r.active && !r.revoked_at && normalizedStatus === 'APPROVED'
            : normalizedStatus === 'APPROVED';

        return {
          id: r.id,
          hospitalId: r.hospital_id,
          primaryBranchId: r.primary_branch_id ?? null,
          patientId: r.patient_id,
          hospitalMrn: r.hospital_mrn ?? null,
          registrationStatus: normalizedStatus,
          active: activeFlag,
          hospitalStatus: r.hospitals?.onboarding_status ?? 'SUBMITTED',
          hospitalOperationalActive: Boolean(r.hospitals?.operational_active),
          hospitalName: r.hospitals?.display_name ?? undefined,
          hospitalCode: r.hospitals?.mediflow_reg_number ?? undefined,
        };
      });
    }

    return {
      uid: resolvedProfile.firebase_uid,
      email: resolvedProfile.email,
      emailVerified:
        decoded.email !== undefined
          ? decoded.email_verified === true
          : Boolean(resolvedProfile.email_verified),
      fullName: resolvedProfile.full_name,
      phone: resolvedProfile.phone,
      platformRole: resolvedProfile.platform_role as ServerPlatformRole,
      active: Boolean(resolvedProfile.active),
      memberships,
      branchMemberships,
      patientRegistrations,
      patientId,
      doctorId: doctorRow?.id ?? null,
      mfaVerified: tokenHasSecondFactor,
      mfaFactor,
      signInProvider,
      authTimeSec: decoded.auth_time,
      sessionRevokedBefore,
      authSource: 'firebase-id-token',
      databaseConfigured: true,
    };
  }

  // In production, refuse authentication outright until PostgreSQL is configured.
  if (ENV.IS_PRODUCTION) {
    return null;
  }

  return {
    uid: decoded.uid,
    email: email || `${decoded.uid}@phone.mediflow.local`,
    emailVerified: decoded.email_verified === true,
    fullName: decoded.name || (isOwnerEmail ? 'Platform Super Admin (Owner)' : 'Verified Patient'),
    phone: decoded.phone_number || null,
    platformRole: isOwnerEmail && decoded.email_verified === true ? 'platform_super_admin' : 'patient',
    active: true,
    memberships: [],
    branchMemberships: [],
    patientRegistrations: [],
    patientId: isOwnerEmail ? null : decoded.uid,
    doctorId: null,
    mfaVerified: tokenHasSecondFactor,
    mfaFactor,
    signInProvider,
    authTimeSec: decoded.auth_time,
    sessionRevokedBefore: null,
    authSource: 'firebase-id-token',
    databaseConfigured: false,
  };
};

export interface AuthMiddlewareDeps {
  verifyToken?: TokenVerifierFn;
  resolveProfile?: ProfileResolverFn;
}

export function createAuthMiddleware(deps: AuthMiddlewareDeps = {}) {
  const verifyToken = deps.verifyToken ?? defaultVerifyFirebaseToken;
  const resolveProfile = deps.resolveProfile ?? defaultResolveUserProfile;

  /**
   * 1. authenticateFirebaseUser — verifies Bearer Firebase ID token on every protected route.
   *    Enforces token expiration and server-side session revocation (`auth_time < revoked_before`).
   *    Ignores all client-supplied role/email/hospital headers.
   */
  const authenticateFirebaseUser = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'Authentication required. Provide a valid Firebase ID token in Authorization: Bearer <token>.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken || idToken.length < 20) {
      res.status(401).json({ error: 'Invalid authentication token format.', code: 'AUTH_INVALID_TOKEN' });
      return;
    }

    let decoded: DecodedFirebaseToken;
    try {
      // Always verify with checkRevoked = true so revoked refresh tokens fail immediately
      decoded = await verifyToken(idToken, true);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const isRevoked =
        code === 'auth/id-token-revoked' ||
        (err instanceof Error && /revoked/i.test(err.message));
      const isExpired =
        !isRevoked &&
        (code.includes('expired') || (err instanceof Error && /expired/i.test(err.message)));
      await recordAuditLog({
        actorRole: 'anonymous',
        action: isRevoked ? 'AUTH_TOKEN_REVOKED' : 'AUTH_TOKEN_REJECTED',
        targetType: 'session',
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: { reason: isRevoked ? 'revoked' : isExpired ? 'expired' : 'invalid' },
      });
      res.status(401).json({
        error: isRevoked
          ? 'Your session has been revoked. Please sign in again.'
          : isExpired
            ? 'Your session token has expired. Please refresh your sign-in.'
            : 'Invalid or tampered Firebase authentication token.',
        code: isRevoked
          ? 'AUTH_TOKEN_REVOKED'
          : isExpired
            ? 'AUTH_EXPIRED_TOKEN'
            : 'AUTH_INVALID_TOKEN',
      });
      return;
    }

    if (decoded.exp && decoded.exp * 1000 <= Date.now()) {
      res.status(401).json({ error: 'Authentication token has expired.', code: 'AUTH_EXPIRED_TOKEN' });
      return;
    }

    let user: AuthenticatedUser | null;
    try {
      user = await resolveProfile(decoded);
    } catch {
      res.status(503).json({
        error: 'Unable to verify user account profile right now.',
        code: 'AUTH_PROFILE_UNAVAILABLE',
      });
      return;
    }

    if (!user) {
      res.status(403).json({
        error: 'No authorized MediFlow profile is associated with this account.',
        code: 'AUTH_PROFILE_MISSING',
      });
      return;
    }

    if (!user.active) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'AUTH_DISABLED_ACCOUNT_BLOCKED',
        targetType: 'user_profiles',
        targetId: user.uid,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(403).json({
        error: 'This user account has been suspended or disabled.',
        code: 'AUTH_ACCOUNT_DISABLED',
      });
      return;
    }

    // Reject unverified email addresses (allow phone-only OTP patients without an email)
    const isPhoneOnlyAccount =
      (decoded.firebase?.sign_in_provider === 'phone' ||
        user.signInProvider === 'phone' ||
        user.email.endsWith('@phone.mediflow.local')) &&
      !decoded.email &&
      Boolean(decoded.phone_number || user.phone);
    const effectiveEmailVerified =
      decoded.email_verified !== undefined ? decoded.email_verified === true : Boolean(user.emailVerified);

    if (!isPhoneOnlyAccount && !effectiveEmailVerified) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'AUTH_UNVERIFIED_EMAIL_BLOCKED',
        targetType: 'user_profiles',
        targetId: user.uid,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(403).json({
        error: 'Email verification is required before accessing MediFlow AI.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }

    const effectiveAuthTimeSec = user.authTimeSec ?? decoded.auth_time;

    // Enforce server-side session revocation (durable DB cutoff + immediate in-process cutoff)
    if (isSessionRevoked(user.uid, effectiveAuthTimeSec, user.sessionRevokedBefore)) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'AUTH_REVOKED_SESSION_BLOCKED',
        targetType: 'session',
        targetId: user.uid,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(401).json({
        error: 'Your session has been revoked. Please sign in again.',
        code: 'AUTH_SESSION_REVOKED',
      });
      return;
    }

    // Enforce idle timeout (15m staff, 30m patient) & absolute session lifetime (8h staff, 12h patient)
    const activityCheck = checkAndTouchSessionActivity(
      user.uid,
      user.platformRole,
      effectiveAuthTimeSec
    );
    if (!activityCheck.ok) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action:
          activityCheck.code === 'AUTH_SESSION_IDLE_EXPIRED'
            ? 'AUTH_IDLE_TIMEOUT_EXPIRED'
            : 'AUTH_ABSOLUTE_SESSION_EXPIRED',
        targetType: 'session',
        targetId: user.uid,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(401).json({
        error: activityCheck.error || 'Your session has expired. Please sign in again.',
        code: activityCheck.code || 'AUTH_SESSION_EXPIRED',
      });
      return;
    }

    const effectiveMfaFactor = user.mfaFactor ?? decoded.firebase?.sign_in_second_factor ?? null;
    const effectiveMfaVerified =
      user.mfaVerified !== undefined ? Boolean(user.mfaVerified) : Boolean(effectiveMfaFactor);

    // Mandatory MFA for all staff roles & Platform Super Admin (deny-by-default on operational routes).
    // Allow auth lifecycle endpoints (/api/auth/me, logout, revoke) so UI can guide enrollment,
    // and let /api/control-center/* run its dedicated owner+MFA check.
    const requestPath = req.path;
    const isExemptForMfa =
      MFA_ENROLLMENT_ALLOWLIST.has(requestPath) || requestPath.startsWith('/api/control-center');
    if (isStaffRole(user.platformRole) && !effectiveMfaVerified && !isExemptForMfa) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'AUTH_STAFF_MFA_REQUIRED',
        targetType: 'session',
        targetId: requestPath,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(403).json({
        error:
          'Multi-Factor Authentication (TOTP or phone MFA) is mandatory for all staff and administrator accounts.',
        code: 'MFA_REQUIRED',
      });
      return;
    }

    req.authUser = {
      ...user,
      emailVerified: effectiveEmailVerified,
      authTimeSec: effectiveAuthTimeSec,
      mfaVerified: effectiveMfaVerified,
      mfaFactor: effectiveMfaFactor,
      signInProvider: user.signInProvider ?? decoded.firebase?.sign_in_provider ?? null,
    };
    next();
  };

  /**
   * 1b. requireRecentReauth — requires fresh authentication (`auth_time` within maxAgeSec)
   *     before performing sensitive operations (role/membership changes, hospital status,
   *     medical record sharing approvals, or revoking another user's sessions).
   */
  const requireRecentReauth = (maxAgeSec: number = SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.', code: 'AUTH_MISSING_TOKEN' });
        return;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      if (!user.authTimeSec || nowSec - user.authTimeSec > maxAgeSec) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'AUTH_REAUTH_REQUIRED',
          targetType: 'sensitive_action',
          targetId: req.path,
          outcome: 'DENIED',
          requestId: req.requestId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: { maxAgeSec },
        });
        res.status(403).json({
          error:
            'Recent re-authentication is required before performing this sensitive action. Please sign in again.',
          code: 'REAUTH_REQUIRED',
          maxAgeSeconds: maxAgeSec,
        });
        return;
      }

      next();
    };
  };

  /**
   * Shared hardened Super Admin owner validation (single configured owner, optional IP allow-list,
   * mandatory MFA, optional hardware security key / passkey enforcement, and mandatory audit logging).
   */
  const validateSuperAdminAccess = async (
    req: Request,
    res: Response,
    options: { isControlCenter: boolean }
  ): Promise<boolean> => {
    const user = req.authUser;
    const configuredOwnerEmail = getPlatformSuperAdminEmail();
    const targetType = options.isControlCenter ? 'control_center' : 'platform_governance';

    if (
      !configuredOwnerEmail ||
      !user ||
      user.platformRole !== 'platform_super_admin' ||
      user.email.toLowerCase() !== configuredOwnerEmail ||
      !user.emailVerified
    ) {
      await recordAuditLog({
        actorUid: user?.uid,
        actorEmail: user?.email,
        actorRole: user?.platformRole || 'unknown',
        action: options.isControlCenter
          ? 'CONTROL_CENTER_UNAUTHORIZED_ACCESS'
          : 'UNAUTHORIZED_SUPER_ADMIN_ACCESS',
        targetType,
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: { ownerConfigured: Boolean(configuredOwnerEmail) },
      });
      res.status(403).json({
        error: options.isControlCenter
          ? 'Forbidden: MediFlow Control Center is restricted strictly to the Platform Owner.'
          : 'Forbidden: Platform Super Admin owner privileges are required.',
        code: options.isControlCenter
          ? 'FORBIDDEN_CONTROL_CENTER_OWNER_ONLY'
          : 'FORBIDDEN_SUPER_ADMIN_ONLY',
      });
      return false;
    }

    // Optional IP allow-list enforcement (deny-by-default when SUPER_ADMIN_ALLOWED_IPS is set)
    const allowedIps = getSuperAdminAllowedIps();
    if (!isIpAllowedForSuperAdmin(req.ip, allowedIps)) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'SUPER_ADMIN_IP_DENIED',
        targetType,
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(403).json({
        error: 'Forbidden: Platform Super Admin access is not permitted from this IP address.',
        code: 'FORBIDDEN_SUPER_ADMIN_IP',
      });
      return false;
    }

    if (!user.mfaVerified) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: options.isControlCenter ? 'CONTROL_CENTER_MFA_REQUIRED' : 'SUPER_ADMIN_MFA_REQUIRED',
        targetType,
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.status(403).json({
        error: options.isControlCenter
          ? 'Multi-Factor Authentication (MFA) is required to access MediFlow Control Center.'
          : 'Multi-Factor Authentication (MFA) is mandatory for Platform Super Admin actions.',
        code: options.isControlCenter ? 'CONTROL_CENTER_MFA_REQUIRED' : 'MFA_REQUIRED',
      });
      return false;
    }

    if (
      isSuperAdminHardwareKeyRequired() &&
      !HARDWARE_KEY_FACTORS.has(String(user.mfaFactor || '').toLowerCase())
    ) {
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'SUPER_ADMIN_HARDWARE_KEY_REQUIRED',
        targetType,
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: { actualFactor: user.mfaFactor || 'none' },
      });
      res.status(403).json({
        error: 'A hardware security key / passkey (WebAuthn) is required for Platform Super Admin access.',
        code: 'HARDWARE_KEY_REQUIRED',
      });
      return false;
    }

    if (options.isControlCenter) {
      const nowSec = Math.floor(Date.now() / 1000);
      if (!user.authTimeSec || nowSec - user.authTimeSec > CONTROL_CENTER_MAX_SESSION_AGE_SEC) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'CONTROL_CENTER_SESSION_EXPIRED',
          targetType,
          targetId: req.path,
          outcome: 'DENIED',
          requestId: req.requestId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        });
        res.status(401).json({
          error: 'Control Center privileged session expired (30-minute limit). Please re-authenticate.',
          code: 'CONTROL_CENTER_REAUTH_REQUIRED',
        });
        return false;
      }
    }

    // Audit every authorized Super Admin action (both reads and writes)
    await recordAuditLog({
      actorUid: user.uid,
      actorEmail: user.email,
      actorRole: user.platformRole,
      action: options.isControlCenter ? 'CONTROL_CENTER_ACCESS' : 'SUPER_ADMIN_ACTION',
      targetType,
      targetId: `${req.method} ${req.path}`,
      outcome: 'SUCCESS',
      requestId: req.requestId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details: { method: req.method, path: req.path, mfaFactor: user.mfaFactor || 'verified' },
    });

    return true;
  };

  /**
   * 2. requirePlatformSuperAdmin — strictly enforces single-owner verified Platform Super Admin
   *    with mandatory MFA, optional IP allow-list, optional hardware key, and full audit logging.
   */
  const requirePlatformSuperAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const allowed = await validateSuperAdminAccess(req, res, { isControlCenter: false });
    if (allowed) next();
  };

  /**
   * 2b. requireControlCenterOwner — hardened authorization guard exclusively for the
   *     separate Platform Control Center (`MEDIFLOW CONTROL CENTER`).
   */
  const requireControlCenterOwner = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const allowed = await validateSuperAdminAccess(req, res, { isControlCenter: true });
    if (allowed) next();
  };

  /**
   * 3. requireHospitalRole — verifies APPROVED active membership + APPROVED & active hospital.
   *    Supports multi-hospital users with different roles in different hospitals.
   *    Never trusts client role; evaluates hospitalId from route/body/query against server memberships.
   */
  const requireHospitalRole = (
    allowedRoles: Array<Exclude<ServerPlatformRole, 'platform_super_admin'>>,
    options: { allowSuperAdmin?: boolean; hospitalIdParam?: string } = {}
  ) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (options.allowSuperAdmin && user.platformRole === 'platform_super_admin') {
        next();
        return;
      }

      const paramKey = options.hospitalIdParam || 'hospitalId';
      const targetHospitalId = String(
        req.params[paramKey] || req.body?.[paramKey] || req.query?.[paramKey] || ''
      ).trim();

      if (!targetHospitalId) {
        res.status(400).json({ error: `${paramKey} is required for tenant authorization.` });
        return;
      }

      const allMemberships = getAllUserMemberships(user);
      const matching = allMemberships.filter(
        (m) => m.hospitalId === targetHospitalId && allowedRoles.includes(m.role)
      );

      if (matching.length === 0) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'CROSS_HOSPITAL_OR_ROLE_DENIED',
          targetType: 'hospital',
          targetId: targetHospitalId,
          hospitalId: targetHospitalId,
          outcome: 'DENIED',
          requestId: req.requestId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: { path: req.path, requiredRoles: allowedRoles },
        });
        res.status(403).json({
          error: 'Forbidden: you do not have an authorized role for this hospital.',
          code: 'FORBIDDEN_HOSPITAL_SCOPE',
        });
        return;
      }

      const operational = matching.find((m) => isMembershipOperational(m));
      if (!operational) {
        const primary = matching[0];
        const status = primary.membershipStatus ?? (primary.active ? 'APPROVED' : 'REVOKED');
        if (!primary.active || status !== 'APPROVED') {
          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'NON_APPROVED_MEMBERSHIP_DENIED',
            targetType: 'hospital_membership',
            targetId: primary.id,
            hospitalId: targetHospitalId,
            outcome: 'DENIED',
            requestId: req.requestId,
            details: { membershipStatus: status },
          });
          res.status(403).json({
            error: `Forbidden: your hospital membership status is ${status}.`,
            code:
              status === 'PENDING'
                ? 'FORBIDDEN_PENDING_MEMBERSHIP'
                : status === 'SUSPENDED'
                  ? 'FORBIDDEN_SUSPENDED_MEMBERSHIP'
                  : 'FORBIDDEN_REVOKED_MEMBERSHIP',
          });
          return;
        }

        res.status(403).json({
          error: 'Forbidden: this hospital is suspended or not approved for live operations.',
          code: 'FORBIDDEN_HOSPITAL_SUSPENDED',
        });
        return;
      }

      next();
    };
  };

  /**
   * 4. requireBranchAccess — enforces strict hospital + branch isolation across single-branch,
   *    multi-branch, and all-branch memberships.
   *    A user granted Branches 1 & 2 is strictly denied Branch 3.
   */
  const requireBranchAccess = (
    allowedRoles: Array<Exclude<ServerPlatformRole, 'platform_super_admin'>>,
    options: { hospitalIdParam?: string; branchIdParam?: string; allowSuperAdmin?: boolean } = {}
  ) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (options.allowSuperAdmin && user.platformRole === 'platform_super_admin') {
        next();
        return;
      }

      const hKey = options.hospitalIdParam || 'hospitalId';
      const bKey = options.branchIdParam || 'branchId';
      const targetHospitalId = String(
        req.params[hKey] || req.body?.[hKey] || req.query?.[hKey] || ''
      ).trim();
      const targetBranchId = String(
        req.params[bKey] || req.body?.[bKey] || req.query?.[bKey] || ''
      ).trim();

      if (!targetHospitalId || !targetBranchId) {
        res.status(400).json({ error: `${hKey} and ${bKey} are required.` });
        return;
      }

      const allMemberships = getAllUserMemberships(user);
      const matching = allMemberships.filter((m) => {
        if (m.hospitalId !== targetHospitalId) return false;
        if (!allowedRoles.includes(m.role)) return false;
        if (m.allBranchesAccess) return true;
        if (m.role === 'hospital_admin' && m.branchId === null) return true;
        return m.branchId === targetBranchId;
      });

      if (matching.length === 0) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'CROSS_BRANCH_ACCESS_DENIED',
          targetType: 'hospital_branch',
          targetId: targetBranchId,
          hospitalId: targetHospitalId,
          branchId: targetBranchId,
          outcome: 'DENIED',
          requestId: req.requestId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        });
        res.status(403).json({
          error: 'Forbidden: branch isolation prohibits accessing an unauthorized branch.',
          code: 'FORBIDDEN_BRANCH_SCOPE',
        });
        return;
      }

      const operational = matching.find((m) => isMembershipOperational(m));
      if (!operational) {
        const primary = matching[0];
        const status = primary.membershipStatus ?? (primary.active ? 'APPROVED' : 'REVOKED');
        if (!primary.active || status !== 'APPROVED') {
          res.status(403).json({
            error: `Forbidden: your branch membership status is ${status}.`,
            code:
              status === 'PENDING'
                ? 'FORBIDDEN_PENDING_MEMBERSHIP'
                : status === 'SUSPENDED'
                  ? 'FORBIDDEN_SUSPENDED_MEMBERSHIP'
                  : 'FORBIDDEN_REVOKED_MEMBERSHIP',
          });
          return;
        }

        res.status(403).json({
          error: 'Forbidden: hospital is suspended or unapproved.',
          code: 'FORBIDDEN_HOSPITAL_SUSPENDED',
        });
        return;
      }

      next();
    };
  };

  /**
   * 5. requirePatientOwnership — ensures a patient can access ONLY their own records.
   */
  const requirePatientOwnership = (patientIdParam = 'patientId') => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const targetPatientId = String(
        req.params[patientIdParam] || req.body?.[patientIdParam] || req.query?.[patientIdParam] || ''
      ).trim();

      if (user.platformRole === 'patient') {
        if (!targetPatientId || (user.patientId !== targetPatientId && user.uid !== targetPatientId)) {
          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'CROSS_PATIENT_ACCESS_DENIED',
            targetType: 'patient',
            targetId: targetPatientId || 'unknown',
            outcome: 'DENIED',
            requestId: req.requestId,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          });
          res.status(403).json({
            error: 'Forbidden: patients may only access their own records.',
            code: 'FORBIDDEN_PATIENT_OWNERSHIP',
          });
          return;
        }
      }
      next();
    };
  };

  /**
   * 6. requireApprovedPatientHospitalAccess — enforces mandatory Hospital Admin approval
   *    for patient access to a specific hospital.
   *    - PENDING, REJECTED, SUSPENDED, REVOKED, or missing patient registrations are strictly denied (403).
   *    - Approval at Hospital A NEVER grants patient access to Hospital B.
   *    - Optionally allows specific operational staff roles (e.g., doctor, hospital_admin) on the same hospital/branch.
   */
  const requireApprovedPatientHospitalAccess = (
    options: {
      hospitalIdParam?: string;
      branchIdParam?: string;
      allowStaffRoles?: Array<Exclude<ServerPlatformRole, 'platform_super_admin' | 'patient'>>;
      allowSuperAdmin?: boolean;
    } = {}
  ) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      if (options.allowSuperAdmin && user.platformRole === 'platform_super_admin') {
        next();
        return;
      }

      const hKey = options.hospitalIdParam || 'hospitalId';
      const targetHospitalId = String(
        req.params[hKey] || req.body?.[hKey] || req.query?.[hKey] || ''
      ).trim();

      if (!targetHospitalId) {
        res.status(400).json({ error: `${hKey} is required.` });
        return;
      }

      if (user.platformRole === 'patient') {
        const reg = getPatientRegistrationForHospital(user, targetHospitalId);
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

          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'PATIENT_HOSPITAL_ACCESS_DENIED',
            targetType: 'patient_hospital_registrations',
            targetId: reg?.id || targetHospitalId,
            hospitalId: targetHospitalId,
            outcome: 'DENIED',
            requestId: req.requestId,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
            details: { registrationStatus: status, path: req.path },
          });

          res.status(403).json({
            error:
              status === 'NOT_REGISTERED'
                ? 'Forbidden: Hospital Admin approval is required before accessing this hospital.'
                : `Forbidden: your patient registration for this hospital is ${status}.`,
            code,
          });
          return;
        }
        next();
        return;
      }

      const allowedStaff = options.allowStaffRoles || [];
      if (allowedStaff.length === 0) {
        res.status(403).json({
          error: 'Forbidden: this endpoint is restricted to approved hospital patients.',
          code: 'FORBIDDEN_PATIENT_ONLY',
        });
        return;
      }

      const bKey = options.branchIdParam || 'branchId';
      const targetBranchId = String(
        req.params[bKey] || req.body?.[bKey] || req.query?.[bKey] || ''
      ).trim();

      const allMemberships = getAllUserMemberships(user);
      const hasStaff = allMemberships.some((m) => {
        if (!isMembershipOperational(m)) return false;
        if (m.hospitalId !== targetHospitalId) return false;
        if (!allowedStaff.includes(m.role as Exclude<ServerPlatformRole, 'platform_super_admin' | 'patient'>)) {
          return false;
        }
        if (!targetBranchId) return true;
        return (
          Boolean(m.allBranchesAccess) ||
          (m.role === 'hospital_admin' && m.branchId === null) ||
          m.branchId === targetBranchId
        );
      });

      if (!hasStaff) {
        res.status(403).json({
          error: 'Forbidden: unauthorized hospital or branch staff scope.',
          code: 'FORBIDDEN_BRANCH_SCOPE',
        });
        return;
      }

      next();
    };
  };

  return {
    authenticateFirebaseUser,
    requireRecentReauth,
    requirePlatformSuperAdmin,
    requireControlCenterOwner,
    requireHospitalRole,
    requireBranchAccess,
    requirePatientOwnership,
    requireApprovedPatientHospitalAccess,
  };
}
