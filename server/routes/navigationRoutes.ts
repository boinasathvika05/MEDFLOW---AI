import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import {
  getAllUserMemberships,
  isMembershipOperational,
  type createAuthMiddleware,
} from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { RouteSchemas, validateRequest } from '../services/authorizationPolicy';
import {
  createPrivateSignedUrl,
  revokePrivateDocument,
  uploadPrivateDocument,
} from '../services/storageService';
import { createRateLimiter } from '../utils/security';

export function createNavigationRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();
  const navigationUploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'nav-upload',
  });

  // Fetch full indoor navigation graph for a hospital branch (Authorized staff or APPROVED hospital patients only)
  router.get(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/graph',
    auth.authenticateFirebaseUser,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
      allowSuperAdmin: true,
    }),
    validateRequest({ params: RouteSchemas.hospitalBranchParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const sb = getSupabaseServerClient();

      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: branchRow } = await sb
        .from('hospital_branches')
        .select('id, hospital_id')
        .eq('id', branchId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!branchRow) {
        res.status(404).json({ error: 'Hospital branch not found.' });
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

      const floors = await Promise.all(
        (floorsRes.data || []).map(async (f: any) => {
          let floorPlanUrl: string | null = null;
          if (f.floor_plan_storage_path) {
            const signed = await createPrivateSignedUrl({
              bucket: 'hospital-assets',
              storagePath: f.floor_plan_storage_path,
              expectedPrefix: `${hospitalId}/`,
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
              expectedPrefix: `${hospitalId}/`,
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

  // Create or update a floor (branch-isolated hospital_admin or verified Super Admin)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/floors',
    auth.authenticateFirebaseUser,
    navigationUploadLimiter,
    auth.requireBranchAccess(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.indoorFloorBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const {
        floorNumber = 0,
        floorName,
        mapWidthMeters = 100,
        mapHeightMeters = 60,
        floorPlanFileName,
        floorPlanMimeType,
        floorPlanBase64,
      } = req.body;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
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

      let storageBucket: string | null = null;
      let storagePath: string | null = null;

      if (floorPlanBase64 && floorPlanMimeType && floorPlanFileName) {
        const uploaded = await uploadPrivateDocument({
          bucket: 'hospital-assets',
          scopeSegment: hospitalId,
          subSegment: `indoor-floors/${branchId}`,
          fileName: String(floorPlanFileName),
          mimeType: String(floorPlanMimeType),
          base64Data: String(floorPlanBase64),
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
            map_width_meters: Math.max(10, Number(mapWidthMeters || 100)),
            map_height_meters: Math.max(10, Number(mapHeightMeters || 60)),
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

  // Create a navigation node (verifies floor belongs to hospital + branch)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/nodes',
    auth.authenticateFirebaseUser,
    navigationUploadLimiter,
    auth.requireBranchAccess(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.indoorNodeBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const {
        floorId,
        locationName,
        locationType = 'ROOM',
        x,
        y,
        description,
        wheelchairAccessible,
        isPublic,
        landmarkFileName,
        landmarkMimeType,
        landmarkBase64,
      } = req.body;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: floorRow } = await sb
        .from('indoor_floors')
        .select('id, hospital_id, branch_id')
        .eq('id', floorId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (!floorRow) {
        res.status(404).json({ error: 'Target floor not found in this hospital branch.' });
        return;
      }

      let landmarkBucket: string | null = null;
      let landmarkPath: string | null = null;

      if (landmarkBase64 && landmarkMimeType && landmarkFileName) {
        const uploaded = await uploadPrivateDocument({
          bucket: 'hospital-assets',
          scopeSegment: hospitalId,
          subSegment: `indoor-landmarks/${branchId}`,
          fileName: String(landmarkFileName),
          mimeType: String(landmarkMimeType),
          base64Data: String(landmarkBase64),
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
          x: Math.min(100, Math.max(0, Number(x))),
          y: Math.min(100, Math.max(0, Number(y))),
          location_name: locationName,
          location_type: String(locationType).toUpperCase(),
          description: description ? String(description).slice(0, 400) : null,
          is_wheelchair_accessible: wheelchairAccessible !== false,
          is_public: isPublic !== false,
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
        details: { locationName, locationType: String(locationType).toUpperCase() },
      });

      res.status(201).json({ node: data });
    }
  );

  // Connect two navigation nodes within the SAME hospital + branch
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/edges',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.indoorEdgeBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const {
        fromNodeId,
        toNodeId,
        distanceMeters = 10,
        transitionType = 'WALKWAY',
        wheelchairAccessible,
        bidirectional,
      } = req.body;

      if (fromNodeId === toNodeId) {
        res.status(400).json({ error: 'Two distinct nodes (fromNodeId, toNodeId) are required.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: nodesInBranch } = await sb
        .from('indoor_navigation_nodes')
        .select('id')
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .in('id', [fromNodeId, toNodeId]);

      const foundIds = new Set((nodesInBranch || []).map((n: any) => n.id));
      if (!foundIds.has(fromNodeId) || !foundIds.has(toNodeId)) {
        res.status(404).json({ error: 'Navigation nodes not found in this hospital branch.' });
        return;
      }

      const { data, error } = await sb
        .from('indoor_navigation_edges')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          from_node_id: fromNodeId,
          to_node_id: toNodeId,
          distance_meters: Math.max(0.5, Number(distanceMeters)),
          is_wheelchair_accessible: transitionType === 'STAIRS' ? false : wheelchairAccessible !== false,
          is_floor_transition: transitionType === 'ELEVATOR' || transitionType === 'STAIRS',
          transition_type: transitionType,
          bidirectional: bidirectional !== false,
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

  // Register a positioning beacon anchor (verifies floorId + optional nodeId belong to hospital branch)
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/beacons',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.indoorBeaconBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = String(req.params.branchId);
      const {
        floorId,
        nodeId = null,
        hardwareIdentifier,
        protocol = 'BLE_IBEACON',
        x = 50,
        y = 50,
        txPowerDbm = -59,
      } = req.body;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: floorRow } = await sb
        .from('indoor_floors')
        .select('id')
        .eq('id', floorId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (!floorRow) {
        res.status(404).json({ error: 'Target floor not found in this hospital branch.' });
        return;
      }

      if (nodeId) {
        const { data: nodeRow } = await sb
          .from('indoor_navigation_nodes')
          .select('id')
          .eq('id', nodeId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle();
        if (!nodeRow) {
          res.status(404).json({ error: 'Target node not found in this hospital branch.' });
          return;
        }
      }

      const { data, error } = await sb
        .from('indoor_positioning_beacons')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          floor_id: floorId,
          node_id: nodeId || null,
          protocol,
          hardware_identifier: hardwareIdentifier,
          x: Math.min(100, Math.max(0, Number(x))),
          y: Math.min(100, Math.max(0, Number(y))),
          tx_power_dbm: Number(txPowerDbm),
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

  // Delete a node (and cascade connected edges; 404 if node is outside hospital+branch)
  router.delete(
    '/api/hospitals/:hospitalId/branches/:branchId/navigation/nodes/:nodeId',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalBranchNodeParams,
      query: RouteSchemas.emptyQuery,
    }),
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
        .select('id, landmark_storage_path')
        .eq('id', nodeId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (!existing) {
        res.status(404).json({ error: 'Navigation node not found in this hospital branch.' });
        return;
      }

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

      if (existing.landmark_storage_path) {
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
