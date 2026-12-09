import { AllowedMedicalMimeType, MedicalDocumentCategory, PatientDocument } from '../types/mediflow';

export const ALLOWED_MEDICAL_MIME_TYPES: AllowedMedicalMimeType[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
];

export const ALLOWED_MEDICAL_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
export const MAX_MEDICAL_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const BASE32_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (5 bits/char, avoids 0/O/1/I ambiguity)

function getCryptoApi(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is required for cryptographic authorization codes.');
}

/**
 * Generates a cryptographically secure 130-bit random authorization code (26 base32 chars >= 128 bits entropy).
 * Format: MF-XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX
 * Contains NO patient document URLs, NO patient names, and NO predictable sequence numbers.
 */
export function generateSecureAuthCode(): { rawCode: string; codeHint: string } {
  const cryptoApi = getCryptoApi();
  // 26 characters from 32-symbol alphabet = 130 bits of unbiased cryptographic randomness
  const randomBytes = new Uint8Array(26);
  cryptoApi.getRandomValues(randomBytes);
  let chars = '';
  for (let i = 0; i < randomBytes.length; i += 1) {
    // 256 is an exact multiple of 32 (256 / 32 = 8), so modulo 32 has zero bias
    chars += BASE32_ALPHABET[randomBytes[i] % 32];
  }
  const grouped = [
    chars.slice(0, 5),
    chars.slice(5, 10),
    chars.slice(10, 15),
    chars.slice(15, 20),
    chars.slice(20, 26),
  ].join('-');
  const rawCode = `MF-${grouped}`;
  const codeHint = `MF-*****-*****-*****-*****-**${chars.slice(-4)}`;
  return { rawCode, codeHint };
}

/**
 * Generates a 128-bit random hex salt for hashing each one-time authorization code.
 */
export function generateCryptoSalt(): string {
  const cryptoApi = getCryptoApi();
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Normalizes user-entered authorization code (strips spaces/hyphens, uppercases).
 */
export function normalizeAuthCodeInput(input: string): string {
  return input.trim().toUpperCase().replace(/[\s-]+/g, '');
}

/**
 * Computes SHA-256 hex digest of salted authorization code using Web Crypto (works in browser & Node 20+).
 */
export async function hashAuthorizationCode(rawCode: string, salt: string): Promise<string> {
  const cryptoApi = getCryptoApi();
  const normalized = normalizeAuthCodeInput(rawCode);
  const payload = new TextEncoder().encode(`mediflow-doc-auth-v1:${salt}:${normalized}`);
  const digest = await cryptoApi.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Constant-time string comparison to avoid timing side-channels on hex hashes.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Validates uploaded medical documents & prescriptions (strictly PDF, JPG, PNG; blocks HTML/SVG/scripts).
 */
export function validateMedicalUploadFile(params: {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  previewDataUrl?: string;
}): { ok: true; mimeType: AllowedMedicalMimeType; safeExtension: string } | { ok: false; error: string } {
  const name = params.fileName.trim();
  if (!name) {
    return { ok: false, error: 'File name is required.' };
  }
  const lower = name.toLowerCase();
  const hasAllowedExt = ALLOWED_MEDICAL_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return { ok: false, error: 'Only PDF, JPG, and PNG files are supported.' };
  }

  const normalizedMime = params.mimeType.trim().toLowerCase();
  if (!ALLOWED_MEDICAL_MIME_TYPES.includes(normalizedMime as AllowedMedicalMimeType)) {
    return {
      ok: false,
      error: `Unsupported file type (${params.mimeType || 'unknown'}). Allowed formats: PDF, JPG, PNG.`,
    };
  }

  if (!Number.isFinite(params.fileSizeBytes) || params.fileSizeBytes <= 0) {
    return { ok: false, error: 'Uploaded file appears empty.' };
  }
  if (params.fileSizeBytes > MAX_MEDICAL_FILE_BYTES) {
    return { ok: false, error: 'File exceeds the 10 MB maximum allowed size.' };
  }

  if (params.previewDataUrl) {
    const trimmed = params.previewDataUrl.trim();
    const allowedPrefixes = [
      'data:application/pdf;base64,',
      'data:image/jpeg;base64,',
      'data:image/png;base64,',
    ];
    if (!allowedPrefixes.some((p) => trimmed.startsWith(p))) {
      return {
        ok: false,
        error: 'Blocked unsafe file payload. Only base64 PDF, JPEG, or PNG data payloads are permitted.',
      };
    }
  }

  const safeExtension =
    normalizedMime === 'application/pdf'
      ? 'pdf'
      : normalizedMime === 'image/png'
      ? 'png'
      : 'jpg';

  return {
    ok: true,
    mimeType: normalizedMime as AllowedMedicalMimeType,
    safeExtension,
  };
}

/**
 * Maps legacy document category names to the standardized 6 MedicalDocumentCategory values.
 */
export function normalizeMedicalCategory(
  category: PatientDocument['category']
): MedicalDocumentCategory {
  switch (category) {
    case 'Prescription':
    case 'Previous Prescriptions':
      return 'Previous Prescriptions';
    case 'Lab Report':
    case 'Laboratory Reports':
      return 'Laboratory Reports';
    case 'Diagnostic & Scan Reports':
      return 'Diagnostic & Scan Reports';
    case 'Discharge Summary':
    case 'Discharge Summaries':
      return 'Discharge Summaries';
    case 'Visit Summary':
    case 'Previous Consultation Records':
      return 'Previous Consultation Records';
    case 'Consent Form':
    case 'Other Medical Documents':
    default:
      return 'Other Medical Documents';
  }
}

export const ALL_MEDICAL_DOCUMENT_CATEGORIES: MedicalDocumentCategory[] = [
  'Previous Prescriptions',
  'Laboratory Reports',
  'Diagnostic & Scan Reports',
  'Discharge Summaries',
  'Previous Consultation Records',
  'Other Medical Documents',
];

/**
 * Generates a realistic safe PNG/PDF demo placeholder data URL for seeded records or synthetic uploads.
 */
export function buildSafeDemoPdfDataUrl(title: string, subtitle: string | string[]): string {
  // Minimal valid single-page PDF 1.4 binary encoded as base64 (safe application/pdf MIME)
  const sanitize = (s: unknown) => String(s ?? '').replace(/[()\\]/g, '').slice(0, 72);
  const textLine1 = sanitize(title);
  const subtitleLines = Array.isArray(subtitle)
    ? subtitle.slice(0, 5).map((line) => sanitize(line))
    : [sanitize(subtitle)];
  const subtitleOps = subtitleLines
    .map((line) => `0 -18 Td /F1 10 Tf (${line}) Tj`)
    .join(' ');
  const stream = `BT /F1 14 Tf 50 740 Td (${textLine1}) Tj ${subtitleOps} 0 -22 Td (Waitless Turn Private Record - Confidential) Tj ET`;
  const pdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    'xref',
    '0 6',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    '0000000241 00000 n ',
    '0000000460 00000 n ',
    'trailer << /Size 6 /Root 1 0 R >>',
    'startxref',
    '530',
    '%%EOF',
  ].join('\n');

  let base64 = '';
  if (typeof btoa === 'function') {
    base64 = btoa(pdf);
  } else if (typeof Buffer !== 'undefined') {
    base64 = Buffer.from(pdf, 'utf-8').toString('base64');
  }
  return `data:application/pdf;base64,${base64}`;
}
