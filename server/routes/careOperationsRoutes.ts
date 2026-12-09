/**
 * Care-operations routes: doctor attendance, signed e-prescriptions,
 * missing-document requests/reminders, and invoices/billing.
 * All writes go through the server (service_role); every route is branch-scoped,
 * Zod-validated, rate-limited and audited.
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ENV, getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { RouteSchemas, uuidSchema, validateRequest } from '../services/authorizationPolicy';
import { createRateLimiter } from '../utils/security';

type Auth = ReturnType<typeof createAuthMiddleware>;

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).optional();
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const Schemas = {
  branchRx: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, rxId: uuidSchema }).strict(),
  branchReq: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, requestId: uuidSchema }).strict(),
  branchInvoice: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, invoiceId: uuidSchema }).strict(),
  idParam: z.object({ id: uuidSchema }).strict(),
  clockBody: z.object({ note: optText(300) }).strict(),
  reportQuery: z.object({ from: dateStr.optional(), to: dateStr.optional() }).strict(),
  rxBody: z
    .object({
      patientId: uuidSchema,
      appointmentId: uuidSchema.optional(),
      diagnosis: optText(500),
      advice: optText(1000),
      items: z
        .array(
          z
            .object({
              medicineName: text(120),
              dosage: text(60),
              frequency: text(60),
              durationDays: z.number().int().min(1).max(365),
              instructions: optText(200),
            })
            .strict()
        )
        .min(1)
        .max(20),
    })
    .strict(),
  rxListQuery: z.object({ patientId: uuidSchema.optional() }).strict(),
  voidBody: z.object({ reason: text(200) }).strict(),
  reqBody: z
    .object({
      patientId: uuidSchema,
      appointmentId: uuidSchema.optional(),
      documentLabel: z.string().trim().min(2).max(120),
      note: optText(300),
      dueDate: dateStr.optional(),
    })
    .strict(),
  reqListQuery: z.object({ status: z.enum(['OPEN', 'SUBMITTED', 'WAIVED']).optional() }).strict(),
  reqResolveBody: z.object({ status: z.enum(['SUBMITTED', 'WAIVED']) }).strict(),
  invoiceBody: z
    .object({
      patientId: uuidSchema,
      appointmentId: uuidSchema.optional(),
      items: z
        .array(
          z
            .object({
              description: text(160),
              quantity: z.number().int().min(1).max(1000),
              unitPriceCents: z.number().int().min(0).max(100_000_000),
            })
            .strict()
        )
        .min(1)
        .max(50),
      taxPercent: z.number().min(0).max(28).default(0),
      discountCents: z.number().int().min(0).max(1_000_000_000).default(0),
    })
    .strict(),
  invoiceListQuery: z.object({ status: z.enum(['UNPAID', 'PAID', 'VOID']).optional() }).strict(),
  profileBody: z
    .object({
      gstin: z.string().trim().toUpperCase().regex(GSTIN_RE, 'Invalid GSTIN format.').nullable().optional(),
      invoiceFooter: z.string().trim().max(300).nullable().optional(),
    })
    .strict(),
  payBody: z.object({ paymentMethod: z.enum(['CASH', 'CARD', 'UPI', 'INSURANCE', 'OTHER']) }).strict(),
};

export function canonicalRxPayload(rx: {
  rxCode: string;
  hospitalId: string;
  branchId: string;
  doctorId: string;
  patientId: string;
  signerLicense: string;
  signedAtIso: string;
  diagnosis: string | null;
  advice: string | null;
  items: Array<{ medicineName: string; dosage: string; frequency: string; durationDays: number; instructions: string | null }>;
}): string {
  return JSON.stringify([
    rx.rxCode, rx.hospitalId, rx.branchId, rx.doctorId, rx.patientId, rx.signerLicense, rx.signedAtIso,
    rx.diagnosis ?? '', rx.advice ?? '',
    rx.items.map((i) => [i.medicineName, i.dosage, i.frequency, i.durationDays, i.instructions ?? '']),
  ]);
}

export function signRx(payload: string): string {
  return crypto.createHmac('sha256', `rx-signature:${ENV.DOCUMENT_SIGNING_SECRET}`).update(payload).digest('hex');
}

export function computeInvoiceTotals(
  items: Array<{ quantity: number; unitPriceCents: number }>,
  taxPercent: number,
  discountCents: number
) {
  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPriceCents, 0);
  const tax = Math.round((subtotal * taxPercent) / 100);
  if (discountCents > subtotal + tax) return null;
  return { subtotal, tax, discount: discountCents, total: subtotal + tax - discountCents };
}

/** Hospitals operate in India: day boundaries and "today" follow IST, not UTC. */
export const IST_OFFSET = '+05:30';
export function todayIST(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
}

