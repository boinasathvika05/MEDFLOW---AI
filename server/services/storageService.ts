import crypto from 'crypto';
import path from 'path';
import { ENV, getSupabaseServerClient } from '../config/env';
import { verifyFileMagicBytes } from '../utils/security';

export type PrivateBucketName = 'hospital-verification-docs' | 'private-medical-records';

const ALLOWED_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export interface UploadedPrivateObject {
  docId: string;
  bucket: PrivateBucketName;
  storagePath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageBackend: 'supabase-storage' | 'ephemeral-test-store';
}

// Ephemeral in-memory store used strictly when Supabase Storage is not configured in local dev/test.
// Production mode REFUSES ephemeral storage and returns a safe 503 configuration error.
const ephemeralStore = new Map<
  string,
  {
    docId: string;
    bucket: PrivateBucketName;
    storagePath: string;
    fileName: string;
    mimeType: string;
    ownerHospitalId?: string;
    ownerPatientId?: string;
    ownerUid?: string;
    revoked: boolean;
    bytes: Buffer;
  }
>();

export function validateAndDecodeUpload(input: {
  fileName?: string;
  mimeType?: string;
  base64Data?: string;
}): { ok: true; buffer: Buffer; safeFileName: string; ext: string; mimeType: string } | { ok: false; error: string } {
  const { fileName, mimeType, base64Data } = input;
  if (!fileName || !mimeType || !base64Data) {
    return { ok: false, error: 'fileName, mimeType, and base64Data are required.' };
  }
  if (!ALLOWED_MIMES.has(mimeType)) {
    return { ok: false, error: 'Only PDF, JPG, and PNG documents are permitted.' };
  }

  const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
    return { ok: false, error: 'File size must be between 1 byte and 10 MB.' };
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

export async function uploadPrivateDocument(params: {
  bucket: PrivateBucketName;
  scopeSegment: string;
  subSegment?: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
  ownerHospitalId?: string;
  ownerPatientId?: string;
  ownerUid?: string;
}): Promise<{ ok: true; data: UploadedPrivateObject } | { ok: false; status: number; error: string }> {
  const decoded = validateAndDecodeUpload(params);
  if (!decoded.ok) {
    return { ok: false, status: 400, error: decoded.error };
  }

  const docId = crypto.randomUUID();
  const storagePath = buildScopedStoragePath({
    bucket: params.bucket,
    scopeSegment: params.scopeSegment,
    subSegment: params.subSegment,
    docId,
    ext: decoded.ext,
  });

  const sb = getSupabaseServerClient();
  if (sb) {
    const { error } = await sb.storage.from(params.bucket).upload(storagePath, decoded.buffer, {
      contentType: decoded.mimeType,
      upsert: false,
    });
    if (error) {
      return {
        ok: false,
        status: 502,
        error: `Private storage upload failed: ${error.message}`,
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

  if (ENV.IS_PRODUCTION) {
    return {
      ok: false,
      status: 503,
      error:
        'Private Supabase Storage is not configured in production. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.',
    };
  }

  ephemeralStore.set(docId, {
    docId,
    bucket: params.bucket,
    storagePath,
    fileName: decoded.safeFileName,
    mimeType: decoded.mimeType,
    ownerHospitalId: params.ownerHospitalId,
    ownerPatientId: params.ownerPatientId,
    ownerUid: params.ownerUid,
    revoked: false,
    bytes: decoded.buffer,
  });

  return {
    ok: true,
    data: {
      docId,
      bucket: params.bucket,
      storagePath,
      fileName: decoded.safeFileName,
      mimeType: decoded.mimeType,
      fileSizeBytes: decoded.buffer.length,
      storageBackend: 'ephemeral-test-store',
    },
  };
}

export function signShortLivedStreamToken(payload: {
  docId: string;
  bucket: PrivateBucketName;
  aud: string;
  exp: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', ENV.DOCUMENT_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyShortLivedStreamToken(token: string): {
  valid: boolean;
  reason?: string;
  payload?: { docId: string; bucket: PrivateBucketName; aud: string; exp: number };
} {
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'Malformed signed token.' };
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', ENV.DOCUMENT_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid or tampered document signature.' };
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      docId: string;
      bucket: PrivateBucketName;
      aud: string;
      exp: number;
    };
    if (!payload.docId || typeof payload.exp !== 'number') {
      return { valid: false, reason: 'Invalid token payload.' };
    }
    if (Date.now() > payload.exp) {
      return { valid: false, reason: 'Signed document URL has expired.' };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: 'Corrupt token payload.' };
  }
}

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
  if (sb && params.storagePath) {
    const { data, error } = await sb.storage
      .from(params.bucket)
      .createSignedUrl(params.storagePath, ttl);
    if (error || !data?.signedUrl) {
      return { ok: false, status: 502, error: 'Failed to create signed storage URL.' };
    }
    return { ok: true, signedUrl: data.signedUrl, expiresAt };
  }

  if (ENV.IS_PRODUCTION) {
    return { ok: false, status: 503, error: 'Private storage signing requires Supabase Storage in production.' };
  }

  const record = ephemeralStore.get(params.docId);
  if (!record || record.bucket !== params.bucket || record.revoked) {
    return { ok: false, status: 404, error: 'Private document record not found or revoked.' };
  }

  const token = signShortLivedStreamToken({
    docId: params.docId,
    bucket: params.bucket,
    aud: params.audienceUid,
    exp: Date.now() + ttl * 1000,
  });

  return {
    ok: true,
    signedUrl: `/api/platform/documents/stream/${encodeURIComponent(token)}`,
    expiresAt,
  };
}

export function getEphemeralDocument(docId: string) {
  return ephemeralStore.get(docId) ?? null;
}

export async function revokePrivateDocument(params: {
  bucket: PrivateBucketName;
  storagePath?: string;
  docId: string;
}): Promise<boolean> {
  const sb = getSupabaseServerClient();
  if (sb && params.storagePath) {
    const { error } = await sb.storage.from(params.bucket).remove([params.storagePath]);
    return !error;
  }
  const rec = ephemeralStore.get(params.docId);
  if (!rec) return false;
  rec.revoked = true;
  return true;
}
