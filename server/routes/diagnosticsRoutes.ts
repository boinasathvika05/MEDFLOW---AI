/**
 * Diagnostic reports (appear in the patient's profile) and ABHA linking (ABDM-ready data layer).
 * Writes go through the server only; every route is branch-scoped, validated, rate-limited and audited.
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { RouteSchemas, uuidSchema, validateRequest } from '../services/authorizationPolicy';
import { buildDiagnosticReportBundle, flagForResult } from '../services/fhirService';
import { createRateLimiter } from '../utils/security';

type Auth = ReturnType<typeof createAuthMiddleware>;

export const ABHA_NUMBER_RE = /^[0-9]{2}-[0-9]{4}-[0-9]{4}-[0-9]{4}$/;
export const ABHA_ADDRESS_RE = /^[a-z0-9][a-z0-9._-]{2,30}@(abdm|sbx)$/;

const resultRow = z
  .object({
    parameter: z.string().trim().min(1).max(80),
    value: z.union([z.string().trim().min(1).max(120), z.number().finite()]),
    unit: z.string().trim().max(30).optional(),
    refLow: z.number().finite().optional(),
    refHigh: z.number().finite().optional(),
  })
  .strict();

const Schemas = {
  branchReport: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, reportId: uuidSchema }).strict(),
  reportParam: z.object({ reportId: uuidSchema }).strict(),
  listQuery: z.object({ patientId: uuidSchema.optional() }).strict(),
  issueBody: z
    .object({
      patientId: uuidSchema,
      appointmentId: uuidSchema.optional(),
      testName: z.string().trim().min(2).max(120),
      category: z.enum(['PATHOLOGY', 'RADIOLOGY', 'CARDIOLOGY', 'OTHER']).default('PATHOLOGY'),
      results: z.array(resultRow).max(60).default([]),
      conclusion: z.string().trim().max(2000).optional(),
      supersedesId: uuidSchema.optional(),
    })
    .strict()
    .refine((b) => b.results.length > 0 || !!b.conclusion, { message: 'Add at least one result or a conclusion.' }),
  retractBody: z.object({ reason: z.string().trim().min(3).max(200) }).strict(),
  abhaBody: z
    .object({
      abhaNumber: z.string().trim().regex(ABHA_NUMBER_RE, 'ABHA number looks like 12-3456-7890-1234').nullable().optional(),
      abhaAddress: z.string().trim().toLowerCase().regex(ABHA_ADDRESS_RE, 'ABHA address looks like name@abdm').nullable().optional(),
    })
    .strict()
    .refine((b) => !!b.abhaNumber || !!b.abhaAddress, { message: 'Enter an ABHA number or address.' }),
};

export function createDiagnosticsRouter(auth: Auth): Router {
  const router = Router();
  const base = '/api/hospitals/:hospitalId/branches/:branchId';
  const writeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 120, keyPrefix: 'diag-write' });
  const readLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 200, keyPrefix: 'diag-read' });

  const db = (res: Response) => {
    const sb = getSupabaseServerClient();
    if (!sb) res.status(503).json({ error: 'Database is not configured.' });
    return sb;
  };
  const audit = (req: Request, action: string, targetId: string, hospitalId: string | null, branchId: string | null, details: Record<string, unknown> = {}) =>
    recordAuditLog({
      actorUid: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.platformRole,
      action,
      targetType: 'diagnostic_reports',
      targetId,
      hospitalId,
      branchId,
      outcome: 'SUCCESS',
      requestId: req.requestId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details,
    });

  const patientOnly = (req: Request, res: Response): string | null => {
    const u = req.authUser!;
    if (u.platformRole !== 'patient' || !u.patientId) {
      res.status(403).json({ error: 'Patient account required.' });
      return null;
    }
    return u.patientId;
  };

  type Row = {
    id: string; hospital_id: string; branch_id: string; patient_id: string; report_code: string; test_name: string;
    category: string; status: string; results: unknown; conclusion: string | null; issued_by_name: string; issued_at: string;
  };

  const buildFhir = async (row: Row) => {
    const sb = getSupabaseServerClient();
    if (!sb) return null;
    const [{ data: p }, { data: h }, { data: abha }] = await Promise.all([
      sb.from('patients').select('id, full_name, gender, date_of_birth, phone').eq('id', row.patient_id).maybeSingle(),
      sb.from('hospitals').select('id, name').eq('id', row.hospital_id).maybeSingle(),
      sb.from('patient_abha_links').select('abha_number, abha_address').eq('patient_id', row.patient_id).maybeSingle(),
    ]);
    if (!p || !h) return null;
    return buildDiagnosticReportBundle({
      reportId: row.id,
      reportCode: row.report_code,
      testName: row.test_name,
      category: row.category,
      issuedAt: row.issued_at,
      conclusion: row.conclusion,
      results: (Array.isArray(row.results) ? row.results : []) as never,
      patient: { id: p.id, name: p.full_name, gender: p.gender, dateOfBirth: p.date_of_birth, phone: p.phone, abhaNumber: abha?.abha_number ?? null, abhaAddress: abha?.abha_address ?? null },
      practitioner: { name: row.issued_by_name },
      organization: { id: h.id, name: h.name },
    });
  };

  // ── Staff: issue a report (appears in the patient's profile immediately)
  router.post(
    `${base}/diagnostic-reports`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireBranchAccess(['hospital_admin', 'doctor']),
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.issueBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { hospitalId, branchId } = req.params;
      const b = req.body as z.infer<typeof Schemas.issueBody>;
      const { data: reg } = await sb
        .from('patient_hospital_registrations')
        .select('id')
        .eq('hospital_id', hospitalId)
        .eq('patient_id', b.patientId)
        .eq('registration_status', 'APPROVED')
        .eq('active', true)
        .is('revoked_at', null)
        .limit(1);
      if (!reg?.length) {
        res.status(403).json({ error: 'This patient is not approved at this hospital.' });
        return;
      }
      if (b.appointmentId) {
        const { data: a } = await sb.from('appointments').select('id').eq('id', b.appointmentId).eq('hospital_id', hospitalId).eq('branch_id', branchId).eq('patient_id', b.patientId).maybeSingle();
        if (!a) {
          res.status(400).json({ error: 'Appointment does not belong to this patient and branch.' });
          return;
        }
      }
      let supersedes: { id: string; status: string } | null = null;
      if (b.supersedesId) {
        const { data: old } = await sb.from('diagnostic_reports').select('id, status, hospital_id, branch_id, patient_id').eq('id', b.supersedesId).maybeSingle();
        if (!old || old.hospital_id !== hospitalId || old.branch_id !== branchId || old.patient_id !== b.patientId || old.status !== 'FINAL') {
          res.status(409).json({ error: 'The report to correct was not found or is already retracted.' });
          return;
        }
        supersedes = old;
      }
      const results = b.results.map((r) => ({
        ...r,
        flag: flagForResult(r.value, r.refLow, r.refHigh),
      }));
      const code = `DR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const user = req.authUser!;
      let name = user.email || 'Staff';
      if (user.doctorId) {
        const { data: d } = await sb.from('doctors').select('full_name').eq('id', user.doctorId).maybeSingle();
        if (d?.full_name) name = d.full_name;
      }
      const { data, error } = await sb
        .from('diagnostic_reports')
        .insert({
          hospital_id: hospitalId, branch_id: branchId, patient_id: b.patientId, appointment_id: b.appointmentId ?? null,
          report_code: code, test_name: b.testName, category: b.category, results, conclusion: b.conclusion ?? null,
          supersedes_id: supersedes?.id ?? null, issued_by_uid: user.uid, issued_by_name: name, issued_by_role: user.platformRole,
        })
        .select('*')
        .single();
      if (error || !data) {
        res.status(502).json({ error: 'Could not save the report.' });
        return;
      }
      if (supersedes) {
        await sb.from('diagnostic_reports').update({ status: 'RETRACTED', retract_reason: `Corrected by ${code}` }).eq('id', supersedes.id);
      }
      await audit(req, 'DIAGNOSTIC_REPORT_ISSUED', data.id, hospitalId, branchId, { reportCode: code, corrects: supersedes?.id ?? null });
      res.status(201).json({ report: data });
    }
  );

  router.get(
    `${base}/diagnostic-reports`,
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireBranchAccess(['hospital_admin', 'doctor', 'receptionist']),
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: Schemas.listQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { hospitalId, branchId } = req.params;
      const { patientId } = req.query as { patientId?: string };
      let q = sb.from('diagnostic_reports').select('*').eq('hospital_id', hospitalId).eq('branch_id', branchId).order('issued_at', { ascending: false }).limit(100);
      if (patientId) q = q.eq('patient_id', patientId);
      const { data, error } = await q;
      if (error) {
        res.status(502).json({ error: 'Could not load reports.' });
        return;
      }
      res.json({ reports: data ?? [] });
    }
  );

  router.post(
    `${base}/diagnostic-reports/:reportId/retract`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireBranchAccess(['hospital_admin']),
    validateRequest({ params: Schemas.branchReport, query: RouteSchemas.emptyQuery, body: Schemas.retractBody }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { hospitalId, branchId, reportId } = req.params;
      const { reason } = req.body as { reason: string };
      const { data, error } = await sb
        .from('diagnostic_reports')
        .update({ status: 'RETRACTED', retract_reason: reason })
        .eq('id', reportId).eq('hospital_id', hospitalId).eq('branch_id', branchId).eq('status', 'FINAL')
        .select('id')
        .maybeSingle();
      if (error || !data) {
        res.status(409).json({ error: 'Report not found or already retracted.' });
        return;
      }
      await audit(req, 'DIAGNOSTIC_REPORT_RETRACTED', reportId, hospitalId, branchId, { reason });
      res.json({ ok: true });
    }
  );

  router.get(
    `${base}/diagnostic-reports/:reportId/fhir`,
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireBranchAccess(['hospital_admin', 'doctor']),
    validateRequest({ params: Schemas.branchReport, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const sb = db(res);
      if (!sb) return;
      const { hospitalId, branchId, reportId } = req.params;
      const { data: row } = await sb.from('diagnostic_reports').select('*').eq('id', reportId).eq('hospital_id', hospitalId).eq('branch_id', branchId).maybeSingle();
      if (!row) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      const bundle = await buildFhir(row as Row);
      if (!bundle) {
        res.status(502).json({ error: 'Could not build the FHIR record.' });
        return;
      }
      await audit(req, 'DIAGNOSTIC_REPORT_FHIR_EXPORT', reportId, hospitalId, branchId);
      res.json(bundle);
    }
  );

  // ── Patient: their own reports, FHIR export and ABHA link
  router.get(
    '/api/patients/me/diagnostic-reports',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data, error } = await sb.from('diagnostic_reports').select('*').eq('patient_id', pid).order('issued_at', { ascending: false }).limit(100);
      if (error) {
        res.status(502).json({ error: 'Could not load your reports.' });
        return;
      }
      const hospitalIds = [...new Set((data ?? []).map((r) => r.hospital_id))];
      const { data: hs } = hospitalIds.length ? await sb.from('hospitals').select('id, name').in('id', hospitalIds) : { data: [] as Array<{ id: string; name: string }> };
      const names = new Map((hs ?? []).map((h) => [h.id, h.name]));
      res.json({ reports: (data ?? []).map((r) => ({ ...r, hospital_name: names.get(r.hospital_id) ?? null })) });
    }
  );

  router.get(
    '/api/patients/me/diagnostic-reports/:reportId/fhir',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ params: Schemas.reportParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data: row } = await sb.from('diagnostic_reports').select('*').eq('id', req.params.reportId).eq('patient_id', pid).maybeSingle();
      if (!row) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      const bundle = await buildFhir(row as Row);
      if (!bundle) {
        res.status(502).json({ error: 'Could not build the FHIR record.' });
        return;
      }
      res.json(bundle);
    }
  );

  router.get(
    '/api/patients/me/abha',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const { data } = await sb.from('patient_abha_links').select('abha_number, abha_address, verified, verified_at').eq('patient_id', pid).maybeSingle();
      res.json({ abha: data ?? null });
    }
  );

  router.put(
    '/api/patients/me/abha',
    auth.authenticateFirebaseUser,
    writeLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: Schemas.abhaBody }),
    async (req: Request, res: Response) => {
      const pid = patientOnly(req, res);
      const sb = pid && db(res);
      if (!pid || !sb) return;
      const b = req.body as { abhaNumber?: string | null; abhaAddress?: string | null };
      // A self-entered ABHA is never "verified": only the ABDM gateway flow can set that.
      const { data, error } = await sb
        .from('patient_abha_links')
        .upsert({
          patient_id: pid, abha_number: b.abhaNumber ?? null, abha_address: b.abhaAddress ?? null,
          verified: false, verified_at: null, linked_by_uid: req.authUser!.uid, updated_at: new Date().toISOString(),
        }, { onConflict: 'patient_id' })
        .select('abha_number, abha_address, verified, verified_at')
        .single();
      if (error) {
        res.status(502).json({ error: 'Could not save your ABHA details.' });
        return;
      }
      await audit(req, 'ABHA_LINK_SAVED', pid, null, null);
      res.json({ abha: data });
    }
  );

  return router;
}
