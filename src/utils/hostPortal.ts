import type { UserRole } from '../types/mediflow';

/**
 * Subdomain portals: patient.<domain> and doctor.<domain> serve the same app but lock it to one role.
 * Set VITE_PORTAL_LOCK=patient|doctor at build time to force the same behaviour on any hostname.
 * This is a convenience boundary only; every API call is still authorised by role on the server.
 */
export type LockedPortal = 'patient' | 'doctor';

export function lockedPortalForHost(hostname?: string, envLock?: string): LockedPortal | null {
  const env = (envLock ?? (import.meta as { env?: Record<string, string> }).env?.VITE_PORTAL_LOCK ?? '').trim().toLowerCase();
  if (env === 'patient' || env === 'doctor') return env;
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).toLowerCase();
  if (host.startsWith('patient.')) return 'patient';
  if (host.startsWith('doctor.')) return 'doctor';
  return null;
}

export function roleAllowedOnLockedPortal(role: UserRole, lock: LockedPortal | null): boolean {
  return !lock || role === lock;
}
