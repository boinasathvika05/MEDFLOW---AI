import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';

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
    });
  });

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
      res.json({
        uid: user.uid,
        fullName: cleanName ?? user.fullName,
        phone: cleanPhone ?? user.phone ?? null,
        persisted: false,
      });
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
