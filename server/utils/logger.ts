import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export type LogLevel = 'info' | 'warn' | 'error';

const REDACTED_KEYS = new Set([
  'password',
  'passphrase',
  'token',
  'idtoken',
  'authorization',
  'secret',
  'authcode',
  'rawcode',
  'smscode',
  'otp',
  'apikey',
  'service_role_key',
  'email',
  'actoremail',
  'phone',
  'fullname',
  'patientname',
  'dob',
  'dateofbirth',
  'address',
  'mrn',
  'notes',
  'diagnosis',
  'nationalid',
  'summary',
]);

function sanitizeLogValue(val: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    const scrubbed = val
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]');
    return scrubbed.length > 300 ? `${scrubbed.slice(0, 300)}...` : scrubbed;
  }
  if (Array.isArray(val)) {
    return val.slice(0, 50).map((item) => sanitizeLogValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const nested: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        nested[k] = '[REDACTED]';
      } else {
        nested[k] = sanitizeLogValue(v, depth + 1);
      }
    }
    return nested;
  }
  return val;
}

function sanitizeLogMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  return sanitizeLogValue(meta, 0) as Record<string, unknown>;
}

export function logStructured(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'mediflow-api',
    event,
    ...(sanitizeLogMeta(meta) ?? {}),
  };
  const serialized = JSON.stringify(entry);
  if (level === 'error') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
