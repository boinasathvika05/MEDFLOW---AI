import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import {
  can,
  getAuthorizedHospitalIds,
  RouteSchemas,
  validateRequest,
} from '../services/authorizationPolicy';
import { revokeUserSessions } from '../services/sessionSecurityService';
import {
  createPrivateSignedUrl,
  revokePrivateDocument,
  uploadPrivateDocument,
  validateAndDecodeUpload,
} from '../services/storageService';
import { createRateLimiter } from '../utils/security';

const SECURITY_FEED_ACTIONS = [
  'AUTH_NEW_DEVICE_LOGIN',
  'AUTH_LOGIN_FAILURE_RECORDED',
  'AUTH_SESSIONS_REVOKED',
  'SUPER_ADMIN_ACTION',
  'CONTROL_CENTER_ACCESS',
  'SUPER_ADMIN_IP_DENIED',
  'SUPER_ADMIN_MFA_REQUIRED',
  'CONTROL_CENTER_MFA_REQUIRED',
  'SUPER_ADMIN_HARDWARE_KEY_REQUIRED',
  'SUPER_ADMIN_PROMOTION_BLOCKED',
  'UNAUTHORIZED_SUPER_ADMIN_ACCESS',
  'FORBIDDEN_SUPER_ADMIN_ONLY',
  'ASSIGN_HOSPITAL_ADMIN',
  'REVOKE_HOSPITAL_ADMIN',
  'AUDIT_CHAIN_VERIFIED',
];

