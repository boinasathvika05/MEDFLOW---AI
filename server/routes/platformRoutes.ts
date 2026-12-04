import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { ENV, getSupabaseServerClient } from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { getInMemoryAuditSnapshot, recordAuditLog } from '../services/auditService';
import {
  createPrivateSignedUrl,
  getEphemeralDocument,
  revokePrivateDocument,
  uploadPrivateDocument,
  verifyShortLivedStreamToken,
} from '../services/storageService';
import { isValidUuid } from '../utils/security';

let fallbackMediflowSeq = 105;
const issuedFallbackNumbers = new Set<string>(['MFH-2026-000101', 'MFH-2026-000102']);

export function createPlatformRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  // Permanently block any attempt to create or promote another Platform Super Admin
  router.post('/api/platform/super-admin/promote', async (req: Request, res: Response) => {
    await recordAuditLog({
      actorUid: req.authUser?.uid ?? null,
      actorRole: req.authUser?.platformRole ?? 'anonymous',
      action: 'SUPER_ADMIN_PROMOTION_BLOCKED',
      targetType: 'user_profiles',
      targetId: String(req.body?.email || 'unknown'),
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
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      let mediflowRegNumber = '';

      const sb = getSupabaseServerClient();
      if (sb) {
        const { data, error } = await sb.rpc('generate_mediflow_hospital_id');
        if (error || typeof data !== 'string') {
          res.status(502).json({ error: 'Database sequence failed to generate MediFlow hospital ID.' });
          return;
        }
        mediflowRegNumber = data;
      } else if (ENV.IS_PRODUCTION) {
        res.status(503).json({
          error: 'Database is not configured; cannot issue authoritative production hospital IDs.',
        });
        return;
      } else {
        const year = new Date().getUTCFullYear();
        do {
          fallbackMediflowSeq += 1;
          mediflowRegNumber = `MFH-${year}-${String(fallbackMediflowSeq).padStart(6, '0')}`;
        } while (issuedFallbackNumbers.has(mediflowRegNumber));
        issuedFallbackNumbers.add(mediflowRegNumber);
      }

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
        nextSequence: fallbackMediflowSeq,
        issuedBy: user.email,
        issuedAt: new Date().toISOString(),
      });
    }
  );

  // List hospitals (Super Admin sees all with pagination; Hospital Admin sees assigned hospital only)
  router.get(
    '/api/platform/hospitals',
    auth.authenticateFirebaseUser,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(ENV.IS_PRODUCTION ? 503 : 200).json({
          items: [],
          total: 0,
          configured: false,
          message: 'Supabase server credentials not configured.',
        });
        return;
      }

      let query = sb
        .from('hospitals')
        .select('*, hospital_branches(*)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (user.platformRole !== 'platform_super_admin') {
        const activeHospitalIds = user.memberships
          .filter((m) => m.active && m.hospitalOperationalActive)
          .map((m) => m.hospitalId);
        if (activeHospitalIds.length === 0) {
          res.json({ items: [], total: 0 });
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

  // Activate / Suspend / Deactivate hospital (Super Admin ONLY)
  router.patch(
    '/api/platform/hospitals/:hospitalId/status',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { action, reason } = req.body as {
        action?: 'ACTIVATE' | 'SUSPEND' | 'DEACTIVATE';
        reason?: string;
      };

      if (!isValidUuid(hospitalId) || !action || !['ACTIVATE', 'SUSPEND', 'DEACTIVATE'].includes(action)) {
        res.status(400).json({ error: 'Valid hospitalId UUID and action (ACTIVATE|SUSPEND|DEACTIVATE) required.' });
        return;
      }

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
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.json({ items: [], total: 0, configured: false });
        return;
      }

      let query = sb.from('hospital_applications').select('*', { count: 'exact' }).order('created_at', { ascending: false });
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

  // Approve / Reject / Request Additional Documents on Hospital Application (Super Admin ONLY)
  router.post(
    '/api/platform/applications/:applicationId/decision',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { applicationId } = req.params;
      const { decision, notes } = req.body as {
        decision?: 'APPROVED' | 'REJECTED' | 'ADDITIONAL_DOCUMENTS_REQUIRED' | 'PENDING_REVIEW';
        notes?: string;
      };

      if (
        !isValidUuid(applicationId) ||
        !decision ||
        !['APPROVED', 'REJECTED', 'ADDITIONAL_DOCUMENTS_REQUIRED', 'PENDING_REVIEW'].includes(decision)
      ) {
        res.status(400).json({ error: 'Valid applicationId UUID and decision are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const { data: appRow, error: fetchErr } = await sb
        .from('hospital_applications')
        .select('*')
        .eq('id', applicationId)
        .single();
      if (fetchErr || !appRow) {
        res.status(404).json({ error: 'Hospital application not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      let createdHospital: Record<string, unknown> | null = null;

      if (decision === 'APPROVED') {
        const { data: regNum, error: seqErr } = await sb.rpc('generate_mediflow_hospital_id');
        if (seqErr || typeof regNum !== 'string') {
          res.status(502).json({ error: 'Failed to generate MediFlow Hospital Registration ID.' });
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
            decision === 'ADDITIONAL_DOCUMENTS_REQUIRED' ? notes || 'Additional documents required.' : null,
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

  // Assign / Revoke Hospital Admin membership (Super Admin ONLY — cannot assign platform_super_admin)
  router.post(
    '/api/platform/admins/assign',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, targetUid, branchId } = req.body as {
        hospitalId?: string;
        targetUid?: string;
        branchId?: string;
      };
      if (!isValidUuid(hospitalId) || !targetUid?.trim()) {
        res.status(400).json({ error: 'Valid hospitalId UUID and targetUid are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const { data, error } = await sb
        .from('hospital_memberships')
        .upsert(
          {
            user_uid: targetUid.trim(),
            hospital_id: hospitalId,
            branch_id: branchId && isValidUuid(branchId) ? branchId : null,
            role: 'hospital_admin',
            active: true,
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

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'ASSIGN_HOSPITAL_ADMIN',
        targetType: 'hospital_memberships',
        targetId: data.id,
        hospitalId,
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
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { membershipId } = req.params;
      if (!isValidUuid(membershipId)) {
        res.status(400).json({ error: 'Valid membershipId UUID is required.' });
        return;
      }
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase server database not configured.' });
        return;
      }

      const { data, error } = await sb
        .from('hospital_memberships')
        .update({ active: false, revoked_at: new Date().toISOString() })
        .eq('id', membershipId)
        .select()
        .single();

      if (error || !data) {
        res.status(404).json({ error: 'Membership not found.' });
        return;
      }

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
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { applicationId, fileName, mimeType, base64Data, documentType } = req.body as {
        applicationId?: string;
        fileName?: string;
        mimeType?: string;
        base64Data?: string;
        documentType?: string;
      };

      if (!applicationId || !fileName || !mimeType || !base64Data) {
        res.status(400).json({ error: 'applicationId, fileName, mimeType, and base64Data are required.' });
        return;
      }

      const uploaded = await uploadPrivateDocument({
        bucket: 'hospital-verification-docs',
        scopeSegment: applicationId,
        fileName,
        mimeType,
        base64Data,
        ownerUid: user.uid,
      });

      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }

      const sb = getSupabaseServerClient();
      if (sb && isValidUuid(applicationId)) {
        await sb.from('hospital_documents').insert({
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
    auth.requirePlatformSuperAdmin,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { docId } = req.params;

      let storagePath: string | undefined;
      const sb = getSupabaseServerClient();
      if (sb && isValidUuid(docId)) {
        const { data } = await sb
          .from('hospital_documents')
          .select('storage_path')
          .eq('id', docId)
          .maybeSingle();
        storagePath = data?.storage_path;
      }

      const signed = await createPrivateSignedUrl({
        bucket: 'hospital-verification-docs',
        storagePath,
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
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { docId } = req.params;
      const revoked = await revokePrivateDocument({
        bucket: 'hospital-verification-docs',
        docId,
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
      res.status(revoked ? 200 : 404).json({ ok: revoked });
    }
  );

  // Stream private document ONLY via valid, unexpired HMAC-signed token (dev/test fallback)
  router.get('/api/platform/documents/stream/:token', async (req: Request, res: Response) => {
    const verification = verifyShortLivedStreamToken(req.params.token || '');
    if (!verification.valid || !verification.payload) {
      res.status(403).json({ error: verification.reason || 'Unauthorized document stream request.' });
      return;
    }

    const record = getEphemeralDocument(verification.payload.docId);
    if (!record || record.revoked || record.bucket !== verification.payload.bucket) {
      res.status(404).json({ error: 'Private document unavailable or revoked.' });
      return;
    }

    res.setHeader('Content-Type', record.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${record.fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(record.bytes);
  });

  // Paginated platform audit logs (Super Admin ONLY)
  router.get(
    '/api/platform/audit-logs',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    async (req: Request, res: Response) => {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const sb = getSupabaseServerClient();
      if (!sb) {
        const items = getInMemoryAuditSnapshot(limit);
        res.json({ items, total: items.length, source: 'server-buffer' });
        return;
      }

      const { data, count, error } = await sb
        .from('audit_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) {
        res.status(502).json({ error: 'Failed to load audit logs.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0, limit, offset });
    }
  );

  return router;
}
