import { Router, type Request, type Response } from 'express';
import {
  ENV,
  getActiveFirebaseProjectId,
  getFirebaseConfigSource,
  getSupabaseClient,
  getSupabaseServerClient,
  isFirebaseConfigured,
  isGeminiConfigured,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  isSupabaseJwtBridgeConfigured,
} from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { RouteSchemas, validateRequest } from '../services/authorizationPolicy';
import { REQUIRED_STORAGE_BUCKETS } from '../services/storageService';
import { safeServerFetch } from '../utils/security';

export function createHealthRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const probeSupabase = async () => {
    const configured = isSupabaseConfigured();
    const realtimeBridgeConfigured = isSupabaseJwtBridgeConfigured();
    const testDatabaseConfigured = Boolean((process.env.TEST_DATABASE_URL || '').trim());
    if (!configured || !ENV.SUPABASE_URL) {
      return {
        configured: false,
        reachable: false,
        schemaReady: false,
        databaseWritable: false,
        databaseGrantBlocked: false,
        storageConfigured: false,
        storageBucketsReady: false,
        missingStorageBuckets: REQUIRED_STORAGE_BUCKETS.map((b) => b.id),
        realtimeConfigured: false,
        realtimeBridgeConfigured,
        testDatabaseConfigured,
        message: 'Supabase environment variables are not configured in runtime secrets.',
      };
    }

    try {
      const supabaseHost = new URL(ENV.SUPABASE_URL).hostname;
      const authRes = await safeServerFetch(
        `${ENV.SUPABASE_URL}/auth/v1/health`,
        { headers: { apikey: ENV.SUPABASE_PUBLISHABLE_KEY } },
        {
          allowedHosts: [supabaseHost],
          allowedHostSuffixes: ['.supabase.co', '.supabase.in', '.supabase.red'],
          allowHttp: !ENV.IS_PRODUCTION,
        }
      );
      const sb = getSupabaseClient();
      const sbAdmin = getSupabaseServerClient();

      let schemaReady = false;
      let databaseWritable = false;
      let databaseGrantBlocked = false;

      if (sbAdmin) {
        const adminProbe = await sbAdmin.from('hospitals').select('id').limit(1);
        if (!adminProbe.error) {
          schemaReady = true;
          databaseWritable = true;
        } else if (adminProbe.error.code === '42501') {
          schemaReady = true;
          databaseWritable = false;
          databaseGrantBlocked = true;
        }
      } else if (sb) {
        const probe = await sb.from('hospitals').select('id').limit(1);
        schemaReady = !probe.error || probe.error.code === '42501';
      }

      let storageBucketsReady = false;
      let missingStorageBuckets: string[] = REQUIRED_STORAGE_BUCKETS.map((b) => b.id);
      if (authRes.ok && sbAdmin) {
        const bucketsRes = await sbAdmin.storage.listBuckets();
        if (!bucketsRes.error && Array.isArray(bucketsRes.data)) {
          const names = new Set(bucketsRes.data.map((b) => b.id));
          missingStorageBuckets = REQUIRED_STORAGE_BUCKETS.map((b) => b.id).filter(
            (id) => !names.has(id)
          );
          storageBucketsReady = missingStorageBuckets.length === 0;
        }
      }

      let message = 'Supabase endpoint responded with non-OK health status.';
      if (authRes.ok) {
        if (databaseGrantBlocked) {
          message =
            'Supabase tables exist, but service_role/authenticated table GRANTs and migration 004 must be applied in PostgreSQL.';
        } else if (schemaReady && databaseWritable) {
          message = storageBucketsReady
            ? 'Supabase PostgreSQL, RLS schema, and all 5 private Storage buckets are ready.'
            : `Supabase PostgreSQL is writable; missing storage buckets: ${missingStorageBuckets.join(', ')}.`;
        } else if (schemaReady) {
          message = 'Supabase schema detected, awaiting admin service_role configuration.';
        } else {
          message = 'Supabase reachable, but migrations 001–004 have not been applied yet.';
        }
      }

      return {
        configured: true,
        reachable: authRes.ok,
        schemaReady,
        databaseWritable,
        databaseGrantBlocked,
        storageConfigured: authRes.ok && isSupabaseAdminConfigured(),
        storageBucketsReady,
        missingStorageBuckets,
        realtimeConfigured: authRes.ok && schemaReady && !databaseGrantBlocked,
        realtimeBridgeConfigured,
        testDatabaseConfigured,
        message,
      };
    } catch {
      return {
        configured: true,
        reachable: false,
        schemaReady: false,
        databaseWritable: false,
        databaseGrantBlocked: false,
        storageConfigured: false,
        storageBucketsReady: false,
        missingStorageBuckets: REQUIRED_STORAGE_BUCKETS.map((b) => b.id),
        realtimeConfigured: false,
        realtimeBridgeConfigured,
        testDatabaseConfigured,
        message: 'Unable to reach configured Supabase endpoint.',
      };
    }
  };

  // Public liveness probe: reveals nothing about configuration.
  router.get(
    '/api/health',
    validateRequest({ query: RouteSchemas.emptyQuery }),
    (_req: Request, res: Response) => {
      res.json({ status: 'ok', applicationRunning: true, checkedAt: new Date().toISOString() });
    }
  );

  // Detailed readiness report (Super Admin only; never exposes keys, URLs, or internal secrets)
  router.get(
    '/api/health/details',
    auth.authenticateFirebaseUser,
    auth.requirePlatformSuperAdmin,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (_req: Request, res: Response) => {
      const db = await probeSupabase();
      res.json({
        applicationRunning: true,
        environment: ENV.IS_PRODUCTION ? 'production' : 'development',
        databaseReachable: db.reachable,
        databaseSchemaReady: db.schemaReady,
        databaseWritable: db.databaseWritable,
        databaseGrantBlocked: db.databaseGrantBlocked,
        authenticationConfigured: isFirebaseConfigured(),
        firebaseProjectId: getActiveFirebaseProjectId() || null,
        firebaseConfigSource: getFirebaseConfigSource(),
        storageConfigured: db.storageConfigured,
        storageBucketsReady: db.storageBucketsReady,
        missingStorageBuckets: db.missingStorageBuckets,
        realtimeConfigured: db.realtimeConfigured,
        realtimeBridgeConfigured: db.realtimeBridgeConfigured,
        testDatabaseConfigured: db.testDatabaseConfigured,
        aiConfigured: isGeminiConfigured(),
        productionReady:
          db.reachable &&
          db.schemaReady &&
          db.databaseWritable &&
          !db.databaseGrantBlocked &&
          isFirebaseConfigured() &&
          db.storageConfigured &&
          db.storageBucketsReady,
        checkedAt: new Date().toISOString(),
      });
    }
  );

  // Backwards-compatible Supabase health endpoint used by Super Admin portal
  router.get(
    '/api/supabase/health',
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (_req: Request, res: Response) => {
    const db = await probeSupabase();
    res.status(db.configured && !db.reachable ? 502 : 200).json({
      configured: db.configured,
      connected: db.reachable,
      reachable: db.reachable,
      hospitalsTableReachable: db.schemaReady,
      databaseWritable: db.databaseWritable,
      databaseGrantBlocked: db.databaseGrantBlocked,
      storageConfigured: db.storageConfigured,
      storageBucketsReady: db.storageBucketsReady,
      missingStorageBuckets: db.missingStorageBuckets,
      realtimeConfigured: db.realtimeConfigured,
      realtimeBridgeConfigured: db.realtimeBridgeConfigured,
      mode: !db.configured
        ? 'unconfigured'
        : db.reachable
          ? 'supabase-connected'
          : 'connection-error',
      message: db.message,
    });
  });

  return router;
}
