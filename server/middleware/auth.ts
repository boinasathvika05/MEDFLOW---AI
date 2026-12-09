import type { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp, type App } from 'firebase-admin/app';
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
import { logStructured } from '../utils/logger';
import {
  checkAndTouchSessionActivity,
  isIpAllowedForSuperAdmin,
  isSessionRevoked,
  isStaffRole,
  SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC,
} from '../services/sessionSecurityService';

import {
  can,
  getAllUserMemberships,
  getPatientRegistrationForHospital,
  HARDWARE_KEY_FACTORS,
  hasApprovedPatientHospitalAccess,
  isMembershipOperational,
  isPatientRegistrationOperational,
  type AuthenticatedUser,
  type MembershipLifecycleStatus,
  type PolicyAction,
  type PolicyResource,
  type ServerPlatformRole,
  type StaffOperationalRole,
  type TrustedHospitalMembership,
  type TrustedPatientHospitalRegistration,
} from '../services/authorizationPolicy';

export type {
  AuthenticatedUser,
  MembershipLifecycleStatus,
  ServerPlatformRole,
  StaffOperationalRole,
  TrustedHospitalMembership,
  TrustedPatientHospitalRegistration,
};

export {
  can,
  getAllUserMemberships,
  getPatientRegistrationForHospital,
  hasApprovedPatientHospitalAccess,
  isMembershipOperational,
  isPatientRegistrationOperational,
};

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

/** Auth lifecycle routes allowed prior to completing staff MFA enrollment/challenge. */
const MFA_ENROLLMENT_ALLOWLIST = new Set([
  '/api/auth/me',
  '/api/auth/logout-audit',
  '/api/auth/revoke-sessions',
]);

let firebaseIamRevocationLookupUnavailable = false;

export type ProfileResolutionFailureCategory =
  | 'NO_MATCHING_ROW'
  | 'PERMISSION_DENIED'
  | 'CONNECTION_ERROR'
  | 'QUERY_ERROR'
  | 'PROFILE_MAPPING_ERROR';

export class ProfileResolutionError extends Error {
  readonly category: ProfileResolutionFailureCategory;
  readonly table: string;
  readonly pgCode?: string;
  readonly httpStatus: number;

  constructor(opts: {
    category: ProfileResolutionFailureCategory;
    table: string;
    message: string;
    pgCode?: string;
    httpStatus?: number;
  }) {
    super(opts.message);
    this.name = 'ProfileResolutionError';
    this.category = opts.category;
    this.table = opts.table;
    this.pgCode = opts.pgCode;
    this.httpStatus =
      opts.httpStatus ??
      (opts.category === 'NO_MATCHING_ROW'
        ? 403
        : opts.category === 'PERMISSION_DENIED' || opts.category === 'CONNECTION_ERROR'
          ? 503
          : 500);
  }
}

function classifySupabaseError(
  table: string,
  err: { code?: string; message?: string }
): ProfileResolutionError {
  const pgCode = err.code || undefined;
  const rawMessage = err.message || 'Unknown database error';
  const isPermission =
    pgCode === '42501' || /permission denied|insufficient privilege/i.test(rawMessage);
  const isConnection =
    /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network|socket|timeout|502|503|504|connection/i.test(
      rawMessage
    );
  const category: ProfileResolutionFailureCategory = isPermission
    ? 'PERMISSION_DENIED'
    : isConnection
      ? 'CONNECTION_ERROR'
      : 'QUERY_ERROR';
  return new ProfileResolutionError({
    category,
    table,
    pgCode,
    message: `Database error on ${table}: ${rawMessage}${pgCode ? ` (code: ${pgCode})` : ''}`,
  });
}

export function getFirebaseAdminApp(): App | null {
  const projectId = getActiveFirebaseProjectId();
  if (!projectId) return null;
  const apps = getApps();
  if (!apps.length) {
    return initializeApp({ projectId });
  }
  const matching = apps.find((a) => a.options.projectId === projectId);
  if (matching) return matching;
  return initializeApp({ projectId }, `mediflow-${projectId}`);
}

// Initialize Firebase Admin SDK with projectId only — verifyIdToken(token, false) needs ZERO IAM
// and works on both Google-hosted Starter Tier and user-owned projects.
export function ensureFirebaseAdminInitialized(): boolean {
  return Boolean(getFirebaseAdminApp());
}

