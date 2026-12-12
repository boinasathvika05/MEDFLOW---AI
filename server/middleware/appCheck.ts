import type { NextFunction, Request, Response } from 'express';
import { getAppCheck } from 'firebase-admin/app-check';

export type AppCheckVerify = (token: string) => Promise<boolean>;

const defaultVerify: AppCheckVerify = async (token) => {
  try {
    await getAppCheck().verifyToken(token);
    return true;
  } catch {
    return false;
  }
};

/** Paths that must work without an App Check token (liveness probes, demo, CORS preflight). */
const EXEMPT = [/^\/api\/health$/, /^\/api\/live$/, /^\/api\/demo(\/|$)/, /^\/api\/internal\/reminders\/process$/];

/**
 * Firebase App Check enforcement for /api. Off unless APP_CHECK_ENFORCE=true, so you can enable
 * App Check in the Firebase console and the web client first, then switch enforcement on.
 * The client sends the token in the `X-Firebase-AppCheck` header.
 */
export function createAppCheckMiddleware(verify: AppCheckVerify = defaultVerify) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if ((process.env.APP_CHECK_ENFORCE || '').trim().toLowerCase() !== 'true') return next();
    if (req.method === 'OPTIONS' || EXEMPT.some((re) => re.test(req.path))) return next();
    const token = req.get('x-firebase-appcheck');
    if (!token || !(await verify(token))) {
      res.status(401).json({ error: 'App Check verification failed.', code: 'APP_CHECK_FAILED' });
      return;
    }
    next();
  };
}
