import crypto from 'crypto';
import path from 'path';
import { getSupabaseServerClient } from '../config/env';
import { verifyFileMagicBytes } from '../utils/security';

export type PrivateBucketName =
  | 'hospital-verification-docs'
  | 'private-medical-records'
  | 'private-prescriptions'
  | 'hospital-assets'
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

  const spec = input.bucket ? BUCKET_SPEC_MAP.get(input.bucket) : undefined;
  const allowedMimes = spec?.allowedMimeTypes ?? ['application/pdf', 'image/jpeg', 'image/png'];
  const maxBytes = spec?.fileSizeLimit ?? 10 * 1024 * 1024;

  if (!allowedMimes.includes(mimeType)) {
    return {
      ok: false,
      error: `Disallowed MIME type. Allowed types for this bucket: ${allowedMimes.join(', ')}.`,
    };
  }

  const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > maxBytes) {
    return {
      ok: false,
      error: `File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }
  if (!verifyFileMagicBytes(buffer, mimeType)) {
    return {
      ok: false,
      error: 'File signature mismatch: uploaded bytes do not match the declared PDF/JPG/PNG MIME type.',
    };
  }

  const ext = mimeType === 'application/pdf' ? 'pdf' : mimeType === 'image/png' ? 'png' : 'jpg';
  const safeFileName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140);
  return { ok: true, buffer, safeFileName, ext, mimeType };
}

export function buildScopedStoragePath(params: {
  bucket: PrivateBucketName;
  scopeSegment: string;
  subSegment?: string;
  docId: string;
  ext: string;
}): string {
  const safeScope = params.scopeSegment.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeSub = params.subSegment ? params.subSegment.replace(/[^a-zA-Z0-9_-]/g, '_') : null;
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

  const { data, error } = await sb.storage
    .from(params.bucket)
    .createSignedUrl(params.storagePath, ttl);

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
  if (!sb || !params.storagePath) return false;
  const { error } = await sb.storage.from(params.bucket).remove([params.storagePath]);
  return !error;
}