function isFirebaseIamRevocationCheckEnabled(): boolean {
  const explicit = (process.env.FIREBASE_ENABLE_IAM_REVOCATION_CHECK || '').trim().toLowerCase();
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  return Boolean((process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim());
}

const defaultVerifyFirebaseToken: TokenVerifierFn = async (
  idToken: string,
  checkRevoked = true
) => {
  const app = getFirebaseAdminApp();
  if (!app) {
    throw new Error('Firebase Admin SDK is not initialized.');
  }
  const adminAuth = getAuth(app);

  // Step 1: Always cryptographically verify the RS256 signature against Google public x509 keys,
  // token expiration (exp), issued-at (iat), audience (aud === projectId), and issuer
  // (iss === https://securetoken.google.com/<projectId>). Requires zero IAM credentials.
  let decoded = await adminAuth.verifyIdToken(idToken, false);

  // Step 2: Only invoke Firebase Auth backend getUser() revocation check when IAM credentials
  // for the target Firebase project are explicitly configured (GOOGLE_APPLICATION_CREDENTIALS
  // or FIREBASE_ENABLE_IAM_REVOCATION_CHECK=true). Otherwise MediFlow enforces session
  // revocation via user_session_revocations + in-memory revocation cutoff in isSessionRevoked().
  if (
    checkRevoked &&
    isFirebaseIamRevocationCheckEnabled() &&
    !firebaseIamRevocationLookupUnavailable
  ) {
    try {
      decoded = await adminAuth.verifyIdToken(idToken, true);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const message = err instanceof Error ? err.message : String(err);
      if (
        code === 'auth/id-token-revoked' ||
        code === 'auth/user-disabled' ||
        code === 'auth/user-not-found'
      ) {
        throw err;
      }
      const isIamOrAdcLookupError =
        code === 'auth/internal-error' ||
        code === 'auth/insufficient-permission' ||
        code === 'app/invalid-credential' ||
        /Identity Toolkit API has not been used|PERMISSION_DENIED|insufficient permission|credential/i.test(
          message
        );
      if (!isIamOrAdcLookupError) {
        throw err;
      }
      firebaseIamRevocationLookupUnavailable = true;
      logStructured('info', 'auth:firebase_iam_revocation_check_fallback', {
        projectId: app.options.projectId,
        note: 'Using cryptographic verifyIdToken(token, false) + MediFlow user_session_revocations.',
      });
    }
  }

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
export const defaultResolveUserProfile: ProfileResolverFn = async (
  decoded: DecodedFirebaseToken
) => {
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

    logStructured(profileErr ? 'error' : 'info', 'auth:profile_query', {
      table: 'user_profiles',
      filterField: 'firebase_uid',
      uid: decoded.uid,
      rowCount: profile ? 1 : 0,
      ...(profileErr ? { pgCode: profileErr.code || null, error: profileErr.message } : {}),
    });

    if (profileErr) {
      throw classifySupabaseError('user_profiles', profileErr);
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
          full_name: decoded.name || (isOwnerEmail ? 'Platform Super Admin' : 'Waitless Turn User'),
          phone: decoded.phone_number || null,
          platform_role: assignedRole,
          email_verified: Boolean(decoded.email_verified),
          active: true,
        })
        .select('firebase_uid, email, full_name, phone, platform_role, email_verified, mfa_enrolled, active')
        .single();

      if (insertErr?.code === '23505') {
        const { data: racedProfile, error: raceErr } = await sb
          .from('user_profiles')
          .select('firebase_uid, email, full_name, phone, platform_role, email_verified, mfa_enrolled, active')
          .eq('firebase_uid', decoded.uid)
          .maybeSingle();
        if (raceErr) {
          throw classifySupabaseError('user_profiles', raceErr);
        }
        resolvedProfile = racedProfile;
      } else if (insertErr) {
        logStructured('error', 'auth:profile_bootstrap_failed', {
          table: 'user_profiles',
          filterField: 'firebase_uid',
          uid: decoded.uid,
          pgCode: insertErr.code || null,
          error: insertErr.message,
        });
        throw classifySupabaseError('user_profiles', insertErr);
      } else {
        resolvedProfile = inserted;
      }

      if (!resolvedProfile) {
        throw new ProfileResolutionError({
          category: 'NO_MATCHING_ROW',
          table: 'user_profiles',
          message: `No row found in user_profiles for firebase_uid=${decoded.uid}.`,
        });
      }
    }

    if (!resolvedProfile.firebase_uid || !resolvedProfile.platform_role) {
      throw new ProfileResolutionError({
        category: 'PROFILE_MAPPING_ERROR',
        table: 'user_profiles',
        message: 'Resolved user_profiles record is missing required firebase_uid or platform_role.',
      });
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
    if (revQuery.error) {
      logStructured(ENV.IS_PRODUCTION ? 'error' : 'warn', 'auth:session_revocation_query_failed', {
        table: 'user_session_revocations',
        uid: decoded.uid,
        pgCode: revQuery.error.code || null,
        error: revQuery.error.message,
      });
      if (ENV.IS_PRODUCTION) {
        throw classifySupabaseError('user_session_revocations', revQuery.error);
      }
    } else if (revQuery.data?.revoked_before) {
      sessionRevokedBefore = revQuery.data.revoked_before;
    }

    const [patientRes, doctorRes] = await Promise.all([
      sb.from('patients').select('id').eq('user_uid', decoded.uid).maybeSingle(),
      sb.from('doctors').select('id').eq('user_uid', decoded.uid).maybeSingle(),
    ]);

    logStructured(patientRes.error ? 'error' : 'info', 'auth:profile_query', {
      table: 'patients',
      filterField: 'user_uid',
      uid: decoded.uid,
      rowCount: patientRes.data ? 1 : 0,
      ...(patientRes.error
        ? { pgCode: patientRes.error.code || null, error: patientRes.error.message }
        : {}),
    });

    if (patientRes.error && resolvedProfile.platform_role === 'patient') {
      throw classifySupabaseError('patients', patientRes.error);
    }

    if (doctorRes.error) {
      logStructured('warn', 'auth:profile_query', {
        table: 'doctors',
        filterField: 'user_uid',
        uid: decoded.uid,
        rowCount: 0,
        pgCode: doctorRes.error.code || null,
        error: doctorRes.error.message,
      });
      if (resolvedProfile.platform_role === 'doctor') {
        throw classifySupabaseError('doctors', doctorRes.error);
      }
    }

    const doctorRow = doctorRes.data;
    let patientId = patientRes.data?.id ?? null;
    if (!patientId && resolvedProfile.platform_role === 'patient') {
      // public.patients.phone is NOT NULL (migration 002); coalesce null phone to '' so
      // email/password and Google accounts without a phone number bootstrap cleanly.
      const patientPhone = (resolvedProfile.phone || decoded.phone_number || '').trim();
      const patientFullName =
        (resolvedProfile.full_name || decoded.name || 'Verified Patient').trim() ||
        'Verified Patient';

      const { data: createdPatient, error: createPatientErr } = await sb
        .from('patients')
        .insert({
          user_uid: decoded.uid,
          full_name: patientFullName,
          email: resolvedProfile.email || null,
          phone: patientPhone,
          active: true,
        })
        .select('id')
        .single();

      if (createPatientErr?.code === '23505') {
        const { data: racedPatient, error: raceFetchErr } = await sb
          .from('patients')
          .select('id')
          .eq('user_uid', decoded.uid)
          .maybeSingle();
        if (raceFetchErr) {
          throw classifySupabaseError('patients', raceFetchErr);
        }
        patientId = racedPatient?.id ?? null;
      } else if (createPatientErr) {
        logStructured('error', 'auth:patient_bootstrap_failed', {
          table: 'patients',
          filterField: 'user_uid',
          uid: decoded.uid,
          pgCode: createPatientErr.code || null,
          error: createPatientErr.message,
        });
        throw classifySupabaseError('patients', createPatientErr);
      } else {
        patientId = createdPatient?.id ?? null;
      }

      logStructured('info', 'auth:patient_bootstrap', {
        table: 'patients',
        filterField: 'user_uid',
        uid: decoded.uid,
        rowCount: patientId ? 1 : 0,
      });

      if (!patientId) {
        throw new ProfileResolutionError({
          category: 'PROFILE_MAPPING_ERROR',
          table: 'patients',
          message: 'Patient bootstrap completed without returning a valid patients.id.',
        });
      }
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
      emailVerified: decoded.email_verified === true || Boolean(resolvedProfile.email_verified),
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
        details: {
          reason: isRevoked ? 'revoked' : isExpired ? 'expired' : 'invalid',
          ...(code ? { errorCode: code } : {}),
        },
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
    } catch (err: unknown) {
      if (err instanceof ProfileResolutionError) {
        logStructured('error', 'auth:profile_resolution_failed', {
          uid: decoded.uid,
          category: err.category,
          table: err.table,
          pgCode: err.pgCode || null,
          error: err.message,
        });
        const publicMessage = ENV.IS_PRODUCTION
          ? 'Unable to verify your MediFlow account profile right now.'
          : err.message;
        res.status(err.httpStatus).json({
          error: publicMessage,
          code: `AUTH_PROFILE_${err.category}`,
          databaseError: {
            category: err.category,
            table: ENV.IS_PRODUCTION ? null : err.table,
            pgCode: err.pgCode ?? null,
            message: publicMessage,
          },
        });
        return;
      }
      const rawMessage = err instanceof Error ? err.message : String(err);
      const isConnection =
        /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network|socket|timeout|connection/i.test(
          rawMessage
        );
      logStructured('error', 'auth:profile_resolution_failed', {
        uid: decoded.uid,
        category: isConnection ? 'CONNECTION_ERROR' : 'QUERY_ERROR',
        error: rawMessage,
      });
      const safeMessage = ENV.IS_PRODUCTION
        ? 'Unable to verify user account profile right now.'
        : rawMessage || 'Unable to verify user account profile right now.';
      res.status(503).json({
        error: safeMessage,
        code: isConnection ? 'AUTH_PROFILE_CONNECTION_ERROR' : 'AUTH_PROFILE_UNAVAILABLE',
        databaseError: {
          category: isConnection ? 'CONNECTION_ERROR' : 'QUERY_ERROR',
          table: null,
          pgCode: null,
          message: safeMessage,
        },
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
      decoded.email_verified === true || Boolean(user.emailVerified);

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
        error: 'Email verification is required before accessing Waitless Turn.',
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
          ? 'Forbidden: Waitless Turn Control Center is restricted strictly to the Platform Owner.'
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
          ? 'Multi-Factor Authentication (MFA) is required to access Waitless Turn Control Center.'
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
   *     separate Platform Control Center (`WAITLESS TURN CONTROL CENTER`).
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
   *    Never trusts client role; evaluates hospitalId from route/body/query against server memberships.
   *    Also enforces Super Admin owner + IP invariants when allowSuperAdmin is true.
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
        const decision = can(user, 'hospital:view_analytics', {
          hospitalId: String(req.params[options.hospitalIdParam || 'hospitalId'] || 'platform'),
          ipAddress: req.ip,
        });
        if (!decision.allowed) {
          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'UNAUTHORIZED_SUPER_ADMIN_ACCESS',
            targetType: 'hospital',
            targetId: req.path,
            outcome: 'DENIED',
            requestId: req.requestId,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          });
          res.status(decision.status).json({ error: decision.reason, code: decision.code });
          return;
        }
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
        const decision = can(user, 'hospital:view_analytics', {
          hospitalId: String(req.params[options.hospitalIdParam || 'hospitalId'] || 'platform'),
          ipAddress: req.ip,
        });
        if (!decision.allowed) {
          res.status(decision.status).json({ error: decision.reason, code: decision.code });
          return;
        }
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
        const decision = can(user, 'patient:view_queue_status', { patientId: targetPatientId });
        if (!decision.allowed) {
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
          res.status(decision.status).json({
            error: decision.reason,
            code: decision.code,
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
        const decision = can(user, 'hospital:view_analytics', {
          hospitalId: String(req.params[options.hospitalIdParam || 'hospitalId'] || 'platform'),
          ipAddress: req.ip,
        });
        if (!decision.allowed) {
          res.status(decision.status).json({ error: decision.reason, code: decision.code });
          return;
        }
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

  /**
   * Central policy Express middleware wrapper around `can(user, action, resource)`.
   */
  const authorize = (
    action: PolicyAction,
    buildResource?: (req: Request) => PolicyResource
  ) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const resource: PolicyResource = {
        hospitalId: req.params.hospitalId ?? null,
        branchId: req.params.branchId ?? null,
        patientId: req.params.patientId ?? null,
        ipAddress: req.ip,
        ...(buildResource ? buildResource(req) : {}),
      };
      const decision = can(req.authUser, action, resource);
      if (!decision.allowed) {
        await recordAuditLog({
          actorUid: req.authUser?.uid ?? null,
          actorEmail: req.authUser?.email ?? null,
          actorRole: req.authUser?.platformRole ?? 'anonymous',
          action: `POLICY_DENIED_${action.replace(/:/g, '_').toUpperCase()}`,
          targetType: 'policy_guard',
          targetId: req.path,
          hospitalId: resource.hospitalId ?? undefined,
          branchId: resource.branchId ?? undefined,
          outcome: 'DENIED',
          requestId: req.requestId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: { code: decision.code },
        });
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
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
    authorize,
  };
}
