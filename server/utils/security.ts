import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { ENV } from '../config/env';
import { MemoryRateLimitStore, getRateLimitStore } from './rateLimitStore';
export {
  isPrivateOrReservedIp,
  validateOutboundUrl,
  safeServerFetch,
  type OutboundUrlValidationOptions,
  type OutboundUrlValidationResult,
} from './networkSafety';

/**
 * Secure HTTP headers.
 * In production a strict CSP, clickjacking protection and cross-origin isolation are enforced.
 * In development they are skipped so the Vite dev server / AI Studio preview iframe keep working.
 * Set CSP_REPORT_ONLY=true to trial the policy without enforcing it.
 */
function buildContentSecurityPolicy(): string {
  const rawSbUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ENV.SUPABASE_URL || '').trim();
  let supabaseOrigin = '';
  try {
    if (rawSbUrl && !rawSbUrl.includes('YOUR_PROJECT_REF')) {
      supabaseOrigin = new URL(rawSbUrl).origin;
    }
  } catch {
    supabaseOrigin = '';
  }
  const supabaseWs = supabaseOrigin.replace(/^http/, 'ws');
  const connect = [
    "'self'",
    'https://*.googleapis.com',
    'https://*.firebaseio.com',
    'wss://*.firebaseio.com',
    'https://*.firebaseapp.com',
    'https://*.gstatic.com',
    'https://www.google.com/recaptcha/',
    supabaseOrigin,
    supabaseWs,
  ].filter(Boolean);
  const imgSources = [
    "'self'",
    'data:',
    'blob:',
    supabaseOrigin,
    'https://lh3.googleusercontent.com',
    'https://*.gstatic.com',
  ].filter(Boolean);
  return [
    "default-src 'self'",
    "script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src ${imgSources.join(' ')}`,
    `connect-src ${connect.join(' ')}`,
    "frame-src https://*.firebaseapp.com https://accounts.google.com https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  const isProd = process.env.NODE_ENV === 'production' || ENV.IS_PRODUCTION;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  if (isProd) {
    const reportOnly = process.env.CSP_REPORT_ONLY === 'true';
    res.setHeader(
      reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy',
      buildContentSecurityPolicy()
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  }
  next();
}

/**
 * Approved-origin CORS middleware (never uses wildcard `*`, never trusts hosting-provider
 * wildcard domains). Only exact origins from APP_URL / ALLOWED_ORIGINS are accepted;
 * localhost origins are allowed outside production only.
 */
export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const isProd = process.env.NODE_ENV === 'production' || ENV.IS_PRODUCTION;
  const origin = req.headers.origin;
  const allowedOrigins = new Set<string>();
  if (!isProd) {
    allowedOrigins.add('http://localhost:3000');
    allowedOrigins.add('http://127.0.0.1:3000');
  }
  const appUrl = (process.env.APP_URL || ENV.APP_URL || '').trim();
  if (appUrl && !appUrl.includes('*')) {
    try {
      allowedOrigins.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  for (const o of extraOrigins) {
    if (o.includes('*')) continue;
    try {
      allowedOrigins.add(new URL(o).origin);
    } catch {
      // ignore malformed origin entries
    }
  }

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Request-Id, Idempotency-Key, X-Firebase-AppCheck'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

/**
 * Sliding-window in-memory rate limiter keyed by authenticated UID or client IP.
 * NOTE: state is per server instance; use a shared store (Redis/Upstash) when running >1 instance.
 */
export function createRateLimiter(opts: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  // Per-limiter local counters are used when the shared store is unavailable.
  const local = new MemoryRateLimitStore();

  const middleware = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const uid = (req as Request & { authUser?: { uid?: string } }).authUser?.uid;
    // req.ip honours the `trust proxy` setting; never read X-Forwarded-For directly (spoofable).
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `rl:${opts.keyPrefix}:${uid || ip}`;

    let count: number;
    try {
      count = await getRateLimitStore().hit(key, opts.windowMs);
    } catch {
      // Shared store unreachable: keep enforcing limits locally rather than failing open.
      count = await local.hit(key, opts.windowMs);
    }

    if (count > opts.maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(opts.windowMs / 1000)));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    next();
  };

  middleware.reset = () => {
    local.reset();
    getRateLimitStore().reset?.();
  };
  return middleware;
}

