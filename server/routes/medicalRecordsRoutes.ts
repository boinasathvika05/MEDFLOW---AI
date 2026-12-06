import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { can, RouteSchemas, validateRequest } from '../services/authorizationPolicy';
import {
  createPrivateSignedUrl,
  revokePrivateDocument,
  uploadPrivateDocument,
} from '../services/storageService';
import { createRateLimiter, hashOneTimeCode, verifyOneTimeCodeHash } from '../utils/security';
import { encryptSensitiveField, isFieldEncryptionConfigured } from '../utils/fieldEncryption';

export function createMedicalRecordsRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const verifyCodeLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    keyPrefix: 'med-doc-verify',
  });
  const medUploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'med-doc-upload',
  });
  const medSignedUrlLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    keyPrefix: 'med-doc-signed-url',
  });

  // Upload private medical record (Patient own, Doctor, or Hospital Admin ONLY — Pharmacists & Receptionists BLOCKED)
  router.post(
    '/api/medical-records/upload',
    auth.authenticateFirebaseUser,
    medUploadLimiter,
    auth.authorize('medical_record:upload', (req) => ({
      hospitalId: typeof req.body?.hospitalId === 'string' ? req.body.hospitalId : undefined,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId : undefined,
      patientId: typeof req.body?.patientId === 'string' ? req.body.patientId : undefined,
    })),
    validateRequest({
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.uploadMedicalRecordBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, patientId, category, title, summary, fileName, mimeType, base64Data } =
        req.body as {
          hospitalId: string;
          branchId: string;
          patientId: string;
          category?: string;
          title: string;
          summary?: string;
          fileName: string;
          mimeType: string;
          base64Data: string;
        };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured for medical record persistence.' });
        return;
      }

      const { data: branchRow } = await sb
        .from('hospital_branches')
        .select('id')
        .eq('id', branchId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!branchRow) {
        res.status(404).json({ error: 'Hospital branch not found.' });
        return;
      }

      if (user.platformRole !== 'patient') {
        const { data: regRow } = await sb
          .from('patient_hospital_registrations')
          .select('id, registration_status, active')
          .eq('hospital_id', hospitalId)
          .eq('patient_id', patientId)
          .maybeSingle();
        if (!regRow || regRow.registration_status !== 'APPROVED' || regRow.active === false) {
          res.status(404).json({ error: 'Target patient is not registered and approved at this hospital.' });
          return;
        }
      }

      const uploaded = await uploadPrivateDocument({
        bucket: 'private-medical-records',
        scopeSegment: hospitalId,
        subSegment: patientId,
        fileName,
        mimeType,
        base64Data,
      });

      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }

      const { error: dbErr } = await sb.from('patient_medical_documents').insert({
        id: uploaded.data.docId,
        hospital_id: hospitalId,
        branch_id: branchId,
        patient_id: patientId,
        doctor_id: user.doctorId ?? null,
        category: category || 'Other',
        title: title.trim(),
        summary: summary?.trim() || null,
        file_name: uploaded.data.fileName,
        mime_type: uploaded.data.mimeType,
        file_size_bytes: uploaded.data.fileSizeBytes,
        storage_bucket: 'private-medical-records',
        storage_path: uploaded.data.storagePath,
        is_private: true,
        uploaded_by_uid: user.uid,
        uploaded_by_role: user.platformRole,
      });
      if (dbErr) {
        await revokePrivateDocument({
          bucket: 'private-medical-records',
          storagePath: uploaded.data.storagePath,
        });
        res.status(502).json({ error: `Failed to persist medical document metadata: ${dbErr.message}` });
        return;
      }

      if (isFieldEncryptionConfigured() && summary?.trim()) {
        try {
          const encryptedSummary = encryptSensitiveField(
            summary.trim(),
            `patient_medical_documents:${uploaded.data.docId}:summary`
          );
          await sb
            .from('patient_medical_documents')
            .update({ summary_encrypted: encryptedSummary, encryption_key_version: 'v1' })
            .eq('id', uploaded.data.docId);
        } catch {
          // Non-fatal if Migration 009 columns have not been applied yet
        }
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'MEDICAL_RECORD_UPLOADED',
        targetType: 'patient_medical_documents',
        targetId: uploaded.data.docId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.status(201).json({
        documentId: uploaded.data.docId,
        storagePath: uploaded.data.storagePath,
        isPrivate: true,
        storageBackend: uploaded.data.storageBackend,
      });
    }
  );

  // Patient approves doctor access request -> requires recent re-auth, generates one-time code, stores salted SHA-256 hash ONLY
  router.post(
    '/api/medical-records/requests/:requestId/approve',
    auth.authenticateFirebaseUser,
    auth.authorize('medical_record:approve_request'),
    auth.requireRecentReauth(),
    validateRequest({
      params: RouteSchemas.requestParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.approveMedicalDocBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { requestId } = req.params;
      const { approvedCategories } = req.body as { approvedCategories: string[] };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      const { data: reqRow } = await sb
        .from('document_access_requests')
        .select('*')
        .eq('id', requestId)
        .maybeSingle();

      const decision = can(user, 'medical_record:approve_request', {
        recordScoped: true,
        resourcePatientId: reqRow?.patient_id ?? '__missing__',
        ipAddress: req.ip,
      });
      if (!decision.allowed || !reqRow) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      // Only a request still awaiting the patient's decision may be approved
      if (reqRow.status !== 'PENDING_PATIENT_APPROVAL') {
        res.status(409).json({ error: 'This access request is no longer awaiting approval.' });
        return;
      }

      const requestedCats = Array.isArray(reqRow.requested_categories)
        ? (reqRow.requested_categories as string[])
        : [];
      if (
        requestedCats.length > 0 &&
        approvedCategories.some((cat) => !requestedCats.includes(cat))
      ) {
        res.status(400).json({
          error: 'Approved categories must be a subset of the categories requested by the doctor.',
          code: 'CATEGORY_OUT_OF_REQUEST_SCOPE',
        });
        return;
      }

      // Never leave an older ACTIVE code alive for the same request.
      await sb
        .from('document_auth_codes')
        .update({ status: 'REVOKED', revoked_at: new Date().toISOString() })
        .eq('request_id', requestId)
        .eq('status', 'ACTIVE');

      const rawCode = `MF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const { hash, salt } = hashOneTimeCode(rawCode);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      const { data: approval } = await sb
        .from('document_access_approvals')
        .insert({
          request_id: requestId,
          hospital_id: reqRow.hospital_id,
          branch_id: reqRow.branch_id,
          patient_id: reqRow.patient_id,
          doctor_id: reqRow.doctor_id,
          approved_categories: approvedCategories,
          status: 'APPROVED',
        })
        .select()
        .single();

      await sb.from('document_auth_codes').insert({
        request_id: requestId,
        approval_id: approval.id,
        hospital_id: reqRow.hospital_id,
        branch_id: reqRow.branch_id,
        patient_id: reqRow.patient_id,
        doctor_id: reqRow.doctor_id,
        code_hash: hash,
        code_salt: salt,
        code_hint: `${rawCode.slice(0, 5)}***`,
        status: 'ACTIVE',
        expires_at: expiresAt,
      });

      await sb
        .from('document_access_requests')
        .update({
          status: 'CODE_GENERATED',
          approved_categories: approvedCategories,
          patient_responded_at: new Date().toISOString(),
        })
        .eq('id', requestId);

      // NEVER log rawCode!
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'MEDICAL_RECORD_ACCESS_APPROVED',
        targetType: 'document_access_requests',
        targetId: requestId,
        hospitalId: reqRow.hospital_id,
        branchId: reqRow.branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ oneTimeAuthorizationCode: rawCode, expiresAt, approvedCategories });
    }
  );

  // Doctor verifies patient one-time authorization code (rate-limited, attempt-limited, constant-time hash check)
  router.post(
    '/api/medical-records/requests/:requestId/verify-code',
    auth.authenticateFirebaseUser,
    auth.authorize('medical_record:verify_code'),
    verifyCodeLimiter,
    validateRequest({
      params: RouteSchemas.requestParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.verifyMedicalDocCodeBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { requestId } = req.params;
      const { rawCode } = req.body as { rawCode: string };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      const { data: reqRow } = await sb
        .from('document_access_requests')
        .select('id, hospital_id, branch_id, doctor_id')
        .eq('id', requestId)
        .maybeSingle();

      const reqDecision = can(user, 'medical_record:verify_code', {
        recordScoped: true,
        resourceDoctorId: reqRow?.doctor_id ?? '__missing__',
        resourceHospitalId: reqRow?.hospital_id ?? undefined,
        resourceBranchId: reqRow?.branch_id ?? undefined,
        ipAddress: req.ip,
      });
      if (!reqDecision.allowed || !reqRow) {
        res.status(reqDecision.status).json({ error: reqDecision.reason, code: reqDecision.code });
        return;
      }

      const { data: codeRow } = await sb
        .from('document_auth_codes')
        .select('*')
        .eq('request_id', requestId)
        .eq('doctor_id', user.doctorId!)
        .eq('hospital_id', reqRow.hospital_id)
        .eq('branch_id', reqRow.branch_id)
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!codeRow) {
        res.status(404).json({ error: 'No active authorization code exists for this request.' });
        return;
      }

      if (new Date(codeRow.expires_at).getTime() <= Date.now()) {
        await sb.from('document_auth_codes').update({ status: 'EXPIRED' }).eq('id', codeRow.id);
        res.status(403).json({ error: 'Authorization code has expired.' });
        return;
      }

      if ((codeRow.attempt_count ?? 0) >= (codeRow.max_attempts ?? 5)) {
        await sb
          .from('document_auth_codes')
          .update({ status: 'REVOKED', revoked_at: new Date().toISOString() })
          .eq('id', codeRow.id);
        res.status(429).json({ error: 'Maximum verification attempts exceeded; code revoked.' });
        return;
      }

      // Atomically CLAIM one attempt before checking the code (compare-and-set on attempt_count).
      const { data: claimed } = await sb
        .from('document_auth_codes')
        .update({ attempt_count: (codeRow.attempt_count ?? 0) + 1 })
        .eq('id', codeRow.id)
        .eq('status', 'ACTIVE')
        .eq('attempt_count', codeRow.attempt_count ?? 0)
        .select('id')
        .maybeSingle();
      if (!claimed) {
        res.status(409).json({ error: 'Concurrent verification detected. Please retry once.' });
        return;
      }

      const matched = verifyOneTimeCodeHash(rawCode, codeRow.code_hash, codeRow.code_salt);
      if (!matched) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'MEDICAL_RECORD_CODE_VERIFY_FAILED',
          targetType: 'document_access_requests',
          targetId: requestId,
          hospitalId: codeRow.hospital_id,
          branchId: codeRow.branch_id,
          outcome: 'DENIED',
          requestId: req.requestId,
        });
        res.status(403).json({ error: 'Invalid authorization code.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const sessionExpiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      // Atomically CONSUME the code: only one concurrent request can flip ACTIVE -> USED.
      const { data: consumed } = await sb
        .from('document_auth_codes')
        .update({ status: 'USED', used_at: nowIso })
        .eq('id', codeRow.id)
        .eq('status', 'ACTIVE')
        .select('id')
        .maybeSingle();
      if (!consumed) {
        res.status(409).json({ error: 'Authorization code was already used.' });
        return;
      }

      const { data: approvalRow } = await sb
        .from('document_access_approvals')
        .select('approved_categories')
        .eq('id', codeRow.approval_id)
        .single();

      const { data: accessSession } = await sb
        .from('document_access_sessions')
        .insert({
          request_id: requestId,
          approval_id: codeRow.approval_id,
          auth_code_id: codeRow.id,
          hospital_id: codeRow.hospital_id,
          branch_id: codeRow.branch_id,
          patient_id: codeRow.patient_id,
          doctor_id: codeRow.doctor_id,
          approved_categories: approvalRow?.approved_categories ?? [],
          status: 'ACTIVE',
          verified_at: nowIso,
          expires_at: sessionExpiresAt,
        })
        .select()
        .single();

      await sb.from('document_access_requests').update({ status: 'ACTIVE' }).eq('id', requestId);

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'MEDICAL_RECORD_ACCESS_SESSION_OPENED',
        targetType: 'document_access_sessions',
        targetId: accessSession?.id ?? requestId,
        hospitalId: codeRow.hospital_id,
        branchId: codeRow.branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ session: accessSession });
    }
  );

  // Short-lived signed URL retrieval for a private medical record (strictly patient owner OR doctor with active consent session)
  router.post(
    '/api/medical-records/:documentId/signed-url',
    auth.authenticateFirebaseUser,
    medSignedUrlLimiter,
    auth.authorize('medical_record:view_signed_url'),
    validateRequest({
      params: RouteSchemas.documentParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.emptyBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { documentId } = req.params;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({
          error: 'Private medical record storage requires PostgreSQL and Supabase Storage configuration.',
        });
        return;
      }

      const { data: docRow } = await sb
        .from('patient_medical_documents')
        .select('*')
        .eq('id', documentId)
        .is('revoked_at', null)
        .maybeSingle();

      if (!docRow) {
        res.status(404).json({ error: 'Medical document not found.' });
        return;
      }

      let hasActiveConsentSession = false;
      if (user.platformRole === 'doctor' && user.doctorId) {
        const { data: activeSess } = await sb
          .from('document_access_sessions')
          .select('id, approved_categories, expires_at')
          .eq('doctor_id', user.doctorId)
          .eq('patient_id', docRow.patient_id)
          .eq('hospital_id', docRow.hospital_id)
          .eq('status', 'ACTIVE')
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString())
          .limit(1)
          .maybeSingle();

        if (activeSess && (activeSess.approved_categories || []).includes(docRow.category)) {
          hasActiveConsentSession = true;
        }
      }

      const decision = can(user, 'medical_record:view_signed_url', {
        recordScoped: true,
        resourceHospitalId: docRow.hospital_id,
        resourceBranchId: docRow.branch_id,
        resourcePatientId: docRow.patient_id,
        hasActiveConsentSession,
        ipAddress: req.ip,
      });

      if (!decision.allowed) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'UNAUTHORIZED_MEDICAL_DOC_RETRIEVAL',
          targetType: 'patient_medical_documents',
          targetId: documentId,
          hospitalId: docRow.hospital_id,
          branchId: docRow.branch_id,
          outcome: 'DENIED',
          requestId: req.requestId,
        });
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      const signed = await createPrivateSignedUrl({
        bucket: 'private-medical-records',
        storagePath: docRow.storage_path,
        expectedPrefix: `${docRow.hospital_id}/`,
        docId: documentId,
        audienceUid: user.uid,
        ttlSeconds: 120,
      });

      if (!signed.ok) {
        res.status(signed.status).json({ error: signed.error });
        return;
      }

      await sb.from('document_access_audit_events').insert({
        hospital_id: docRow.hospital_id,
        branch_id: docRow.branch_id,
        patient_id: docRow.patient_id,
        doctor_id: user.doctorId ?? null,
        document_id: docRow.id,
        event_type: 'SIGNED_URL_ISSUED',
        actor_uid: user.uid,
        actor_role: user.platformRole,
      });

      res.json({ signedUrl: signed.signedUrl, expiresAt: signed.expiresAt });
    }
  );

  // Patient revokes an active doctor medical-record access session in PostgreSQL
  router.post(
    '/api/medical-records/sessions/:sessionId/revoke',
    auth.authenticateFirebaseUser,
    auth.authorize('medical_record:revoke_session'),
    validateRequest({
      params: RouteSchemas.sessionParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.revokeSessionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { sessionId } = req.params;
      const { reason } = req.body as { reason?: string };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase PostgreSQL database is not configured.' });
        return;
      }

      const { data: existing } = await sb
        .from('document_access_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      const decision = can(user, 'medical_record:revoke_session', {
        recordScoped: true,
        resourcePatientId: existing?.patient_id ?? '__missing__',
        ipAddress: req.ip,
      });
      if (!decision.allowed || !existing) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      const nowIso = new Date().toISOString();
      const { data: updated, error } = await sb
        .from('document_access_sessions')
        .update({ status: 'REVOKED', revoked_at: nowIso })
        .eq('id', sessionId)
        .eq('patient_id', user.patientId!)
        .select()
        .single();

      if (error || !updated) {
        res.status(502).json({ error: 'Failed to revoke access session.' });
        return;
      }

      await sb
        .from('document_access_requests')
        .update({ status: 'REVOKED' })
        .eq('id', existing.request_id);

      await sb.from('document_access_audit_events').insert({
        hospital_id: existing.hospital_id,
        branch_id: existing.branch_id,
        patient_id: existing.patient_id,
        doctor_id: existing.doctor_id,
        session_id: existing.id,
        event_type: 'SESSION_REVOKED',
        actor_uid: user.uid,
        actor_role: user.platformRole,
        details: { reason: reason?.trim() || 'Revoked by patient' },
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'MEDICAL_RECORD_SESSION_REVOKED',
        targetType: 'document_access_sessions',
        targetId: sessionId,
        hospitalId: existing.hospital_id,
        branchId: existing.branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ session: updated });
    }
  );

  // Revoke medical document (Patient owner or Hospital Admin of the same hospital/branch)
  router.delete(
    '/api/medical-records/:documentId',
    auth.authenticateFirebaseUser,
    auth.authorize('medical_record:revoke_document'),
    validateRequest({
      params: RouteSchemas.documentParam,
      query: RouteSchemas.emptyQuery,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { documentId } = req.params;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase PostgreSQL database is not configured.' });
        return;
      }
      const { data: docRow } = await sb
        .from('patient_medical_documents')
        .select('*')
        .eq('id', documentId)
        .maybeSingle();

      if (!docRow) {
        res.status(404).json({ error: 'Medical document not found.' });
        return;
      }

      const decision = can(user, 'medical_record:revoke_document', {
        recordScoped: true,
        resourceHospitalId: docRow.hospital_id,
        resourceBranchId: docRow.branch_id,
        resourcePatientId: docRow.patient_id,
        ipAddress: req.ip,
      });

      if (!decision.allowed) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      await sb
        .from('patient_medical_documents')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', documentId)
        .eq('hospital_id', docRow.hospital_id);

      const revoked = await revokePrivateDocument({
        bucket: 'private-medical-records',
        storagePath: docRow.storage_path,
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'MEDICAL_RECORD_REVOKED',
        targetType: 'patient_medical_documents',
        targetId: documentId,
        hospitalId: docRow.hospital_id,
        branchId: docRow.branch_id,
        outcome: revoked ? 'SUCCESS' : 'FAILURE',
        requestId: req.requestId,
      });

      res.status(revoked ? 200 : 502).json({ ok: revoked });
    }
  );

  return router;
}
