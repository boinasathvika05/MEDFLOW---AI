import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { logStructured } from '../utils/logger';

/**
 * Optional "secret entrance" for the Platform Super Admin login.
 *
 * When SUPER_ADMIN_LOGIN_PATH is set (e.g. /ops-k8f2x9q1m7/login):
 *  - that exact path serves the app with an owner-entry flag, so ONLY it opens the super admin login;
 *  - the default /super-admin/login redirects to the public landing page as if it did not exist;
 *  - every page is served with a "hide owner" flag so the client never reveals or links to the owner login.
 *
 * The secret path is NEVER put in the client bundle, only matched server-side. This is obscurity layered on top
 * of (not instead of) MFA, the IP allow-list and server-side role checks. API security is unchanged.
 */

const VALID = /^\/[A-Za-z0-9_\-/]{11,}$/;
const DISABLED_PLACEHOLDERS = new Set(['none', 'null', 'undefined', 'false', 'off', 'disabled']);
const warnedInvalidConfigs = new Set<string>();

export function getOwnerLoginPath(raw = process.env.SUPER_ADMIN_LOGIN_PATH): string | null {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed || DISABLED_PLACEHOLDERS.has(trimmed.toLowerCase())) return null;

  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (
    !VALID.test(normalized) ||
    normalized.includes('//') ||
    normalized.toLowerCase() === '/super-admin/login'
  ) {
    const fingerprint = crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 12);
    if (!warnedInvalidConfigs.has(fingerprint)) {
      warnedInvalidConfigs.add(fingerprint);
      logStructured('warn', 'owner_login_path_invalid', {
        hint: 'SUPER_ADMIN_LOGIN_PATH must be at least 12 characters of letters, digits, - _ / (optional leading /). Ignoring it.',
      });
    }
    return null;
  }
  return normalized;
}

/** Injects CSP-compliant client flags just before </head>. No flags when no secret path is configured. */
export function withOwnerFlags(html: string, ownerEntry: boolean, secretConfigured = getOwnerLoginPath() !== null): string {
  if (!secretConfigured) return html;
  const meta = `<meta name="mf-hide-owner" content="1">${ownerEntry ? '<meta name="mf-owner-entry" content="1">' : ''}`;
  return html.includes('</head>') ? html.replace('</head>', `${meta}</head>`) : meta + html;
}

export function createOwnerEntryGate(getHtml: (req: Request) => Promise<string>, secretOverride?: string): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const secret = getOwnerLoginPath(secretOverride ?? process.env.SUPER_ADMIN_LOGIN_PATH);
    if (!secret || req.method !== 'GET') return next();
    const p = req.path.replace(/\/+$/, '');
    try {
      if (p === secret) {
        const html = withOwnerFlags(await getHtml(req), true, true);
        res
          .status(200)
          .set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' })
          .end(html);
        return;
      }
      if (p.toLowerCase() === '/super-admin/login') {
        res.redirect(302, '/');
        return;
      }
    } catch (err) {
      return next(err);
    }
    next();
  };
}
