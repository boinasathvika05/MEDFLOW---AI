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

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  IS_PRODUCTION: process.env.NODE_ENV === 'production',
  PORT: Number(process.env.PORT) || 3000,
  APP_URL: process.env.APP_URL?.trim() || '',
  PLATFORM_SUPER_ADMIN_EMAIL: (
    process.env.PLATFORM_SUPER_ADMIN_EMAIL?.trim() || 'boinasathvika05@gmail.com'
  ).toLowerCase(),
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
