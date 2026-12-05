import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { ENV, getSupabaseServerClient, isSupabaseJwtBridgeConfigured } from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';

function signHs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function createAuthRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  // Authoritative session verification: returns server-resolved profile, role, and active memberships
  router.get('/api/auth/me', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
    const user = req.authUser!;
    await recordAuditLog({
      actorUid: user.uid,
      actorEmail: user.email,
      actorRole: user.platformRole,
      action: 'AUTH_SESSION_VERIFIED',
      targetType: 'user_profiles',
      targetId: user.uid,
      outcome: 'SUCCESS',
      requestId: req.requestId,
    });

    res.json({
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      fullName: user.fullName,
      phone: user.phone ?? null,
      platformRole: user.platformRole,
      active: user.active,
      memberships: user.memberships.filter((m) => m.active),
      patientId: user.patientId ?? null,
      doctorId: user.doctorId ?? null,
      authSource: user.authSource,
      databaseConfigured: user.databaseConfigured ?? false,
    });
  });

  /**
   * Authenticated Firebase-to-Supabase Realtime Identity Bridge.
   * Mints a short-lived (15 min) scoped Supabase `authenticated` JWT carrying `sub = firebase_uid`
   * (matching `public.current_firebase_uid()` in PostgreSQL RLS) when SUPABASE_JWT_SECRET is set.
   * NEVER exposes service_role credentials to the browser.
   */
  router.post(
    '/api/auth/realtime-token',
    auth.authenticateFirebaseUser,
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const ttlSeconds = 15 * 60;
      const nowSec = Math.floor(Date.now() / 1000);
      const expSec = nowSec + ttlSeconds;

      const jwtSecret = (process.env.SUPABASE_JWT_SECRET || ENV.SUPABASE_JWT_SECRET || '').trim();
      if (jwtSecret.length < 16) {
        res.json({
          mode: 'firebase-third-party-auth',
          token: null,
          expiresAt: new Date(expSec * 1000).toISOString(),
          note: 'Set SUPABASE_JWT_SECRET on the server to mint HS256 Realtime bridge tokens, or enable Firebase Third-Party Auth in Supabase.',
        });
        return;
      }

      const token = signHs256Jwt(
        {
          aud: 'authenticated',
          role: 'authenticated',
          sub: user.uid,
          email: user.email,
          app_role: user.platformRole,
          iat: nowSec,
          exp: expSec,
        },
        jwtSecret
      );

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'REALTIME_BRIDGE_TOKEN_ISSUED',
        targetType: 'realtime_session',
        targetId: user.uid,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      res.json({
        mode: 'supabase-jwt-bridge',
        token,
        expiresAt: new Date(expSec * 1000).toISOString(),
      });
    }
  );

  // Update own non-privileged profile fields (role/active escalation strictly ignored & blocked)
  router.patch('/api/auth/profile', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { fullName, phone } = req.body as { fullName?: string; phone?: string };
    const cleanName = typeof fullName === 'string' ? fullName.trim().slice(0, 120) : undefined;
    const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 30) : undefined;

    if (!cleanName && !cleanPhone) {
      res.status(400).json({ error: 'Provide fullName or phone to update.' });
      return;
    }

    const sb = getSupabaseServerClient();
    if (!sb) {
      res.status(503).json({ error: 'PostgreSQL database is not configured; profile changes cannot be persisted.' });
      return;
    }

    const { data, error } = await sb
      .from('user_profiles')
      .update({
        ...(cleanName ? { full_name: cleanName } : {}),
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('firebase_uid', user.uid)
      .select('firebase_uid, full_name, phone, platform_role')
      .single();

    if (error) {
      res.status(500).json({ error: 'Failed to update profile.' });
      return;
    }
    res.json({ ...data, persisted: true });
  });

  // Audit logout event
  router.post('/api/auth/logout-audit', auth.authenticateFirebaseUser, async (req: Request, res: Response) => {
    const user = req.authUser!;
    await recordAuditLog({
      actorUid: user.uid,
      actorEmail: user.email,
      actorRole: user.platformRole,
      action: 'AUTH_LOGOUT',
      targetType: 'session',
      targetId: user.uid,
      outcome: 'SUCCESS',
      requestId: req.requestId,
    });
    res.json({ ok: true });
  });

  return router;
}
