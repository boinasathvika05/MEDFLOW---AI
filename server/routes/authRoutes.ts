import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { ENV, getSupabaseServerClient } from '../config/env';
import {
  getAllUserMemberships,
  isMembershipOperational,
  type createAuthMiddleware,
  type MembershipLifecycleStatus,
  type ServerPlatformRole,
} from '../middleware/auth';
import { hashIpAddress, recordAuditLog } from '../services/auditService';
import {
  evaluateAuthAttempt,
  GENERIC_AUTH_ERROR,
  recordAuthFailure,
  recordAuthSuccess,
} from '../services/authBruteForceService';
import {
  can,
  getAuthorizedBranchScopeForHospital,
  RouteSchemas,
  validateRequest,
} from '../services/authorizationPolicy';
import {
  clearSessionActivityForUser,
  detectAndRecordDeviceLogin,
  getAbsoluteLifetimeSecForRole,
  getIdleTimeoutMsForRole,
  isStaffRole,
  revokeUserSessions,
  SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC,
} from '../services/sessionSecurityService';
import { createRateLimiter } from '../utils/security';

function signHs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export interface AuthorizedBranchContext {
  branchId: string;
  branchName: string;
  role: Exclude<ServerPlatformRole, 'platform_super_admin'>;
  membershipId: string;
}

export interface AuthorizedHospitalContext {
  hospitalId: string;
  hospitalName: string;
  hospitalCode: string;
  defaultRole: Exclude<ServerPlatformRole, 'platform_super_admin'>;
  allBranchesAccess: boolean;
  branches: AuthorizedBranchContext[];
}

