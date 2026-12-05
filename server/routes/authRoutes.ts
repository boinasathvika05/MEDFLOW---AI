import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { ENV, getSupabaseServerClient } from '../config/env';
import {
  getAllUserMemberships,
  hasApprovedPatientHospitalAccess,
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
  clearSessionActivityForUser,
  detectAndRecordDeviceLogin,
  getAbsoluteLifetimeSecForRole,
  getIdleTimeoutMsForRole,
  isStaffRole,
  revokeUserSessions,
  SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC,
} from '../services/sessionSecurityService';
import { createRateLimiter, isValidUuid } from '../utils/security';
import {
  validateBody,
  authPreflightBody,
  branchMembershipBody,
  hospitalMembershipBody,
  membershipDecisionBody,
  patientRegistrationBody,
  profileUpdateBody,
  realtimeTokenBody,
  registrationDecisionBody,
  revokeSessionsBody,
  switchContextBody,
} from '../utils/validate';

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

  router.post('/api/auth/otp-preflight', otpPreflightLimiter, validateBody(authPreflightBody), handleAuthPreflight);
  router.post('/api/auth/login-preflight', otpPreflightLimiter, validateBody(authPreflightBody), handleAuthPreflight);

  // Records a failed login or OTP verification attempt (per-account + per-IP progressive lockout)
  // Always returns a generic error message to prevent account enumeration.
  router.post('/api/auth/login-failure', validateBody(authPreflightBody), async (req: Request, res: Response) => {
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
  });

  // Authoritative session verification: returns server-resolved profile, role, and active memberships
  router.get('/api/auth/me', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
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
  });

  /**
   * Module 10: Return ONLY the authenticated user's APPROVED & active hospitals and
   * explicitly authorized branches (with their exact role per hospital/branch).
   */
  router.get('/api/auth/contexts', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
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
          allBranchesAccess: Boolean(m.allBranchesAccess || (m.role === 'hospital_admin' && !m.branchId)),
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
  });

  /**
   * Module 10: Server-validated Hospital & Branch Context Switcher.
   * Rejects any attempt to switch to an unauthorized, pending, suspended, or revoked
   * hospital or branch with HTTP 403 and records a security audit event.
   */
  router.post(
    '/api/auth/switch-context',
    auth.authenticateFirebaseUser,
    validateBody(switchContextBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.body?.hospitalId || '').trim();
      const branchId = req.body?.branchId ? String(req.body.branchId).trim() : null;

      if (!hospitalId) {
        res.status(400).json({ error: 'hospitalId is required to switch workspace context.' });
        return;
      }

      if (user.platformRole === 'platform_super_admin') {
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

      // Prefer exact branch match, else all-branches hospital membership
      const exactBranchMatch = branchId
        ? operationalMemberships.find(
            (m) => m.hospitalId === hospitalId && m.branchId === branchId
          )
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

      if (!matched) {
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

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: matched.role,
        action: 'WORKSPACE_CONTEXT_SWITCHED',
        targetType: 'hospital_branch',
        targetId: branchId || matched.branchId || hospitalId,
        hospitalId,
        branchId: branchId || matched.branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.json({
        authorized: true,
        hospitalId: matched.hospitalId,
        branchId: branchId || matched.branchId,
        effectiveRole: matched.role,
        allBranchesAccess: Boolean(matched.allBranchesAccess),
        hospitalName: matched.hospitalName ?? null,
      });
    }
  );

  // Module 1: Login activity history for the authenticated user
  router.get(
    '/api/auth/login-history',
    auth.authenticateFirebaseUser,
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
    validateBody(revokeSessionsBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const targetUid =
        user.platformRole === 'platform_super_admin' && req.body?.targetUid
          ? String(req.body.targetUid).trim()
          : user.uid;

      // Require recent re-authentication when revoking another user's sessions
      if (targetUid !== user.uid) {
        const nowSec = Math.floor(Date.now() / 1000);
        if (!user.authTimeSec || nowSec - user.authTimeSec > SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC) {
          res.status(403).json({
            error: 'Recent re-authentication is required before revoking another user\'s sessions.',
            code: 'REAUTH_REQUIRED',
            maxAgeSeconds: SENSITIVE_ACTION_REAUTH_MAX_AGE_SEC,
          });
          return;
        }
      }

      const reason = String(req.body?.reason || 'USER_REQUESTED_SIGN_OUT_ALL').slice(0, 120);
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
   * - Hospital Admin manages memberships within their own hospital only.
   * - Super Admin may manage across hospitals.
   * - Supports PENDING -> APPROVED / REJECTED / SUSPENDED / REVOKED transitions.
   */
  router.get(
    '/api/hospitals/:hospitalId/memberships',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data, error } = await sb
        .from('hospital_memberships')
        .select('id, user_uid, hospital_id, branch_id, role, active, revoked_at, created_at')
        .eq('hospital_id', hospitalId)
        .order('created_at', { ascending: false });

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
    validateBody(hospitalMembershipBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const targetUserUid = String(req.body?.userUid || '').trim();
      const role = String(req.body?.role || '').trim();
      const branchId = req.body?.branchId ? String(req.body.branchId).trim() : null;
      const allBranchesAccess = Boolean(req.body?.allBranchesAccess);
      const allowedRoles = ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'];

      if (!targetUserUid || !allowedRoles.includes(role)) {
        res.status(400).json({ error: 'Valid userUid and hospital role are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const initialStatus: MembershipLifecycleStatus =
        req.body?.autoApprove === true ? 'APPROVED' : 'PENDING';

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
    validateBody(membershipDecisionBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const membershipId = String(req.params.membershipId);
      const decision = String(req.body?.status || '').toUpperCase() as MembershipLifecycleStatus;
      const allowedDecisions: MembershipLifecycleStatus[] = [
        'APPROVED',
        'REJECTED',
        'SUSPENDED',
        'REVOKED',
      ];

      if (!allowedDecisions.includes(decision)) {
        res.status(400).json({
          error: 'status must be one of APPROVED, REJECTED, SUSPENDED, REVOKED.',
        });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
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
   * Allows Hospital Admin to assign or revoke a user's access to individual branches independently
   * (e.g., granting Branch 1 & 2 while denying Branch 3, or different roles per branch).
   */
  router.post(
    '/api/hospitals/:hospitalId/branch-memberships',
    auth.authenticateFirebaseUser,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateBody(branchMembershipBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const targetUserUid = String(req.body?.userUid || '').trim();
      const branchId = String(req.body?.branchId || '').trim();
      const role = String(req.body?.role || '').trim();
      const isSuperAdmin = user.platformRole === 'platform_super_admin';
      const allowedRoles = isSuperAdmin
        ? ['hospital_admin', 'doctor', 'receptionist', 'pharmacist']
        : ['doctor', 'receptionist', 'pharmacist'];

      if (!targetUserUid || !isValidUuid(branchId) || !allowedRoles.includes(role)) {
        res.status(role === 'hospital_admin' && !isSuperAdmin ? 403 : 400).json({
          error:
            role === 'hospital_admin' && !isSuperAdmin
              ? 'Forbidden: only Platform Super Admin may assign hospital_admin memberships.'
              : 'Valid userUid, branchId UUID, and hospital staff role are required.',
        });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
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
          });
          return;
        }
      }

      const initialStatus: MembershipLifecycleStatus =
        req.body?.autoApprove === true ? 'APPROVED' : 'PENDING';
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
    validateBody(membershipDecisionBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const membershipId = String(req.params.membershipId);
      const decision = String(req.body?.status || '').toUpperCase() as MembershipLifecycleStatus;
      const allowedDecisions: MembershipLifecycleStatus[] = [
        'APPROVED',
        'REJECTED',
        'SUSPENDED',
        'REVOKED',
      ];

      if (!isValidUuid(membershipId) || !allowedDecisions.includes(decision)) {
        res.status(400).json({ error: 'Valid membershipId UUID and status (APPROVED|REJECTED|SUSPENDED|REVOKED) are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const isSuperAdmin = user.platformRole === 'platform_super_admin';
      const { data: existingTarget } = await sb
        .from('user_branch_memberships')
        .select('id, role, user_uid, branch_id')
        .eq('id', membershipId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!existingTarget) {
        res.status(404).json({ error: 'Branch membership not found in this hospital.' });
        return;
      }

      if (!isSuperAdmin && existingTarget.role === 'hospital_admin') {
        res.status(403).json({
          error: 'Forbidden: only Platform Super Admin may approve, suspend, or revoke hospital_admin memberships.',
        });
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
   * Strictly separated from staff memberships (`hospital_memberships`).
   * - Patients request access to an individual hospital -> ALWAYS created as PENDING (active = false).
   * - Hospital Admin of THAT hospital must explicitly approve/reject/suspend/revoke.
   * - Approval at Hospital A NEVER grants access to Hospital B.
   */
  router.get(
    '/api/patients/hospital-registrations',
    auth.authenticateFirebaseUser,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      if (user.platformRole !== 'patient' || !user.patientId) {
        res.status(403).json({ error: 'Forbidden: patient account required.' });
        return;
      }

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
        .eq('patient_id', user.patientId)
        .order('registered_at', { ascending: false });

      if (error) {
        res.status(502).json({ error: 'Failed to load patient hospital registrations.' });
        return;
      }

      res.json({ registrations: data ?? [], persisted: true });
    }
  );

  router.post(
    '/api/patients/hospital-registrations',
    auth.authenticateFirebaseUser,
    validateBody(patientRegistrationBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      if (user.platformRole !== 'patient' || !user.patientId) {
        res.status(403).json({
          error: 'Forbidden: only authenticated patient accounts may request patient hospital registration.',
          code: 'FORBIDDEN_PATIENT_ONLY',
        });
        return;
      }

      const hospitalId = String(req.body?.hospitalId || '').trim();
      const primaryBranchId = String(req.body?.branchId || req.body?.primaryBranchId || '').trim();

      if (!isValidUuid(hospitalId) || !isValidUuid(primaryBranchId)) {
        res.status(400).json({ error: 'Valid hospitalId and branchId UUIDs are required.' });
        return;
      }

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

      const hospInfo = (branchRow as any)?.hospitals;
      if (
        !branchRow ||
        !branchRow.active ||
        hospInfo?.onboarding_status !== 'APPROVED' ||
        !hospInfo?.operational_active
      ) {
        res.status(404).json({ error: 'Target hospital or branch is not available for patient registration.' });
        return;
      }

      // Check for an existing registration at this specific hospital
      const { data: existing } = await sb
        .from('patient_hospital_registrations')
        .select('id, registration_status, active')
        .eq('patient_id', user.patientId)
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
            patient_id: user.patientId,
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

  // Hospital Admin lists patient registration requests for THEIR hospital only
  router.get(
    '/api/hospitals/:hospitalId/patient-registrations',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    async (req: Request, res: Response) => {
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

      if (
        statusFilter &&
        ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED'].includes(statusFilter)
      ) {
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
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateBody(registrationDecisionBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const registrationId = String(req.params.registrationId);
      const decision = String(req.body?.status || '').toUpperCase() as MembershipLifecycleStatus;
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : null;
      const allowedDecisions: MembershipLifecycleStatus[] = [
        'APPROVED',
        'REJECTED',
        'SUSPENDED',
        'REVOKED',
      ];

      if (!isValidUuid(registrationId) || !allowedDecisions.includes(decision)) {
        res.status(400).json({
          error: 'Valid registrationId UUID and status (APPROVED|REJECTED|SUSPENDED|REVOKED) are required.',
        });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updatePayload: Record<string, unknown> = {
        registration_status: decision,
        active: decision === 'APPROVED',
        approved_by_uid: decision === 'APPROVED' ? user.uid : undefined,
        approved_at: decision === 'APPROVED' ? nowIso : undefined,
        revoked_at: decision === 'REVOKED' || decision === 'REJECTED' || decision === 'SUSPENDED' ? nowIso : null,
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
        details: { patientId: data.patient_id, decision, reason },
      });

      res.json({ ok: true, registration: data, status: decision });
    }
  );

  /**
   * Authenticated Firebase-to-Supabase Realtime Identity Bridge.
   * Mints a short-lived (15 min) scoped Supabase `authenticated` JWT carrying `sub = firebase_uid`
   * (matching `public.current_firebase_uid()` in PostgreSQL RLS) when SUPABASE_JWT_SECRET is set.
   * NEVER exposes service_role credentials to the browser.
   */
  router.post(
    '/api/auth/realtime-token',
    auth.authenticateFirebaseUser,
    validateBody(realtimeTokenBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const requestedHospitalId = req.body?.hospitalId ? String(req.body.hospitalId).trim() : null;
      const requestedBranchId = req.body?.branchId ? String(req.body.branchId).trim() : null;

      // Enforce strict scope check if client asks for a hospital/branch scoped Realtime token
      if (requestedHospitalId && user.platformRole !== 'platform_super_admin') {
        let allowed = false;
        if (user.platformRole === 'patient') {
          allowed = hasApprovedPatientHospitalAccess(user, requestedHospitalId);
        } else {
          const operational = getAllUserMemberships(user).filter((m) => isMembershipOperational(m));
          allowed = operational.some(
            (m) =>
              m.hospitalId === requestedHospitalId &&
              (!requestedBranchId ||
                m.allBranchesAccess ||
                (m.role === 'hospital_admin' && !m.branchId) ||
                m.branchId === requestedBranchId)
          );
        }

        if (!allowed) {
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
            error: 'Forbidden: cannot subscribe to Realtime updates for an unauthorized hospital or branch.',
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

  // Update own non-privileged profile fields (role/active escalation strictly ignored & blocked)
  router.patch('/api/auth/profile', auth.authenticateFirebaseUser, validateBody(profileUpdateBody), async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { fullName, phone } = req.body as { fullName?: string; phone?: string };
    const cleanName = typeof fullName === 'string' ? fullName.trim().slice(0, 120) : undefined;
    const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 30) : undefined;

    if (!cleanName && !cleanPhone) {
      res.status(400).json({ error: 'Provide fullName or phone to update.' });
      return;
    }

    const sb = getSupabaseServerClient();
    if (!sb) {
      res.status(503).json({ error: 'PostgreSQL database is not configured; profile changes cannot be persisted.' });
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
  });

  // Audit logout event & clear server-side idle tracker
  router.post('/api/auth/logout-audit', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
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
  });

  return router;
}
