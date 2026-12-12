/**
 * Hospital gallery (cinematic hero images), per-hospital paid features, WhatsApp opt-in,
 * reminder log and the reminder processor endpoint.
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { RouteSchemas, uuidSchema, validateRequest } from '../services/authorizationPolicy';
import { getHospitalFeatures } from '../services/featureService';
import { createPrivateSignedUrl, revokePrivateDocument, uploadPrivateDocument } from '../services/storageService';
import { isWhatsAppConfigured, processDueReminders } from '../services/whatsappService';
import { createRateLimiter } from '../utils/security';

type Auth = ReturnType<typeof createAuthMiddleware>;

export const E164_RE = /^\+[1-9][0-9]{9,14}$/;

/** Normalises a typed Indian/international number to E.164. 10 digits => +91. */
export function toE164(raw: string): string | null {
  const t = raw.trim().replace(/[\s\-()]/g, '');
  if (/^\+/.test(t)) return E164_RE.test(t) ? t : null;
  const digits = t.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return null;
}

const Schemas = {
  imageParams: z.object({ hospitalId: uuidSchema, imageId: uuidSchema }).strict(),
  upload: z
    .object({
      fileName: z.string().trim().min(1).max(255),
      mimeType: z.enum(['image/jpeg', 'image/png']),
      base64Data: z.string().min(4).max(8_000_000),
      caption: z.string().trim().max(120).optional(),
    })
    .strict(),
  features: z
    .object({ analyticsAddon: z.boolean().optional(), whatsappReminders: z.boolean().optional() })
    .strict()
    .refine((b) => b.analyticsAddon !== undefined || b.whatsappReminders !== undefined, { message: 'Nothing to change.' }),
  whatsapp: z
    .object({
      consent: z.boolean(),
      phone: z.string().trim().min(10).max(20),
      language: z.enum(['en', 'te', 'hi']).default('en'),
    })
    .strict(),
};

