import { Router, type Request, type Response } from 'express';
import { createRateLimiter } from '../utils/security';
import {
  authenticateDemoUser,
  DEMO_ACCOUNT_REGISTRY,
  extractBearerToken,
  isDemoModeEnabledOnServer,
  issueDemoSessionToken,
  requireDemoRoles,
  verifyDemoSessionToken,
  verifySignedDemoDocumentToken,
  type DemoAccountKey,
} from '../services/demoAuthService';
import {
  bookDemoAppointment,
  callNextDemoPatient,
  cancelDemoAppointment,
  checkInDemoAppointment,
  completeDemoQueueEntry,
  createDemoFollowUpRequest,
  decideDemoPatientRegistration,
  demoEventBus,
  getAvailableDemoSlots,
  getDemoOverview,
  getDemoStateForUser,
  markDemoNotificationRead,
  readDemoDocumentById,
  recordDemoConsultationAndPrescription,
  recordDemoDocumentDownloadedAudit,
  requestDemoDocumentSignedUrl,
  resetDemoEnvironment,
  respondToDemoFollowUp,
  submitDemoPatientRegistration,
  updateDemoPharmacyOrderStatus,
  uploadDemoMedicalDocument,
  verifyDemoAppointmentPayment,
  type DemoRealtimeEvent,
} from '../services/demoEnvironmentService';

