import type { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { ENV, getSupabaseServerClient, isFirebaseConfigured } from '../config/env';
import { recordAuditLog } from '../services/auditService';

export type ServerPlatformRole =
  | 'platform_super_admin'
  | 'hospital_admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

export interface TrustedHospitalMembership {
  id: string;
  hospitalId: string;
  branchId: string | null;
  role: Exclude<ServerPlatformRole, 'platform_super_admin'>;
  active: boolean;
  hospitalStatus: string;
  hospitalOperationalActive: boolean;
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
  patientId?: string | null;
  doctorId?: string | null;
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
}

export type TokenVerifierFn = (idToken: string) => Promise<DecodedFirebaseToken>;
export type ProfileResolverFn = (decoded: DecodedFirebaseToken) => Promise<AuthenticatedUser | null>;

// Initialize Firebase Admin SDK with projectId only — verifyIdToken(token) needs ZERO IAM
// and works on both Google-hosted Starter Tier and user-owned projects.
export function ensureFirebaseAdminInitialized(): boolean {
  if (!isFirebaseConfigured()) return false;
  if (!getApps().length) {
    initializeApp({ projectId: ENV.FIREBASE_PROJECT_ID });
  }
  return true;
}

const defaultVerifyFirebaseToken: TokenVerifierFn = async (idToken: string) => {
  if (!ensureFirebaseAdminInitialized()) {
    throw new Error('Firebase Admin SDK is not initialized.');
  }
  const decoded = await getAuth().verifyIdToken(idToken);
  return {
    uid: decoded.uid,
    email: decoded.email,
    email_verified: decoded.email_verified,
    name: decoded.name,
    phone_number: decoded.phone_number,
    exp: decoded.exp,
  };
};

/**
 * Resolves a verified Firebase UID against PostgreSQL `user_profiles`, `hospital_memberships`,
 * `patients`, and `doctors`. NEVER trusts frontend role, hospitalId, branchId, or userId.
 */
const defaultResolveUserProfile: ProfileResolverFn = async (decoded: DecodedFirebaseToken) => {
  const email = (decoded.email || '').trim().toLowerCase();
  const isOwnerEmail = Boolean(email && email === ENV.PLATFORM_SUPER_ADMIN_EMAIL);

  const sb = getSupabaseServerClient();
  if (sb) {
    const { data: profile, error: profileErr } = await sb
      .from('user_profiles')
      .select('firebase_uid, email, full_name, phone, platform_role, email_verified, active')
      .eq('firebase_uid', decoded.uid)
      .maybeSingle();

    if (profileErr) {
      throw new Error(`Profile resolution error: ${profileErr.message}`);
    }

    let resolvedProfile = profile;
    // First-time sign-in bootstrap into user_profiles (only owner email gets platform_super_admin;
    // everyone else defaults strictly to 'patient' until assigned a membership by an admin)
    if (!resolvedProfile) {
      const assignedRole: ServerPlatformRole =
        isOwnerEmail && decoded.email_verified !== false ? 'platform_super_admin' : 'patient';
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
        .select('firebase_uid, email, full_name, phone, platform_role, email_verified, active')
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

    const { data: membershipsRaw } = await sb
      .from('hospital_memberships')
      .select('id, hospital_id, branch_id, role, active, revoked_at, hospitals(onboarding_status, operational_active)')
      .eq('user_uid', decoded.uid);

    const memberships: TrustedHospitalMembership[] = (membershipsRaw || []).map((m: any) => ({
      id: m.id,
      hospitalId: m.hospital_id,
      branchId: m.branch_id ?? null,
      role: m.role,
      active: Boolean(m.active) && !m.revoked_at,
      hospitalStatus: m.hospitals?.onboarding_status ?? 'SUBMITTED',
      hospitalOperationalActive: Boolean(m.hospitals?.operational_active),
    }));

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

    return {
      uid: resolvedProfile.firebase_uid,
      email: resolvedProfile.email,
      emailVerified: Boolean(decoded.email_verified || resolvedProfile.email_verified),
      fullName: resolvedProfile.full_name,
      phone: resolvedProfile.phone,
      platformRole: resolvedProfile.platform_role as ServerPlatformRole,
      active: Boolean(resolvedProfile.active),
      memberships,
      patientId,
      doctorId: doctorRow?.id ?? null,
      authSource: 'firebase-id-token',
      databaseConfigured: true,
    };
  }

  // When Supabase server credentials are not yet configured, NEVER grant staff memberships.
  // In production, refuse authentication outright until PostgreSQL is configured.
  if (ENV.IS_PRODUCTION) {
    return null;
  }

  return {
    uid: decoded.uid,
    email: email || `${decoded.uid}@phone.mediflow.local`,
    emailVerified: Boolean(decoded.email_verified),
    fullName: decoded.name || (isOwnerEmail ? 'Platform Super Admin (Owner)' : 'Verified Patient'),
    phone: decoded.phone_number || null,
    platformRole: isOwnerEmail && decoded.email_verified !== false ? 'platform_super_admin' : 'patient',
    active: true,
    memberships: [],
    patientId: isOwnerEmail ? null : decoded.uid,
    doctorId: null,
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
      decoded = await verifyToken(idToken);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const isExpired =
        code.includes('expired') || (err instanceof Error && /expired/i.test(err.message));
      await recordAuditLog({
        actorRole: 'anonymous',
        action: 'AUTH_TOKEN_REJECTED',
        targetType: 'session',
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
        details: { reason: isExpired ? 'expired' : 'invalid' },
      });
      res.status(401).json({
        error: isExpired
          ? 'Your session token has expired. Please refresh your sign-in.'
          : 'Invalid or tampered Firebase authentication token.',
        code: isExpired ? 'AUTH_EXPIRED_TOKEN' : 'AUTH_INVALID_TOKEN',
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
      });
      res.status(403).json({
        error: 'This user account has been suspended or disabled.',
        code: 'AUTH_ACCOUNT_DISABLED',
      });
      return;
    }

    req.authUser = user;
    next();
  };

  /**
   * 2. requirePlatformSuperAdmin — strictly enforces single-owner verified Platform Super Admin.
   */
  const requirePlatformSuperAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const user = req.authUser;
    if (
      !user ||
      user.platformRole !== 'platform_super_admin' ||
      user.email.toLowerCase() !== ENV.PLATFORM_SUPER_ADMIN_EMAIL ||
      !user.emailVerified
    ) {
      await recordAuditLog({
        actorUid: user?.uid,
        actorEmail: user?.email,
        actorRole: user?.platformRole || 'unknown',
        action: 'UNAUTHORIZED_SUPER_ADMIN_ACCESS',
        targetType: 'platform_governance',
        targetId: req.path,
        outcome: 'DENIED',
        requestId: req.requestId,
      });
      res.status(403).json({
        error: 'Forbidden: Platform Super Admin owner privileges are required.',
        code: 'FORBIDDEN_SUPER_ADMIN_ONLY',
      });
      return;
    }
    next();
  };

  /**
   * 3. requireHospitalRole — verifies active membership + APPROVED & active hospital.
   *    Never trusts client role; checks hospitalId from route/body/query against server memberships.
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

      const membership = user.memberships.find(
        (m) => m.hospitalId === targetHospitalId && allowedRoles.includes(m.role)
      );

      if (!membership) {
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
          details: { path: req.path, requiredRoles: allowedRoles },
        });
        res.status(403).json({
          error: 'Forbidden: you do not have an authorized role for this hospital.',
          code: 'FORBIDDEN_HOSPITAL_SCOPE',
        });
        return;
      }

      if (!membership.active) {
        res.status(403).json({
          error: 'Forbidden: your hospital membership has been revoked or deactivated.',
          code: 'FORBIDDEN_REVOKED_MEMBERSHIP',
        });
        return;
      }

      if (membership.hospitalStatus !== 'APPROVED' || !membership.hospitalOperationalActive) {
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
   * 4. requireBranchAccess — enforces branch isolation for Receptionist, Pharmacist, and Doctor.
   *    Hospital Admins can access any branch within their assigned hospital.
   */
  const requireBranchAccess = (
    allowedRoles: Array<Exclude<ServerPlatformRole, 'platform_super_admin'>>,
    options: { hospitalIdParam?: string; branchIdParam?: string } = {}
  ) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'Authentication required.' });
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

      const membership = user.memberships.find(
        (m) =>
          m.hospitalId === targetHospitalId &&
          allowedRoles.includes(m.role) &&
          (m.role === 'hospital_admin' || m.branchId === targetBranchId)
      );

      if (!membership) {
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
        });
        res.status(403).json({
          error: 'Forbidden: branch isolation prohibits accessing another branch.',
          code: 'FORBIDDEN_BRANCH_SCOPE',
        });
        return;
      }

      if (!membership.active) {
        res.status(403).json({
          error: 'Forbidden: your branch membership has been revoked.',
          code: 'FORBIDDEN_REVOKED_MEMBERSHIP',
        });
        return;
      }

      if (membership.hospitalStatus !== 'APPROVED' || !membership.hospitalOperationalActive) {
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

  return {
    authenticateFirebaseUser,
    requirePlatformSuperAdmin,
    requireHospitalRole,
    requireBranchAccess,
    requirePatientOwnership,
  };
}
