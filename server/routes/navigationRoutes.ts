import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import {
  getAllUserMemberships,
  isMembershipOperational,
  type createAuthMiddleware,
} from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import {
  createPrivateSignedUrl,
  revokePrivateDocument,
  uploadPrivateDocument,
} from '../services/storageService';
import { validateBody, navBeaconBody, navEdgeBody, navFloorBody, navNodeBody } from '../utils/validate';

export function createNavigationRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  // Fetch full indoor navigation graph for a hospital branch (Authorized staff or APPROVED hospital patients only)
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/graph',
    auth.authenticateFirebaseUser,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
      allowSuperAdmin: true,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sb = getSupabaseServerClient();

      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const isStaff =
        user.platformRole === 'platform_super_admin' ||
        getAllUserMemberships(user).some(
          (m) =>
            isMembershipOperational(m) &&
            m.hospitalId === hospitalId &&
            (Boolean(m.allBranchesAccess) ||
              (m.role === 'hospital_admin' && m.branchId === null) ||
              m.branchId === branchId)
        );

      const [floorsRes, nodesRes, edgesRes, beaconsRes] = await Promise.all([
        sb
          .from('indoor_floors')
          .select('*')
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('is_active', true)
          .order('floor_number', { ascending: true }),
        isStaff
          ? sb
              .from('indoor_navigation_nodes')
              .select('*')
              .eq('hospital_id', hospitalId)
              .eq('branch_id', branchId)
          : sb
              .from('indoor_navigation_nodes')
              .select('*')
              .eq('hospital_id', hospitalId)
              .eq('branch_id', branchId)
              .eq('is_public', true),
        sb
          .from('indoor_navigation_edges')
          .select('*')
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId),
        isStaff
          ? sb
              .from('indoor_positioning_beacons')
              .select('*')
              .eq('hospital_id', hospitalId)
              .eq('branch_id', branchId)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (floorsRes.error) {
        res.json({
          hospitalId,
          branchId,
          floors: [],
          nodes: [],
          edges: [],
          beacons: [],
          note: 'Indoor navigation tables require Migration 005 to be applied.',
        });
        return;
      }

      // Sign floor plan & landmark images on demand (short-lived URLs)
      const floors = await Promise.all(
        (floorsRes.data || []).map(async (f: any) => {
          let floorPlanUrl: string | null = null;
          if (f.floor_plan_storage_path) {
            const signed = await createPrivateSignedUrl({
              bucket: 'hospital-assets',
              storagePath: f.floor_plan_storage_path,
              docId: f.id,
              audienceUid: user.uid,
              ttlSeconds: 300,
            });
            if (signed.ok) floorPlanUrl = signed.signedUrl;
          }
          return {
            id: f.id,
            hospitalId: f.hospital_id,
            branchId: f.branch_id,
            floorNumber: Number(f.floor_number),
            floorName: f.floor_name,
            floorPlanUrl,
            mapWidthMeters: Number(f.map_width_meters || 100),
            mapHeightMeters: Number(f.map_height_meters || 60),
          };
        })
      );

      const nodes = await Promise.all(
        (nodesRes.data || []).map(async (n: any) => {
          let landmarkPhotoUrl: string | null = null;
          if (n.landmark_storage_path) {
            const signed = await createPrivateSignedUrl({
              bucket: 'hospital-assets',
              storagePath: n.landmark_storage_path,
              docId: n.id,
              audienceUid: user.uid,
              ttlSeconds: 300,
            });
            if (signed.ok) landmarkPhotoUrl = signed.signedUrl;
          }
          return {
            nodeId: n.id,
            hospitalId: n.hospital_id,
            branchId: n.branch_id,
            floorId: n.floor_id,
            x: Number(n.x),
            y: Number(n.y),
            locationName: n.location_name,
            locationType: n.location_type,
            description: n.description || '',
            wheelchairAccessible: Boolean(n.is_wheelchair_accessible),
            isPublic: Boolean(n.is_public),
            landmarkPhotoUrl,
          };
        })
      );

      const edges = (edgesRes.data || []).map((e: any) => ({
        id: e.id,
        hospitalId: e.hospital_id,
        branchId: e.branch_id,
        fromNodeId: e.from_node_id,
        toNodeId: e.to_node_id,
        distanceMeters: Number(e.distance_meters),
        wheelchairAccessible: Boolean(e.is_wheelchair_accessible),
        isFloorTransition: Boolean(e.is_floor_transition),
        transitionType: e.transition_type || 'WALKWAY',
        bidirectional: Boolean(e.bidirectional),
      }));

      res.json({
        hospitalId,
        branchId,
        floors,
        nodes,
        edges,
        beacons: beaconsRes.data || [],
      });
    }
  );

  // Create or update a floor (with optional uploaded floor-plan image into private hospital-assets)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/floors',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateBody(navFloorBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const floorNumber = Number(req.body?.floorNumber ?? 0);
      const floorName = String(req.body?.floorName || '').trim();
      const mapWidthMeters = Math.max(10, Number(req.body?.mapWidthMeters || 100));
      const mapHeightMeters = Math.max(10, Number(req.body?.mapHeightMeters || 60));

      if (!floorName) {
        res.status(400).json({ error: 'floorName is required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      let storageBucket: string | null = null;
      let storagePath: string | null = null;

      if (req.body?.floorPlanBase64 && req.body?.floorPlanMimeType && req.body?.floorPlanFileName) {
        const uploaded = await uploadPrivateDocument({
          bucket: 'hospital-assets',
          scopeSegment: hospitalId,
          subSegment: `indoor-floors/${branchId}`,
          fileName: String(req.body.floorPlanFileName),
          mimeType: String(req.body.floorPlanMimeType),
          base64Data: String(req.body.floorPlanBase64),
        });
        if (!uploaded.ok) {
          res.status(uploaded.status).json({ error: uploaded.error });
          return;
        }
        storageBucket = uploaded.data.bucket;
        storagePath = uploaded.data.storagePath;
      }

      const { data, error } = await sb
        .from('indoor_floors')
        .upsert(
          {
            hospital_id: hospitalId,
            branch_id: branchId,
            floor_number: floorNumber,
            floor_name: floorName,
            map_width_meters: mapWidthMeters,
            map_height_meters: mapHeightMeters,
            ...(storagePath
              ? {
                  floor_plan_storage_bucket: storageBucket,
                  floor_plan_storage_path: storagePath,
                }
              : {}),
            created_by_uid: user.uid,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'hospital_id,branch_id,floor_number' }
        )
        .select('*')
        .single();

      if (error || !data) {
        if (storagePath) {
          await revokePrivateDocument({ bucket: 'hospital-assets', storagePath });
        }
        res.status(400).json({ error: error?.message || 'Failed to save indoor floor.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'INDOOR_FLOOR_SAVED',
        targetType: 'indoor_floors',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { floorNumber, floorName, hasFloorPlanImage: Boolean(storagePath) },
      });

      res.status(201).json({ floor: data });
    }
  );

  // Create a navigation node (with optional landmark photo uploaded to hospital-assets)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/nodes',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateBody(navNodeBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const floorId = String(req.body?.floorId || '').trim();
      const locationName = String(req.body?.locationName || '').trim();
      const locationType = String(req.body?.locationType || 'ROOM').toUpperCase();
      const x = Number(req.body?.x);
      const y = Number(req.body?.y);

      if (!floorId || !locationName || Number.isNaN(x) || Number.isNaN(y)) {
        res.status(400).json({ error: 'floorId, locationName, x, and y are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      let landmarkBucket: string | null = null;
      let landmarkPath: string | null = null;

      if (req.body?.landmarkBase64 && req.body?.landmarkMimeType && req.body?.landmarkFileName) {
        const uploaded = await uploadPrivateDocument({
          bucket: 'hospital-assets',
          scopeSegment: hospitalId,
          subSegment: `indoor-landmarks/${branchId}`,
          fileName: String(req.body.landmarkFileName),
          mimeType: String(req.body.landmarkMimeType),
          base64Data: String(req.body.landmarkBase64),
        });
        if (!uploaded.ok) {
          res.status(uploaded.status).json({ error: uploaded.error });
          return;
        }
        landmarkBucket = uploaded.data.bucket;
        landmarkPath = uploaded.data.storagePath;
      }

      const { data, error } = await sb
        .from('indoor_navigation_nodes')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          floor_id: floorId,
          x: Math.min(100, Math.max(0, x)),
          y: Math.min(100, Math.max(0, y)),
          location_name: locationName,
          location_type: locationType,
          description: req.body?.description ? String(req.body.description).slice(0, 400) : null,
          is_wheelchair_accessible: req.body?.wheelchairAccessible !== false,
          is_public: req.body?.isPublic !== false,
          landmark_storage_bucket: landmarkBucket,
          landmark_storage_path: landmarkPath,
        })
        .select('*')
        .single();

      if (error || !data) {
        if (landmarkPath) {
          await revokePrivateDocument({ bucket: 'hospital-assets', storagePath: landmarkPath });
        }
        res.status(400).json({ error: error?.message || 'Failed to create navigation node.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'INDOOR_NODE_CREATED',
        targetType: 'indoor_navigation_nodes',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { locationName, locationType },
      });

      res.status(201).json({ node: data });
    }
  );

  // Connect two navigation nodes with a weighted graph edge
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/edges',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateBody(navEdgeBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const fromNodeId = String(req.body?.fromNodeId || '').trim();
      const toNodeId = String(req.body?.toNodeId || '').trim();
      const distanceMeters = Math.max(0.5, Number(req.body?.distanceMeters || 10));
      const transitionType = String(req.body?.transitionType || 'WALKWAY').toUpperCase();

      if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) {
        res.status(400).json({ error: 'Two distinct nodes (fromNodeId, toNodeId) are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data, error } = await sb
        .from('indoor_navigation_edges')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          from_node_id: fromNodeId,
          to_node_id: toNodeId,
          distance_meters: distanceMeters,
          is_wheelchair_accessible:
            transitionType === 'STAIRS' ? false : req.body?.wheelchairAccessible !== false,
          is_floor_transition: transitionType === 'ELEVATOR' || transitionType === 'STAIRS',
          transition_type: transitionType,
          bidirectional: req.body?.bidirectional !== false,
        })
        .select('*')
        .single();

      if (error || !data) {
        res.status(400).json({ error: error?.message || 'Failed to create navigation edge.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'INDOOR_EDGE_CREATED',
        targetType: 'indoor_navigation_edges',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { fromNodeId, toNodeId, distanceMeters, transitionType },
      });

      res.status(201).json({ edge: data });
    }
  );

  // Register a future BLE / Wi-Fi RTT / UWB positioning beacon anchor
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/beacons',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateBody(navBeaconBody), async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const floorId = String(req.body?.floorId || '').trim();
      const hardwareIdentifier = String(req.body?.hardwareIdentifier || '').trim();
      const protocol = String(req.body?.protocol || 'BLE_IBEACON').toUpperCase();

      if (!floorId || !hardwareIdentifier) {
        res.status(400).json({ error: 'floorId and hardwareIdentifier are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data, error } = await sb
        .from('indoor_positioning_beacons')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          floor_id: floorId,
          node_id: req.body?.nodeId || null,
          protocol,
          hardware_identifier: hardwareIdentifier,
          x: Math.min(100, Math.max(0, Number(req.body?.x || 50))),
          y: Math.min(100, Math.max(0, Number(req.body?.y || 50))),
          tx_power_dbm: req.body?.txPowerDbm ? Number(req.body.txPowerDbm) : -59,
        })
        .select('*')
        .single();

      if (error || !data) {
        res.status(400).json({ error: error?.message || 'Failed to register beacon anchor.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'INDOOR_BEACON_REGISTERED',
        targetType: 'indoor_positioning_beacons',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { protocol, hardwareIdentifier },
      });

      res.status(201).json({ beacon: data });
    }
  );

  // Delete a node (and cascade connected edges)
  router.delete(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/nodes/:nodeId',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const nodeId = String(req.params.nodeId);

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existing } = await sb
        .from('indoor_navigation_nodes')
        .select('landmark_storage_path')
        .eq('id', nodeId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      const { error } = await sb
        .from('indoor_navigation_nodes')
        .delete()
        .eq('id', nodeId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId);

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }

      if (existing?.landmark_storage_path) {
        await revokePrivateDocument({
          bucket: 'hospital-assets',
          storagePath: existing.landmark_storage_path,
        });
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'INDOOR_NODE_DELETED',
        targetType: 'indoor_navigation_nodes',
        targetId: nodeId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({ ok: true, deletedNodeId: nodeId });
    }
  );

  return router;
}
