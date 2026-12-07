import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { validateOutboundUrl } from '../utils/networkSafety';
import { parseFieldEncryptionKey } from '../utils/fieldEncryption';
import { logStructured } from '../utils/logger';

export function normalizeSupabaseOriginUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/i, '');
  if (!trimmed || trimmed.includes('YOUR_PROJECT_REF')) return null;
  const checked = validateOutboundUrl(trimmed, {
    requireAllowlist: false,
    allowHttp: process.env.NODE_ENV !== 'production',
  });
  if (!checked.ok) return null;
  return checked.url.origin;
}

export function getActiveFirebaseProjectId(): string {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (fromEnv && fromEnv !== 'remixed-project-id') {
    return fromEnv;
  }
  const fromConfig = (firebaseConfig?.projectId || '').trim();
  if (fromConfig && fromConfig !== 'remixed-project-id') {
    return fromConfig;
  }
  return '';
}

export function getFirebaseConfigSource(): 'env' | 'applet-config' | 'unconfigured' {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (fromEnv && fromEnv !== 'remixed-project-id') return 'env';
  const fromConfig = (firebaseConfig?.projectId || '').trim();
  if (fromConfig && fromConfig !== 'remixed-project-id') return 'applet-config';
  return 'unconfigured';
}

/**
 * Returns the single configured Platform Super Admin email from process.env.
 * Fails closed (returns empty string) when unset so NO account can assume
 * platform_super_admin privileges without explicit server configuration.
 */
export function getPlatformSuperAdminEmail(): string {
  return (process.env.PLATFORM_SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
}

/**
 * Optional comma-separated IP / CIDR allow-list for Platform Super Admin endpoints.
 * When empty, IP restriction is disabled; when non-empty, only listed IPs/CIDRs are permitted.
 */
export function getSuperAdminAllowedIps(): string[] {
  return (process.env.SUPER_ADMIN_ALLOWED_IPS || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Optional strict enforcement requiring a hardware security key / WebAuthn / passkey
 * second factor for Platform Super Admin accounts (standard MFA is always mandatory).
 */
export function isSuperAdminHardwareKeyRequired(): boolean {
  return (process.env.SUPER_ADMIN_REQUIRE_HARDWARE_KEY || '').trim().toLowerCase() === 'true';
}

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  IS_PRODUCTION: process.env.NODE_ENV === 'production',
  PORT: Number(process.env.PORT) || 3000,
  APP_URL: process.env.APP_URL?.trim() || '',
  get PLATFORM_SUPER_ADMIN_EMAIL(): string {
    return getPlatformSuperAdminEmail();
  },
  DOCUMENT_SIGNING_SECRET:
    process.env.DOCUMENT_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
  SUPABASE_URL: normalizeSupabaseOriginUrl(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  ),
  SUPABASE_PUBLISHABLE_KEY: (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  SUPABASE_JWT_SECRET: (process.env.SUPABASE_JWT_SECRET || '').trim(),
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  FIREBASE_PROJECT_ID: getActiveFirebaseProjectId(),
};

export type SupabaseDetectedKeyRole =
  | 'service_role'
  | 'anon'
  | 'authenticated'
  | 'custom'
  | 'unconfigured';

/**
 * Inspects a Supabase key format or JWT payload `role` claim without ever logging or exposing the key.
 */
export function getSupabaseKeyRole(rawKey?: string | null): SupabaseDetectedKeyRole {
  const key = (rawKey || '').trim();
  if (!key || /YOUR_KEY|YOUR_|changeme|example/i.test(key)) return 'unconfigured';
  if (key.startsWith('sb_secret_')) return 'service_role';
  if (key.startsWith('sb_publishable_')) return 'anon';
  if (key.startsWith('eyJ')) {
    const parts = key.split('.');
    if (parts.length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
          role?: string;
        };
        if (payload.role === 'service_role') return 'service_role';
        if (payload.role === 'anon') return 'anon';
        if (payload.role === 'authenticated') return 'authenticated';
      } catch {
        // Non-standard JWT payload
      }
    }
  }
  return 'custom';
}

export function getSupabaseServiceClientRole(): SupabaseDetectedKeyRole {
  return getSupabaseKeyRole(
    (process.env.SUPABASE_SERVICE_ROLE_KEY || ENV.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  );
}

export function isSupabaseJwtBridgeConfigured(): boolean {
  return ENV.SUPABASE_JWT_SECRET.length >= 16;
}

export function isGeminiConfigured(): boolean {
  const key = ENV.GEMINI_API_KEY;
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.length > 10);
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    ENV.SUPABASE_URL &&
      ENV.SUPABASE_PUBLISHABLE_KEY &&
      !ENV.SUPABASE_PUBLISHABLE_KEY.includes('YOUR_KEY') &&
      ENV.SUPABASE_PUBLISHABLE_KEY.length > 12
  );
}

export function isSupabaseAdminConfigured(): boolean {
  const supabaseUrl =
    normalizeSupabaseOriginUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) ||
    ENV.SUPABASE_URL;
  const rawKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ENV.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!supabaseUrl || rawKey.length <= 20) return false;
  const detectedRole = getSupabaseKeyRole(rawKey);
  // Never allow an anon/publishable or user-authenticated token to masquerade as service_role
  if (detectedRole === 'anon' || detectedRole === 'authenticated' || detectedRole === 'unconfigured') {
    return false;
  }
  return true;
}