export function createDemoRouter(): Router {
  const router = Router();

  // Public demo endpoints: cap session issuance and reset so they cannot be abused.
  const demoSessionLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 30, keyPrefix: 'demo-session' });

  // Guard all /api/demo/* endpoints when demo mode is explicitly disabled on server
  router.use('/api/demo', (_req: Request, res: Response, next) => {
    if (!isDemoModeEnabledOnServer()) {
      res.status(403).json({
        error: 'Demo Mode is disabled on this server.',
        code: 'DEMO_MODE_DISABLED',
      });
      return;
    }
    next();
  });

  // Public overview for Demo Control Dashboard (non-sensitive hospital info, accounts list, live counts & workflow statuses)
  router.get('/api/demo/overview', (_req: Request, res: Response) => {
    res.json(getDemoOverview());
  });

  /**
   * Server-side Demo Session Issuance.
   * Accepts ONLY an `accountKey` from the server-side registry.
   * NEVER trusts client-supplied role, uid, or hospitalId.
   */
  router.post('/api/demo/session', demoSessionLimiter, (req: Request, res: Response) => {
    const accountKey = String(req.body?.accountKey || '').trim() as DemoAccountKey;
    if (!accountKey || !Object.prototype.hasOwnProperty.call(DEMO_ACCOUNT_REGISTRY, accountKey)) {
      res.status(400).json({
        error: 'Valid demo accountKey is required.',
        code: 'INVALID_DEMO_ACCOUNT_KEY',
      });
      return;
    }

    const issued = issueDemoSessionToken(accountKey);
    if (!issued) {
      res.status(400).json({ error: 'Unable to issue demo session.' });
      return;
    }

    res.status(201).json({
      token: issued.token,
      expiresAt: new Date(issued.session.exp * 1000).toISOString(),
      session: issued.session,
      state: getDemoStateForUser(issued.session),
    });
  });

  // Authenticated role-scoped demo state snapshot
  router.get('/api/demo/state', authenticateDemoUser, (req: Request, res: Response) => {
    res.json(getDemoStateForUser(req.demoUser!));
  });

  // Server-Sent Events (SSE) stream for live cross-portal demo updates
  router.get('/api/demo/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (payload: DemoRealtimeEvent) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // Initial heartbeat
    res.write(
      `data: ${JSON.stringify({
        type: 'connected',
        timestamp: new Date().toISOString(),
      })}\n\n`
    );

    const listener = (payload: DemoRealtimeEvent) => {
      sendEvent(payload);
    };
    demoEventBus.on('event', listener);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      demoEventBus.off('event', listener);
    });
  });

  // Safe repeatable reset of ONLY the dedicated demo tenant
  router.post('/api/demo/reset', demoSessionLimiter, async (req: Request, res: Response) => {
    if (req.body?.confirm !== true) {
      res.status(400).json({
        error: 'Explicit confirmation ({ confirm: true }) is required to reset Demo Mode data.',
        code: 'RESET_CONFIRMATION_REQUIRED',
      });
      return;
    }

    const bearer = extractBearerToken(req);
    const actor = bearer ? verifyDemoSessionToken(bearer) ?? undefined : undefined;
    const result = await resetDemoEnvironment(actor);
    res.json({
      ...result,
      overview: getDemoOverview(),
    });
  });

  // =========================================================================
  // WORKFLOW 1: Patient Registration & Hospital Admin Approval
  // =========================================================================

  router.post(
    '/api/demo/registrations',
    authenticateDemoUser,
    requireDemoRoles(['patient', 'receptionist', 'hospital_admin', 'platform_super_admin']),
    (req: Request, res: Response) => {
      const result = submitDemoPatientRegistration(req.demoUser!, {
        name: req.body?.name,
        email: req.body?.email,
        phone: req.body?.phone,
        age: req.body?.age ? Number(req.body.age) : undefined,
        gender: req.body?.gender,
        bloodGroup: req.body?.bloodGroup,
        hospitalId: req.body?.hospitalId,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(result.status).json(result.data);
    }
  );

  router.patch(
    '/api/demo/registrations/:patientId/decision',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const decision = String(req.body?.decision || '').trim() as
        | 'Approved'
        | 'Rejected'
        | 'Suspended';
      if (!['Approved', 'Rejected', 'Suspended'].includes(decision)) {
        res.status(400).json({
          error: 'decision must be one of Approved, Rejected, Suspended.',
        });
        return;
      }
      const result = decideDemoPatientRegistration(
        req.demoUser!,
        String(req.params.patientId),
        decision,
        req.body?.reason
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(result.status).json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 2: Appointment Booking & Slot Protection
  // =========================================================================

  router.get('/api/demo/slots', authenticateDemoUser, (req: Request, res: Response) => {
    const doctorId = String(req.query.doctorId || '').trim();
    const date = req.query.date ? String(req.query.date).trim() : undefined;
    if (!doctorId) {
      res.status(400).json({ error: 'doctorId query parameter is required.' });
      return;
    }
    const result = getAvailableDemoSlots(doctorId, date);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });

  router.post(
    '/api/demo/appointments',
    authenticateDemoUser,
    requireDemoRoles(['patient', 'receptionist', 'hospital_admin']),
    (req: Request, res: Response) => {
      const result = bookDemoAppointment(req.demoUser!, {
        hospitalId: req.body?.hospitalId,
        doctorId: String(req.body?.doctorId || ''),
        patientId: req.body?.patientId ? String(req.body.patientId) : undefined,
        date: req.body?.date ? String(req.body.date) : undefined,
        timeSlot: String(req.body?.timeSlot || ''),
        reason: req.body?.reason ? String(req.body.reason) : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(result.status).json(result.data);
    }
  );

  router.patch(
    '/api/demo/appointments/:id/cancel',
    authenticateDemoUser,
    requireDemoRoles(['patient', 'receptionist', 'hospital_admin']),
    (req: Request, res: Response) => {
      const result = cancelDemoAppointment(
        req.demoUser!,
        String(req.params.id),
        req.body?.reason
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 3: Reception Payment Verification & Check-In
  // =========================================================================

  router.post(
    '/api/demo/appointments/:id/verify-payment',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = verifyDemoAppointmentPayment(
        req.demoUser!,
        String(req.params.id),
        req.body?.paymentMethodNote
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  router.post(
    '/api/demo/appointments/:id/check-in',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = checkInDemoAppointment(req.demoUser!, String(req.params.id));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 4: Live Waiting List & Queue Progression
  // =========================================================================

  router.post(
    '/api/demo/queue/call-next',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = callNextDemoPatient(
        req.demoUser!,
        req.body?.doctorId ? String(req.body.doctorId) : undefined
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  router.post(
    '/api/demo/queue/:entryId/complete',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = completeDemoQueueEntry(req.demoUser!, String(req.params.entryId));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 5: Doctor Consultation, Diagnosis & Prescription
  // =========================================================================

  router.post(
    '/api/demo/consultations',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = recordDemoConsultationAndPrescription(req.demoUser!, {
        patientId: String(req.body?.patientId || ''),
        appointmentId: req.body?.appointmentId ? String(req.body.appointmentId) : undefined,
        queueEntryId: req.body?.queueEntryId ? String(req.body.queueEntryId) : undefined,
        clinicalNotes: String(req.body?.clinicalNotes || ''),
        diagnosis: String(req.body?.diagnosis || ''),
        completeQueue: req.body?.completeQueue !== false,
        prescriptionItems: Array.isArray(req.body?.prescriptionItems)
          ? req.body.prescriptionItems
          : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(result.status).json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 6: Pharmacy Fulfillment & Safe Dispensing
  // =========================================================================

  router.patch(
    '/api/demo/pharmacy/orders/:id/status',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const status = String(req.body?.status || '').trim() as
        | 'In Review'
        | 'Preparing'
        | 'Dispensed';
      if (!['In Review', 'Preparing', 'Dispensed'].includes(status)) {
        res.status(400).json({ error: 'status must be In Review, Preparing, or Dispensed.' });
        return;
      }
      const result = updateDemoPharmacyOrderStatus(
        req.demoUser!,
        String(req.params.id),
        status,
        req.body?.notes
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 7: Follow-Up Request & Patient Response
  // =========================================================================

  router.post(
    '/api/demo/followups',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = createDemoFollowUpRequest(req.demoUser!, {
        patientId: String(req.body?.patientId || ''),
        recommendedDate: req.body?.recommendedDate ? String(req.body.recommendedDate) : undefined,
        recommendedSlot: String(req.body?.recommendedSlot || ''),
        reason: String(req.body?.reason || ''),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(result.status).json(result.data);
    }
  );

  router.patch(
    '/api/demo/followups/:id/respond',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = respondToDemoFollowUp(req.demoUser!, String(req.params.id), {
        action: req.body?.action,
        note: req.body?.note,
        preferredDate: req.body?.preferredDate,
        preferredSlot: req.body?.preferredSlot,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  // =========================================================================
  // WORKFLOW 8: Private Medical Documents, Signed URLs & Audit Logs
  // =========================================================================

  router.post(
    '/api/demo/documents',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = uploadDemoMedicalDocument(req.demoUser!, {
        title: String(req.body?.title || ''),
        category: req.body?.category ? String(req.body.category) : undefined,
        fileName: req.body?.fileName ? String(req.body.fileName) : undefined,
        contentText: req.body?.contentText ? String(req.body.contentText) : undefined,
        authorizedDoctorIds: Array.isArray(req.body?.authorizedDoctorIds)
          ? req.body.authorizedDoctorIds
          : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(result.status).json(result.data);
    }
  );

  router.post(
    '/api/demo/documents/:id/signed-url',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = requestDemoDocumentSignedUrl(req.demoUser!, String(req.params.id));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result.data);
    }
  );

  router.get('/api/demo/documents/:id/download', (req: Request, res: Response) => {
    const documentId = String(req.params.id);
    const token = String(req.query.token || '').trim();
    const verified = verifySignedDemoDocumentToken(token, documentId);
    if (!verified) {
      res.status(403).json({
        error: 'Invalid or expired signed document URL.',
        code: 'INVALID_SIGNED_DOCUMENT_URL',
      });
      return;
    }

    const doc = readDemoDocumentById(documentId);
    if (!doc) {
      res.status(404).json({ error: 'Medical document not found.' });
      return;
    }

    recordDemoDocumentDownloadedAudit({
      documentId: doc.id,
      actorUid: verified.actorUid,
      actorRole: verified.actorRole,
    });

    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${doc.fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(doc.contentText);
  });

  // =========================================================================
  // WORKFLOW 9: Notifications
  // =========================================================================

  router.patch(
    '/api/demo/notifications/:id/read',
    authenticateDemoUser,
    (req: Request, res: Response) => {
      const result = markDemoNotificationRead(req.demoUser!, String(req.params.id));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result.data);
    }
  );

  return router;
}