export function createAuthRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  // Strict OTP & Login rate limiter: max 15 preflight calls per 15 minutes per IP (layered under progressive lockout)
  const otpPreflightLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 15,
    keyPrefix: 'auth-otp-preflight',
  });
  const patientDecisionLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    keyPrefix: 'patient-decision',
  });
  const hospitalDirectoryLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'patient-hospital-directory',
  });
  const patientSelfRegLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 20,
    keyPrefix: 'patient-self-reg',
  });
  const loginFailureLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
    keyPrefix: 'auth-login-failure',
  });

  // Pre-flight brute-force + progressive lockout + CAPTCHA/App Check gate for Login & Phone OTP
  const handleAuthPreflight = async (req: Request, res: Response): Promise<void> => {
    const channel = String(req.body?.channel || 'email-login').slice(0, 32);
    const accountIdentifier =
      typeof req.body?.accountIdentifier === 'string'
        ? req.body.accountIdentifier
        : typeof req.body?.email === 'string'
          ? req.body.email
          : typeof req.body?.phone === 'string'
            ? req.body.phone
            : null;
    const appCheckToken =
      req.get('x-firebase-appcheck') ||
      (typeof req.body?.appCheckToken === 'string' ? req.body.appCheckToken : null);

    const evaluation = await evaluateAuthAttempt({
      accountIdentifier,
      ip: req.ip,
      appCheckToken,
    });

    if (!evaluation.allowed) {
      if (evaluation.retryAfterSeconds) {
        res.setHeader('Retry-After', String(evaluation.retryAfterSeconds));
      }
      await recordAuditLog({
        actorRole: 'anonymous',
        action:
          evaluation.code === 'AUTH_LOCKED_OUT'
            ? 'AUTH_BRUTE_FORCE_LOCKOUT'
            : 'AUTH_CAPTCHA_CHALLENGE_REQUIRED',
        targetType: 'auth_rate_limit',
        targetId: channel,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: {
          channel,
          failureCount: evaluation.failureCount,
          retryAfterSeconds: evaluation.retryAfterSeconds,
        },
      });
      res.status(evaluation.status).json({
        allowed: false,
        error: evaluation.error,
        code: evaluation.code,
        captchaRequired: evaluation.captchaRequired,
        retryAfterSeconds: evaluation.retryAfterSeconds,
      });
      return;
    }

    await recordAuditLog({
      actorRole: 'anonymous',
      action: 'AUTH_PREFLIGHT_ALLOWED',
      targetType: 'auth_rate_limit',
      targetId: channel,
      outcome: 'SUCCESS',
      requestId: req.requestId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details: { channel, captchaRequired: evaluation.captchaRequired },
    });

    res.json({
      allowed: true,
      channel,
      captchaRequired: evaluation.captchaRequired,
    });
  };

  router.post(
    '/api/auth/otp-preflight',
    otpPreflightLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.authPreflightBody }),
    handleAuthPreflight
  );
  router.post(
    '/api/auth/login-preflight',
    otpPreflightLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.authPreflightBody }),
    handleAuthPreflight
  );

  // Records a failed login or OTP verification attempt (per-account + per-IP progressive lockout)
  // Always returns a generic error message to prevent account enumeration.
  router.post(
    '/api/auth/login-failure',
    loginFailureLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.authFailureBody }),
    async (req: Request, res: Response) => {
      const channel = String(req.body?.channel || 'email-login').slice(0, 32);
      const accountIdentifier =
        typeof req.body?.accountIdentifier === 'string'
          ? req.body.accountIdentifier
          : typeof req.body?.email === 'string'
            ? req.body.email
            : typeof req.body?.phone === 'string'
              ? req.body.phone
              : null;

      const status = recordAuthFailure({
        accountIdentifier,
        ip: req.ip,
      });

      await recordAuditLog({
        actorRole: 'anonymous',
        action: 'AUTH_LOGIN_FAILURE_RECORDED',
        targetType: 'auth_rate_limit',
        targetId: channel,
        outcome: 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: {
          channel,
          failureCount: status.failureCount,
          captchaRequired: status.captchaRequired,
          locked: status.retryAfterSeconds > 0,
        },
      });

      if (status.retryAfterSeconds > 0) {
        res.setHeader('Retry-After', String(status.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many authentication attempts. Please wait before trying again.',
          code: 'AUTH_LOCKED_OUT',
          captchaRequired: true,
          retryAfterSeconds: status.retryAfterSeconds,
        });
        return;
      }

      res.status(200).json({
        error: GENERIC_AUTH_ERROR,
        captchaRequired: status.captchaRequired,
        locked: false,
      });
    }
  );

  // Authoritative session verification: returns server-resolved profile, role, and active memberships
  router.get(
    '/api/auth/me',
    auth.authenticateFirebaseUser,
    validateRequest({ query: RouteSchemas.meQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const surface = req.query.surface === 'control-center' ? 'control-center' : 'hospital-app';

      // Reset brute-force failure counters after a verified authentication
      recordAuthSuccess({ accountIdentifier: user.email || user.phone, ip: req.ip });

      // Detect unrecognized device sign-ins and record security alert
      const newDeviceAlert = await detectAndRecordDeviceLogin({
        uid: user.uid,
        email: user.email,
        role: user.platformRole,
        userAgent: req.get('user-agent'),
        acceptLanguage: req.get('accept-language'),
        platform: req.get('sec-ch-ua-platform'),
        ipAddress: req.ip,
        requestId: req.requestId,
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'AUTH_SESSION_VERIFIED',
        targetType: 'user_profiles',
        targetId: user.uid,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: {
          surface,
          mfaVerified: Boolean(user.mfaVerified),
          newDeviceDetected: newDeviceAlert.detected,
        },
      });

      // Persist login activity history when Migration 005 table is present
      const sb = getSupabaseServerClient();
      if (sb) {
        try {
          await sb.from('user_login_history').insert({
            user_uid: user.uid,
            email: user.email,
            auth_provider: user.signInProvider || 'firebase',
            surface,
            mfa_verified: Boolean(user.mfaVerified),
            ip_hash: hashIpAddress(req.ip),
            user_agent: (req.get('user-agent') || '').slice(0, 180),
            outcome: 'SUCCESS',
          });
        } catch {
          // Non-fatal if Migration 005 has not been executed yet
        }
      }

      const activeMemberships = getAllUserMemberships(user).filter((m) => isMembershipOperational(m));
      const mfaRequired = isStaffRole(user.platformRole) && !user.mfaVerified;

      res.json({
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
        fullName: user.fullName,
        phone: user.phone ?? null,
        platformRole: user.platformRole,
        active: user.active,
        mfaVerified: Boolean(user.mfaVerified),
        mfaFactor: user.mfaFactor ?? null,
        mfaRequired,
        mfaRecommended: !isStaffRole(user.platformRole) && !user.mfaVerified,
        authTimeSec: user.authTimeSec ?? null,
        idleTimeoutMinutes: Math.round(getIdleTimeoutMsForRole(user.platformRole) / 60000),
        absoluteSessionMaxHours: Math.round(getAbsoluteLifetimeSecForRole(user.platformRole) / 3600),
        newDeviceAlert: newDeviceAlert.detected ? newDeviceAlert : null,
        memberships: activeMemberships,
        patientRegistrations: user.patientRegistrations ?? [],
        patientId: user.patientId ?? null,
        doctorId: user.doctorId ?? null,
        authSource: user.authSource,
        databaseConfigured: user.databaseConfigured ?? false,
      });
    }
  );

  /**
   * Module 10: Return ONLY the authenticated user's APPROVED & active hospitals and
   * explicitly authorized branches (with their exact role per hospital/branch).
   */
  router.get(
    '/api/auth/contexts',
    auth.authenticateFirebaseUser,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const operationalMemberships = getAllUserMemberships(user).filter((m) =>
        isMembershipOperational(m)
      );

      const hospitalMap = new Map<string, AuthorizedHospitalContext>();
      const sb = getSupabaseServerClient();

      for (const m of operationalMemberships) {
        if (!hospitalMap.has(m.hospitalId)) {
          hospitalMap.set(m.hospitalId, {
            hospitalId: m.hospitalId,
            hospitalName: m.hospitalName || m.hospitalId,
            hospitalCode: m.hospitalCode || 'MFH',
            defaultRole: m.role,
            allBranchesAccess: Boolean(
              m.allBranchesAccess || (m.role === 'hospital_admin' && !m.branchId)
            ),
            branches: [],
          });
        }
        const entry = hospitalMap.get(m.hospitalId)!;
        if (m.allBranchesAccess || (m.role === 'hospital_admin' && !m.branchId)) {
          entry.allBranchesAccess = true;
        }
        if (m.branchId && !entry.branches.some((b) => b.branchId === m.branchId)) {
          entry.branches.push({
            branchId: m.branchId,
            branchName: m.branchName || m.branchId,
            role: m.role,
            membershipId: m.id,
          });
        }
      }

      // Hydrate branch lists from PostgreSQL for hospitals where user has all_branches_access
      if (sb && hospitalMap.size > 0) {
        const hospitalIds = Array.from(hospitalMap.keys());
        const { data: branchRows } = await sb
          .from('hospital_branches')
          .select('id, hospital_id, name, active')
          .in('hospital_id', hospitalIds)
          .eq('active', true);

        if (branchRows) {
          for (const row of branchRows as Array<{ id: string; hospital_id: string; name: string }>) {
            const entry = hospitalMap.get(row.hospital_id);
            if (!entry) continue;
            const existing = entry.branches.find((b) => b.branchId === row.id);
            if (existing) {
              existing.branchName = row.name;
            } else if (entry.allBranchesAccess) {
              entry.branches.push({
                branchId: row.id,
                branchName: row.name,
                role: entry.defaultRole,
                membershipId: 'all-branches',
              });
            }
          }
        }
      }

      res.json({
        uid: user.uid,
        platformRole: user.platformRole,
        contexts: Array.from(hospitalMap.values()),
      });
    }
  );

  /**
   * Module 10: Server-validated Hospital & Branch Context Switcher.
   * Rejects any attempt to switch to an unauthorized, pending, suspended, or revoked
   * hospital or branch with HTTP 403 and records a security audit event.
   */
  router.post(
    '/api/auth/switch-context',
    auth.authenticateFirebaseUser,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.switchContextBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.body.hospitalId).trim();
      const branchId = req.body.branchId ? String(req.body.branchId).trim() : null;

      const decision = can(user, 'auth:switch_context', {
        hospitalId,
        branchId,
        ipAddress: req.ip,
      });

      if (!decision.allowed) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'WORKSPACE_CONTEXT_SWITCH_DENIED',
          targetType: 'hospital_branch',
          targetId: branchId || hospitalId,
          hospitalId,
          branchId,
          outcome: 'DENIED',
          requestId: req.requestId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        });
        res.status(403).json({
          error: 'Forbidden: you are not authorized to switch to the requested hospital or branch.',
          code: 'FORBIDDEN_CONTEXT_SWITCH',
        });
        return;
      }

      if (decision.effectiveRole === 'platform_super_admin') {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'WORKSPACE_CONTEXT_SWITCHED',
          targetType: 'hospital',
          targetId: hospitalId,
          hospitalId,
          branchId,
          outcome: 'SUCCESS',
          requestId: req.requestId,
        });
        res.json({
          authorized: true,
          hospitalId,
          branchId,
          effectiveRole: 'platform_super_admin',
        });
        return;
      }

      const operationalMemberships = getAllUserMemberships(user).filter((m) =>
        isMembershipOperational(m)
      );

      const exactBranchMatch = branchId
        ? operationalMemberships.find((m) => m.hospitalId === hospitalId && m.branchId === branchId)
        : undefined;

      const allBranchMatch = operationalMemberships.find(
        (m) =>
          m.hospitalId === hospitalId &&
          (m.allBranchesAccess || (m.role === 'hospital_admin' && m.branchId === null))
      );

      const singleHospitalMatch = !branchId
        ? operationalMemberships.find((m) => m.hospitalId === hospitalId)
        : undefined;

      const matched = exactBranchMatch || allBranchMatch || singleHospitalMatch;
      const effectiveBranchId = branchId || matched?.branchId || null;
      const effectiveRole = matched?.role || decision.effectiveRole || user.platformRole;

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: effectiveRole,
        action: 'WORKSPACE_CONTEXT_SWITCHED',
        targetType: 'hospital_branch',
        targetId: effectiveBranchId || hospitalId,
        hospitalId,
        branchId: effectiveBranchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.json({
        authorized: true,
        hospitalId: matched?.hospitalId ?? hospitalId,
        branchId: effectiveBranchId,
        effectiveRole,
        allBranchesAccess: Boolean(matched?.allBranchesAccess),
        hospitalName: matched?.hospitalName ?? null,
      });
    }
  );

  // Module 1: Login activity history for the authenticated user
  router.get(
    '/api/auth/login-history',
    auth.authenticateFirebaseUser,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.json({ history: [], persisted: false });
        return;
      }

      const { data, error } = await sb
        .from('user_login_history')
        .select('id, surface, auth_provider, mfa_verified, outcome, failure_reason, created_at')
        .eq('user_uid', user.uid)
        .order('created_at', { ascending: false })
        .limit(30);

      if (error) {
        res.json({ history: [], persisted: false, note: 'Run Migration 005 to enable login history.' });
        return;
      }
      res.json({ history: data || [], persisted: true });
    }
  );

  // Module 1: Logout-everywhere & administrative session revocation
  // Revokes Firebase refresh tokens AND records durable + immediate revocation cutoff.
  router.post(
    '/api/auth/revoke-sessions',
    auth.authenticateFirebaseUser,
    auth.authorize('auth:revoke_sessions', (req) => ({
      targetUid: typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : undefined,
    })),
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.revokeSessionsBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const requestedTarget = req.body.targetUid ? String(req.body.targetUid).trim() : null;
      const targetUid = requestedTarget || user.uid;

      // Require recent re-authentication when revoking another user's sessions
      if (targetUid !== user.uid) {
        const nowSec = Math.floor(Date.now() / 1000);
        if (!user.authTimeSec || nowSec - user.authTimeSec > SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC) {
          res.status(403).json({
            error: "Recent re-authentication is required before revoking another user's sessions.",
            code: 'REAUTH_REQUIRED',
            maxAgeSeconds: SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC,
          });
          return;
        }
      }

      const reason = String(req.body.reason || 'USER_REQUESTED_SIGN_OUT_ALL').slice(0, 120);
      const result = await revokeUserSessions({
        targetUid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.json({
        ok: true,
        targetUid,
        revokedBefore: result.revokedBefore,
        firebaseTokensRevoked: result.firebaseTokensRevoked,
      });
    }
  );

  /**
   * Module 2 & 10: Hospital Membership Management & Approval Workflow
   * - Hospital Admin manages memberships within their own hospital & branch scope only.
   * - Super Admin may manage across hospitals (and manage hospital_admin memberships).
   */
  router.get(
    '/api/hospitals/:hospitalId/memberships',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      let query = sb
        .from('hospital_memberships')
        .select('id, user_uid, hospital_id, branch_id, role, active, revoked_at, created_at')
        .eq('hospital_id', hospitalId)
        .order('created_at', { ascending: false });

      if (user.platformRole !== 'platform_super_admin') {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);
        if (!scope.allBranches) {
          if (scope.branchIds.length === 0) {
            res.json({ hospitalId, memberships: [] });
            return;
          }
          query = query.in('branch_id', scope.branchIds);
        }
      }

      const { data, error } = await query;
      if (error) {
        res.status(500).json({ error: 'Unable to load hospital memberships.' });
        return;
      }

      res.json({ hospitalId, memberships: data || [] });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/memberships',
    auth.authenticateFirebaseUser,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    auth.authorize('hospital:create_membership', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId.trim() : null,
      targetRole: typeof req.body?.role === 'string' ? req.body.role.trim() : null,
      allBranchesAccess: Boolean(req.body?.allBranchesAccess),
    })),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createMembershipBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const targetUserUid = String(req.body.userUid).trim();
      const role = String(req.body.role).trim();
      const branchId = req.body.branchId ? String(req.body.branchId).trim() : null;
      const allBranchesAccess = Boolean(req.body.allBranchesAccess);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      if (branchId) {
        const { data: branchRow } = await sb
          .from('hospital_branches')
          .select('id, hospital_id')
          .eq('id', branchId)
          .eq('hospital_id', hospitalId)
          .maybeSingle();
        if (!branchRow) {
          res.status(404).json({ error: 'Target branch not found in this hospital.' });
          return;
        }
      }

      const initialStatus: MembershipLifecycleStatus =
        req.body.autoApprove === true ? 'APPROVED' : 'PENDING';

      const insertPayload: Record<string, unknown> = {
        user_uid: targetUserUid,
        hospital_id: hospitalId,
        branch_id: branchId,
        role,
        active: initialStatus === 'APPROVED',
        membership_status: initialStatus,
        all_branches_access: allBranchesAccess,
        approved_by_uid: initialStatus === 'APPROVED' ? user.uid : null,
        approved_at: initialStatus === 'APPROVED' ? new Date().toISOString() : null,
      };

      const { data, error } = await sb
        .from('hospital_memberships')
        .insert(insertPayload)
        .select('id, user_uid, hospital_id, branch_id, role, active')
        .single();

      if (error) {
        res.status(400).json({ error: error.message || 'Unable to create hospital membership.' });
        return;
      }

      // Force re-login on role/membership change by revoking target user's refresh tokens & sessions
      await revokeUserSessions({
        targetUid: targetUserUid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: `MEMBERSHIP_CREATED_${role.toUpperCase()}`,
        hospitalId,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'HOSPITAL_MEMBERSHIP_CREATED',
        targetType: 'hospital_memberships',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { targetUserUid, role, status: initialStatus, allBranchesAccess },
      });

      res.status(201).json({ membership: data, status: initialStatus });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/memberships/:membershipId/decision',
    auth.authenticateFirebaseUser,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalMembershipParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.membershipDecisionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const membershipId = String(req.params.membershipId);
      const decision = String(req.body.status).toUpperCase() as MembershipLifecycleStatus;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existingTarget } = await sb
        .from('hospital_memberships')
        .select('id, user_uid, hospital_id, branch_id, role')
        .eq('id', membershipId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!existingTarget) {
        res.status(404).json({ error: 'Hospital membership not found or could not be updated.' });
        return;
      }

      const policyDecision = can(user, 'hospital:decide_membership', {
        hospitalId,
        branchId: existingTarget.branch_id ?? null,
        targetRole: existingTarget.role,
        recordScoped: true,
        ipAddress: req.ip,
      });

      if (!policyDecision.allowed) {
        if (policyDecision.code === 'FORBIDDEN_BRANCH_SCOPE') {
          res.status(404).json({ error: 'Hospital membership not found in your authorized branch.' });
          return;
        }
        res.status(policyDecision.status).json({ error: policyDecision.reason, code: policyDecision.code });
        return;
      }

      // If caller is branch-restricted, ensure a hospital-wide membership (branch_id = null) cannot be decided
      if (user.platformRole !== 'platform_super_admin' && !existingTarget.branch_id) {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);
        if (!scope.allBranches) {
          res.status(404).json({ error: 'Hospital membership not found in your authorized branch.' });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const updatePayload: Record<string, unknown> = {
        active: decision === 'APPROVED',
        revoked_at: decision === 'REVOKED' || decision === 'REJECTED' ? nowIso : null,
        membership_status: decision,
        approved_by_uid: decision === 'APPROVED' ? user.uid : undefined,
        approved_at: decision === 'APPROVED' ? nowIso : undefined,
        updated_at: nowIso,
      };

      const { data, error } = await sb
        .from('hospital_memberships')
        .update(updatePayload)
        .eq('id', membershipId)
        .eq('hospital_id', hospitalId)
        .select('id, user_uid, hospital_id, branch_id, role, active')
        .single();

      if (error || !data) {
        res.status(404).json({ error: 'Hospital membership not found or could not be updated.' });
        return;
      }

      // Force re-login on membership decision change by revoking target user's refresh tokens & sessions
      await revokeUserSessions({
        targetUid: data.user_uid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: `HOSPITAL_MEMBERSHIP_${decision}`,
        hospitalId,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: `HOSPITAL_MEMBERSHIP_${decision}`,
        targetType: 'hospital_memberships',
        targetId: membershipId,
        hospitalId,
        branchId: data.branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { targetUserUid: data.user_uid, role: data.role, decision },
      });

      res.json({ ok: true, membership: data, status: decision });
    }
  );

  /**
   * Area C: Independent Branch-Level Membership Management (`user_branch_memberships`).
   */
  router.post(
    '/api/hospitals/:hospitalId/branch-memberships',
    auth.authenticateFirebaseUser,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    auth.authorize('hospital:manage_branch_membership', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId.trim() : null,
      targetRole: typeof req.body?.role === 'string' ? req.body.role.trim() : null,
    })),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.branchMembershipBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const targetUserUid = String(req.body.userUid).trim();
      const branchId = String(req.body.branchId).trim();
      const role = String(req.body.role).trim();
      const isSuperAdmin = user.platformRole === 'platform_super_admin';

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: branchRow } = await sb
        .from('hospital_branches')
        .select('id, hospital_id')
        .eq('id', branchId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();
      if (!branchRow) {
        res.status(404).json({ error: 'Branch not found in this hospital.' });
        return;
      }

      // Prevent a hospital_admin from overwriting an existing hospital_admin branch row
      if (!isSuperAdmin) {
        const { data: existingRow } = await sb
          .from('user_branch_memberships')
          .select('id, role')
          .eq('user_uid', targetUserUid)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle();

        if (existingRow?.role === 'hospital_admin') {
          res.status(403).json({
            error: 'Forbidden: only Platform Super Admin may modify a hospital_admin membership.',
            code: 'FORBIDDEN_SUPER_ADMIN_ONLY',
          });
          return;
        }
      }

      const initialStatus: MembershipLifecycleStatus =
        req.body.autoApprove === true ? 'APPROVED' : 'PENDING';
      const nowIso = new Date().toISOString();

      const { data, error } = await sb
        .from('user_branch_memberships')
        .upsert(
          {
            user_uid: targetUserUid,
            hospital_id: hospitalId,
            branch_id: branchId,
            role,
            membership_status: initialStatus,
            active: initialStatus === 'APPROVED',
            approved_by_uid: initialStatus === 'APPROVED' ? user.uid : null,
            approved_at: initialStatus === 'APPROVED' ? nowIso : null,
            revoked_at: null,
            updated_at: nowIso,
          },
          { onConflict: 'user_uid,hospital_id,branch_id' }
        )
        .select('*')
        .single();

      if (error) {
        res.status(400).json({ error: error.message || 'Unable to assign branch membership.' });
        return;
      }

      // Force re-login on branch membership change
      await revokeUserSessions({
        targetUid: targetUserUid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: `BRANCH_MEMBERSHIP_${role.toUpperCase()}_${initialStatus}`,
        hospitalId,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'BRANCH_MEMBERSHIP_SAVED',
        targetType: 'user_branch_memberships',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { targetUserUid, role, status: initialStatus },
      });

      res.status(201).json({ branchMembership: data, status: initialStatus });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/branch-memberships/:membershipId/decision',
    auth.authenticateFirebaseUser,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalMembershipParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.membershipDecisionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const membershipId = String(req.params.membershipId);
      const decision = String(req.body.status).toUpperCase() as MembershipLifecycleStatus;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existingTarget } = await sb
        .from('user_branch_memberships')
        .select('id, role, user_uid, branch_id, hospital_id')
        .eq('id', membershipId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!existingTarget) {
        res.status(404).json({ error: 'Branch membership not found in this hospital.' });
        return;
      }

      const policyDecision = can(user, 'hospital:decide_branch_membership', {
        hospitalId,
        branchId: existingTarget.branch_id,
        targetRole: existingTarget.role,
        recordScoped: true,
        ipAddress: req.ip,
      });

      if (!policyDecision.allowed) {
        if (policyDecision.code === 'FORBIDDEN_BRANCH_SCOPE') {
          res.status(404).json({ error: 'Branch membership not found in your authorized branch.' });
          return;
        }
        res.status(policyDecision.status).json({ error: policyDecision.reason, code: policyDecision.code });
        return;
      }

      const nowIso = new Date().toISOString();
      const { data, error } = await sb
        .from('user_branch_memberships')
        .update({
          membership_status: decision,
          active: decision === 'APPROVED',
          revoked_at: decision === 'REVOKED' || decision === 'REJECTED' ? nowIso : null,
          ...(decision === 'APPROVED' ? { approved_by_uid: user.uid, approved_at: nowIso } : {}),
          updated_at: nowIso,
        })
        .eq('id', membershipId)
        .eq('hospital_id', hospitalId)
        .select('*')
        .single();

      if (error || !data) {
        res.status(404).json({ error: 'Branch membership not found in this hospital.' });
        return;
      }

      // Force re-login on branch membership decision change
      await revokeUserSessions({
        targetUid: data.user_uid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: `BRANCH_MEMBERSHIP_${decision}`,
        hospitalId,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: `BRANCH_MEMBERSHIP_${decision}`,
        targetType: 'user_branch_memberships',
        targetId: membershipId,
        hospitalId,
        branchId: data.branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { targetUserUid: data.user_uid, role: data.role, decision },
      });

      res.json({ ok: true, branchMembership: data, status: decision });
    }
  );

  /**
   * Area D: Patient Hospital Registration Approval Workflow
   */
  router.get(
    '/api/patients/hospital-registrations',
    auth.authenticateFirebaseUser,
    auth.authorize('patient:list_own_registrations'),
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.json({ registrations: user.patientRegistrations ?? [], persisted: false });
        return;
      }

      const { data, error } = await sb
        .from('patient_hospital_registrations')
        .select(
          'id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, requested_at, approved_at, revoked_at, decision_reason, hospitals(display_name, mediflow_reg_number, onboarding_status, operational_active)'
        )
        .eq('patient_id', user.patientId!)
        .order('registered_at', { ascending: false });

      if (error) {
        res.status(502).json({ error: 'Failed to load patient hospital registrations.' });
        return;
      }

      res.json({ registrations: data ?? [], persisted: true });
    }
  );

  // Patients choose which hospital to join. Returns ONLY approved + operational hospitals and their active branches,
  // with the minimum fields needed to pick one (no registration numbers, documents, contacts or staff).
  router.get(
    '/api/patients/hospital-directory',
    auth.authenticateFirebaseUser,
    hospitalDirectoryLimiter,
    auth.authorize('patient:request_hospital_registration'),
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (_req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data, error } = await sb
        .from('hospitals')
        .select('id, display_name, hospital_branches(id, name, active)')
        .eq('onboarding_status', 'APPROVED')
        .eq('operational_active', true)
        .order('display_name', { ascending: true })
        .limit(200);
      if (error) {
        res.status(502).json({ error: 'Unable to load the hospital directory.' });
        return;
      }
      const { data: hiddenRows } = await sb
        .from('hospital_join_settings')
        .select('hospital_id')
        .eq('directory_visible', false);
      const hiddenIds = new Set((hiddenRows ?? []).map((r: { hospital_id: string }) => r.hospital_id));
      const hospitals = (data ?? [])
        .filter((h: any) => !hiddenIds.has(h.id))
        .map((h: any) => ({
          id: h.id as string,
          name: h.display_name as string,
          branches: ((h.hospital_branches ?? []) as Array<{ id: string; name: string; active: boolean }>)
            .filter((b) => b.active)
            .map((b) => ({ id: b.id, name: b.name })),
        }))
        .filter((h) => h.branches.length > 0);
      res.json({ hospitals });
    }
  );

  router.post(
    '/api/patients/hospital-registrations',
    auth.authenticateFirebaseUser,
    patientSelfRegLimiter,
    auth.authorize('patient:request_hospital_registration'),
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.patientSelfRegistrationBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.body.hospitalId).trim();
      const primaryBranchId = String(req.body.branchId || req.body.primaryBranchId).trim();

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      // Verify target hospital is APPROVED and operationally active, and branch belongs to it
      const { data: branchRow } = await sb
        .from('hospital_branches')
        .select('id, hospital_id, active, hospitals(onboarding_status, operational_active)')
        .eq('id', primaryBranchId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      const hospInfo = (branchRow as { hospitals?: { onboarding_status?: string; operational_active?: boolean } } | null)?.hospitals;
      if (
        !branchRow ||
        !branchRow.active ||
        hospInfo?.onboarding_status !== 'APPROVED' ||
        !hospInfo?.operational_active
      ) {
        res.status(404).json({ error: 'Target hospital or branch is not available for patient registration.' });
        return;
      }

      const { data: existing } = await sb
        .from('patient_hospital_registrations')
        .select('id, registration_status, active')
        .eq('patient_id', user.patientId!)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (existing) {
        if (existing.registration_status === 'APPROVED' && existing.active) {
          res.status(409).json({
            error: 'Your patient registration for this hospital is already APPROVED.',
            registration: existing,
          });
          return;
        }
        if (existing.registration_status === 'PENDING') {
          res.status(409).json({
            error: 'Your registration request for this hospital is already PENDING Hospital Admin approval.',
            registration: existing,
          });
          return;
        }
        if (existing.registration_status === 'SUSPENDED' || existing.registration_status === 'REVOKED') {
          res.status(403).json({
            error: `Your registration at this hospital is ${existing.registration_status}. Contact Hospital Administration.`,
            code:
              existing.registration_status === 'SUSPENDED'
                ? 'FORBIDDEN_PATIENT_REGISTRATION_SUSPENDED'
                : 'FORBIDDEN_PATIENT_REGISTRATION_REVOKED',
          });
          return;
        }
      }

      const mrn = `MRN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();

      // NEVER auto-approve patient self-requests: always PENDING + active = false!
      const { data, error } = await sb
        .from('patient_hospital_registrations')
        .upsert(
          {
            patient_id: user.patientId!,
            hospital_id: hospitalId,
            primary_branch_id: primaryBranchId,
            hospital_mrn: mrn,
            registration_status: 'PENDING',
            active: false,
            requested_at: nowIso,
            approved_by_uid: null,
            approved_at: null,
            revoked_at: null,
            decision_reason: null,
            registered_by_uid: user.uid,
          },
          { onConflict: 'patient_id,hospital_id' }
        )
        .select('*')
        .single();

      if (error || !data) {
        res.status(502).json({ error: error?.message || 'Failed to submit patient registration request.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'PATIENT_HOSPITAL_REGISTRATION_REQUESTED',
        targetType: 'patient_hospital_registrations',
        targetId: data.id,
        hospitalId,
        branchId: primaryBranchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { registrationStatus: 'PENDING' },
      });

      res.status(201).json({
        registration: data,
        status: 'PENDING',
        approvalRequired: true,
      });
    }
  );

  // Hospital Admin lists patient registration requests for THEIR hospital (& authorized branch) only
  router.get(
    '/api/hospitals/:hospitalId/patient-registrations',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin', 'receptionist'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.patientRegListQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const statusFilter = req.query.status ? String(req.query.status).toUpperCase().trim() : null;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      let query = sb
        .from('patient_hospital_registrations')
        .select(
          'id, patient_id, hospital_id, primary_branch_id, hospital_mrn, registration_status, active, requested_at, approved_by_uid, approved_at, revoked_at, decision_reason, patients(id, full_name, email, phone)'
        )
        .eq('hospital_id', hospitalId)
        .order('registered_at', { ascending: false });

      if (user.platformRole !== 'platform_super_admin') {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin', 'receptionist']);
        if (!scope.allBranches) {
          if (scope.branchIds.length === 0) {
            res.json({ hospitalId, registrations: [] });
            return;
          }
          query = query.in('primary_branch_id', scope.branchIds);
        }
      }

      if (statusFilter) {
        query = query.eq('registration_status', statusFilter);
      }

      const { data, error } = await query;
      if (error) {
        res.status(502).json({ error: 'Unable to load hospital patient registrations.' });
        return;
      }

      res.json({ hospitalId, registrations: data ?? [] });
    }
  );

  // Hospital Admin approves / rejects / suspends / revokes a patient's registration at THEIR hospital ONLY
  router.post(
    '/api/hospitals/:hospitalId/patient-registrations/:registrationId/decision',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin', 'receptionist'], { allowSuperAdmin: true }),
    patientDecisionLimiter,
    validateRequest({
      params: RouteSchemas.hospitalRegistrationParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.patientRegistrationDecisionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const registrationId = String(req.params.registrationId);
      const decision = String(req.body.status).toUpperCase() as MembershipLifecycleStatus;
      const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 300) : null;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existingReg } = await sb
        .from('patient_hospital_registrations')
        .select('id, hospital_id, primary_branch_id, patient_id, registration_status')
        .eq('id', registrationId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!existingReg) {
        res.status(404).json({ error: 'Patient hospital registration not found in this hospital.' });
        return;
      }

      // Nobody (not even staff) may decide their own patient registration.
      if (user.patientId && existingReg.patient_id === user.patientId) {
        res.status(403).json({
          error: 'Forbidden: you cannot decide your own patient registration.',
          code: 'FORBIDDEN_SELF_DECISION',
        });
        return;
      }

      if (user.platformRole !== 'platform_super_admin') {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin', 'receptionist']);
        if (
          !scope.allBranches &&
          (!existingReg.primary_branch_id || !scope.branchIds.includes(existingReg.primary_branch_id))
        ) {
          res.status(404).json({ error: 'Patient hospital registration not found in your authorized branch.' });
          return;
        }

        // Receptionists verify identity at the front desk: they may only APPROVE or REJECT a PENDING request.
        // Suspending / revoking an existing patient stays with Hospital Admin.
        const isAdminHere = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);
        const adminCoversBranch =
          isAdminHere.allBranches ||
          (existingReg.primary_branch_id ? isAdminHere.branchIds.includes(existingReg.primary_branch_id) : false);
        if (!adminCoversBranch) {
          if (decision !== 'APPROVED' && decision !== 'REJECTED') {
            res.status(403).json({
              error: 'Forbidden: front-desk staff may only approve or reject new patient requests.',
              code: 'FORBIDDEN_RECEPTIONIST_DECISION',
            });
            return;
          }
          if (existingReg.registration_status !== 'PENDING') {
            res.status(409).json({
              error: 'Only PENDING requests can be decided by front-desk staff.',
              code: 'REGISTRATION_NOT_PENDING',
            });
            return;
          }
          if (decision === 'APPROVED' && req.body.identityVerified !== true) {
            res.status(400).json({
              error: 'Confirm that you verified the patient\'s identity before approving.',
              code: 'IDENTITY_VERIFICATION_REQUIRED',
            });
            return;
          }
        }
      }
      if (decision === 'REJECTED' && !reason) {
        res.status(400).json({ error: 'A reason is required when rejecting a request.', code: 'REASON_REQUIRED' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updatePayload: Record<string, unknown> = {
        registration_status: decision,
        active: decision === 'APPROVED',
        approved_by_uid: decision === 'APPROVED' ? user.uid : undefined,
        approved_at: decision === 'APPROVED' ? nowIso : undefined,
        revoked_at:
          decision === 'REVOKED' || decision === 'REJECTED' || decision === 'SUSPENDED'
            ? nowIso
            : null,
        decision_reason: reason,
        updated_at: nowIso,
      };

      const { data, error } = await sb
        .from('patient_hospital_registrations')
        .update(updatePayload)
        .eq('id', registrationId)
        .eq('hospital_id', hospitalId)
        .select('*')
        .single();

      if (error || !data) {
        res.status(404).json({ error: 'Patient hospital registration not found in this hospital.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: `PATIENT_HOSPITAL_REGISTRATION_${decision}`,
        targetType: 'patient_hospital_registrations',
        targetId: registrationId,
        hospitalId,
        branchId: data.primary_branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: {
          patientId: data.patient_id,
          decision,
          reason,
          identityVerified: req.body.identityVerified === true,
          decidedAs: user.platformRole,
        },
      });

      res.json({ ok: true, registration: data, status: decision });
    }
  );

  /**
   * Authenticated Firebase-to-Supabase Realtime Identity Bridge.
   */
  router.post(
    '/api/auth/realtime-token',
    auth.authenticateFirebaseUser,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.realtimeTokenBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const requestedHospitalId = req.body.hospitalId ? String(req.body.hospitalId).trim() : null;
      const requestedBranchId = req.body.branchId ? String(req.body.branchId).trim() : null;

      if (requestedHospitalId) {
        const decision = can(user, 'auth:request_realtime_token', {
          hospitalId: requestedHospitalId,
          branchId: requestedBranchId,
          ipAddress: req.ip,
        });
        if (!decision.allowed) {
          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'REALTIME_SCOPE_DENIED',
            targetType: 'realtime_session',
            targetId: requestedBranchId || requestedHospitalId,
            hospitalId: requestedHospitalId,
            branchId: requestedBranchId,
            outcome: 'DENIED',
            requestId: req.requestId,
          });
          res.status(403).json({
            error:
              'Forbidden: cannot subscribe to Realtime updates for an unauthorized hospital or branch.',
            code: 'FORBIDDEN_REALTIME_SCOPE',
          });
          return;
        }
      }

      const ttlSeconds = 15 * 60;
      const nowSec = Math.floor(Date.now() / 1000);
      const expSec = nowSec + ttlSeconds;

      const jwtSecret = (process.env.SUPABASE_JWT_SECRET || ENV.SUPABASE_JWT_SECRET || '').trim();
      if (jwtSecret.length < 16) {
        res.json({
          mode: 'firebase-third-party-auth',
          token: null,
          expiresAt: new Date(expSec * 1000).toISOString(),
          note: 'Set SUPABASE_JWT_SECRET on the server to mint HS256 Realtime bridge tokens, or enable Firebase Third-Party Auth in Supabase.',
        });
        return;
      }

      const token = signHs256Jwt(
        {
          aud: 'authenticated',
          role: 'authenticated',
          sub: user.uid,
          email: user.email,
          app_role: user.platformRole,
          hospital_id: requestedHospitalId ?? undefined,
          branch_id: requestedBranchId ?? undefined,
          iat: nowSec,
          exp: expSec,
        },
        jwtSecret
      );

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'REALTIME_BRIDGE_TOKEN_ISSUED',
        targetType: 'realtime_session',
        targetId: user.uid,
        hospitalId: requestedHospitalId,
        branchId: requestedBranchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({
        mode: 'supabase-jwt-bridge',
        token,
        expiresAt: new Date(expSec * 1000).toISOString(),
      });
    }
  );

  // Update own non-privileged profile fields (role/active escalation strictly rejected by Zod strict)
  router.patch(
    '/api/auth/profile',
    auth.authenticateFirebaseUser,
    auth.authorize('auth:update_own_profile'),
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.updateOwnProfileBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const cleanName = typeof req.body.fullName === 'string' ? req.body.fullName.trim().slice(0, 120) : undefined;
      const cleanPhone = typeof req.body.phone === 'string' ? req.body.phone.trim().slice(0, 30) : undefined;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({
          error: 'PostgreSQL database is not configured; profile changes cannot be persisted.',
        });
        return;
      }

      const { data, error } = await sb
        .from('user_profiles')
        .update({
          ...(cleanName ? { full_name: cleanName } : {}),
          ...(cleanPhone ? { phone: cleanPhone } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('firebase_uid', user.uid)
        .select('firebase_uid, full_name, phone, platform_role')
        .single();

      if (error) {
        res.status(500).json({ error: 'Failed to update profile.' });
        return;
      }
      res.json({ ...data, persisted: true });
    }
  );

  // Audit logout event & clear server-side idle tracker
  router.post(
    '/api/auth/logout-audit',
    auth.authenticateFirebaseUser,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.emptyBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      clearSessionActivityForUser(user.uid);
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'AUTH_LOGOUT',
        targetType: 'session',
        targetId: user.uid,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json({ ok: true });
    }
  );

  return router;
}