export function createFeaturesRouter(auth: Auth): Router {
  const router = Router();
  const uploadLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 20, keyPrefix: 'gallery-upload' });
  const writeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 60, keyPrefix: 'features-write' });
  const readLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 200, keyPrefix: 'features-read' });
  const noDb = (res: Response) => res.status(503).json({ error: 'PostgreSQL database is not configured.' });

  const signedList = async (rows: Array<{ id: string; storage_path: string; caption: string | null }>, hospitalId: string, uid: string) =>
    (
      await Promise.all(
        rows.map(async (r) => {
          const s = await createPrivateSignedUrl({
            bucket: 'hospital-assets',
            storagePath: r.storage_path,
            expectedPrefix: `${hospitalId}/`,
            docId: r.id,
            audienceUid: uid,
            ttlSeconds: 300,
          });
          return s.ok ? { id: r.id, url: s.signedUrl, caption: r.caption } : null;
        })
      )
    ).filter((x): x is { id: string; url: string; caption: string | null } => x !== null);

  // ---- Gallery: admin upload / list / remove ----------------------------------------------
  router.post(
    '/api/hospitals/:hospitalId/gallery',
    auth.authenticateFirebaseUser,
    uploadLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery, body: Schemas.upload }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const body = req.body as z.infer<typeof Schemas.upload>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const uploaded = await uploadPrivateDocument({
        bucket: 'hospital-assets',
        scopeSegment: hospitalId,
        subSegment: 'gallery',
        fileName: body.fileName,
        mimeType: body.mimeType,
        base64Data: body.base64Data,
      });
      if (!uploaded.ok) {
        res.status(uploaded.status).json({ error: uploaded.error });
        return;
      }
      const { data, error } = await sb
        .from('hospital_gallery_images')
        .insert({
          hospital_id: hospitalId,
          storage_path: uploaded.data.storagePath,
          caption: body.caption ?? null,
          uploaded_by_uid: user.uid,
        })
        .select('id, caption')
        .single();
      if (error || !data) {
        await revokePrivateDocument({ bucket: 'hospital-assets', storagePath: uploaded.data.storagePath });
        res.status(409).json({ error: /at most 8/.test(error?.message ?? '') ? 'A hospital can show at most 8 images.' : 'Could not save the image.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid, actorEmail: user.email, actorRole: user.platformRole,
        action: 'HOSPITAL_GALLERY_IMAGE_ADDED', targetType: 'hospital_gallery_images', targetId: data.id,
        hospitalId, outcome: 'SUCCESS', requestId: req.requestId,
      });
      res.status(201).json({ id: data.id });
    }
  );

  router.get(
    '/api/hospitals/:hospitalId/gallery',
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data } = await sb
        .from('hospital_gallery_images')
        .select('id, storage_path, caption')
        .eq('hospital_id', hospitalId)
        .order('sort_order')
        .order('created_at');
      res.json({ images: await signedList(data ?? [], hospitalId, req.authUser!.uid) });
    }
  );

  router.delete(
    '/api/hospitals/:hospitalId/gallery/:imageId',
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: Schemas.imageParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, imageId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data } = await sb
        .from('hospital_gallery_images')
        .delete()
        .eq('id', imageId)
        .eq('hospital_id', hospitalId)
        .select('storage_path')
        .maybeSingle();
      if (!data) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }
      await revokePrivateDocument({ bucket: 'hospital-assets', storagePath: data.storage_path });
      await recordAuditLog({
        actorUid: user.uid, actorEmail: user.email, actorRole: user.platformRole,
        action: 'HOSPITAL_GALLERY_IMAGE_REMOVED', targetType: 'hospital_gallery_images', targetId: imageId,
        hospitalId, outcome: 'SUCCESS', requestId: req.requestId,
      });
      res.json({ ok: true });
    }
  );

  // ---- Gallery: what patients see (approved, operational hospitals only) ---------------------
  router.get(
    '/api/patients/hospital-gallery/:hospitalId',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: h } = await sb
        .from('hospitals')
        .select('id, display_name')
        .eq('id', hospitalId)
        .eq('onboarding_status', 'APPROVED')
        .eq('operational_active', true)
        .maybeSingle();
      if (!h) {
        res.json({ images: [] });
        return;
      }
      // Hidden hospitals only show images to patients who already belong to them.
      const { data: setting } = await sb.from('hospital_join_settings').select('directory_visible').eq('hospital_id', hospitalId).maybeSingle();
      if (setting && setting.directory_visible === false && user.platformRole === 'patient') {
        const { data: reg } = user.patientId
          ? await sb.from('patient_hospital_registrations').select('id').eq('hospital_id', hospitalId).eq('patient_id', user.patientId).maybeSingle()
          : { data: null };
        if (!reg) {
          res.json({ images: [] });
          return;
        }
      }
      const { data } = await sb
        .from('hospital_gallery_images')
        .select('id, storage_path, caption')
        .eq('hospital_id', hospitalId)
        .order('sort_order')
        .order('created_at');
      res.json({ hospitalName: h.display_name, images: await signedList(data ?? [], hospitalId, user.uid) });
    }
  );

  // ---- Paid features: owner switches on, hospital admin reads ---------------------------------
  router.get(
    '/api/hospitals/:hospitalId/features',
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const features = await getHospitalFeatures(String(req.params.hospitalId));
      res.json({ ...features, whatsappConfigured: isWhatsAppConfigured() });
    }
  );

  router.put(
    '/api/platform/hospitals/:hospitalId/features',
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requirePlatformSuperAdmin,
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery, body: Schemas.features }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const body = req.body as z.infer<typeof Schemas.features>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const current = await getHospitalFeatures(hospitalId);
      const next = {
        analytics_addon: body.analyticsAddon ?? current.analyticsAddon,
        whatsapp_reminders: body.whatsappReminders ?? current.whatsappReminders,
      };
      const { error } = await sb.from('hospital_features').upsert(
        { hospital_id: hospitalId, ...next, updated_by_uid: user.uid, updated_at: new Date().toISOString() },
        { onConflict: 'hospital_id' }
      );
      if (error) {
        res.status(404).json({ error: 'Hospital not found.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid, actorEmail: user.email, actorRole: user.platformRole,
        action: 'HOSPITAL_FEATURES_UPDATED', targetType: 'hospital_features', targetId: hospitalId,
        hospitalId, outcome: 'SUCCESS', requestId: req.requestId, details: next,
      });
      res.json({ analyticsAddon: next.analytics_addon, whatsappReminders: next.whatsapp_reminders });
    }
  );

  // ---- Patient WhatsApp opt-in -------------------------------------------------------------------
  router.get(
    '/api/patients/me/whatsapp',
    auth.authenticateFirebaseUser,
    readLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const patientId = req.authUser!.patientId;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      if (!patientId) {
        res.json({ consent: false, phone: null, language: 'en' });
        return;
      }
      const { data } = await sb.from('whatsapp_consents').select('phone_e164, consented, language').eq('patient_id', patientId).maybeSingle();
      res.json({ consent: Boolean(data?.consented), phone: data?.phone_e164 ?? null, language: data?.language ?? 'en' });
    }
  );

  router.put(
    '/api/patients/me/whatsapp',
    auth.authenticateFirebaseUser,
    writeLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: Schemas.whatsapp }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const body = req.body as z.infer<typeof Schemas.whatsapp>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      if (!user.patientId) {
        res.status(403).json({ error: 'Only patients can manage WhatsApp reminders.' });
        return;
      }
      const phone = toE164(body.phone);
      if (!phone) {
        res.status(400).json({ error: 'Enter a valid mobile number, for example 98765 43210.' });
        return;
      }
      const now = new Date().toISOString();
      const { error } = await sb.from('whatsapp_consents').upsert(
        {
          patient_id: user.patientId,
          phone_e164: phone,
          consented: body.consent,
          language: body.language,
          consented_at: body.consent ? now : null,
          revoked_at: body.consent ? null : now,
          updated_at: now,
        },
        { onConflict: 'patient_id' }
      );
      if (error) {
        res.status(502).json({ error: 'Could not save your preference.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid, actorEmail: user.email, actorRole: user.platformRole,
        action: body.consent ? 'WHATSAPP_OPT_IN' : 'WHATSAPP_OPT_OUT', targetType: 'whatsapp_consents',
        targetId: user.patientId, outcome: 'SUCCESS', requestId: req.requestId,
      });
      res.json({ consent: body.consent, phone, language: body.language });
    }
  );

  // ---- Reminder log (reception / admin) -----------------------------------------------------------
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/reminders',
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireBranchAccess(['hospital_admin', 'receptionist']),
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const { hospitalId, branchId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data } = await sb
        .from('reminder_queue')
        .select('id, kind, status, send_after, sent_at, attempts, last_error, appointment_id')
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .order('send_after', { ascending: false })
        .limit(100);
      res.json({ reminders: data ?? [] });
    }
  );

  // ---- Scheduler hook: Vercel Cron (GET) or any pinger (POST) with the cron secret ---------------
  const processHandler = async (req: Request, res: Response) => {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret) {
      // Fail closed without telling callers why; the owner sees this in the server log.
      console.warn(JSON.stringify({ level: 'warn', event: 'reminders_cron_secret_missing' }));
      res.status(401).json({ error: 'Unauthorized.' });
      return;
    }
    const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(secret).digest();
    if (!crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Unauthorized.' });
      return;
    }
    res.json(await processDueReminders());
  };
  router.get('/api/internal/reminders/process', validateRequest({ query: RouteSchemas.emptyQuery }), processHandler);
  router.post('/api/internal/reminders/process', validateRequest({ query: RouteSchemas.emptyQuery }), processHandler);

  return router;
}
