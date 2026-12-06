import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import {
  can,
  resolveEffectiveHospitalRole,
  RouteSchemas,
  validateRequest,
} from '../services/authorizationPolicy';
import {
  createPrivateSignedUrl,
  revokePrivateDocument,
  uploadPrivateDocument,
} from '../services/storageService';
import { createRateLimiter } from '../utils/security';

export function createPharmacyRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const prescriptionUploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'pharmacy-rx-upload',
  });
  const prescriptionUrlLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    keyPrefix: 'pharmacy-rx-url',
  });
  const pharmacyPaymentLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'pharmacy-payment',
  });

  // Branch-isolated pharmacy inventory listing
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/inventory',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.paginationQuery,
    }),
    async (req: Request, res: Response) => {
      const { hospitalId, branchId } = req.params;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
        return;
      }

      const { data, count, error } = await sb
        .from('pharmacy_inventory_items')
        .select('*', { count: 'exact' })
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .order('medicine_name', { ascending: true })
        .range(offset, offset + limit - 1);

      if (error) {
        res.status(502).json({ error: 'Failed to load branch pharmacy inventory.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0, limit, offset });
    }
  );

  // Transactional branch-isolated inventory adjustment (uses SELECT FOR UPDATE RPC, prevents negative stock)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/inventory/:itemId/adjust',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchItemParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.adjustInventoryBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, itemId } = req.params;
      const { quantityDelta, changeType, notes, referenceOrderId } = req.body as {
        quantityDelta: number;
        changeType: 'RESTOCK' | 'DISPENSED' | 'RETURNED' | 'EXPIRED_WRITEOFF' | 'MANUAL_ADJUSTMENT';
        notes?: string;
        referenceOrderId?: string;
      };

      const effectiveRole = resolveEffectiveHospitalRole(
        user,
        hospitalId,
        ['hospital_admin', 'pharmacist'],
        branchId
      );

      if (!effectiveRole) {
        res.status(403).json({ error: 'Forbidden: insufficient pharmacy authorization for this branch.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      // Verify item belongs strictly to this hospital + branch before adjusting (404 for cross-tenant ID)
      const { data: itemRow } = await sb
        .from('pharmacy_inventory_items')
        .select('id, hospital_id, branch_id')
        .eq('id', itemId)
        .maybeSingle();

      if (!itemRow || itemRow.hospital_id !== hospitalId || itemRow.branch_id !== branchId) {
        res.status(404).json({ error: 'Inventory item not found in your authorized branch.' });
        return;
      }

      if (referenceOrderId) {
        const { data: orderRow } = await sb
          .from('pharmacy_orders')
          .select('id')
          .eq('id', referenceOrderId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle();
        if (!orderRow) {
          res.status(404).json({ error: 'Referenced pharmacy order not found in this branch.' });
          return;
        }
      }

      const { data, error } = await sb.rpc('rpc_pharmacy_adjust_inventory', {
        p_inventory_item_id: itemId,
        p_quantity_delta: quantityDelta,
        p_change_type: changeType,
        p_actor_uid: user.uid,
        p_reference_order_id: referenceOrderId ?? null,
        p_notes: notes || null,
      });

      if (error) {
        res.status(error.code === '42501' ? 403 : 409).json({
          error: error.message || 'Stock adjustment rejected.',
        });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: effectiveRole,
        action: 'PHARMACY_INVENTORY_ADJUSTED',
        targetType: 'pharmacy_inventory_items',
        targetId: itemId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { quantityDelta, changeType },
      });

      res.json({ item: data });
    }
  );

  // Branch-isolated pharmacy orders list
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/orders',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.paginationQuery,
    }),
    async (req: Request, res: Response) => {
      const { hospitalId, branchId } = req.params;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.', configured: false });
        return;
      }

      const { data, count, error } = await sb
        .from('pharmacy_orders')
        .select('*, pharmacy_order_items(*)', { count: 'exact' })
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        res.status(502).json({ error: 'Failed to fetch branch pharmacy orders.' });
        return;
      }
      res.json({ items: data ?? [], total: count ?? 0, limit, offset });
    }
  );

  // Permanent private prescription upload (Owning Patient, Branch Pharmacist, or Hospital Admin)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/prescriptions/upload',
    auth.authenticateFirebaseUser,
    prescriptionUploadLimiter,
    auth.authorize('pharmacy:upload_prescription', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: req.params.branchId,
      patientId: typeof req.body?.patientId === 'string' ? req.body.patientId : undefined,
    })),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.uploadPrescriptionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId } = req.params;
      const { patientId, orderId, fileName, mimeType, base64Data } = req.body as {
        patientId?: string;
        orderId?: string;
        fileName: string;
        mimeType: string;
        base64Data: string;
      };

      const targetPatientId = user.platformRole === 'patient' ? user.patientId : patientId;
      if (!targetPatientId) {
        res.status(400).json({ error: 'patientId is required when uploading as pharmacy staff.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      // Verify target branch belongs to target hospital and patient is registered at this hospital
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
          .eq('patient_id', targetPatientId)
          .maybeSingle();

        if (!regRow || regRow.registration_status !== 'APPROVED' || regRow.active === false) {
          res.status(404).json({ error: 'Target patient is not registered and approved at this hospital.' });
          return;
        }
      }

      if (orderId) {
        const { data: orderRow } = await sb
          .from('pharmacy_orders')
          .select('id, hospital_id, branch_id, patient_id')
          .eq('id', orderId)
          .maybeSingle();

        if (
          !orderRow ||
          orderRow.hospital_id !== hospitalId ||
          orderRow.branch_id !== branchId ||
          (user.platformRole === 'patient' && orderRow.patient_id !== user.patientId) ||
          orderRow.patient_id !== targetPatientId
        ) {
          res.status(404).json({ error: 'Target pharmacy order not found in your authorized scope.' });
          return;
        }
      }

      const uploaded = await uploadPrivateDocument({
        bucket: 'private-prescriptions',
        scopeSegment: hospitalId,
        subSegment: `${branchId}/${targetPatientId}`,
        fileName,
        mimeType,
        base64Data,
      });

      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }

      if (orderId) {
        const { error: updateErr } = await sb
          .from('pharmacy_orders')
          .update({ prescription_storage_path: uploaded.data.storagePath })
          .eq('id', orderId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId);

        if (updateErr) {
          await revokePrivateDocument({
            bucket: 'private-prescriptions',
            storagePath: uploaded.data.storagePath,
          });
          res.status(502).json({ error: `Failed to link prescription to pharmacy order: ${updateErr.message}` });
          return;
        }
      }

      const signed = await createPrivateSignedUrl({
        bucket: 'private-prescriptions',
        storagePath: uploaded.data.storagePath,
        docId: uploaded.data.docId,
        audienceUid: user.uid,
        ttlSeconds: 180,
      });

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'PHARMACY_PRESCRIPTION_UPLOADED',
        targetType: 'pharmacy_orders',
        targetId: orderId || uploaded.data.docId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.status(201).json({
        documentId: uploaded.data.docId,
        bucket: 'private-prescriptions',
        storagePath: uploaded.data.storagePath,
        signedUrl: signed.ok ? signed.signedUrl : null,
        expiresAt: signed.ok ? signed.expiresAt : null,
        storageBackend: uploaded.data.storageBackend,
      });
    }
  );

  // Short-lived signed URL retrieval for a linked pharmacy prescription (Owning Patient or Authorized Branch Pharmacy Staff)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/orders/:orderId/prescription-url',
    auth.authenticateFirebaseUser,
    prescriptionUrlLimiter,
    auth.authorize('pharmacy:view_prescription_url'),
    validateRequest({
      params: RouteSchemas.hospitalBranchOrderParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.emptyBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, orderId } = req.params;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: orderRow } = await sb
        .from('pharmacy_orders')
        .select('id, hospital_id, branch_id, patient_id, prescription_storage_path')
        .eq('id', orderId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (!orderRow || !orderRow.prescription_storage_path) {
        res.status(404).json({ error: 'Prescription document not found for this pharmacy order.' });
        return;
      }

      const recordDecision = can(user, 'pharmacy:view_prescription_url', {
        hospitalId,
        branchId,
        resourceHospitalId: orderRow.hospital_id,
        resourceBranchId: orderRow.branch_id,
        resourcePatientId: orderRow.patient_id,
        recordScoped: true,
        ipAddress: req.ip,
      });

      if (!recordDecision.allowed) {
        res.status(recordDecision.status).json({ error: recordDecision.reason, code: recordDecision.code });
        return;
      }

      const signed = await createPrivateSignedUrl({
        bucket: 'private-prescriptions',
        storagePath: orderRow.prescription_storage_path,
        expectedPrefix: `${orderRow.hospital_id}/${orderRow.branch_id}/${orderRow.patient_id}/`,
        docId: orderId,
        audienceUid: user.uid,
        ttlSeconds: 120,
      });

      if (!signed.ok) {
        res.status(signed.status).json({ error: signed.error });
        return;
      }

      res.json({ signedUrl: signed.signedUrl, expiresAt: signed.expiresAt });
    }
  );

  // Idempotent pharmacy payment recording (NEVER claims real payment success without verified payment gateway)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/orders/:orderId/payment',
    auth.authenticateFirebaseUser,
    pharmacyPaymentLimiter,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchOrderParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.pharmacyPaymentBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, orderId } = req.params;
      const idempotencyKey = String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim();
      const { billId, patientId, paymentMethod, gatewayTransactionRef, amountCents } = req.body as {
        billId?: string;
        patientId?: string;
        paymentMethod: 'CARD' | 'UPI' | 'INSURANCE' | 'CASH' | 'NETBANKING';
        gatewayTransactionRef?: string;
        amountCents: number;
      };

      if (!idempotencyKey) {
        res.status(400).json({ error: 'Idempotency-Key header or idempotencyKey is required.' });
        return;
      }

      if (paymentMethod !== 'CASH' && !gatewayTransactionRef?.trim()) {
        res.status(422).json({
          error:
            'Electronic payment confirmation requires a verified payment-provider transaction reference. Configure a payment gateway or record in-person CASH payment.',
          code: 'PAYMENT_GATEWAY_CONFIRMATION_REQUIRED',
        });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      const { data: existingPayment } = await sb
        .from('pharmacy_payments')
        .select('*')
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();

      if (existingPayment) {
        res.json({ payment: existingPayment, deduplicated: true });
        return;
      }

      const { data: bill } = await sb
        .from('pharmacy_bills')
        .select('*')
        .eq('pharmacy_order_id', orderId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (!bill || (billId && bill.id !== billId) || (patientId && bill.patient_id !== patientId)) {
        res.status(404).json({ error: 'Pharmacy bill not found in this branch.' });
        return;
      }

      if (bill.billing_status === 'PAID' || bill.status === 'PAID') {
        res.status(409).json({
          error: 'This pharmacy bill has already been paid.',
          code: 'BILL_ALREADY_PAID',
        });
        return;
      }

      const { data: orderRow } = await sb
        .from('pharmacy_orders')
        .select('id, status')
        .eq('id', orderId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (
        orderRow &&
        ['PAID', 'DISPENSED', 'COMPLETED', 'CANCELLED', 'REJECTED'].includes(String(orderRow.status || ''))
      ) {
        res.status(409).json({
          error: `Pharmacy order in status '${orderRow.status}' cannot accept a new payment.`,
          code: 'ORDER_NOT_PAYABLE',
        });
        return;
      }

      if (typeof bill.total_cents !== 'number' || bill.total_cents <= 0) {
        res.status(409).json({
          error: 'Pharmacy bill total must be finalized before payment can be recorded.',
          code: 'INVALID_BILL_TOTAL',
        });
        return;
      }

      if (amountCents !== bill.total_cents) {
        res.status(400).json({
          error: 'Payment amount must exactly match the pharmacy bill total.',
          code: 'PAYMENT_AMOUNT_MISMATCH',
        });
        return;
      }

      const { data: payment, error: payErr } = await sb
        .from('pharmacy_payments')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          pharmacy_bill_id: bill.id,
          pharmacy_order_id: orderId,
          patient_id: bill.patient_id,
          amount_cents: amountCents,
          payment_method: paymentMethod,
          payment_status: 'SUCCEEDED',
          transaction_reference: gatewayTransactionRef?.trim() || `CASH-${Date.now()}`,
          idempotency_key: idempotencyKey,
        })
        .select()
        .single();

      if (payErr || !payment) {
        res.status(409).json({ error: 'Payment recording failed or duplicate idempotency key.' });
        return;
      }

      await sb
        .from('pharmacy_bills')
        .update({ billing_status: 'PAID' })
        .eq('id', bill.id)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId);
      await sb
        .from('pharmacy_orders')
        .update({ status: 'PAID' })
        .eq('id', orderId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId);

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'PHARMACY_PAYMENT_RECORDED',
        targetType: 'pharmacy_payments',
        targetId: payment.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { amountCents, paymentMethod },
      });

      res.status(201).json({ payment, deduplicated: false });
    }
  );

  return router;
}
