import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import {
  getAllAuthorizedBranchIds,
  getAuthorizedBranchScopeForHospital,
  getAuthorizedHospitalIds,
  resolveEffectiveHospitalRole,
  RouteSchemas,
  validateRequest,
} from '../services/authorizationPolicy';
import { createRateLimiter } from '../utils/security';
import { encryptSensitiveField, isFieldEncryptionConfigured } from '../utils/fieldEncryption';

export function createClinicalRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const patientRegisterLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'clinical-patient-register',
  });
  const queueEnqueueLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 40,
    keyPrefix: 'clinical-queue-enqueue',
  });

  // Paginated appointments scoped strictly by authenticated role + hospital/branch/doctor/patient
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/appointments',
    auth.authenticateFirebaseUser,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'receptionist', 'doctor'],
      allowSuperAdmin: true,
    }),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.paginationQuery,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId } = req.params;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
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

      let query = sb
        .from('appointments')
        .select('*', { count: 'exact' })
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .order('appointment_date', { ascending: false })
        .range(offset, offset + limit - 1);

      const staffRole = resolveEffectiveHospitalRole(
        user,
        hospitalId,
        ['hospital_admin', 'receptionist', 'doctor'],
        branchId
      );

      if (!staffRole && user.platformRole === 'patient') {
        if (!user.patientId) {
          res.json({ items: [], total: 0 });
          return;
        }
        query = query.eq('patient_id', user.patientId);
      } else if (staffRole === 'doctor') {
        const { data: docRows } = await sb
          .from('doctors')
          .select('id')
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('user_uid', user.uid)
          .eq('active', true);
        const docIds = (docRows ?? []).map((d) => d.id);
        if (docIds.length === 0) {
          res.json({ items: [], total: 0 });
          return;
        }
        query = query.in('doctor_id', docIds);
      }

      const { data, count, error } = await query;
      if (error) {
        res.status(502).json({ error: 'Failed to query appointments.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0, limit, offset });
    }
  );

  // Patient hospital registration (Hospital Admin may approve; Receptionist creates PENDING only)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/patients/register',
    auth.authenticateFirebaseUser,
    patientRegisterLimiter,
    auth.requireBranchAccess(['hospital_admin', 'receptionist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.registerPatientBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId } = req.params;
      const { fullName, phone, email, dateOfBirth, gender } = req.body as {
        fullName: string;
        phone: string;
        email?: string;
        dateOfBirth?: string;
        gender?: string;
      };

      const effectiveRole = resolveEffectiveHospitalRole(
        user,
        hospitalId,
        ['hospital_admin', 'receptionist'],
        branchId
      );
      if (!effectiveRole) {
        res.status(403).json({ error: 'Forbidden: insufficient branch authorization.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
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

      // Reuse global patient identity by phone if present, then attach hospital-specific registration
      let { data: patient } = await sb
        .from('patients')
        .select('*')
        .eq('phone', phone.trim())
        .maybeSingle();

      if (!patient) {
        const { data: created, error: patErr } = await sb
          .from('patients')
          .insert({
            full_name: fullName.trim(),
            phone: phone.trim(),
            email: email?.trim().toLowerCase() || null,
            date_of_birth: dateOfBirth || null,
            gender: gender || null,
          })
          .select()
          .single();
        if (patErr || !created) {
          res.status(502).json({ error: 'Failed to create global patient profile.' });
          return;
        }
        patient = created;
        if (isFieldEncryptionConfigured() && patient?.id) {
          try {
            const encryptedPhone = encryptSensitiveField(phone.trim(), `patients:${patient.id}:phone`);
            await sb
              .from('patients')
              .update({ phone_encrypted: encryptedPhone, encryption_key_version: 'v1' })
              .eq('id', patient.id);
          } catch {
            // Non-fatal if Migration 009 columns have not been applied yet
          }
        }
      }

      // Preserve any existing registration record cleanly; receptionists may never approve or mutate status
      const { data: existingReg } = await sb
        .from('patient_hospital_registrations')
        .select('*')
        .eq('patient_id', patient.id)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (existingReg) {
        res.status(200).json({ patient, registration: existingReg, existing: true });
        return;
      }

      const canApproveDirectly =
        effectiveRole === 'platform_super_admin' || effectiveRole === 'hospital_admin';
      const nowIso = new Date().toISOString();
      const mrn = `MRN-${Date.now().toString(36).toUpperCase().slice(-6)}`;

      const { data: registration, error: regErr } = await sb
        .from('patient_hospital_registrations')
        .insert({
          patient_id: patient.id,
          hospital_id: hospitalId,
          primary_branch_id: branchId,
          hospital_mrn: mrn,
          registered_by_uid: user.uid,
          registration_status: canApproveDirectly ? 'APPROVED' : 'PENDING',
          active: canApproveDirectly,
          approved_by_uid: canApproveDirectly ? user.uid : null,
          approved_at: canApproveDirectly ? nowIso : null,
        })
        .select()
        .single();

      if (regErr) {
        res.status(502).json({ error: 'Failed to create hospital registration.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: effectiveRole,
        action: canApproveDirectly
          ? 'PATIENT_HOSPITAL_REGISTERED_APPROVED'
          : 'PATIENT_HOSPITAL_REGISTRATION_PENDING',
        targetType: 'patient_hospital_registrations',
        targetId: registration.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.status(201).json({ patient, registration });
    }
  );

  // Transactional Queue Check-In / Walk-In (Hospital Admin, Branch Receptionist, or Own Doctor)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/enqueue',
    auth.authenticateFirebaseUser,
    queueEnqueueLimiter,
    auth.requireBranchAccess(['hospital_admin', 'receptionist', 'doctor']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queueEnqueueBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, sessionId } = req.params;
      const { patientId, entryType, priority, appointmentId, visitId, reason } = req.body as {
        patientId: string;
        entryType: 'appointment' | 'walk-in';
        priority?: 'normal' | 'emergency';
        appointmentId?: string;
        visitId?: string;
        reason?: string;
      };

      const effectiveRole = resolveEffectiveHospitalRole(
        user,
        hospitalId,
        ['hospital_admin', 'receptionist', 'doctor'],
        branchId
      );
      if (!effectiveRole) {
        res.status(403).json({ error: 'Forbidden: insufficient branch authorization to enqueue.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      const { data: sessionRow } = await sb
        .from('queue_sessions')
        .select('id, hospital_id, branch_id, doctor_id')
        .eq('id', sessionId)
        .maybeSingle();

      if (!sessionRow || sessionRow.hospital_id !== hospitalId || sessionRow.branch_id !== branchId) {
        res.status(404).json({ error: 'Queue session not found in your authorized branch.' });
        return;
      }

      const { data: regRow } = await sb
        .from('patient_hospital_registrations')
        .select('id, registration_status, active')
        .eq('patient_id', patientId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!regRow) {
        res.status(404).json({ error: 'Patient registration not found in this hospital.' });
        return;
      }
      if (regRow.registration_status !== 'APPROVED' || regRow.active === false) {
        res.status(403).json({
          error: 'Patient must hold an approved hospital registration before queue check-in.',
          code: 'FORBIDDEN_PATIENT_NOT_APPROVED',
        });
        return;
      }

      if (appointmentId) {
        const { data: apptRow } = await sb
          .from('appointments')
          .select('id, status')
          .eq('id', appointmentId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('patient_id', patientId)
          .maybeSingle();
        if (!apptRow) {
          res.status(404).json({ error: 'Appointment not found for this patient in this branch.' });
          return;
        }
        const apptStatus = String(apptRow.status || '').toLowerCase();
        if (apptStatus === 'cancelled' || apptStatus === 'completed' || apptStatus === 'no-show') {
          res.status(409).json({
            error: `Cannot check in an appointment with status '${apptRow.status}'.`,
            code: 'APPOINTMENT_NOT_ELIGIBLE_FOR_CHECKIN',
          });
          return;
        }

        // Reception must verify photo ID + appointment details before an appointment joins the queue.
        if (effectiveRole === 'receptionist' && entryType === 'appointment') {
          const { data: verified } = await sb
            .from('checkin_verifications')
            .select('id, decision')
            .eq('appointment_id', appointmentId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (!verified || verified.decision !== 'APPROVED') {
            res.status(409).json({
              error: 'Verify the patient photo ID and appointment details before check-in.',
              code: 'CHECKIN_VERIFICATION_REQUIRED',
            });
            return;
          }
        }
      }

      const { data: existingQueueEntries } = await sb
        .from('queue_entries')
        .select('id, status')
        .eq('session_id', sessionId)
        .eq('patient_id', patientId);
      const alreadyActive = (existingQueueEntries ?? []).some((e: { status?: string }) =>
        ['waiting', 'called', 'in-consultation'].includes(String(e.status || '').toLowerCase())
      );
      if (alreadyActive) {
        res.status(409).json({
          error: 'Patient is already active in this doctor queue session.',
          code: 'PATIENT_ALREADY_IN_QUEUE',
        });
        return;
      }

      if (effectiveRole === 'doctor') {
        const { data: doctorRow } = await sb
          .from('doctors')
          .select('id')
          .eq('id', sessionRow.doctor_id)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('user_uid', user.uid)
          .eq('active', true)
          .maybeSingle();
        if (!doctorRow) {
          res.status(403).json({ error: 'Forbidden: doctors can only manage their own assigned queue.' });
          return;
        }
      }

      // Actor identity is ALWAYS derived from the verified Firebase token (never request body)
      const { data, error } = await sb.rpc('rpc_queue_enqueue', {
        p_session_id: sessionId,
        p_patient_id: patientId,
        p_entry_type: entryType,
        p_priority: priority || 'normal',
        p_appointment_id: appointmentId || null,
        p_visit_id: visitId || null,
        p_reason: reason || null,
        p_actor_uid: user.uid,
        p_actor_role: effectiveRole,
      });

      if (error) {
        res.status(error.code === '42501' ? 403 : 409).json({
          error: error.message || 'Queue check-in failed.',
        });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: effectiveRole,
        action: 'QUEUE_ENQUEUE',
        targetType: 'queue_entries',
        targetId: data?.id || sessionId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.status(201).json({ entry: data });
    }
  );

  // Transactional Explicit Doctor Call Next Patient (Own Doctor or Hospital Admin ONLY — blocks Receptionist/Pharmacist/Patient)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/call-next',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'doctor']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queueActionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, sessionId } = req.params;
      const { entryId } = req.body as { entryId?: string };

      const effectiveRole = resolveEffectiveHospitalRole(
        user,
        hospitalId,
        ['hospital_admin', 'doctor'],
        branchId
      );
      if (!effectiveRole) {
        res.status(403).json({ error: 'Forbidden: only the assigned doctor or hospital admin may call patients.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      const { data: sessionRow } = await sb
        .from('queue_sessions')
        .select('id, hospital_id, branch_id, doctor_id')
        .eq('id', sessionId)
        .maybeSingle();

      if (!sessionRow || sessionRow.hospital_id !== hospitalId || sessionRow.branch_id !== branchId) {
        res.status(404).json({ error: 'Queue session not found in this branch.' });
        return;
      }

      if (effectiveRole === 'doctor') {
        const { data: doctorRow } = await sb
          .from('doctors')
          .select('id')
          .eq('id', sessionRow.doctor_id)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('user_uid', user.uid)
          .eq('active', true)
          .maybeSingle();
        if (!doctorRow) {
          res.status(403).json({ error: 'Forbidden: doctors can only call patients in their own queue.' });
          return;
        }
      }

      if (entryId) {
        const { data: entryRow } = await sb
          .from('queue_entries')
          .select('id')
          .eq('id', entryId)
          .eq('session_id', sessionId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle();
        if (!entryRow) {
          res.status(404).json({ error: 'Queue entry not found in this branch session.' });
          return;
        }
      }

      // Actor identity is ALWAYS derived from the verified Firebase token (never request body)
      const { data, error } = await sb.rpc('rpc_queue_call_next', {
        p_session_id: sessionId,
        p_entry_id: entryId || null,
        p_actor_uid: user.uid,
        p_actor_role: effectiveRole,
      });

      if (error) {
        res.status(error.code === '42501' ? 403 : 409).json({
          error: error.message || 'Unable to call next patient.',
        });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: effectiveRole,
        action: 'QUEUE_CALL_NEXT',
        targetType: 'queue_entries',
        targetId: data?.id || sessionId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ calledEntry: data });
    }
  );

  // Patient-private queue status view (never exposes other patients' names or contact details)
  router.get(
    '/api/patients/:patientId/queue-status',
    auth.authenticateFirebaseUser,
    auth.authorize('patient:view_queue_status', (req) => ({ patientId: req.params.patientId })),
    validateRequest({
      params: RouteSchemas.patientParam,
      query: RouteSchemas.emptyQuery,
    }),
    async (req: Request, res: Response) => {
      const { patientId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
        return;
      }

      const { data: entries, error } = await sb
        .from('queue_entries')
        .select('id, session_id, hospital_id, branch_id, doctor_id, token_number, token_sequence, status, extended_status, checked_in_at, called_at')
        .eq('patient_id', patientId)
        .in('status', ['waiting', 'called', 'in-consultation']);

      if (error) {
        res.status(502).json({ error: 'Failed to load patient queue status.' });
        return;
      }

      res.json({ activeEntries: entries ?? [] });
    }
  );

  // Authenticated notifications (strictly scoped to caller)
  router.get(
    '/api/notifications',
    auth.authenticateFirebaseUser,
    auth.authorize('notification:list'),
    validateRequest({ query: RouteSchemas.paginationQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
        return;
      }

      let query = sb
        .from('notifications')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (user.platformRole === 'patient') {
        if (!user.patientId) {
          res.json({ items: [], total: 0 });
          return;
        }
        query = query.eq('patient_id', user.patientId);
      } else if (user.platformRole === 'doctor') {
        const hospitalIds = getAuthorizedHospitalIds(user);
        if (!user.doctorId || hospitalIds.length === 0) {
          res.json({ items: [], total: 0 });
          return;
        }
        const allBranchHospitals: string[] = [];
        const restrictedHospitals: string[] = [];
        const restrictedBranches: string[] = [];
        const restrictedPairs: Array<{ hospitalId: string; branchId: string }> = [];
        for (const hId of hospitalIds) {
          const scope = getAuthorizedBranchScopeForHospital(user, hId, ['doctor']);
          if (scope.allBranches) {
            allBranchHospitals.push(hId);
          } else if (scope.branchIds.length > 0) {
            restrictedHospitals.push(hId);
            for (const bId of scope.branchIds) {
              restrictedBranches.push(bId);
              restrictedPairs.push({ hospitalId: hId, branchId: bId });
            }
          }
        }
        if (allBranchHospitals.length === 0 && restrictedPairs.length === 0) {
          res.json({ items: [], total: 0 });
          return;
        }
        query = query.eq('doctor_id', user.doctorId);
        if (allBranchHospitals.length > 0 && restrictedPairs.length === 0) {
          query = query.in('hospital_id', allBranchHospitals);
        } else if (allBranchHospitals.length === 0) {
          query = query.in('hospital_id', restrictedHospitals).in('branch_id', restrictedBranches);
        } else {
          const clauses = [
            ...allBranchHospitals.map((hId) => `hospital_id.eq.${hId}`),
            ...restrictedPairs.map((p) => `and(hospital_id.eq.${p.hospitalId},branch_id.eq.${p.branchId})`),
          ];
          query = query.or(clauses.join(','));
        }
      } else if (user.platformRole !== 'platform_super_admin') {
        const hospitalIds = getAuthorizedHospitalIds(user);
        if (hospitalIds.length === 0) {
          res.json({ items: [], total: 0 });
          return;
        }
        const allBranchHospitals: string[] = [];
        const restrictedHospitals: string[] = [];
        const restrictedBranches: string[] = [];
        const restrictedPairs: Array<{ hospitalId: string; branchId: string }> = [];
        for (const hId of hospitalIds) {
          const scope = getAuthorizedBranchScopeForHospital(user, hId);
          if (scope.allBranches) {
            allBranchHospitals.push(hId);
          } else if (scope.branchIds.length > 0) {
            restrictedHospitals.push(hId);
            for (const bId of scope.branchIds) {
              restrictedBranches.push(bId);
              restrictedPairs.push({ hospitalId: hId, branchId: bId });
            }
          }
        }
        if (allBranchHospitals.length === 0 && restrictedPairs.length === 0) {
          res.json({ items: [], total: 0 });
          return;
        }
        if (allBranchHospitals.length > 0 && restrictedPairs.length === 0) {
          query = query.in('hospital_id', allBranchHospitals);
        } else if (allBranchHospitals.length === 0) {
          query = query.in('hospital_id', restrictedHospitals).in('branch_id', restrictedBranches);
        } else {
          const clauses = [
            ...allBranchHospitals.map((hId) => `hospital_id.eq.${hId}`),
            ...restrictedPairs.map((p) => `and(hospital_id.eq.${p.hospitalId},branch_id.eq.${p.branchId})`),
          ];
          query = query.or(clauses.join(','));
        }
      }

      const { data, count, error } = await query;
      if (error) {
        res.status(502).json({ error: 'Failed to load notifications.' });
        return;
      }
      res.json({
        items: data ?? [],
        total: count ?? 0,
        deliveryChannel: 'IN_APP',
        externalSmsEmailProviderConfigured: false,
      });
    }
  );

  return router;
}