export function isFirebaseConfigured(): boolean {
  return Boolean(getActiveFirebaseProjectId());
}

let cachedPublishableClient: SupabaseClient | null = null;
let cachedServiceClient: SupabaseClient | null = null;
let testServiceClientOverride: SupabaseClient | null | undefined = undefined;

/**
 * Allows automated server security test suites to inject a mock/disposable
 * Supabase client (strictly disabled in production).
 */
export function setSupabaseServerClientForTest(client: SupabaseClient | null | undefined): void {
  if (ENV.IS_PRODUCTION) {
    throw new Error('setSupabaseServerClientForTest cannot be used in production.');
  }
  testServiceClientOverride = client;
}

/**
 * Publishable-key Supabase client (respects PostgreSQL RLS).
 */
export function getSupabaseClient(accessToken?: string): SupabaseClient | null {
  if (!isSupabaseConfigured() || !ENV.SUPABASE_URL) return null;
  if (accessToken) {
    return createClient(ENV.SUPABASE_URL, ENV.SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  }
  if (!cachedPublishableClient) {
    cachedPublishableClient = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedPublishableClient;
}

/**
 * Controlled server-side Supabase client used ONLY for verified backend operations
 * (such as resolving verified Firebase UIDs to user_profiles/memberships, atomic RPCs,
 * and generating short-lived signed Storage URLs after server authorization checks).
 * NEVER exposed to the browser.
 */
export function getSupabaseServerClient(): SupabaseClient | null {
  if (testServiceClientOverride !== undefined) {
    return testServiceClientOverride;
  }
  const supabaseUrl =
    normalizeSupabaseOriginUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) ||
    ENV.SUPABASE_URL;
  const serviceRoleKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ENV.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!isSupabaseAdminConfigured() || !supabaseUrl || !serviceRoleKey) return null;
  if (!cachedServiceClient) {
    cachedServiceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedServiceClient;
}

/**
 * Fail fast in production when critical secrets are missing/placeholder/weak or demo mode is on.
 */
export function assertProductionSecurityConfig(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const problems: string[] = [];
  const bad = (v: string | undefined, minLen = 16) =>
    !v || v.trim().length < minLen || /YOUR_|MY_|changeme|example/i.test(v);

  const signingSecret = (process.env.DOCUMENT_SIGNING_SECRET || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const serviceKeyRole = getSupabaseKeyRole(serviceRoleKey);
  if (bad(signingSecret, 32)) problems.push('DOCUMENT_SIGNING_SECRET (32+ chars required)');
  if (bad(serviceRoleKey, 20) || serviceKeyRole === 'anon' || serviceKeyRole === 'authenticated') {
    problems.push('SUPABASE_SERVICE_ROLE_KEY (valid service_role key required)');
  }
  if (signingSecret && serviceRoleKey && signingSecret === serviceRoleKey) {
    problems.push('DOCUMENT_SIGNING_SECRET must be distinct from SUPABASE_SERVICE_ROLE_KEY');
  }

  const sbUrl = normalizeSupabaseOriginUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
  if (!sbUrl || !sbUrl.startsWith('https://')) {
    problems.push('SUPABASE_URL (https origin required)');
  }
  const sbPubKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  if (bad(sbPubKey, 13)) problems.push('SUPABASE_PUBLISHABLE_KEY');

  const superAdminEmail = (process.env.PLATFORM_SUPER_ADMIN_EMAIL || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(superAdminEmail)) {
    problems.push('PLATFORM_SUPER_ADMIN_EMAIL');
  }

  if (!getActiveFirebaseProjectId()) {
    problems.push('FIREBASE_PROJECT_ID');
  }

  const appUrl = (process.env.APP_URL || '').trim();
  let appOriginOk = false;
  if (appUrl && !appUrl.includes('*')) {
    try {
      const parsed = new URL(appUrl);
      appOriginOk =
        parsed.protocol === 'https:' &&
        parsed.hostname !== 'localhost' &&
        parsed.hostname !== '127.0.0.1';
    } catch {
      appOriginOk = false;
    }
  }
  if (!appOriginOk) problems.push('APP_URL (non-local https origin required)');

  const rawEncKey = (process.env.FIELD_ENCRYPTION_KEY || '').trim();
  if (rawEncKey && !parseFieldEncryptionKey(rawEncKey)) {
    problems.push('FIELD_ENCRYPTION_KEY (must decode to 32 bytes hex or base64)');
  }

  if (process.env.VITE_ENABLE_DEMO_MODE === 'true') {
    problems.push('VITE_ENABLE_DEMO_MODE must be "false"');
  }
  if (problems.length > 0) {
    throw new Error(`Refusing to start in production. Fix configuration: ${problems.join(', ')}`);
  }

  const recommendations: string[] = [];
  if (!rawEncKey) {
    recommendations.push('FIELD_ENCRYPTION_KEY (recommended for AES-256-GCM PHI column encryption)');
  }
  if (!(process.env.UPSTASH_REDIS_REST_URL || '').trim() || !(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()) {
    recommendations.push('UPSTASH_REDIS_REST_URL/TOKEN (recommended for distributed rate limiting across instances)');
  }
  if (recommendations.length > 0) {
    logStructured('warn', 'config:production_hardening_recommended', { recommendations });
  }
}