/**
 * Magic-byte binary inspection for PDF, JPEG, and PNG uploads.
 * Rejects spoofed MIME types or executable files renamed to .pdf/.jpg/.png.
 */
export function verifyFileMagicBytes(buffer: Buffer, declaredMime: string): boolean {
  if (buffer.length < 4) return false;
  if (declaredMime === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (declaredMime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (declaredMime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return false;
}

/**
 * Salted SHA-256 hashing & constant-time comparison for one-time authorization codes.
 */
export function hashOneTimeCode(rawCode: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHmac('sha256', actualSalt)
    .update(rawCode.trim().toUpperCase())
    .digest('hex');
  return { hash, salt: actualSalt };
}

export function verifyOneTimeCodeHash(rawCode: string, expectedHash: string, salt: string): boolean {
  const { hash } = hashOneTimeCode(rawCode, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Safe UUID validation helper.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

/**
 * Safe Express error handler — never leaks stack traces or internal details.
 */
export function safeErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const status =
    typeof (err as { status?: number })?.status === 'number'
      ? (err as { status: number }).status
      : 500;
  const safeMessage =
    status < 500 && err instanceof Error
      ? err.message
      : 'An internal server error occurred. Please try again.';
  res.status(status).json({
    error: safeMessage,
    requestId: req.requestId,
  });
}

/**
 * Escapes PostgreSQL LIKE / ILIKE wildcards (%, _, \) so user-supplied search terms
 * are matched as literal substrings rather than wildcard patterns.
 */
export function escapeSqlLikePattern(raw: string): string {
  return String(raw || '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export interface JsonComplexityLimits {
  maxDepth?: number;
  maxKeys?: number;
  maxArrayLength?: number;
}

/**
 * Stack-safe iterative inspector rejecting deeply nested JSON, excessive object key counts,
 * or oversized arrays before business logic runs.
 */
export function inspectJsonComplexity(
  root: unknown,
  limits: JsonComplexityLimits = {}
): { ok: true } | { ok: false; reason: string } {
  if (root === null || root === undefined || typeof root !== 'object') {
    return { ok: true };
  }
  const maxDepth = limits.maxDepth ?? 16;
  const maxKeys = limits.maxKeys ?? 2500;
  const maxArrayLength = limits.maxArrayLength ?? 500;

  const stack: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 1 }];
  let totalKeys = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    const { node, depth } = current;
    if (node === null || typeof node !== 'object') continue;

    if (depth > maxDepth) {
      return { ok: false, reason: `JSON nesting depth exceeds maximum allowed (${maxDepth}).` };
    }

    if (Array.isArray(node)) {
      if (node.length > maxArrayLength) {
        return { ok: false, reason: `JSON array length exceeds maximum allowed (${maxArrayLength}).` };
      }
      totalKeys += node.length;
      if (totalKeys > maxKeys) {
        return { ok: false, reason: `JSON payload complexity exceeds maximum key/element limit (${maxKeys}).` };
      }
      for (let i = 0; i < node.length; i++) {
        const item = node[i];
        if (item !== null && typeof item === 'object') {
          stack.push({ node: item, depth: depth + 1 });
        }
      }
    } else {
      const entries = Object.entries(node as Record<string, unknown>);
      totalKeys += entries.length;
      if (totalKeys > maxKeys) {
        return { ok: false, reason: `JSON payload complexity exceeds maximum key/element limit (${maxKeys}).` };
      }
      for (const [k, v] of entries) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
          return { ok: false, reason: `Forbidden property key "${k}" in JSON payload.` };
        }
        if (v !== null && typeof v === 'object') {
          stack.push({ node: v, depth: depth + 1 });
        }
      }
    }
  }

  return { ok: true };
}

export function jsonComplexityMiddleware(
  limits: JsonComplexityLimits = {}
): (req: Request, res: Response, next: NextFunction) => void {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.body !== undefined && req.body !== null && typeof req.body === 'object') {
      const check = inspectJsonComplexity(req.body, limits);
      if (!check.ok) {
        res.status(400).json({ error: check.reason, code: 'PAYLOAD_TOO_COMPLEX' });
        return;
      }
    }
    next();
  };
}

