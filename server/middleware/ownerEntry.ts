import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import { logStructured } from '../utils/logger';
import { recordAuditLog } from '../services/auditService';
import { createRateLimiter } from '../utils/security';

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
export function withOwnerFlags(
  html: string,
  ownerEntry: boolean,
  secretConfigured = getOwnerLoginPath() !== null || getKnockPhrase() !== null
): string {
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
        // Opening the secret path also unlocks /control-center for this browser (10 minutes).
        res.setHeader('Set-Cookie', ownerCookieHeader(getUnlockSecret() ?? secret));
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

/* ------------------------------------------------------------------------------------------------
 * "Type to unlock": an owner-only secret phrase.
 *
 * The owner types SUPER_ADMIN_KNOCK_PHRASE anywhere on the public landing page (there is no visible input,
 * button, link or hint) and presses Enter. The browser sends it to POST /api/owner-entry/knock; the server compares it
 * in constant time and, if correct, sets a short-lived signed httpOnly cookie that (a) lets the client open the
 * super admin login and (b) is required to load /control-center. The phrase is never in the client bundle, and every
 * wrong guess gets the same answer, is rate-limited per IP, and is audited. Obscurity layered ON TOP of
 * MFA + hardware key + IP allow-list + server-side role checks; it is never a substitute for them.
 * ---------------------------------------------------------------------------------------------- */

export const OWNER_COOKIE = 'mf_owner_unlock';
const KNOCK_TTL_MS = 10 * 60 * 1000;
const MIN_PHRASE = 12;

export function getKnockPhrase(raw = process.env.SUPER_ADMIN_KNOCK_PHRASE): string | null {
  const v = (raw || '').trim();
  if (!v || DISABLED_PLACEHOLDERS.has(v.toLowerCase())) return null;
  if (v.length < MIN_PHRASE) {
    logStructured('warn', 'owner_knock_phrase_too_short', { hint: `SUPER_ADMIN_KNOCK_PHRASE must be at least ${MIN_PHRASE} characters. Ignoring it.` });
    return null;
  }
  return v;
}

const sha = (v: string) => crypto.createHash('sha256').update(v, 'utf8').digest();

function signingKey(phrase: string): Buffer {
  // Cookie signing key derives from the phrase + a server-only secret, so rotating either invalidates every cookie.
  const salt = process.env.OWNER_COOKIE_SECRET || process.env.FIREBASE_PRIVATE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || 'mediflow-owner-cookie';
  return crypto.createHmac('sha256', salt).update(phrase).digest();
}

export function issueOwnerCookieValue(phrase: string, now = Date.now()): string {
  const exp = String(now + KNOCK_TTL_MS);
  const nonce = crypto.randomBytes(8).toString('hex');
  const body = `${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', signingKey(phrase)).update(body).digest('hex');
  return `${body}.${sig}`;
}

export function verifyOwnerCookieValue(value: string | undefined, phrase: string | null, now = Date.now()): boolean {
  if (!value || !phrase) return false;
  const parts = value.split('.');
  if (parts.length !== 3) return false;
  const [exp, nonce, sig] = parts;
  if (!/^\d{10,16}$/.test(exp) || !/^[a-f0-9]{16}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(sig)) return false;
  if (Number(exp) < now) return false;
  const expected = crypto.createHmac('sha256', signingKey(phrase)).update(`${exp}.${nonce}`).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(sig, 'hex'));
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** Key that signs the unlock cookie: the typed phrase if set, else the secret path. Both are owner-only secrets. */
function getUnlockSecret(): string | null {
  return getKnockPhrase() ?? getOwnerLoginPath();
}

export function hasOwnerUnlock(req: Request): boolean {
  return verifyOwnerCookieValue(readCookie(req.headers.cookie, OWNER_COOKIE), getUnlockSecret());
}

export function ownerCookieHeader(secret: string): string {
  const secure = process.env.NODE_ENV === 'production';
  return `${OWNER_COOKIE}=${issueOwnerCookieValue(secret)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${KNOCK_TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}

export function phraseMatches(candidate: unknown, phrase: string): boolean {
  if (typeof candidate !== 'string' || candidate.length > 256) return false;
  return crypto.timingSafeEqual(sha(candidate), sha(phrase));
}

export function createOwnerKnockRouter(): Router {
  const router = Router();
  // Very strict: 5 guesses per 15 minutes per IP. Brute-forcing a 12+ character phrase is infeasible at this rate.
  const knockLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 5, keyPrefix: 'owner-knock' });

  router.post('/api/owner-entry/knock', knockLimiter, async (req: Request, res: Response) => {
    const phrase = getKnockPhrase();
    const audit = (action: string, outcome: 'SUCCESS' | 'DENIED') =>
      recordAuditLog({
        actorUid: null,
        actorRole: 'anonymous',
        action,
        targetType: 'owner_entry',
        targetId: 'knock',
        outcome,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      }).catch(() => undefined);

    // Same response whether the feature is off, the body is malformed, or the phrase is wrong.
    if (!phrase || !phraseMatches(req.body?.phrase, phrase)) {
      if (phrase) void audit('OWNER_KNOCK_FAILED', 'DENIED');
      res.status(404).json({ ok: false });
      return;
    }

    void audit('OWNER_KNOCK_SUCCESS', 'SUCCESS');
    res.setHeader('Set-Cookie', ownerCookieHeader(phrase));
    res.json({ ok: true });
  });

  // Lets the client check (without learning anything else) whether this browser holds a valid unlock cookie.
  router.get('/api/owner-entry/status', (req: Request, res: Response) => {
    res.json({ unlocked: hasOwnerUnlock(req) });
  });

  return router;
}

/** When any owner-hiding mechanism is configured, /control-center looks nonexistent unless unlocked. */
export function createControlCenterGate(): RequestHandler {
  return (req, res, next) => {
    const hidden = getOwnerLoginPath() !== null || getKnockPhrase() !== null;
    if (!hidden || hasOwnerUnlock(req)) return next();
    res.redirect(302, '/');
  };
}
