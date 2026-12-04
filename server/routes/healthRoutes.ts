import { Router, type Request, type Response } from 'express';
import {
  ENV,
  getSupabaseClient,
  isFirebaseConfigured,
  isGeminiConfigured,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
} from '../config/env';

export function createHealthRouter(): Router {
  const router = Router();

  const probeSupabase = async () => {
    const configured = isSupabaseConfigured();
    if (!configured || !ENV.SUPABASE_URL) {
      return {
        configured: false,
        reachable: false,
        schemaReady: false,
        storageConfigured: false,
        realtimeConfigured: false,
        message: 'Supabase environment variables are not configured in runtime secrets.',
      };
    }

    try {
      const authRes = await fetch(`${ENV.SUPABASE_URL}/auth/v1/health`, {
        headers: { apikey: ENV.SUPABASE_PUBLISHABLE_KEY },
      });
      const sb = getSupabaseClient();
      let schemaReady = false;
      if (sb) {
        const probe = await sb.from('hospitals').select('id', { count: 'exact', head: true });
        // Either table readable or RLS denied (42501) proves table exists; 42P01 means not yet migrated
        schemaReady = !probe.error || probe.error.code === '42501';
      }
      return {
        configured: true,
        reachable: authRes.ok,
        schemaReady,
        storageConfigured: authRes.ok && isSupabaseAdminConfigured(),
        realtimeConfigured: authRes.ok && schemaReady,
        message: authRes.ok
          ? schemaReady
            ? 'Supabase database reachable and core schema detected.'
            : 'Supabase reachable, but migrations 001–004 have not been applied yet.'
          : 'Supabase endpoint responded with non-OK health status.',
      };
    } catch {
      return {
        configured: true,
        reachable: false,
        schemaReady: false,
        storageConfigured: false,
        realtimeConfigured: false,
        message: 'Unable to reach configured Supabase endpoint.',
      };
    }
  };

  // Comprehensive honest readiness report (never exposes keys, URLs, or internal secrets)
  router.get('/api/health', async (_req: Request, res: Response) => {
    const db = await probeSupabase();
    res.json({
      applicationRunning: true,
      environment: ENV.IS_PRODUCTION ? 'production' : 'development',
      databaseReachable: db.reachable,
      databaseSchemaReady: db.schemaReady,
      authenticationConfigured: isFirebaseConfigured(),
      storageConfigured: db.storageConfigured,
      realtimeConfigured: db.realtimeConfigured,
      aiConfigured: isGeminiConfigured(),
      productionReady:
        db.reachable && db.schemaReady && isFirebaseConfigured() && db.storageConfigured,
      checkedAt: new Date().toISOString(),
    });
  });

  // Backwards-compatible Supabase health endpoint used by Super Admin portal
  router.get('/api/supabase/health', async (_req: Request, res: Response) => {
    const db = await probeSupabase();
    res.status(db.configured && !db.reachable ? 502 : 200).json({
      configured: db.configured,
      connected: db.reachable,
      reachable: db.reachable,
      hospitalsTableReachable: db.schemaReady,
      storageConfigured: db.storageConfigured,
      realtimeConfigured: db.realtimeConfigured,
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