export interface SellerInfo {
  legalName: string; displayName: string; address: string; phone: string; email: string;
  gstin: string | null; footer: string | null; registrationNumber: string | null;
}

async function loadSellers(hospitalIds: string[]): Promise<Record<string, SellerInfo>> {
  const sb = getSupabaseServerClient();
  const out: Record<string, SellerInfo> = {};
  const ids = [...new Set(hospitalIds)];
  if (!sb || ids.length === 0) return out;
  const [{ data: hs }, { data: ps }] = await Promise.all([
    sb.from('hospitals').select('id, legal_name, display_name, address, district, state, pin_code, official_phone, official_email, mediflow_reg_number').in('id', ids),
    sb.from('hospital_billing_profiles').select('hospital_id, gstin, invoice_footer').in('hospital_id', ids),
  ]);
  for (const h of hs ?? []) {
    const p = (ps ?? []).find((x) => x.hospital_id === h.id);
    out[h.id] = {
      legalName: h.legal_name, displayName: h.display_name,
      address: [h.address, h.district, h.state, h.pin_code].filter(Boolean).join(', '),
      phone: h.official_phone, email: h.official_email,
      gstin: p?.gstin ?? null, footer: p?.invoice_footer ?? null, registrationNumber: h.mediflow_reg_number ?? null,
    };
  }
  return out;
}

const rid = (n: number) => crypto.randomBytes(n).toString('hex').toUpperCase();

