import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import {
  getAllUserMemberships,
  isMembershipOperational,
  type AuthenticatedUser,
  type createAuthMiddleware,
} from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { isValidUuid } from '../utils/security';
import { validateBody, enqueueBody, patientRegisterBody, queueEntryActionBody } from '../utils/validate';

function resolveEffectiveBranchRole(
  user: AuthenticatedUser,
  hospitalId: string,
  branchId: string,
  allowedRoles: Array<'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist'>
): 'platform_super_admin' | 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist' | null {
  if (user.platformRole === 'platform_super_admin') {
    return 'platform_super_admin';
  }
  const matches = getAllUserMemberships(user).filter(
    (m) =>
      isMembershipOperational(m) &&
      m.hospitalId === hospitalId &&
      allowedRoles.includes(m.role as 'hospital_admin' | 'receptionist' | 'doctor' | 'pharmacist') &&
      (Boolean(m.allBranchesAccess) ||
        (m.role === 'hospital_admin' && m.branchId === null) ||
        m.branchId === branchId)
  );
  // Prefer highest operational authority in the allowed list
  for (const preferred of ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'] as const) {
    if (allowedRoles.includes(preferred) && matches.some((m) => m.role === preferred)) {
      return preferred;
    }
  }
  return null;
}

export function createClinicalRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  // Paginated appointments scoped strictly by authenticated role + hospital/branch/doctor/patient
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/appointments',
    auth.authenticateFirebaseUser,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'receptionist', 'doctor'],
      allowSuperAdmin: true,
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

      let query = sb
        .from('appointments')
        .select('*', { count: 'exact' })
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .order('appointment_date', { ascending: false })
        .range(offset, offset + limit - 1);

      const staffRole = resolveEffectiveBranchRole(user, hospitalId, branchId, [
        'hospital_admin',
        'receptionist',
        'doctor',
      ]);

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
    auth.requireBranchAccess(['hospital_admin', 'receptionist']),
    validateBody(patientRegisterBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId } = req.params;
      const { fullName, phone, email, dateOfBirth, gender } = req.body as {
        fullName?: string;
        phone?: string;
        email?: string;
        dateOfBirth?: string;
        gender?: string;
      };

      if (!fullName?.trim() || !phone?.trim()) {
        res.status(400).json({ error: 'fullName and phone are required.' });
        return;
      }

      const effectiveRole = resolveEffectiveBranchRole(user, hospitalId, branchId, [
        'hospital_admin',
        'receptionist',
      ]);
      if (!effectiveRole) {
        res.status(403).json({ error: 'Forbidden: insufficient branch authorization.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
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
    auth.requireBranchAccess(['hospital_admin', 'receptionist', 'doctor']),
    validateBody(enqueueBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, sessionId } = req.params;
      const { patientId, entryType, priority, appointmentId, visitId, reason } = req.body as {
        patientId?: string;
        entryType?: 'appointment' | 'walk-in';
        priority?: 'normal' | 'emergency';
        appointmentId?: string;
        visitId?: string;
        reason?: string;
      };

      if (!isValidUuid(sessionId) || !isValidUuid(patientId) || !entryType) {
        res.status(400).json({ error: 'Valid sessionId, patientId, and entryType are required.' });
        return;
      }

      const effectiveRole = resolveEffectiveBranchRole(user, hospitalId, branchId, [
        'hospital_admin',
        'receptionist',
        'doctor',
      ]);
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
    validateBody(queueEntryActionBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, sessionId } = req.params;
      const { entryId } = req.body as { entryId?: string };

      if (!isValidUuid(sessionId)) {
        res.status(400).json({ error: 'Valid sessionId UUID is required.' });
        return;
      }

      const effectiveRole = resolveEffectiveBranchRole(user, hospitalId, branchId, [
        'hospital_admin',
        'doctor',
      ]);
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

      // Actor identity is ALWAYS derived from the verified Firebase token (never request body)
      const { data, error } = await sb.rpc('rpc_queue_call_next', {
        p_session_id: sessionId,
        p_entry_id: entryId && isValidUuid(entryId) ? entryId : null,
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
    auth.requirePatientOwnership('patientId'),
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
  router.get('/api/notifications', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
    const user = req.authUser!;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const sb = getSupabaseServerClient();
    if (!sb) {
      res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
      return;
    }

    let query = sb.from('notifications').select('*', { count: 'exact' }).order('created_at', { ascending: false }).limit(limit);
    if (user.platformRole === 'patient' && user.patientId) {
      query = query.eq('patient_id', user.patientId);
    } else if (user.platformRole === 'doctor' && user.doctorId) {
      query = query.eq('doctor_id', user.doctorId);
    } else if (user.platformRole !== 'platform_super_admin') {
      const hospitalIds = user.memberships.filter((m) => m.active).map((m) => m.hospitalId);
      if (hospitalIds.length === 0) {
        res.json({ items: [], total: 0 });
        return;
      }
      query = query.in('hospital_id', hospitalIds);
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
  });

  return router;
}
