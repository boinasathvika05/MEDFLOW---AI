/**
 * 360 degree hospital virtual tour.
 * Admins upload equirectangular panoramas straight to private storage (signed upload target), register
 * them as scenes on an existing floor / navigation destination, connect scenes with hotspots and publish.
 * Patients (approved at the hospital) and staff see published scenes only, via short-lived signed URLs.
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { RouteSchemas, uuidSchema, validateRequest } from '../services/authorizationPolicy';
import {
  createPrivateSignedUploadTarget,
  createPrivateSignedUrl,
  privateObjectExists,
  revokePrivateDocument,
} from '../services/storageService';
import { createRateLimiter } from '../utils/security';
import { validatePanoramaSize } from '../../src/utils/panorama';

type Auth = ReturnType<typeof createAuthMiddleware>;

export const TOUR_MIME_EXT = { 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;

export { validatePanoramaSize };

const branchScope = (hospitalId: string, branchId: string) => `${hospitalId}/virtual-tour/${branchId}/`;

const Schemas = {
  sceneParams: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, sceneId: uuidSchema }).strict(),
  hotspotParams: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, hotspotId: uuidSchema }).strict(),
  uploadTarget: z.object({ contentType: z.enum(['image/jpeg', 'image/webp']) }).strict(),
  asset: z.object({
    storagePath: z.string().min(10).max(300),
    contentType: z.enum(['image/jpeg', 'image/webp']),
    widthPx: z.number().int(),
    heightPx: z.number().int(),
    sizeBytes: z.number().int().min(1).max(26214400).optional(),
  }),
  createScene: z
    .object({
      storagePath: z.string().min(10).max(300),
      contentType: z.enum(['image/jpeg', 'image/webp']),
      widthPx: z.number().int(),
      heightPx: z.number().int(),
      sizeBytes: z.number().int().min(1).max(26214400).optional(),
      floorId: uuidSchema,
      nodeId: uuidSchema.nullable().optional(),
      title: z.string().trim().min(1).max(80),
      description: z.string().trim().max(300).optional(),
      initialYaw: z.number().min(-360).max(360).optional(),
    })
    .strict(),
  updateScene: z
    .object({
      title: z.string().trim().min(1).max(80).optional(),
      description: z.string().trim().max(300).nullable().optional(),
      floorId: uuidSchema.optional(),
      nodeId: uuidSchema.nullable().optional(),
      initialYaw: z.number().min(-360).max(360).optional(),
      sortOrder: z.number().int().min(0).max(1000).optional(),
      published: z.boolean().optional(),
    })
    .strict()
    .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change.' }),
  replaceImage: z
    .object({
      storagePath: z.string().min(10).max(300),
      contentType: z.enum(['image/jpeg', 'image/webp']),
      widthPx: z.number().int(),
      heightPx: z.number().int(),
      sizeBytes: z.number().int().min(1).max(26214400).optional(),
    })
    .strict(),
  createHotspot: z
    .object({
      fromSceneId: uuidSchema,
      toSceneId: uuidSchema,
      yaw: z.number().min(-360).max(360),
      pitch: z.number().min(-90).max(90).default(0),
      label: z.string().trim().max(60).optional(),
    })
    .strict(),
};

export function createTourRouter(auth: Auth): Router {
  const router = Router();
  const writeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 120, keyPrefix: 'tour-write' });
  const readLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 300, keyPrefix: 'tour-read' });
  const noDb = (res: Response) => res.status(503).json({ error: 'PostgreSQL database is not configured.' });
  const adminOnly = auth.requireBranchAccess(['hospital_admin'], { allowSuperAdmin: true });
  const viewerAccess = auth.requireApprovedPatientHospitalAccess({
    allowStaffRoles: ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
    allowSuperAdmin: true,
  });
  const base = '/api/hospitals/:hospitalId/branches/:branchId/tour';

  const audit = (req: Request, action: string, targetType: string, targetId: string, hospitalId: string, branchId: string) =>
    recordAuditLog({
      actorUid: req.authUser!.uid, actorEmail: req.authUser!.email, actorRole: req.authUser!.platformRole,
      action, targetType, targetId, hospitalId, branchId, outcome: 'SUCCESS', requestId: req.requestId,
    });

  /** Confirms an uploaded object is inside this branch's folder, really exists and has a sane size. */
  async function checkAsset(
    hospitalId: string,
    branchId: string,
    a: { storagePath: string; widthPx: number; heightPx: number; contentType: string }
  ): Promise<string | null> {
    if (!a.storagePath.startsWith(branchScope(hospitalId, branchId)) || !/^[a-zA-Z0-9._/-]+$/.test(a.storagePath) || a.storagePath.includes('..')) {
      return 'The upload does not belong to this hospital branch.';
    }
    const ext = TOUR_MIME_EXT[a.contentType as keyof typeof TOUR_MIME_EXT];
    if (!a.storagePath.endsWith(`.${ext}`)) return 'File type does not match the upload.';
    const sizeErr = validatePanoramaSize(a.widthPx, a.heightPx);
    if (sizeErr) return sizeErr;
    if (!(await privateObjectExists('hospital-tours', a.storagePath))) return 'The photo was not uploaded. Please try again.';
    return null;
  }

  async function insertAsset(
    sb: NonNullable<ReturnType<typeof getSupabaseServerClient>>,
    hospitalId: string,
    uid: string,
    a: { storagePath: string; widthPx: number; heightPx: number; contentType: string; sizeBytes?: number }
  ) {
    return sb
      .from('indoor_tour_assets')
      .insert({
        hospital_id: hospitalId, storage_path: a.storagePath, content_type: a.contentType,
        width_px: a.widthPx, height_px: a.heightPx, size_bytes: a.sizeBytes ?? null, uploaded_by_uid: uid,
      })
      .select('id')
      .single();
  }

  // ---- Admin: signed upload target -----------------------------------------------------------
  router.post(
    `${base}/upload-target`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.uploadTarget }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const ext = TOUR_MIME_EXT[(req.body as z.infer<typeof Schemas.uploadTarget>).contentType];
      const storagePath = `${branchScope(hospitalId, branchId)}${crypto.randomUUID()}.${ext}`;
      const target = await createPrivateSignedUploadTarget({ bucket: 'hospital-tours', storagePath, expectedPrefix: branchScope(hospitalId, branchId) });
      if (!target.ok) return res.status(target.status).json({ error: target.error });
      res.json({ bucket: 'hospital-tours', path: target.path, token: target.token });
    }
  );

  // ---- Admin: everything for the builder (floors, destinations, all scenes incl. drafts) -----
  router.get(
    `${base}/admin`,
    auth.authenticateFirebaseUser,
    readLimiter,
    adminOnly,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const [floors, nodes, scenes] = await Promise.all([
        sb.from('indoor_floors').select('id, floor_number, floor_name').eq('hospital_id', hospitalId).eq('branch_id', branchId).eq('is_active', true).order('floor_number'),
        sb.from('indoor_navigation_nodes').select('id, floor_id, location_name, location_type').eq('hospital_id', hospitalId).eq('branch_id', branchId).order('location_name'),
        sb.from('indoor_tour_scenes').select('id, floor_id, node_id, title, description, initial_yaw, sort_order, published').eq('hospital_id', hospitalId).eq('branch_id', branchId).order('sort_order').order('created_at'),
      ]);
      const ids = (scenes.data ?? []).map((s) => s.id);
      const hotspots = ids.length
        ? await sb.from('indoor_tour_hotspots').select('id, from_scene_id, to_scene_id, yaw, pitch, label').eq('hospital_id', hospitalId).in('from_scene_id', ids)
        : { data: [] as never[] };
      res.json({ floors: floors.data ?? [], nodes: nodes.data ?? [], scenes: scenes.data ?? [], hotspots: hotspots.data ?? [] });
    }
  );

  // ---- Admin: create scene from an uploaded panorama -------------------------------------------
  router.post(
    `${base}/scenes`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.createScene }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const b = req.body as z.infer<typeof Schemas.createScene>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const bad = await checkAsset(hospitalId, branchId, b);
      if (bad) return res.status(400).json({ error: bad });
      const asset = await insertAsset(sb, hospitalId, user.uid, b);
      if (asset.error || !asset.data) {
        await revokePrivateDocument({ bucket: 'hospital-tours', storagePath: b.storagePath });
        return res.status(409).json({ error: 'Could not save the photo.' });
      }
      const scene = await sb
        .from('indoor_tour_scenes')
        .insert({
          hospital_id: hospitalId, branch_id: branchId, floor_id: b.floorId, node_id: b.nodeId ?? null, asset_id: asset.data.id,
          title: b.title, description: b.description ?? null, initial_yaw: b.initialYaw ?? 0, created_by_uid: user.uid,
        })
        .select('id')
        .single();
      if (scene.error || !scene.data) {
        await sb.from('indoor_tour_assets').delete().eq('id', asset.data.id);
        await revokePrivateDocument({ bucket: 'hospital-tours', storagePath: b.storagePath });
        return res.status(400).json({ error: scene.error?.message?.includes('does not belong') ? scene.error.message : 'Could not save the scene.' });
      }
      await audit(req, 'TOUR_SCENE_CREATED', 'indoor_tour_scenes', scene.data.id, hospitalId, branchId);
      res.status(201).json({ id: scene.data.id });
    }
  );

  // ---- Admin: edit / publish / unpublish -------------------------------------------------------
  router.patch(
    `${base}/scenes/:sceneId`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: Schemas.sceneParams, query: RouteSchemas.emptyQuery, body: Schemas.updateScene }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sceneId = String(req.params.sceneId);
      const b = req.body as z.infer<typeof Schemas.updateScene>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const patch: Record<string, unknown> = {};
      if (b.title !== undefined) patch.title = b.title;
      if (b.description !== undefined) patch.description = b.description;
      if (b.floorId !== undefined) patch.floor_id = b.floorId;
      if (b.nodeId !== undefined) patch.node_id = b.nodeId;
      if (b.initialYaw !== undefined) patch.initial_yaw = b.initialYaw;
      if (b.sortOrder !== undefined) patch.sort_order = b.sortOrder;
      if (b.published !== undefined) patch.published = b.published;
      const { data, error } = await sb
        .from('indoor_tour_scenes').update(patch)
        .eq('id', sceneId).eq('hospital_id', hospitalId).eq('branch_id', branchId)
        .select('id').maybeSingle();
      if (error) return res.status(400).json({ error: error.message.includes('does not belong') ? error.message : 'Could not update the scene.' });
      if (!data) return res.status(404).json({ error: 'Scene not found.' });
      await audit(req, b.published === undefined ? 'TOUR_SCENE_UPDATED' : b.published ? 'TOUR_SCENE_PUBLISHED' : 'TOUR_SCENE_UNPUBLISHED', 'indoor_tour_scenes', sceneId, hospitalId, branchId);
      res.json({ ok: true });
    }
  );

  // ---- Admin: replace the photo of a scene (hotspots and links are kept) ----------------------
  router.post(
    `${base}/scenes/:sceneId/replace-image`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: Schemas.sceneParams, query: RouteSchemas.emptyQuery, body: Schemas.replaceImage }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sceneId = String(req.params.sceneId);
      const b = req.body as z.infer<typeof Schemas.replaceImage>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: scene } = await sb.from('indoor_tour_scenes').select('id, asset_id').eq('id', sceneId).eq('hospital_id', hospitalId).eq('branch_id', branchId).maybeSingle();
      if (!scene) return res.status(404).json({ error: 'Scene not found.' });
      const bad = await checkAsset(hospitalId, branchId, b);
      if (bad) return res.status(400).json({ error: bad });
      const asset = await insertAsset(sb, hospitalId, user.uid, b);
      if (asset.error || !asset.data) {
        await revokePrivateDocument({ bucket: 'hospital-tours', storagePath: b.storagePath });
        return res.status(409).json({ error: 'Could not save the photo.' });
      }
      await sb.from('indoor_tour_scenes').update({ asset_id: asset.data.id }).eq('id', sceneId).eq('hospital_id', hospitalId);
      const { data: old } = await sb.from('indoor_tour_assets').select('id, storage_path').eq('id', scene.asset_id).maybeSingle();
      if (old) {
        await sb.from('indoor_tour_assets').delete().eq('id', old.id);
        await revokePrivateDocument({ bucket: 'hospital-tours', storagePath: old.storage_path });
      }
      await audit(req, 'TOUR_SCENE_IMAGE_REPLACED', 'indoor_tour_scenes', sceneId, hospitalId, branchId);
      res.json({ ok: true });
    }
  );

  // ---- Admin: delete a scene (its hotspots go with it) ------------------------------------------
  router.delete(
    `${base}/scenes/:sceneId`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: Schemas.sceneParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sceneId = String(req.params.sceneId);
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: scene } = await sb.from('indoor_tour_scenes').select('id, asset_id').eq('id', sceneId).eq('hospital_id', hospitalId).eq('branch_id', branchId).maybeSingle();
      if (!scene) return res.status(404).json({ error: 'Scene not found.' });
      const { data: asset } = await sb.from('indoor_tour_assets').select('id, storage_path').eq('id', scene.asset_id).maybeSingle();
      await sb.from('indoor_tour_scenes').delete().eq('id', sceneId).eq('hospital_id', hospitalId);
      if (asset) {
        await sb.from('indoor_tour_assets').delete().eq('id', asset.id);
        await revokePrivateDocument({ bucket: 'hospital-tours', storagePath: asset.storage_path });
      }
      await audit(req, 'TOUR_SCENE_DELETED', 'indoor_tour_scenes', sceneId, hospitalId, branchId);
      res.json({ ok: true });
    }
  );

  // ---- Admin: hotspots ----------------------------------------------------------------------------
  router.post(
    `${base}/hotspots`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery, body: Schemas.createHotspot }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const b = req.body as z.infer<typeof Schemas.createHotspot>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: both } = await sb.from('indoor_tour_scenes').select('id').eq('hospital_id', hospitalId).eq('branch_id', branchId).in('id', [b.fromSceneId, b.toSceneId]);
      if ((both ?? []).length !== 2) return res.status(400).json({ error: 'Both scenes must belong to this hospital branch.' });
      const { data, error } = await sb
        .from('indoor_tour_hotspots')
        .insert({ hospital_id: hospitalId, from_scene_id: b.fromSceneId, to_scene_id: b.toSceneId, yaw: b.yaw, pitch: b.pitch, label: b.label ?? null })
        .select('id').single();
      if (error || !data) return res.status(400).json({ error: /at most 12/.test(error?.message ?? '') ? 'A scene can have at most 12 hotspots.' : 'Could not save the hotspot.' });
      await audit(req, 'TOUR_HOTSPOT_CREATED', 'indoor_tour_hotspots', data.id, hospitalId, branchId);
      res.status(201).json({ id: data.id });
    }
  );

  router.delete(
    `${base}/hotspots/:hotspotId`,
    auth.authenticateFirebaseUser,
    writeLimiter,
    adminOnly,
    validateRequest({ params: Schemas.hotspotParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const hotspotId = String(req.params.hotspotId);
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      // Only hotspots whose source scene is in this branch may be removed.
      const { data: hs } = await sb.from('indoor_tour_hotspots').select('id, from_scene_id').eq('id', hotspotId).eq('hospital_id', hospitalId).maybeSingle();
      if (!hs) return res.status(404).json({ error: 'Hotspot not found.' });
      const { data: scene } = await sb.from('indoor_tour_scenes').select('id').eq('id', hs.from_scene_id).eq('branch_id', branchId).maybeSingle();
      if (!scene) return res.status(404).json({ error: 'Hotspot not found.' });
      await sb.from('indoor_tour_hotspots').delete().eq('id', hotspotId).eq('hospital_id', hospitalId);
      await audit(req, 'TOUR_HOTSPOT_DELETED', 'indoor_tour_hotspots', hotspotId, hospitalId, branchId);
      res.json({ ok: true });
    }
  );

  // ---- Admin preview: signed URL for any scene (including drafts) -------------------------------
  router.get(
    `${base}/admin/scenes/:sceneId/image`,
    auth.authenticateFirebaseUser,
    readLimiter,
    adminOnly,
    validateRequest({ params: Schemas.sceneParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => sendImage(req, res, false)
  );

  // ---- Viewer: published scenes for patients and staff --------------------------------------------
  router.get(
    base,
    auth.authenticateFirebaseUser,
    readLimiter,
    viewerAccess,
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: scenes } = await sb
        .from('indoor_tour_scenes')
        .select('id, floor_id, node_id, title, description, initial_yaw, sort_order')
        .eq('hospital_id', hospitalId).eq('branch_id', branchId).eq('published', true)
        .order('sort_order').order('created_at');
      const list = scenes ?? [];
      if (!list.length) return res.json({ floors: [], scenes: [], hotspots: [], destinations: [] });
      const ids = list.map((s) => s.id);
      const floorIds = [...new Set(list.map((s) => s.floor_id))];
      const nodeIds = [...new Set(list.map((s) => s.node_id).filter((x): x is string => Boolean(x)))];
      const [floors, hotspots, nodes] = await Promise.all([
        sb.from('indoor_floors').select('id, floor_number, floor_name').in('id', floorIds).order('floor_number'),
        // Only links between published scenes are shown, so a draft is never reachable.
        sb.from('indoor_tour_hotspots').select('id, from_scene_id, to_scene_id, yaw, pitch, label').eq('hospital_id', hospitalId).in('from_scene_id', ids).in('to_scene_id', ids),
        nodeIds.length ? sb.from('indoor_navigation_nodes').select('id, location_name, location_type, floor_id').in('id', nodeIds).eq('is_public', true) : Promise.resolve({ data: [] as never[] }),
      ]);
      res.json({ floors: floors.data ?? [], scenes: list, hotspots: hotspots.data ?? [], destinations: nodes.data ?? [] });
    }
  );

  router.get(
    `${base}/scenes/:sceneId/image`,
    auth.authenticateFirebaseUser,
    readLimiter,
    viewerAccess,
    validateRequest({ params: Schemas.sceneParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => sendImage(req, res, true)
  );

  async function sendImage(req: Request, res: Response, publishedOnly: boolean): Promise<void> {
    const hospitalId = String(req.params.hospitalId);
    const branchId = String(req.params.branchId);
    const sceneId = String(req.params.sceneId);
    const sb = getSupabaseServerClient();
    if (!sb) {
      noDb(res);
      return;
    }
    let q = sb.from('indoor_tour_scenes').select('id, asset_id').eq('id', sceneId).eq('hospital_id', hospitalId).eq('branch_id', branchId);
    if (publishedOnly) q = q.eq('published', true);
    const { data: scene } = await q.maybeSingle();
    if (!scene) {
      res.status(404).json({ error: 'Scene not found.' });
      return;
    }
    const { data: asset } = await sb.from('indoor_tour_assets').select('storage_path').eq('id', scene.asset_id).maybeSingle();
    if (!asset) {
      res.status(404).json({ error: 'Scene image not found.' });
      return;
    }
    const signed = await createPrivateSignedUrl({
      bucket: 'hospital-tours', storagePath: asset.storage_path, expectedPrefix: `${hospitalId}/`,
      docId: sceneId, audienceUid: req.authUser!.uid, ttlSeconds: 300,
    });
    if (!signed.ok) {
      res.status(signed.status).json({ error: signed.error });
      return;
    }
    res.json({ url: signed.signedUrl, expiresAt: signed.expiresAt });
  }

  return router;
}