export function createCareOperationsRouter(auth: Auth): Router {
  const router = Router();
  const base = '/api/hospitals/:hospitalId/branches/:branchId';
  const writeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 120, keyPrefix: 'care-write' });
  const clockLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 30, keyPrefix: 'care-clock' });
  const readLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 200, keyPrefix: 'care-read' });
  const remindLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 30, keyPrefix: 'care-remind' });

  const db = (res: Response) => {
    const sb = getSupabaseServerClient();
    if (!sb) res.status(503).json({ error: 'Database is not configured.' });
    return sb;
  };
  const audit = (req: Request, action: string, targetType: string, targetId: string, details: Record<string, unknown> = {}) =>
    recordAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.platformRole,
      action,
      targetType,
      targetId,
      hospitalId: req.params.hospitalId ?? null,
      branchId: req.params.branchId ?? null,
      outcome: 'SUCCESS',
      requestId: req.requestId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details,
    });

  /** The calling doctor's own record, verified against this hospital + branch. */
  const ownDoctor = async (req: Request, res: Response) => {
    const sb = db(res);
    if (!sb) return null;
    const doctorId = req.authUser!.doctorId;
    if (!doctorId) {
      res.status(403).json({ error: 'No doctor profile is linked to this account.' });
      return null;
    }
    const { data } = await sb
      .from('doctors')
      .select('id, hospital_id, branch_id, full_name, license_number, active')
      .eq('id', doctorId)
      .maybeSingle();
    if (!data || data.hospital_id !== req.params.hospitalId || data.branch_id !== req.params.branchId || !data.active) {
      res.status(403).json({ error: 'Doctor profile does not belong to this branch.' });
      return null;
    }
    return data as { id: string; hospital_id: string; branch_id: string; full_name: string; license_number: string };
  };

  /** Patient must be approved at this hospital. */
  const patientApproved = async (hospitalId: string, patientId: string) => {
    const sb = getSupabaseServerClient();
    if (!sb) return false;
    const { data } = await sb
      .from('patient_hospital_registrations')
      .select('id')
      .eq('hospital_id', hospitalId)
      .eq('patient_id', patientId)
      .eq('registration_status', 'APPROVED')
      .eq('active', true)
      .is('revoked_at', null)
      .limit(1);
    return Boolean(data && data.length);
  };

  const appointmentInBranch = async (req: Request, appointmentId: string, patientId: string) => {
    const sb = getSupabaseServerClient();
    if (!sb) return false;
    const { data } = await sb
      .from('appointments')
      .select('id')
      .eq('id', appointmentId)
      .eq('hospital_id', req.params.hospitalId)
      .eq('branch_id', req.params.branchId)
      .eq('patient_id', patientId)
      .maybeSingle();
    return Boolean(data);
  };

  // ─────────────────────────── 1. DOCTOR ATTENDANCE ───────────────────────────
  router.post(
    `${base}/attendance/clock-in`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor']),
    clockLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.clockBody }),
    async (req: Request, res: Response) => {
      const doc = await ownDoctor(req, res);
      if (!doc) return;
      const sb = getSupabaseServerClient()!;
      const { data, error } = await sb
        .from('doctor_attendance_logs')
        .insert({
          hospital_id: doc.hospital_id,
          branch_id: doc.branch_id,
          doctor_id: doc.id,
          note: (req.body as { note?: string }).note ?? null,
        })
        .select('*')
        .single();
      if (error) {
        if ((error as { code?: string }).code === '23505') {
          res.status(409).json({ error: 'You are already clocked in.' });
          return;
        }
        res.status(502).json({ error: 'Could not clock in.' });
        return;
      }
      await audit(req, 'DOCTOR_CLOCK_IN', 'doctor_attendance_logs', data.id);
      res.status(201).json({ session: data });
    }
  );

  router.post(
    `${base}/attendance/clock-out`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor']),
    clockLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.clockBody }),
    async (req: Request, res: Response) => {
      const doc = await ownDoctor(req, res);
      if (!doc) return;
      const sb = getSupabaseServerClient()!;
      const { data: open } = await sb
        .from('doctor_attendance_logs')
        .select('id, clock_in_at')
        .eq('doctor_id', doc.id)
        .is('clock_out_at', null)
        .maybeSingle();
      if (!open) {
        res.status(409).json({ error: 'You are not clocked in.' });
        return;
      }
      const now = new Date();
      if (now.getTime() <= new Date(open.clock_in_at).getTime()) now.setTime(new Date(open.clock_in_at).getTime() + 1000);
      const note = (req.body as { note?: string }).note;
      const { data, error } = await sb
        .from('doctor_attendance_logs')
        .update({ clock_out_at: now.toISOString(), ...(note ? { note } : {}) })
        .eq('id', open.id)
        .is('clock_out_at', null)
        .select('*')
        .single();
      if (error) {
        res.status(502).json({ error: 'Could not clock out.' });
        return;
      }
      await audit(req, 'DOCTOR_CLOCK_OUT', 'doctor_attendance_logs', data.id);
      res.json({ session: data });
    }
  );

  router.get(
    `${base}/attendance/me`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor']),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const doc = await ownDoctor(req, res);
      if (!doc) return;
      const sb = getSupabaseServerClient()!;
      const { data, error } = await sb
        .from('doctor_attendance_logs')
        .select('id, clock_in_at, clock_out_at, note')
        .eq('doctor_id', doc.id)
        .order('clock_in_at', { ascending: false })
        .limit(30);
      if (error) {
        res.status(502).json({ error: 'Could not load attendance.' });
        return;
      }
      const sessions = data ?? [];
      res.json({ open: sessions.find((s) => !s.clock_out_at) ?? null, sessions });
    }
  );

  router.get(
    `${base}/attendance/report`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin']),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: Schemas.reportQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { hospitalId, branchId } = req.params;
      const q = req.query as { from?: string; to?: string };
      const to = q.to ? new Date(`${q.to}T23:59:59.999${IST_OFFSET}`) : new Date();
      const from = q.from ? new Date(`${q.from}T00:00:00.000${IST_OFFSET}`) : new Date(to.getTime() - 7 * 86400000);
      if (from > to || to.getTime() - from.getTime() > 93 * 86400000) {
        res.status(400).json({ error: 'Date range must be valid and at most 93 days.' });
        return;
      }
      const { data: logs, error } = await sb
        .from('doctor_attendance_logs')
        .select('id, doctor_id, clock_in_at, clock_out_at')
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .gte('clock_in_at', from.toISOString())
        .lte('clock_in_at', to.toISOString())
        .order('clock_in_at', { ascending: false })
        .limit(2000);
      if (error) {
        res.status(502).json({ error: 'Could not load attendance report.' });
        return;
      }
      const { data: docs } = await sb
        .from('doctors')
        .select('id, full_name, specialization')
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId);
      const nowMs = Date.now();
      const byDoctor = new Map<string, { doctorId: string; name: string; specialization: string; sessions: number; minutes: number; clockedIn: boolean }>();
      for (const d of docs ?? []) {
        byDoctor.set(d.id, { doctorId: d.id, name: d.full_name, specialization: d.specialization, sessions: 0, minutes: 0, clockedIn: false });
      }
      for (const l of logs ?? []) {
        const row = byDoctor.get(l.doctor_id);
        if (!row) continue;
        const end = l.clock_out_at ? new Date(l.clock_out_at).getTime() : nowMs;
        row.sessions += 1;
        row.minutes += Math.max(0, Math.round((end - new Date(l.clock_in_at).getTime()) / 60000));
        if (!l.clock_out_at) row.clockedIn = true;
      }
      res.json({ from: from.toISOString(), to: to.toISOString(), doctors: [...byDoctor.values()], sessions: logs ?? [] });
    }
  );

  // ─────────────────────────── 2. E-PRESCRIPTIONS ───────────────────────────
  router.post(
    `${base}/prescriptions`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor']),
    writeLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.rxBody }),
    async (req: Request, res: Response) => {
      const doc = await ownDoctor(req, res);
      if (!doc) return;
      const sb = getSupabaseServerClient()!;
      const body = req.body as z.infer<typeof Schemas.rxBody>;
      const { hospitalId, branchId } = req.params;
      if (!(await patientApproved(hospitalId, body.patientId))) {
        res.status(404).json({ error: 'Patient not found at this hospital.' });
        return;
      }
      if (body.appointmentId && !(await appointmentInBranch(req, body.appointmentId, body.patientId))) {
        res.status(404).json({ error: 'Appointment not found for this patient in this branch.' });
        return;
      }
      const items = body.items.map((i) => ({ ...i, instructions: i.instructions ?? null }));
      const signedAt = new Date();
      const rxCode = `RX-${rid(4)}`;
      const signature = signRx(
        canonicalRxPayload({
          rxCode, hospitalId, branchId, doctorId: doc.id, patientId: body.patientId,
          signerLicense: doc.license_number, signedAtIso: signedAt.toISOString(),
          diagnosis: body.diagnosis ?? null, advice: body.advice ?? null, items,
        })
      );
      const { data: rx, error } = await sb
        .from('e_prescriptions')
        .insert({
          hospital_id: hospitalId, branch_id: branchId, doctor_id: doc.id, patient_id: body.patientId,
          appointment_id: body.appointmentId ?? null, rx_code: rxCode,
          diagnosis: body.diagnosis ?? null, advice: body.advice ?? null,
          signed_by_uid: req.authUser!.uid, signer_name: doc.full_name, signer_license: doc.license_number,
          signed_at: signedAt.toISOString(), signature_hash: signature,
        })
        .select('*')
        .single();
      if (error || !rx) {
        res.status(502).json({ error: 'Could not issue prescription.' });
        return;
      }
      const { error: itemErr } = await sb.from('e_prescription_items').insert(
        items.map((i, idx) => ({
          prescription_id: rx.id, position: idx + 1, medicine_name: i.medicineName, dosage: i.dosage,
          frequency: i.frequency, duration_days: i.durationDays, instructions: i.instructions,
        }))
      );
      if (itemErr) {
        await sb.from('e_prescriptions').update({ status: 'VOID', void_reason: 'system: items failed to save', voided_at: new Date().toISOString() }).eq('id', rx.id);
        res.status(502).json({ error: 'Could not save prescription items; nothing was issued.' });
        return;
      }
      await audit(req, 'PRESCRIPTION_ISSUED', 'e_prescriptions', rx.id, { rxCode, itemCount: items.length });
      res.status(201).json({ prescription: { ...rx, items } });
    }
  );

  const loadRx = async (hospitalId: string, branchId: string, rxId: string) => {
    const sb = getSupabaseServerClient()!;
    const { data: rx } = await sb.from('e_prescriptions').select('*').eq('id', rxId).eq('hospital_id', hospitalId).eq('branch_id', branchId).maybeSingle();
    if (!rx) return null;
    const { data: items } = await sb.from('e_prescription_items').select('*').eq('prescription_id', rxId).order('position');
    return { rx, items: items ?? [] };
  };

  const verifyRx = (rx: any, items: any[]) => {
    const expected = signRx(
      canonicalRxPayload({
        rxCode: rx.rx_code, hospitalId: rx.hospital_id, branchId: rx.branch_id, doctorId: rx.doctor_id,
        patientId: rx.patient_id, signerLicense: rx.signer_license, signedAtIso: new Date(rx.signed_at).toISOString(),
        diagnosis: rx.diagnosis, advice: rx.advice,
        items: items.map((i) => ({ medicineName: i.medicine_name, dosage: i.dosage, frequency: i.frequency, durationDays: i.duration_days, instructions: i.instructions })),
      })
    );
    const a = Buffer.from(expected);
    const b = Buffer.from(String(rx.signature_hash));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  router.get(
    `${base}/prescriptions`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor', 'hospital_admin', 'pharmacist']),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: Schemas.rxListQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { hospitalId, branchId } = req.params;
      let q = sb.from('e_prescriptions').select('*').eq('hospital_id', hospitalId).eq('branch_id', branchId).order('created_at', { ascending: false }).limit(50);
      const pid = (req.query as { patientId?: string }).patientId;
      if (pid) q = q.eq('patient_id', pid);
      if (req.authUser!.platformRole === 'doctor' && req.authUser!.doctorId) q = q.eq('doctor_id', req.authUser!.doctorId);
      const { data, error } = await q;
      if (error) {
        res.status(502).json({ error: 'Could not load prescriptions.' });
        return;
      }
      const ids = (data ?? []).map((r) => r.id);
      const { data: items } = ids.length ? await sb.from('e_prescription_items').select('*').in('prescription_id', ids).order('position') : { data: [] as any[] };
      res.json({ prescriptions: (data ?? []).map((r) => ({ ...r, items: (items ?? []).filter((i: any) => i.prescription_id === r.id) })) });
    }
  );

  router.get(
    `${base}/prescriptions/:rxId/verify`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor', 'hospital_admin', 'pharmacist']),
    readLimiter,
    validateRequest({ params: Schemas.branchRx, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      if (!db(res)) return;
      const found = await loadRx(req.params.hospitalId, req.params.branchId, req.params.rxId);
      if (!found) {
        res.status(404).json({ error: 'Prescription not found in this branch.' });
        return;
      }
      res.json({
        valid: verifyRx(found.rx, found.items) && found.rx.status === 'ISSUED',
        signatureIntact: verifyRx(found.rx, found.items),
        status: found.rx.status,
        rxCode: found.rx.rx_code,
        signer: found.rx.signer_name,
        signedAt: found.rx.signed_at,
        items: found.items,
      });
    }
  );

  router.post(
    `${base}/prescriptions/:rxId/void`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['doctor', 'hospital_admin']),
    writeLimiter,
    validateRequest({ params: Schemas.branchRx, query: RouteSchemas.emptyQuery, body: Schemas.voidBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const found = await loadRx(req.params.hospitalId, req.params.branchId, req.params.rxId);
      if (!found) {
        res.status(404).json({ error: 'Prescription not found in this branch.' });
        return;
      }
      if (req.authUser!.platformRole === 'doctor' && found.rx.doctor_id !== req.authUser!.doctorId) {
        res.status(403).json({ error: 'Only the issuing doctor or a hospital admin can void this prescription.' });
        return;
      }
      if (found.rx.status === 'VOID') {
        res.status(409).json({ error: 'Prescription is already void.' });
        return;
      }
      const { error } = await sb
        .from('e_prescriptions')
        .update({ status: 'VOID', void_reason: (req.body as { reason: string }).reason, voided_at: new Date().toISOString() })
        .eq('id', found.rx.id);
      if (error) {
        res.status(502).json({ error: 'Could not void prescription.' });
        return;
      }
      await audit(req, 'PRESCRIPTION_VOIDED', 'e_prescriptions', found.rx.id);
      res.json({ ok: true });
    }
  );

  // ─────────────────────── 3. DOCUMENT REQUESTS + REMINDERS ───────────────────────
  const REQ_ROLES: Array<'receptionist' | 'doctor' | 'hospital_admin'> = ['receptionist', 'doctor', 'hospital_admin'];

  router.post(
    `${base}/document-requests`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(REQ_ROLES),
    writeLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.reqBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const b = req.body as z.infer<typeof Schemas.reqBody>;
      const { hospitalId, branchId } = req.params;
      if (!(await patientApproved(hospitalId, b.patientId))) {
        res.status(404).json({ error: 'Patient not found at this hospital.' });
        return;
      }
      if (b.appointmentId && !(await appointmentInBranch(req, b.appointmentId, b.patientId))) {
        res.status(404).json({ error: 'Appointment not found for this patient in this branch.' });
        return;
      }
      const { data, error } = await sb
        .from('patient_document_requests')
        .insert({
          hospital_id: hospitalId, branch_id: branchId, patient_id: b.patientId,
          appointment_id: b.appointmentId ?? null, document_label: b.documentLabel,
          note: b.note ?? null, due_date: b.dueDate ?? null,
          requested_by_uid: req.authUser!.uid, requested_by_role: req.authUser!.platformRole,
        })
        .select('*')
        .single();
      if (error) {
        res.status(502).json({ error: 'Could not create document request.' });
        return;
      }
      await audit(req, 'DOCUMENT_REQUESTED', 'patient_document_requests', data.id, { label: b.documentLabel });
      res.status(201).json({ request: data });
    }
  );

  router.get(
    `${base}/document-requests`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(REQ_ROLES),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: Schemas.reqListQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const status = (req.query as { status?: string }).status ?? 'OPEN';
      const { data, error } = await sb
        .from('patient_document_requests')
        .select('*')
        .eq('hospital_id', req.params.hospitalId)
        .eq('branch_id', req.params.branchId)
        .eq('status', status)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) {
        res.status(502).json({ error: 'Could not load document requests.' });
        return;
      }
      const today = todayIST();
      res.json({ requests: (data ?? []).map((r) => ({ ...r, overdue: r.status === 'OPEN' && !!r.due_date && r.due_date < today })) });
    }
  );

  router.post(
    `${base}/document-requests/:requestId/resolve`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(REQ_ROLES),
    writeLimiter,
    validateRequest({ params: Schemas.branchReq, query: RouteSchemas.emptyQuery, body: Schemas.reqResolveBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { data, error } = await sb
        .from('patient_document_requests')
        .update({ status: (req.body as { status: string }).status, resolved_by_uid: req.authUser!.uid, resolved_at: new Date().toISOString() })
        .eq('id', req.params.requestId)
        .eq('hospital_id', req.params.hospitalId)
        .eq('branch_id', req.params.branchId)
        .eq('status', 'OPEN')
        .select('id')
        .maybeSingle();
      if (error || !data) {
        res.status(404).json({ error: 'Open document request not found in this branch.' });
        return;
      }
      await audit(req, 'DOCUMENT_REQUEST_RESOLVED', 'patient_document_requests', data.id, { status: (req.body as { status: string }).status });
      res.json({ ok: true });
    }
  );

  router.post(
    `${base}/document-requests/:requestId/remind`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(REQ_ROLES),
    remindLimiter,
    validateRequest({ params: Schemas.branchReq, query: RouteSchemas.emptyQuery, body: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { data: r } = await sb
        .from('patient_document_requests')
        .select('id, reminder_count, last_reminded_at, status')
        .eq('id', req.params.requestId)
        .eq('hospital_id', req.params.hospitalId)
        .eq('branch_id', req.params.branchId)
        .maybeSingle();
      if (!r || r.status !== 'OPEN') {
        res.status(404).json({ error: 'Open document request not found in this branch.' });
        return;
      }
      if (r.last_reminded_at && Date.now() - new Date(r.last_reminded_at).getTime() < 6 * 3600 * 1000) {
        res.status(429).json({ error: 'A reminder was already sent in the last 6 hours.' });
        return;
      }
      if (r.reminder_count >= 50) {
        res.status(409).json({ error: 'Reminder limit reached.' });
        return;
      }
      await sb
        .from('patient_document_requests')
        .update({ reminder_count: r.reminder_count + 1, last_reminded_at: new Date().toISOString() })
        .eq('id', r.id);
      await audit(req, 'DOCUMENT_REMINDER_SENT', 'patient_document_requests', r.id);
      res.json({ ok: true, reminderCount: r.reminder_count + 1 });
    }
  );

  // ─────────────────────────── 4. INVOICES + BILLING ───────────────────────────
  const BILL_ROLES: Array<'receptionist' | 'hospital_admin'> = ['receptionist', 'hospital_admin'];

  router.post(
    `${base}/invoices`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(BILL_ROLES),
    writeLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.invoiceBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const b = req.body as z.infer<typeof Schemas.invoiceBody>;
      const { hospitalId, branchId } = req.params;
      if (!(await patientApproved(hospitalId, b.patientId))) {
        res.status(404).json({ error: 'Patient not found at this hospital.' });
        return;
      }
      if (b.appointmentId && !(await appointmentInBranch(req, b.appointmentId, b.patientId))) {
        res.status(404).json({ error: 'Appointment not found for this patient in this branch.' });
        return;
      }
      const totals = computeInvoiceTotals(b.items, b.taxPercent, b.discountCents);
      if (!totals) {
        res.status(400).json({ error: 'Discount cannot exceed the invoice total.' });
        return;
      }
      const sellers = await loadSellers([hospitalId]);
      let invoice: any = null;
      for (let attempt = 0; attempt < 3 && !invoice; attempt++) {
        const stamp = todayIST().replace(/-/g, '');
        const { data, error } = await sb
          .from('invoices')
          .insert({
            hospital_id: hospitalId, branch_id: branchId, patient_id: b.patientId,
            appointment_id: b.appointmentId ?? null, invoice_number: `INV-${stamp}-${rid(3)}`,
            subtotal_cents: totals.subtotal, tax_cents: totals.tax, discount_cents: totals.discount, total_cents: totals.total,
            issued_by_uid: req.authUser!.uid, issued_by_role: req.authUser!.platformRole,
            seller_snapshot: sellers[hospitalId] ?? null,
          })
          .select('*')
          .single();
        if (!error) invoice = data;
        else if ((error as { code?: string }).code !== '23505') break;
      }
      if (!invoice) {
        res.status(502).json({ error: 'Could not create invoice.' });
        return;
      }
      const { error: itemErr } = await sb.from('invoice_line_items').insert(
        b.items.map((i, idx) => ({
          invoice_id: invoice.id, position: idx + 1, description: i.description, quantity: i.quantity,
          unit_price_cents: i.unitPriceCents, line_total_cents: i.quantity * i.unitPriceCents,
        }))
      );
      if (itemErr) {
        await sb.from('invoices').update({ status: 'VOID', void_reason: 'system: items failed to save' }).eq('id', invoice.id);
        res.status(502).json({ error: 'Could not save invoice items; invoice voided.' });
        return;
      }
      await audit(req, 'INVOICE_CREATED', 'invoices', invoice.id, { total: totals.total });
      res.status(201).json({ invoice: { ...invoice, items: b.items } });
    }
  );

  router.get(
    `${base}/invoices`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(BILL_ROLES),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: Schemas.invoiceListQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      let q = sb.from('invoices').select('*').eq('hospital_id', req.params.hospitalId).eq('branch_id', req.params.branchId).order('created_at', { ascending: false }).limit(100);
      const status = (req.query as { status?: string }).status;
      if (status) q = q.eq('status', status);
      const { data, error } = await q;
      if (error) {
        res.status(502).json({ error: 'Could not load invoices.' });
        return;
      }
      res.json({ invoices: data ?? [] });
    }
  );

  router.post(
    `${base}/invoices/:invoiceId/pay`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(BILL_ROLES),
    writeLimiter,
    validateRequest({ params: Schemas.branchInvoice, query: RouteSchemas.emptyQuery, body: Schemas.payBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { data, error } = await sb
        .from('invoices')
        .update({ status: 'PAID', paid_at: new Date().toISOString(), payment_method: (req.body as { paymentMethod: string }).paymentMethod })
        .eq('id', req.params.invoiceId)
        .eq('hospital_id', req.params.hospitalId)
        .eq('branch_id', req.params.branchId)
        .eq('status', 'UNPAID')
        .select('id, total_cents')
        .maybeSingle();
      if (error || !data) {
        res.status(404).json({ error: 'Unpaid invoice not found in this branch.' });
        return;
      }
      await audit(req, 'INVOICE_PAID', 'invoices', data.id, { total: data.total_cents });
      res.json({ ok: true });
    }
  );

  router.post(
    `${base}/invoices/:invoiceId/void`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin']),
    writeLimiter,
    validateRequest({ params: Schemas.branchInvoice, query: RouteSchemas.emptyQuery, body: Schemas.voidBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { data, error } = await sb
        .from('invoices')
        .update({ status: 'VOID', void_reason: (req.body as { reason: string }).reason })
        .eq('id', req.params.invoiceId)
        .eq('hospital_id', req.params.hospitalId)
        .eq('branch_id', req.params.branchId)
        .eq('status', 'UNPAID')
        .select('id')
        .maybeSingle();
      if (error || !data) {
        res.status(404).json({ error: 'Unpaid invoice not found in this branch.' });
        return;
      }
      await audit(req, 'INVOICE_VOIDED', 'invoices', data.id);
      res.json({ ok: true });
    }
  );

  router.get(
    `${base}/billing/summary`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin']),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: Schemas.reportQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const q = req.query as { from?: string; to?: string };
      const to = q.to ? new Date(`${q.to}T23:59:59.999${IST_OFFSET}`) : new Date();
      const from = q.from ? new Date(`${q.from}T00:00:00.000${IST_OFFSET}`) : new Date(to.getTime() - 30 * 86400000);
      const { data, error } = await sb
        .from('invoices')
        .select('status, total_cents, payment_method')
        .eq('hospital_id', req.params.hospitalId)
        .eq('branch_id', req.params.branchId)
        .gte('created_at', from.toISOString())
        .lte('created_at', to.toISOString())
        .limit(5000);
      if (error) {
        res.status(502).json({ error: 'Could not load billing summary.' });
        return;
      }
      const sum = { paidCents: 0, unpaidCents: 0, voidCount: 0, invoiceCount: (data ?? []).length, byMethod: {} as Record<string, number> };
      for (const r of data ?? []) {
        if (r.status === 'PAID') {
          sum.paidCents += Number(r.total_cents);
          if (r.payment_method) sum.byMethod[r.payment_method] = (sum.byMethod[r.payment_method] ?? 0) + Number(r.total_cents);
        } else if (r.status === 'UNPAID') sum.unpaidCents += Number(r.total_cents);
        else sum.voidCount += 1;
      }
      res.json({ from: from.toISOString(), to: to.toISOString(), ...sum });
    }
  );

  // ─────────────────────────── BILLING PROFILE ───────────────────────────
  router.get(
    `${base}/billing-profile`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'receptionist', 'doctor', 'pharmacist']),
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      if (!db(res)) return;
      const seller = (await loadSellers([req.params.hospitalId]))[req.params.hospitalId];
      if (!seller) {
        res.status(404).json({ error: 'Hospital not found.' });
        return;
      }
      res.json({ seller });
    }
  );

  router.put(
    `${base}/billing-profile`,
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin']),
    writeLimiter,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.profileBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const b = req.body as { gstin?: string | null; invoiceFooter?: string | null };
      const { error } = await sb.from('hospital_billing_profiles').upsert(
        {
          hospital_id: req.params.hospitalId,
          gstin: b.gstin || null,
          invoice_footer: b.invoiceFooter || null,
          updated_by_uid: req.authUser!.uid,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'hospital_id' }
      );
      if (error) {
        res.status(502).json({ error: 'Could not save billing profile.' });
        return;
      }
      await audit(req, 'BILLING_PROFILE_UPDATED', 'hospital_billing_profiles', req.params.hospitalId, { gstinSet: Boolean(b.gstin) });
      res.json({ seller: (await loadSellers([req.params.hospitalId]))[req.params.hospitalId] });
    }
  );

  // ─────────────────────────── PATIENT (own data only) ───────────────────────────
  const patientOnly = (req: Request, res: Response): string | null => {
    const u = req.authUser!;
    if (u.platformRole !== 'patient' || !u.patientId) {
      res.status(403).json({ error: 'Patient account required.' });
      return null;
    }
    return u.patientId;
  };

  router.get(
    '/api/patients/me/prescriptions',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data: rxs, error } = await sb.from('e_prescriptions').select('*').eq('patient_id', pid).order('created_at', { ascending: false }).limit(50);
      if (error) {
        res.status(502).json({ error: 'Could not load prescriptions.' });
        return;
      }
      const ids = (rxs ?? []).map((r) => r.id);
      const { data: items } = ids.length ? await sb.from('e_prescription_items').select('*').in('prescription_id', ids).order('position') : { data: [] as any[] };
      const sellers = await loadSellers((rxs ?? []).map((r) => r.hospital_id));
      res.json({
        prescriptions: (rxs ?? []).map((r) => {
          const its = (items ?? []).filter((i: any) => i.prescription_id === r.id);
          return { ...r, items: its, signatureIntact: verifyRx(r, its), seller: sellers[r.hospital_id] ?? null };
        }),
      });
    }
  );

  router.get(
    '/api/patients/me/document-requests',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data, error } = await sb.from('patient_document_requests').select('id, hospital_id, document_label, note, due_date, status, appointment_id, created_at').eq('patient_id', pid).eq('status', 'OPEN').order('created_at', { ascending: false }).limit(50);
      if (error) {
        res.status(502).json({ error: 'Could not load document requests.' });
        return;
      }
      const today = todayIST();
      res.json({ requests: (data ?? []).map((r) => ({ ...r, overdue: !!r.due_date && r.due_date < today })) });
    }
  );

  router.post(
    '/api/patients/me/document-requests/:id/submit',
    auth.authenticateFirebaseUser,
    writeLimiter,
    validateRequest({ params: Schemas.idParam, query: RouteSchemas.emptyQuery, body: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data, error } = await sb
        .from('patient_document_requests')
        .update({ status: 'SUBMITTED', resolved_at: new Date().toISOString(), resolved_by_uid: req.authUser!.uid })
        .eq('id', req.params.id)
        .eq('patient_id', pid)
        .eq('status', 'OPEN')
        .select('id, hospital_id, branch_id')
        .maybeSingle();
      if (error || !data) {
        res.status(404).json({ error: 'Open document request not found.' });
        return;
      }
      await recordAuditLog({
        actorUid: req.authUser!.uid, actorEmail: req.authUser!.email, actorRole: 'patient',
        action: 'DOCUMENT_REQUEST_SUBMITTED', targetType: 'patient_document_requests', targetId: data.id,
        hospitalId: data.hospital_id, branchId: data.branch_id, outcome: 'SUCCESS', requestId: req.requestId,
        ipAddress: req.ip, userAgent: req.get('user-agent'),
      });
      res.json({ ok: true });
    }
  );

  router.get(
    '/api/patients/me/invoices',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data: invs, error } = await sb.from('invoices').select('*').eq('patient_id', pid).order('created_at', { ascending: false }).limit(50);
      if (error) {
        res.status(502).json({ error: 'Could not load invoices.' });
        return;
      }
      const ids = (invs ?? []).map((i) => i.id);
      const { data: items } = ids.length ? await sb.from('invoice_line_items').select('*').in('invoice_id', ids).order('position') : { data: [] as any[] };
      res.json({ invoices: (invs ?? []).map((i) => ({ ...i, items: (items ?? []).filter((x: any) => x.invoice_id === i.id) })) });
    }
  );

  return router;
}
