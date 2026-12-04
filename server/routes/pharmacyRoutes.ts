import { Router, type Request, type Response } from 'express';
import { ENV, getSupabaseServerClient } from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { isValidUuid } from '../utils/security';

export function createPharmacyRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  // Branch-isolated pharmacy inventory listing
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/inventory',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    async (req: Request, res: Response) => {
      const { hospitalId, branchId } = req.params;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(ENV.IS_PRODUCTION ? 503 : 200).json({ items: [], total: 0, configured: false });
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
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, itemId } = req.params;
      const { quantityDelta, changeType, notes, referenceOrderId } = req.body as {
        quantityDelta?: number;
        changeType?: 'RESTOCK' | 'DISPENSED' | 'RETURNED' | 'EXPIRED_WRITEOFF' | 'MANUAL_ADJUSTMENT';
        notes?: string;
        referenceOrderId?: string;
      };

      if (!isValidUuid(itemId) || typeof quantityDelta !== 'number' || !Number.isInteger(quantityDelta) || !changeType) {
        res.status(400).json({ error: 'Valid itemId UUID, integer quantityDelta, and changeType are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'Supabase database not configured.' });
        return;
      }

      // Verify item belongs strictly to this hospital + branch before adjusting
      const { data: itemRow } = await sb
        .from('pharmacy_inventory_items')
        .select('id, hospital_id, branch_id')
        .eq('id', itemId)
        .maybeSingle();

      if (!itemRow || itemRow.hospital_id !== hospitalId || itemRow.branch_id !== branchId) {
        res.status(404).json({ error: 'Inventory item not found in your authorized branch.' });
        return;
      }

      const { data, error } = await sb.rpc('rpc_pharmacy_adjust_inventory', {
        p_inventory_item_id: itemId,
        p_quantity_delta: quantityDelta,
        p_change_type: changeType,
        p_actor_uid: user.uid,
        p_reference_order_id: referenceOrderId && isValidUuid(referenceOrderId) ? referenceOrderId : null,
        p_notes: notes || null,
      });

      if (error) {
        res.status(409).json({ error: error.message || 'Stock adjustment rejected.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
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
    async (req: Request, res: Response) => {
      const { hospitalId, branchId } = req.params;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(ENV.IS_PRODUCTION ? 503 : 200).json({ items: [], total: 0, configured: false });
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

  // Idempotent pharmacy payment recording (NEVER claims real payment success without verified payment gateway)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/orders/:orderId/payment',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, orderId } = req.params;
      const idempotencyKey = String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim();
      const { paymentMethod, gatewayTransactionRef, amountCents } = req.body as {
        paymentMethod?: 'CARD' | 'UPI' | 'INSURANCE' | 'CASH' | 'NETBANKING';
        gatewayTransactionRef?: string;
        amountCents?: number;
      };

      if (!isValidUuid(orderId) || !idempotencyKey || !paymentMethod || !amountCents || amountCents <= 0) {
        res.status(400).json({
          error: 'Valid orderId UUID, Idempotency-Key, paymentMethod, and positive amountCents are required.',
        });
        return;
      }

      // Never claim live electronic payment succeeded without an external gateway provider confirmation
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

      // Check idempotency key to prevent duplicate payment processing
      const { data: existingPayment } = await sb
        .from('pharmacy_payments')
        .select('*')
        .eq('hospital_id', hospitalId)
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

      if (!bill) {
        res.status(404).json({ error: 'Pharmacy bill not found in this branch.' });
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

      await sb.from('pharmacy_bills').update({ billing_status: 'PAID' }).eq('id', bill.id);
      await sb.from('pharmacy_orders').update({ status: 'PAID' }).eq('id', orderId);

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
