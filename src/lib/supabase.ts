import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Normalizes a Supabase Project URL so users can supply either:
 *   https://<ref>.supabase.co
 * or:
 *   https://<ref>.supabase.co/rest/v1/
 */
export function normalizeSupabaseProjectUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('YOUR_PROJECT_REF')) return null;
  const stripped = trimmed.replace(/\/rest\/v1$/i, '');
  try {
    const parsed = new URL(stripped);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

const rawUrl =
  typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env.VITE_SUPABASE_URL as string | undefined)
    : undefined;

const rawPublishableKey =
  typeof import.meta !== 'undefined' && import.meta.env
    ? ((import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
        (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined))
    : undefined;

const normalizedUrl = normalizeSupabaseProjectUrl(rawUrl);
const validPublishableKey =
  rawPublishableKey &&
  !rawPublishableKey.includes('YOUR_KEY') &&
  rawPublishableKey.trim().length > 12
    ? rawPublishableKey.trim()
    : null;

/**
 * Reusable browser Supabase client configured strictly from Vite public env vars.
 * Never embeds credentials or service-role keys. Returns null when env vars are unset
 * so local demo mode remains 100% functional without errors.
 */
export const supabaseClient: SupabaseClient | null =
  normalizedUrl && validPublishableKey
    ? createClient(normalizedUrl, validPublishableKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      })
    : null;

export function isSupabaseClientConfigured(): boolean {
  return Boolean(supabaseClient);
}

export interface SupabaseConnectivityReport {
  configured: boolean;
  reachable: boolean;
  mode: 'supabase-configured' | 'server-health' | 'local-demo-fallback';
  message: string;
  checkedAt: string;
}

export type SupabaseHealthCheckResult = SupabaseConnectivityReport;

/**
 * Performs a safe, read-only connectivity check without exposing credentials.
 */
export async function checkSupabaseReadOnlyHealth(): Promise<SupabaseConnectivityReport> {
  const checkedAt = new Date().toISOString();

  if (supabaseClient) {
    try {
      const { error } = await supabaseClient
        .from('hospitals')
        .select('id', { count: 'exact', head: true });
      if (!error) {
        return {
          configured: true,
          reachable: true,
          mode: 'supabase-configured',
          message: 'Supabase project reachable via read-only probe.',
          checkedAt,
        };
      }
      // PostgREST responded (e.g., table not yet migrated or RLS denied anonymous read) — still proves live connectivity
      if (error.code === '42P01' || error.code === 'PGRST116' || error.code === '42501') {
        return {
          configured: true,
          reachable: true,
          mode: 'supabase-configured',
          message: 'Supabase endpoint reachable; awaiting schema migration or authenticated session.',
          checkedAt,
        };
      }
      return {
        configured: true,
        reachable: false,
        mode: 'supabase-configured',
        message: 'Supabase client configured, but read-only check returned an error.',
        checkedAt,
      };
    } catch {
      return {
        configured: true,
        reachable: false,
        mode: 'supabase-configured',
        message: 'Unable to reach configured Supabase endpoint.',
        checkedAt,
      };
    }
  }

  // Fall back to checking backend read-only health endpoint
  try {
    const resp = await fetch('/api/supabase/health');
    if (resp.ok) {
      const data = (await resp.json()) as {
        configured?: boolean;
        reachable?: boolean;
        message?: string;
      };
      return {
        configured: Boolean(data.configured),
        reachable: Boolean(data.reachable),
        mode: data.configured ? 'server-health' : 'local-demo-fallback',
        message:
          data.message ??
          'Supabase environment variables not set in browser; local demo persistence active.',
        checkedAt,
      };
    }
  } catch {
    // Ignore when running static preview without backend
  }

  return {
    configured: false,
    reachable: false,
    mode: 'local-demo-fallback',
    message:
      'Supabase environment variables not configured in this session. Existing local demo persistence remains active.',
    checkedAt,
  };
}
