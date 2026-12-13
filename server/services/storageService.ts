import crypto from 'crypto';
import path from 'path';
import { getSupabaseServerClient } from '../config/env';
import { verifyFileMagicBytes } from '../utils/security';

export type PrivateBucketName =
  | 'hospital-verification-docs'
  | 'private-medical-records'
  | 'private-prescriptions'
  | 'hospital-assets'
  | 'hospital-tours'
  | 'patient-avatars';

export interface BucketSpec {
  id: PrivateBucketName;
  public: boolean;
  fileSizeLimit: number;
  allowedMimeTypes: string[];
}

export const REQUIRED_STORAGE_BUCKETS: BucketSpec[] = [
  {
    id: 'hospital-verification-docs',
    public: false,
    fileSizeLimit: 10 * 1024 * 1024, // 10 MB
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
  },
  {
    id: 'private-medical-records',
    public: false,
    fileSizeLimit: 10 * 1024 * 1024, // 10 MB
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
  },
  {
    id: 'private-prescriptions',
    public: false,
    fileSizeLimit: 10 * 1024 * 1024, // 10 MB
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
  },
  {
    id: 'hospital-assets',
    public: false,
    fileSizeLimit: 5 * 1024 * 1024, // 5 MB
    allowedMimeTypes: ['image/jpeg', 'image/png'],
  },
  {
    id: 'hospital-tours',
    public: false,
    fileSizeLimit: 25 * 1024 * 1024, // 25 MB (360 degree panoramas)
    allowedMimeTypes: ['image/jpeg', 'image/webp'],
  },
  {
    id: 'patient-avatars',
    public: false,
    fileSizeLimit: 5 * 1024 * 1024, // 5 MB
    allowedMimeTypes: ['image/jpeg', 'image/png'],
  },
];

const BUCKET_SPEC_MAP = new Map<PrivateBucketName, BucketSpec>(
  REQUIRED_STORAGE_BUCKETS.map((b) => [b.id, b])
);

export interface UploadedPrivateObject {
  docId: string;
  bucket: PrivateBucketName;
  storagePath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageBackend: 'supabase-storage';
}

const DANGEROUS_EXTENSION_RE =
  /\.(?:exe|bat|cmd|sh|bash|ps1|vbs|js|mjs|cjs|html|htm|xhtml|svg|php|phtml|jsp|asp|aspx|msi|dll|scr|jar|hta)(?:\.|$)/i;
