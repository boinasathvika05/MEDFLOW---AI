import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export function normalizeSupabaseOriginUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/i, '');
  if (!trimmed || trimmed.includes('YOUR_PROJECT_REF')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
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
    ''
  ).trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  SUPABASE_JWT_SECRET: (process.env.SUPABASE_JWT_SECRET || '').trim(),
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  FIREBASE_PROJECT_ID: getActiveFirebaseProjectId(),
};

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
  return Boolean(ENV.SUPABASE_URL && ENV.SUPABASE_SERVICE_ROLE_KEY.length > 20);
}

export function isFirebaseConfigured(): boolean {
  return Boolean(getActiveFirebaseProjectId());
}

let cachedPublishableClient: SupabaseClient | null = null;
let cachedServiceClient: SupabaseClient | null = null;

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
  if (!isSupabaseAdminConfigured() || !ENV.SUPABASE_URL) return null;
  if (!cachedServiceClient) {
    cachedServiceClient = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedServiceClient;
}

/**
 * Fail fast in production when critical secrets are missing/placeholder or demo mode is on.
 */
export function assertProductionSecurityConfig(): void {
  if (!ENV.IS_PRODUCTION) return;
  const problems: string[] = [];
  const bad = (v: string | undefined) => !v || v.trim().length < 16 || /YOUR_|MY_|changeme|example/i.test(v);
  if (bad(process.env.DOCUMENT_SIGNING_SECRET)) problems.push('DOCUMENT_SIGNING_SECRET');
  if (bad(process.env.SUPABASE_SERVICE_ROLE_KEY)) problems.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!process.env.PLATFORM_SUPER_ADMIN_EMAIL?.trim()) problems.push('PLATFORM_SUPER_ADMIN_EMAIL');
  if (!process.env.APP_URL?.trim()) problems.push('APP_URL');
  if (process.env.VITE_ENABLE_DEMO_MODE === 'true') problems.push('VITE_ENABLE_DEMO_MODE must be "false"');
  if (problems.length > 0) {
    throw new Error(`Refusing to start in production. Fix configuration: ${problems.join(', ')}`);
  }
}

