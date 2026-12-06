import crypto from 'crypto';

const ENVELOPE_PREFIX = 'v1';

/**
 * Parses a 32-byte server-only field encryption key from env (64-char hex or base64).
 * Keys NEVER live in source code or PostgreSQL.
 */
export function parseFieldEncryptionKey(rawKey?: string | null): Buffer | null {
  const trimmed = (rawKey ?? process.env.FIELD_ENCRYPTION_KEY ?? '').trim();
  if (!trimmed || /YOUR_|MY_|changeme|example/i.test(trimmed)) {
    return null;
  }

  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  // Standard 32-byte base64 key
  if (/^[A-Za-z0-9+/=]{43,48}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === 32) {
      return decoded;
    }
  }

  return null;
}

export function isFieldEncryptionConfigured(): boolean {
  return parseFieldEncryptionKey() !== null;
}

export function isEncryptedEnvelope(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  const parts = value.split(':');
  return parts.length === 4 && parts[0] === ENVELOPE_PREFIX;
}

/**
 * Encrypts sensitive PII/PHI using AES-256-GCM authenticated encryption.
 * Binds optional AAD context (e.g., `patients:<id>:phone`) so ciphertext cannot
 * be transplanted across records or columns.
 */
export function encryptSensitiveField(
  plaintext: string,
  aadContext?: string,
  keyOverride?: string
): string {
  const key = parseFieldEncryptionKey(keyOverride);
  if (!key) {
    throw new Error(
      'FIELD_ENCRYPTION_KEY is not configured or invalid (expected 64-char hex or 32-byte base64 key).'
    );
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aadContext) {
    cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  }

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENVELOPE_PREFIX}:${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/**
 * Decrypts a `v1:...` AES-256-GCM ciphertext envelope. Fails closed on tampered
 * ciphertext, corrupted auth tags, or mismatched AAD context.
 */
export function decryptSensitiveField(
  envelope: string,
  aadContext?: string,
  keyOverride?: string
): string {
  const key = parseFieldEncryptionKey(keyOverride);
  if (!key) {
    throw new Error('FIELD_ENCRYPTION_KEY is not configured or invalid.');
  }

  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_PREFIX) {
    throw new Error('Unsupported or malformed encrypted field envelope.');
  }

  const [, ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Invalid AES-256-GCM IV or authentication tag length.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aadContext) {
    decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  }
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