export function createPlatformRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const onboardingAppLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 15,
    keyPrefix: 'platform-onboarding-app',
  });
  const platformUploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'platform-upload',
  });
  const platformSignedUrlLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    keyPrefix: 'platform-signed-url',
  });

  // Unauthenticated endpoint: cap attempts hard so it cannot be used for probing or log flooding
  const promoteLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    keyPrefix: 'platform-promote-attempt',
  });

  // Permanently block any attempt to create or promote another Platform Super Admin
  router.post(
    '/api/platform/super-admin/promote',
    promoteLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.superAdminPromoteAttemptBody }),
    async (req: Request, res: Response) => {
    await recordAuditLog({
      actorUid: req.authUser?.uid ?? null,
      actorRole: req.authUser?.platformRole ?? 'anonymous',
      action: 'SUPER_ADMIN_PROMOTION_BLOCKED',
      targetType: 'user_profiles',
      targetId: String(req.body?.email || 'unknown').slice(0, 200),
      outcome: 'DENIED',
      requestId: req.requestId,
    });
    res.status(403).json({
      error:
        'Security policy violation: Platform Super Admin is strictly limited to the single creator account. Promotion is permanently disabled.',
      code: 'FORBIDDEN_SUPER_ADMIN_PROMOTION',
    });
  });

  // Concurrency-safe Hospital UUID + MFH-YYYY-XXXXXX generator (Super Admin ONLY)
  router.post(
    '/api/platform/hospitals/generate-id',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.emptyBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({
          error: 'PostgreSQL database is not configured; cannot issue authoritative hospital IDs.',
        });
        return;
      }

      const { data, error } = await sb.rpc('generate_mediflow_hospital_id');
      if (error || typeof data !== 'string') {
        res.status(502).json({
          error: `Database sequence failed to generate MediFlow hospital ID: ${error?.message || 'unknown error'}`,
        });
        return;
      }
      const mediflowRegNumber = data;
      const hospitalUuid = crypto.randomUUID();
      const branchUuid = crypto.randomUUID();
      const branchCode = `BR-${mediflowRegNumber.slice(-4)}-01`;

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'GENERATE_HOSPITAL_ID',
        targetType: 'hospitals',
        targetId: hospitalUuid,
        hospitalId: hospitalUuid,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { mediflowRegNumber, branchCode },
      });

      res.json({
        hospitalUuid,
        mediflowRegNumber,
        branchUuid,
        branchCode,
        issuedBy: user.email,
        issuedAt: new Date().toISOString(),
      });
    }
  );

  // List hospitals (Super Admin sees all with pagination; other staff see authorized hospitals only)
  router.get(
    '/api/platform/hospitals',
    auth.authenticateFirebaseUser,
    auth.authorize('platform:list_hospitals'),
    validateRequest({ query: RouteSchemas.paginationQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({
          error: 'PostgreSQL database is not configured.',
          configured: false,
        });
        return;
      }

      let query = sb
        .from('hospitals')
        .select('*, hospital_branches(*)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (user.platformRole !== 'platform_super_admin') {
        const activeHospitalIds = getAuthorizedHospitalIds(user);
        if (activeHospitalIds.length === 0) {
          res.json({ items: [], total: 0, limit, offset });
          return;
        }
        query = query.in('id', activeHospitalIds);
      }

      const { data, count, error } = await query;
      if (error) {
        res.status(502).json({ error: 'Unable to load hospitals.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0, limit, offset });
    }
  );

  // Activate / Suspend / Deactivate hospital (Super Admin ONLY + recent re-auth)
  router.patch(
    '/api/platform/hospitals/:hospitalId/status',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    auth.requireRecentReauth(),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.hospitalStatusBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { action, reason } = req.body as {
        action: 'ACTIVATE' | 'SUSPEND' | 'DEACTIVATE';
        reason?: string;
      };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const updates =
        action === 'ACTIVATE'
          ? { onboarding_status: 'APPROVED', operational_active: true }
          : { onboarding_status: 'SUSPENDED', operational_active: false };

      const { data, error } = await sb
        .from('hospitals')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', hospitalId)
        .select()
        .single();

      if (error || !data) {
        res.status(404).json({ error: 'Hospital not found or update failed.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: `HOSPITAL_${action}`,
        targetType: 'hospitals',
        targetId: hospitalId,
        hospitalId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { reason: reason || '' },
      });

      res.json({ hospital: data });
    }
  );

  // Hospital Applications — list (Super Admin sees all; applicant sees own)
  router.get(
    '/api/platform/applications',
    auth.authenticateFirebaseUser,
    auth.authorize('platform:list_applications'),
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
        return;
      }

      let query = sb
        .from('hospital_applications')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false });
      if (user.platformRole !== 'platform_super_admin') {
        query = query.eq('applicant_uid', user.uid);
      }
      const { data, count, error } = await query;
      if (error) {
        res.status(502).json({ error: 'Failed to load hospital applications.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0 });
    }
  );

  // Submit or save a Hospital Onboarding Application in PostgreSQL (Authenticated Applicant or Super Admin)
  router.post(
    '/api/platform/applications',
    auth.authenticateFirebaseUser,
    onboardingAppLimiter,
    auth.authorize('platform:create_application'),
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.createApplicationBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const body = req.body as {
        legalName: string;
        displayName: string;
        hospitalType?: string;
        governmentRegNumber: string;
        registrationAuthority?: string;
        address?: string;
        state?: string;
        district?: string;
        pinCode?: string;
        officialEmail?: string;
        officialPhone?: string;
        applicantName?: string;
        applicantRole?: string;
        applicantPhone?: string;
        representativeName?: string;
        representativeDesignation?: string;
        representativeEmail?: string;
        representativePhone?: string;
        branchCount?: number;
        status?: 'DRAFT' | 'SUBMITTED' | 'RESUBMITTED';
      };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase PostgreSQL database is not configured.' });
        return;
      }

      const normalizedRegNum = body.governmentRegNumber.trim();
      const status = body.status === 'DRAFT' || body.status === 'RESUBMITTED' ? body.status : 'SUBMITTED';

      const { data: existingHospital } = await sb
        .from('hospitals')
        .select('id')
        .eq('government_reg_number', normalizedRegNum)
        .maybeSingle();
      if (existingHospital) {
        res.status(409).json({
          error: 'A hospital with this government registration number is already registered.',
          code: 'HOSPITAL_ALREADY_REGISTERED',
        });
        return;
      }

      if (status !== 'RESUBMITTED') {
        const { data: existingApps } = await sb
          .from('hospital_applications')
          .select('id, status')
          .eq('government_reg_number', normalizedRegNum);
        const blockingApp = (existingApps ?? []).find((a: { status?: string }) =>
          ['SUBMITTED', 'PENDING_REVIEW', 'RESUBMITTED', 'APPROVED'].includes(String(a.status || '').toUpperCase())
        );
        if (blockingApp) {
          res.status(409).json({
            error: 'An active or approved hospital onboarding application already exists for this registration number.',
            code: 'DUPLICATE_HOSPITAL_APPLICATION',
          });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const { data, error } = await sb
        .from('hospital_applications')
        .insert({
          applicant_uid: user.uid,
          legal_name: body.legalName.trim(),
          display_name: body.displayName.trim(),
          hospital_type: body.hospitalType?.trim() || 'Multi-Specialty Hospital',
          government_reg_number: body.governmentRegNumber.trim(),
          registration_authority: body.registrationAuthority?.trim() || 'State Health Authority',
          address: body.address?.trim() || '',
          state: body.state?.trim() || '',
          district: body.district?.trim() || '',
          pin_code: body.pinCode?.trim() || '',
          official_email: body.officialEmail?.trim() || user.email || '',
          official_phone: body.officialPhone?.trim() || '',
          representative_name: (
            body.representativeName ||
            body.applicantName ||
            user.fullName ||
            'Hospital Applicant'
          ).trim(),
          representative_designation: (
            body.representativeDesignation ||
            body.applicantRole ||
            'Hospital Director'
          ).trim(),
          representative_email: (body.representativeEmail || user.email || body.officialEmail || '').trim(),
          representative_phone: (
            body.representativePhone ||
            body.applicantPhone ||
            body.officialPhone ||
            ''
          ).trim(),
          branch_count: Math.max(1, Math.floor(Number(body.branchCount) || 1)),
          status,
          submitted_at: status === 'DRAFT' ? null : nowIso,
        })
        .select()
        .single();

      if (error || !data) {
        res.status(400).json({ error: error?.message || 'Failed to save hospital application.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'HOSPITAL_APPLICATION_SUBMITTED',
        targetType: 'hospital_applications',
        targetId: data.id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.status(201).json({ application: data });
    }
  );

  // Approve / Reject / Request Additional Documents on Hospital Application (Super Admin ONLY)
  router.post(
    '/api/platform/applications/:applicationId/decision',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({
      params: RouteSchemas.applicationParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.applicationDecisionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { applicationId } = req.params;
      const { decision, notes } = req.body as {
        decision: 'APPROVED' | 'REJECTED' | 'ADDITIONAL_DOCUMENTS_REQUIRED' | 'PENDING_REVIEW';
        notes?: string;
      };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const { data: appRow, error: fetchErr } = await sb
        .from('hospital_applications')
        .select('*')
        .eq('id', applicationId)
        .maybeSingle();
      if (fetchErr || !appRow) {
        res.status(404).json({ error: 'Hospital application not found.' });
        return;
      }
      if (appRow.status === 'APPROVED') {
        res.status(409).json({
          error: 'This hospital application has already been approved and provisioned.',
          code: 'APPLICATION_ALREADY_APPROVED',
        });
        return;
      }
      if (appRow.status === 'REJECTED' && decision === 'APPROVED') {
        res.status(409).json({
          error: 'A rejected hospital application must be resubmitted before it can be approved.',
          code: 'INVALID_APPLICATION_TRANSITION',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      let createdHospital: Record<string, unknown> | null = null;

      if (decision === 'APPROVED') {
        const { data: regNum, error: seqErr } = await sb.rpc('generate_mediflow_hospital_id');
        if (seqErr || typeof regNum !== 'string') {
          res.status(502).json({ error: 'Failed to generate Waitless Turn Hospital Registration ID.' });
          return;
        }
        const { data: hosp, error: hospErr } = await sb
          .from('hospitals')
          .insert({
            mediflow_reg_number: regNum,
            legal_name: appRow.legal_name,
            display_name: appRow.display_name,
            hospital_type: appRow.hospital_type,
            government_reg_number: appRow.government_reg_number,
            registration_authority: appRow.registration_authority,
            address: appRow.address,
            state: appRow.state,
            district: appRow.district,
            pin_code: appRow.pin_code,
            official_email: appRow.official_email,
            official_phone: appRow.official_phone,
            onboarding_status: 'APPROVED',
            operational_active: true,
            approved_by_uid: user.uid,
            approved_at: nowIso,
          })
          .select()
          .single();

        if (hospErr || !hosp) {
          res.status(502).json({ error: 'Failed to provision approved hospital record.' });
          return;
        }
        createdHospital = hosp;

        await sb.from('hospital_branches').insert({
          hospital_id: hosp.id,
          branch_code: `BR-${regNum.slice(-4)}-01`,
          name: `${appRow.display_name} — Main Campus`,
          address: appRow.address,
          city: appRow.district,
          phone: appRow.official_phone,
          active: true,
        });
      }

      const { data: updatedApp } = await sb
        .from('hospital_applications')
        .update({
          status: decision,
          hospital_id: (createdHospital?.id as string | undefined) ?? appRow.hospital_id,
          reviewer_notes: notes ?? appRow.reviewer_notes,
          rejection_reason: decision === 'REJECTED' ? notes || 'Application rejected.' : appRow.rejection_reason,
          additional_docs_requested_note:
            decision === 'ADDITIONAL_DOCUMENTS_REQUIRED'
              ? notes || 'Additional documents required.'
              : null,
          reviewed_at: nowIso,
          reviewed_by_uid: user.uid,
          updated_at: nowIso,
        })
        .eq('id', applicationId)
        .select()
        .single();

      await sb.from('hospital_approval_history').insert({
        application_id: applicationId,
        hospital_id: (createdHospital?.id as string | undefined) ?? appRow.hospital_id,
        from_status: appRow.status,
        to_status: decision,
        actor_uid: user.uid,
        actor_role: 'platform_super_admin',
        notes: notes || null,
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: `APPLICATION_${decision}`,
        targetType: 'hospital_applications',
        targetId: applicationId,
        hospitalId: (createdHospital?.id as string | undefined) ?? appRow.hospital_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ application: updatedApp, hospital: createdHospital });
    }
  );

  // Assign / Revoke Hospital Admin membership (Super Admin ONLY + recent re-auth)
  router.post(
    '/api/platform/admins/assign',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    auth.requireRecentReauth(),
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.assignAdminBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, targetUid, branchId } = req.body as {
        hospitalId: string;
        targetUid: string;
        branchId?: string;
      };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const { data: hospRow } = await sb
        .from('hospitals')
        .select('id')
        .eq('id', hospitalId)
        .maybeSingle();
      if (!hospRow) {
        res.status(404).json({ error: 'Hospital not found.' });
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
          res.status(404).json({ error: 'Branch not found in this hospital.' });
          return;
        }
      }

      const { data, error } = await sb
        .from('hospital_memberships')
        .upsert(
          {
            user_uid: targetUid.trim(),
            hospital_id: hospitalId,
            branch_id: branchId || null,
            role: 'hospital_admin',
            active: true,
            membership_status: 'APPROVED',
            all_branches_access: !branchId,
            assigned_by_uid: user.uid,
            revoked_at: null,
          },
          { onConflict: 'user_uid,hospital_id,role' }
        )
        .select()
        .single();

      if (error) {
        res.status(502).json({ error: 'Failed to assign Hospital Administrator.' });
        return;
      }

      // Force re-login for newly assigned Hospital Admin
      await revokeUserSessions({
        targetUid: targetUid.trim(),
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: 'ASSIGN_HOSPITAL_ADMIN',
        hospitalId,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'ASSIGN_HOSPITAL_ADMIN',
        targetType: 'hospital_memberships',
        targetId: data.id,
        hospitalId,
        branchId: branchId || null,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.status(201).json({ membership: data });
    }
  );

  router.post(
    '/api/platform/admins/:membershipId/revoke',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    auth.requireRecentReauth(),
    validateRequest({ params: RouteSchemas.membershipIdParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { membershipId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const { data, error } = await sb
        .from('hospital_memberships')
        .update({ active: false, membership_status: 'REVOKED', revoked_at: new Date().toISOString() })
        .eq('id', membershipId)
        .select()
        .single();

      if (error || !data) {
        res.status(404).json({ error: 'Membership not found.' });
        return;
      }

      await revokeUserSessions({
        targetUid: data.user_uid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: 'REVOKE_HOSPITAL_ADMIN',
        hospitalId: data.hospital_id,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'REVOKE_HOSPITAL_ADMIN',
        targetType: 'hospital_memberships',
        targetId: membershipId,
        hospitalId: data.hospital_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ membership: data });
    }
  );

  // Private Hospital Verification Document Upload (Authenticated applicant or Super Admin; magic-byte validated)
  router.post(
    '/api/platform/documents/upload',
    auth.authenticateFirebaseUser,
    platformUploadLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: RouteSchemas.uploadPlatformDocBody }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { applicationId, fileName, mimeType, base64Data, documentType } = req.body as {
        applicationId: string;
        fileName: string;
        mimeType: string;
        base64Data: string;
        documentType?: string;
      };

      const precheck = validateAndDecodeUpload({
        bucket: 'hospital-verification-docs',
        fileName,
        mimeType,
        base64Data,
      });
      if (!precheck.ok) {
        res.status(400).json({ error: precheck.error });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      if (user.platformRole !== 'platform_super_admin') {
        const { data: appRow } = await sb
          .from('hospital_applications')
          .select('id, applicant_uid')
          .eq('id', applicationId)
          .maybeSingle();

        const policyDecision = can(user, 'platform:upload_application_doc', {
          applicantUid: appRow?.applicant_uid ?? null,
          ipAddress: req.ip,
        });
        if (!policyDecision.allowed) {
          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'UNAUTHORIZED_HOSPITAL_DOC_UPLOAD',
            targetType: 'hospital_applications',
            targetId: applicationId,
            outcome: 'DENIED',
            requestId: req.requestId,
          });
          res.status(policyDecision.status).json({
            error: policyDecision.reason,
            code: policyDecision.code,
          });
          return;
        }
      }

      const uploaded = await uploadPrivateDocument({
        bucket: 'hospital-verification-docs',
        scopeSegment: applicationId,
        fileName,
        mimeType,
        base64Data,
      });

      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }

      const { error: dbErr } = await sb.from('hospital_documents').insert({
        id: uploaded.data.docId,
        application_id: applicationId,
        document_type: documentType || 'HOSPITAL_REGISTRATION_CERTIFICATE',
        file_name: uploaded.data.fileName,
        mime_type: uploaded.data.mimeType,
        file_size_bytes: uploaded.data.fileSizeBytes,
        storage_bucket: uploaded.data.bucket,
        storage_path: uploaded.data.storagePath,
        uploaded_by_uid: user.uid,
      });
      if (dbErr) {
        await revokePrivateDocument({
          bucket: 'hospital-verification-docs',
          storagePath: uploaded.data.storagePath,
        });
        res.status(502).json({ error: `Failed to persist verification document metadata: ${dbErr.message}` });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'UPLOAD_HOSPITAL_VERIFICATION_DOC',
        targetType: 'hospital_documents',
        targetId: uploaded.data.docId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { applicationId, mimeType: uploaded.data.mimeType, bytes: uploaded.data.fileSizeBytes },
      });

      res.status(201).json({
        docId: uploaded.data.docId,
        storageKey: `${uploaded.data.bucket}/${uploaded.data.storagePath}`,
        fileSizeBytes: uploaded.data.fileSizeBytes,
        storageBackend: uploaded.data.storageBackend,
      });
    }
  );

  // Short-lived signed URL for private hospital verification document (Super Admin ONLY)
  router.post(
    '/api/platform/documents/:docId/signed-url',
    auth.authenticateFirebaseUser,
    platformSignedUrlLimiter,
    auth.requirePlatformSuperAdmin,
    validateRequest({ params: RouteSchemas.docIdParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { docId } = req.params;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data } = await sb
        .from('hospital_documents')
        .select('application_id, storage_path')
        .eq('id', docId)
        .maybeSingle();

      if (!data?.storage_path) {
        res.status(404).json({ error: 'Hospital verification document not found.' });
        return;
      }

      const signed = await createPrivateSignedUrl({
        bucket: 'hospital-verification-docs',
        storagePath: data?.storage_path,
        expectedPrefix: data?.application_id ? `${data.application_id}/` : undefined,
        docId,
        audienceUid: user.uid,
        ttlSeconds: 180,
      });

      if (!signed.ok) {
        res.status(signed.status).json({ error: signed.error });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'ISSUE_HOSPITAL_DOC_SIGNED_URL',
        targetType: 'hospital_documents',
        targetId: docId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ signedUrl: signed.signedUrl, expiresAt: signed.expiresAt });
    }
  );

  // Revoke private hospital verification document (Super Admin ONLY)
  router.delete(
    '/api/platform/documents/:docId',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({ params: RouteSchemas.docIdParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { docId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data } = await sb
        .from('hospital_documents')
        .select('storage_path')
        .eq('id', docId)
        .maybeSingle();

      if (!data?.storage_path) {
        res.status(404).json({ error: 'Hospital verification document not found.' });
        return;
      }

      await sb.from('hospital_documents').delete().eq('id', docId);
      const revoked = await revokePrivateDocument({
        bucket: 'hospital-verification-docs',
        storagePath: data.storage_path,
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'REVOKE_HOSPITAL_DOC',
        targetType: 'hospital_documents',
        targetId: docId,
        outcome: revoked ? 'SUCCESS' : 'FAILURE',
        requestId: req.requestId,
      });
      res.status(revoked ? 200 : 502).json({ ok: revoked });
    }
  );

  // Permanent Hospital Logo Upload (Hospital Admin or Super Admin -> private `hospital-assets` bucket)
  router.post(
    '/api/hospitals/:hospitalId/logo',
    auth.authenticateFirebaseUser,
    platformUploadLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.uploadBinaryAssetBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { fileName, mimeType, base64Data } = req.body as {
        fileName: string;
        mimeType: string;
        base64Data: string;
      };
      const uploaded = await uploadPrivateDocument({
        bucket: 'hospital-assets',
        scopeSegment: hospitalId,
        subSegment: 'logo',
        fileName,
        mimeType,
        base64Data,
      });
      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }
      const signed = await createPrivateSignedUrl({
        bucket: 'hospital-assets',
        storagePath: uploaded.data.storagePath,
        docId: uploaded.data.docId,
        audienceUid: user.uid,
        ttlSeconds: 300,
      });
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'HOSPITAL_LOGO_UPLOADED',
        targetType: 'hospitals',
        targetId: hospitalId,
        hospitalId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { storagePath: uploaded.data.storagePath },
      });
      res.status(201).json({
        storagePath: uploaded.data.storagePath,
        bucket: uploaded.data.bucket,
        signedUrl: signed.ok ? signed.signedUrl : null,
      });
    }
  );

  // Permanent Patient Profile Image Upload (Owning Patient ONLY -> private `patient-avatars` bucket)
  router.post(
    '/api/patients/:patientId/avatar',
    auth.authenticateFirebaseUser,
    platformUploadLimiter,
    auth.requirePatientOwnership('patientId'),
    validateRequest({
      params: RouteSchemas.patientParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.uploadBinaryAssetBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { patientId } = req.params;
      const { fileName, mimeType, base64Data } = req.body as {
        fileName: string;
        mimeType: string;
        base64Data: string;
      };
      const uploaded = await uploadPrivateDocument({
        bucket: 'patient-avatars',
        scopeSegment: patientId,
        fileName,
        mimeType,
        base64Data,
      });
      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }
      const signed = await createPrivateSignedUrl({
        bucket: 'patient-avatars',
        storagePath: uploaded.data.storagePath,
        docId: uploaded.data.docId,
        audienceUid: user.uid,
        ttlSeconds: 300,
      });
      res.status(201).json({
        storagePath: uploaded.data.storagePath,
        bucket: uploaded.data.bucket,
        signedUrl: signed.ok ? signed.signedUrl : null,
      });
    }
  );

  // Paginated platform audit logs (Super Admin ONLY — strictly from PostgreSQL, zero in-memory fallback)
  router.get(
    '/api/platform/audit-logs',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({ query: RouteSchemas.paginationQuery }),
    async (req: Request, res: Response) => {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data, count, error } = await sb
        .from('audit_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) {
        res.status(502).json({ error: 'Failed to load audit logs from PostgreSQL.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0, limit, offset });
    }
  );

  // Tamper check for the audit log hash chain (Super Admin ONLY). Uses the SECURITY INVOKER verifier from migration 009.
  router.get(
    '/api/platform/audit-logs/verify',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data, error } = await sb.rpc('verify_audit_log_chain', { max_rows: 5000 });
      if (error || !Array.isArray(data) || data.length === 0) {
        res.status(502).json({ error: 'Audit chain verification is unavailable. Is migration 009 applied?' });
        return;
      }
      const row = data[0] as { chain_valid: boolean; checked_rows: number; broken_id: string | null };
      await recordAuditLog({
        actorUid: req.authUser?.uid ?? null,
        actorRole: req.authUser?.platformRole ?? 'platform_super_admin',
        action: 'AUDIT_CHAIN_VERIFIED',
        targetType: 'audit_logs',
        targetId: 'hash-chain',
        outcome: row.chain_valid ? 'SUCCESS' : 'DENIED',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: { checkedRows: row.checked_rows, brokenId: row.broken_id },
      });
      res.json({ ok: row.chain_valid, checkedRows: row.checked_rows, brokenId: row.broken_id });
    }
  );

  // Owner-facing security feed: recent sign-ins, blocked attempts, privileged changes (Super Admin ONLY)
  router.get(
    '/api/platform/security-activity',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (_req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data, error } = await sb
        .from('audit_logs')
        .select('*')
        .in('action', SECURITY_FEED_ACTIONS)
        .order('created_at', { ascending: false })
        .limit(60);
      if (error) {
        res.status(502).json({ error: 'Unable to load security activity.' });
        return;
      }
      const events = (data ?? []).map((r: Record<string, unknown>) => ({
        id: String(r.id),
        action: String(r.action),
        outcome: (r.outcome as string | null) ?? 'SUCCESS',
        actorEmail: (r.actor_email as string | null) ?? null,
        actorRole: (r.actor_role as string | null) ?? null,
        createdAt: String(r.created_at),
        ipHash: (r.ip_hash as string | null) ?? null,
        userAgent: (r.user_agent as string | null) ?? null,
      }));
      res.json({ events });
    }
  );

  return router;
}
