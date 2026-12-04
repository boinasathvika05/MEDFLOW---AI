import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { ENV } from '../config/env';

/**
 * Secure HTTP headers without breaking AI Studio iframe embedding.
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/**
 * Approved-origin CORS middleware (never uses wildcard `*` on authenticated endpoints).
 */
export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  const allowedOrigins = new Set<string>(['http://localhost:3000', 'http://127.0.0.1:3000']);
  if (ENV.APP_URL) {
    try {
      allowedOrigins.add(new URL(ENV.APP_URL).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  for (const o of extraOrigins) allowedOrigins.add(o);

  if (origin && (allowedOrigins.has(origin) || origin.endsWith('.run.app'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Request-Id, Idempotency-Key'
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
 */
interface Bucket {
  timestamps: number[];
}

export function createRateLimiter(opts: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  const buckets = new Map<string, Bucket>();

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const uid = (req as Request & { authUser?: { uid?: string } }).authUser?.uid;
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : req.socket.remoteAddress) || 'unknown';
    const key = `${opts.keyPrefix}:${uid || ip}`;

    const bucket = buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < opts.windowMs);

    if (bucket.timestamps.length >= opts.maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(opts.windowMs / 1000)));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        code: 'RATE_LIMITED',
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    next();
  };

  middleware.reset = () => buckets.clear();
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