const PDF_ACTIVE_ACTION_RE =
  /\/(?:JavaScript|JS|OpenAction|AA|Launch|EmbeddedFile|RichMedia|XFA|SubmitForm|ImportData|GoToE|GoToR)(?=[\s/<\[(\n\r]|$)/;
const POLYGLOT_SCRIPT_RE = /<script\b|<!ENTITY|<svg\b|on(?:load|error)\s*=|javascript:/i;

function normalizeMime(mime: string): string {
  const lower = mime.trim().toLowerCase();
  return lower === 'image/jpg' ? 'image/jpeg' : lower;
}

function extensionMatchesMime(fileName: string, mimeType: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (mimeType === 'application/pdf') return lower.endsWith('.pdf');
  if (mimeType === 'image/png') return lower.endsWith('.png');
  if (mimeType === 'image/jpeg') return lower.endsWith('.jpg') || lower.endsWith('.jpeg');
  return false;
}

export function verifyStoragePathScope(
  storagePath: string | null | undefined,
  expectedPrefix?: string
): { ok: true; cleanPath: string } | { ok: false; error: string } {
  if (!storagePath || typeof storagePath !== 'string') {
    return { ok: false, error: 'Storage path is missing.' };
  }
  const trimmed = storagePath.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('/') ||
    !/^[a-zA-Z0-9._/-]+$/.test(trimmed)
  ) {
    return { ok: false, error: 'Invalid or unsafe storage object path.' };
  }
  if (expectedPrefix && !trimmed.startsWith(expectedPrefix)) {
    return { ok: false, error: 'Storage object path falls outside authorized tenant scope.' };
  }
  return { ok: true, cleanPath: trimmed };
}

export function validateAndDecodeUpload(input: {
  bucket?: PrivateBucketName;
  fileName?: string;
  mimeType?: string;
  base64Data?: string;
}):
  | { ok: true; buffer: Buffer; safeFileName: string; ext: string; mimeType: string }
  | { ok: false; error: string } {
  const { fileName, mimeType, base64Data } = input;
  if (!fileName || !mimeType || !base64Data) {
    return { ok: false, error: 'fileName, mimeType, and base64Data are required.' };
  }

  if (fileName.includes('\0') || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    return { ok: false, error: 'Invalid fileName: path traversal or control characters are not allowed.' };
  }
  if (DANGEROUS_EXTENSION_RE.test(fileName)) {
    return { ok: false, error: 'Disallowed file extension detected in fileName.' };
  }

  const normalizedMime = normalizeMime(mimeType);
  const spec = input.bucket ? BUCKET_SPEC_MAP.get(input.bucket) : undefined;
  const allowedMimes = spec?.allowedMimeTypes ?? ['application/pdf', 'image/jpeg', 'image/png'];
  const maxBytes = spec?.fileSizeLimit ?? 10 * 1024 * 1024;

  if (!allowedMimes.includes(normalizedMime)) {
    return {
      ok: false,
      error: `Disallowed MIME type. Allowed types for this bucket: ${allowedMimes.join(', ')}.`,
    };
  }
  if (!extensionMatchesMime(fileName, normalizedMime)) {
    return {
      ok: false,
      error: 'Filename extension does not match the declared MIME type.',
    };
  }

  const rawPayload = base64Data.trim();
  let cleanBase64 = rawPayload;
  if (rawPayload.startsWith('data:')) {
    const commaIdx = rawPayload.indexOf(',');
    if (commaIdx === -1) {
      return { ok: false, error: 'Malformed base64 data URI.' };
    }
    const header = rawPayload.slice(5, commaIdx);
    const match = /^([a-z0-9.+-]+\/[a-z0-9.+-]+);base64$/i.exec(header);
    if (!match) {
      return { ok: false, error: 'Invalid data URI header; base64 encoding is required.' };
    }
    if (normalizeMime(match[1]) !== normalizedMime) {
      return { ok: false, error: 'Data URI MIME type does not match declared mimeType.' };
    }
    cleanBase64 = rawPayload.slice(commaIdx + 1);
  }

  cleanBase64 = cleanBase64.replace(/\s+/g, '');
  if (!cleanBase64 || cleanBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    return { ok: false, error: 'Uploaded content is not valid base64 data.' };
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > maxBytes) {
    return {
      ok: false,
      error: `File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }
  if (!verifyFileMagicBytes(buffer, normalizedMime)) {
    return {
      ok: false,
      error: 'File signature mismatch: uploaded bytes do not match the declared PDF/JPG/PNG MIME type.',
    };
  }

  const latin1 = buffer.toString('latin1');
  if (normalizedMime === 'application/pdf' && PDF_ACTIVE_ACTION_RE.test(latin1)) {
    return {
      ok: false,
      error: 'PDF rejected: active scripts, automatic actions, launch directives, or embedded attachments are not permitted.',
    };
  }
  if ((normalizedMime === 'image/png' || normalizedMime === 'image/jpeg') && POLYGLOT_SCRIPT_RE.test(latin1)) {
    return {
      ok: false,
      error: 'Image rejected: embedded active markup or script signatures are not permitted.',
    };
  }

  const ext = normalizedMime === 'application/pdf' ? 'pdf' : normalizedMime === 'image/png' ? 'png' : 'jpg';
  const safeFileName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140);
  return { ok: true, buffer, safeFileName, ext, mimeType: normalizedMime };
}

export function buildScopedStoragePath(params: {
  bucket: PrivateBucketName;
  scopeSegment: string;
  subSegment?: string;
  docId: string;
  ext: string;
}): string {
  const safeScope = params.scopeSegment.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeSub = params.subSegment
    ? params.subSegment
        .split('/')
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && part !== '.' && part !== '..')
        .map((part) => part.replace(/[^a-zA-Z0-9_-]/g, '_'))
        .join('/')
    : null;
  return safeSub
    ? `${safeScope}/${safeSub}/${params.docId}.${params.ext}`
    : `${safeScope}/${params.docId}.${params.ext}`;
}

/**
 * Ensures all 5 permanent private Supabase Storage buckets exist with strict size & MIME limits.
 * Additive and idempotent: never deletes or overwrites existing buckets or files.
 */
export async function ensurePermanentStorageBuckets(): Promise<{
  ok: boolean;
  created: string[];
  existing: string[];
  errors: Array<{ bucket: string; error: string }>;
}> {
  const sb = getSupabaseServerClient();
  if (!sb) {
    return {
      ok: false,
      created: [],
      existing: [],
      errors: [{ bucket: 'all', error: 'Supabase service-role client is not configured.' }],
    };
  }

  const { data: existingBuckets, error: listErr } = await sb.storage.listBuckets();
  if (listErr) {
    return {
      ok: false,
      created: [],
      existing: [],
      errors: [{ bucket: 'all', error: listErr.message }],
    };
  }

  const existingIds = new Set((existingBuckets ?? []).map((b) => b.id));
  const created: string[] = [];
  const existing: string[] = [];
  const errors: Array<{ bucket: string; error: string }> = [];

  for (const spec of REQUIRED_STORAGE_BUCKETS) {
    if (existingIds.has(spec.id)) {
      existing.push(spec.id);
      await sb.storage.updateBucket(spec.id, {
        public: false,
        fileSizeLimit: spec.fileSizeLimit,
        allowedMimeTypes: spec.allowedMimeTypes,
      });
      continue;
    }

    const { error: createErr } = await sb.storage.createBucket(spec.id, {
      public: false,
      fileSizeLimit: spec.fileSizeLimit,
      allowedMimeTypes: spec.allowedMimeTypes,
    });
    if (createErr) {
      errors.push({ bucket: spec.id, error: createErr.message });
    } else {
      created.push(spec.id);
    }
  }

  return { ok: errors.length === 0, created, existing, errors };
}

/**
 * Uploads a validated private document directly to permanent Supabase Storage.
 * Zero in-memory or local disk fallback: returns 503 if Supabase Storage is not configured.
 */
export async function uploadPrivateDocument(params: {
  bucket: PrivateBucketName;
  scopeSegment: string;
  subSegment?: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
}): Promise<{ ok: true; data: UploadedPrivateObject } | { ok: false; status: number; error: string }> {
  const decoded = validateAndDecodeUpload({
    bucket: params.bucket,
    fileName: params.fileName,
    mimeType: params.mimeType,
    base64Data: params.base64Data,
  });
  if (!decoded.ok) {
    return { ok: false, status: 400, error: decoded.error };
  }

  const sb = getSupabaseServerClient();
  if (!sb) {
    return {
      ok: false,
      status: 503,
      error:
        'Permanent Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.',
    };
  }

  const docId = crypto.randomUUID();
  const storagePath = buildScopedStoragePath({
    bucket: params.bucket,
    scopeSegment: params.scopeSegment,
    subSegment: params.subSegment,
    docId,
    ext: decoded.ext,
  });

  const { error } = await sb.storage.from(params.bucket).upload(storagePath, decoded.buffer, {
    contentType: decoded.mimeType,
    upsert: false,
  });
  if (error) {
    return {
      ok: false,
      status: 502,
      error: `Private Supabase Storage upload failed: ${error.message}`,
    };
  }

  return {
    ok: true,
    data: {
      docId,
      bucket: params.bucket,
      storagePath,
      fileName: decoded.safeFileName,
      mimeType: decoded.mimeType,
      fileSizeBytes: decoded.buffer.length,
      storageBackend: 'supabase-storage',
    },
  };
}

/**
 * Issues a short-lived signed download URL (30s–300s) directly from private Supabase Storage.
 * Zero local/in-memory stream fallback.
 */
export async function createPrivateSignedUrl(params: {
  bucket: PrivateBucketName;
  storagePath?: string;
  expectedPrefix?: string;
  docId: string;
  audienceUid: string;
  ttlSeconds?: number;
}): Promise<{ ok: true; signedUrl: string; expiresAt: string } | { ok: false; status: number; error: string }> {
  const ttl = Math.min(300, Math.max(30, params.ttlSeconds ?? 180)); // max 5 min
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();

  const sb = getSupabaseServerClient();
  if (!sb) {
    return {
      ok: false,
      status: 503,
      error: 'Permanent Supabase Storage is not configured.',
    };
  }
  if (!params.storagePath) {
    return {
      ok: false,
      status: 404,
      error: 'Private storage object reference not found in PostgreSQL.',
    };
  }

  const scopeCheck = verifyStoragePathScope(params.storagePath, params.expectedPrefix);
  if (!scopeCheck.ok) {
    return {
      ok: false,
      status: 403,
      error: scopeCheck.error,
    };
  }

  const { data, error } = await sb.storage
    .from(params.bucket)
    .createSignedUrl(scopeCheck.cleanPath, ttl);

  if (error || !data?.signedUrl) {
    return {
      ok: false,
      status: 502,
      error: `Failed to issue signed Supabase Storage URL: ${error?.message || 'unknown error'}`,
    };
  }

  return { ok: true, signedUrl: data.signedUrl, expiresAt };
}

/**
 * Permanently removes an object from Supabase Storage (revocation or orphan cleanup).
 */
export async function revokePrivateDocument(params: {
  bucket: PrivateBucketName;
  storagePath?: string;
}): Promise<boolean> {
  const sb = getSupabaseServerClient();
  const scopeCheck = verifyStoragePathScope(params.storagePath);
  if (!sb || !scopeCheck.ok) return false;
  const { error } = await sb.storage.from(params.bucket).remove([scopeCheck.cleanPath]);
  return !error;
}

/**
 * Issues a one-time signed upload target so large files (360 degree panoramas) go straight from the
 * browser to private storage and never through the 4.5 MB serverless request body limit.
 */
export async function createPrivateSignedUploadTarget(params: {
  bucket: PrivateBucketName;
  storagePath: string;
  expectedPrefix: string;
}): Promise<{ ok: true; path: string; token: string } | { ok: false; status: number; error: string }> {
  const sb = getSupabaseServerClient();
  if (!sb) return { ok: false, status: 503, error: 'Permanent Supabase Storage is not configured.' };
  const scope = verifyStoragePathScope(params.storagePath, params.expectedPrefix);
  if (!scope.ok) return { ok: false, status: 403, error: scope.error };
  const { data, error } = await sb.storage.from(params.bucket).createSignedUploadUrl(scope.cleanPath);
  if (error || !data?.token) {
    return { ok: false, status: 502, error: `Failed to issue signed upload target: ${error?.message || 'unknown error'}` };
  }
  return { ok: true, path: scope.cleanPath, token: data.token };
}

/** True when an object exists at the path (used to confirm a direct upload really happened). */
export async function privateObjectExists(bucket: PrivateBucketName, storagePath: string): Promise<boolean> {
  const sb = getSupabaseServerClient();
  if (!sb) return false;
  const idx = storagePath.lastIndexOf('/');
  const dir = storagePath.slice(0, idx);
  const name = storagePath.slice(idx + 1);
  const { data } = await sb.storage.from(bucket).list(dir, { search: name, limit: 5 });
  return Boolean(data?.some((o) => o.name === name));
}
