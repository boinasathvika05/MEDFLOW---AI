import dns from 'dns/promises';
import net from 'net';

export const DEFAULT_ALLOWED_OUTBOUND_HOSTS = new Set<string>([
  'generativelanguage.googleapis.com',
  'www.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'oauth2.googleapis.com',
  'accounts.google.com',
]);

export const DEFAULT_ALLOWED_OUTBOUND_SUFFIXES = ['.supabase.co', '.supabase.in', '.supabase.red'];

const BLOCKED_HOSTNAMES = new Set<string>([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  '100.100.100.200',
  '0.0.0.0',
]);

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.arpa'];

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

function isIpv4PrivateOrReserved(ip: string): boolean {
  const val = ipv4ToUint32(ip);
  if (val === null) return true;
  const o1 = (val >>> 24) & 0xff;
  const o2 = (val >>> 16) & 0xff;

  if (o1 === 0) return true; // 0.0.0.0/8 ("this" network)
  if (o1 === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (o1 === 127) return true; // 127.0.0.0/8 (loopback)
  if (o1 === 169 && o2 === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (o1 === 192 && o2 === 0 && ((val >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (o1 === 192 && o2 === 0 && ((val >>> 8) & 0xff) === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (o1 === 192 && o2 === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (o1 === 198 && (o2 === 18 || o2 === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (o1 === 198 && o2 === 51 && ((val >>> 8) & 0xff) === 100) return true; // TEST-NET-2
  if (o1 === 203 && o2 === 0 && ((val >>> 8) & 0xff) === 113) return true; // TEST-NET-3
  if (o1 >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function expandIpv6Hextets(raw: string): number[] | null {
  let addr = raw.toLowerCase().replace(/^\[|\]$/g, '');
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) into two hextets
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = ipv4ToUint32(addr.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const sides = addr.split('::');
  if (sides.length > 2) return null;

  const parseSide = (s: string) =>
    s ? s.split(':').map((h) => (/^[0-9a-f]{1,4}$/i.test(h) ? parseInt(h, 16) : NaN)) : [];

  const left = parseSide(sides[0]);
  const right = sides.length === 2 ? parseSide(sides[1]) : [];
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return null;

  if (sides.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/**
 * Returns true if an IP literal (IPv4 or IPv6, including IPv4-mapped IPv6) is loopback,
 * unspecified, private, link-local, metadata, multicast, or otherwise non-routable.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const version = net.isIP(clean);
  if (version === 4) {
    return isIpv4PrivateOrReserved(clean);
  }
  if (version === 6) {
    const hextets = expandIpv6Hextets(clean);
    if (!hextets) return true;
    const allZero = hextets.every((h) => h === 0);
    if (allZero) return true; // ::
    if (hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1) return true; // ::1 loopback
    if ((hextets[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((hextets[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((hextets[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    // IPv4-mapped IPv6 (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d)
    if (
      hextets.slice(0, 5).every((h) => h === 0) &&
      (hextets[5] === 0xffff || hextets[5] === 0)
    ) {
      const v4 =
        `${(hextets[6] >>> 8) & 0xff}.${hextets[6] & 0xff}.${(hextets[7] >>> 8) & 0xff}.${hextets[7] & 0xff}`;
      return isIpv4PrivateOrReserved(v4);
    }
    return false;
  }
  return false;
}

export interface OutboundUrlValidationOptions {
  allowedHosts?: string[];
  allowedHostSuffixes?: string[];
  requireAllowlist?: boolean;
  allowHttp?: boolean;
}

export type OutboundUrlValidationResult =
  | { ok: true; url: URL; hostname: string }
  | { ok: false; error: string };

/**
 * Validates an outbound server-side URL against strict protocol, credential, private-IP,
 * metadata-endpoint, and host allow-list rules.
 */
export function validateOutboundUrl(
  rawUrl: string,
  options: OutboundUrlValidationOptions = {}
): OutboundUrlValidationResult {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Outbound URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Outbound URL is malformed.' };
  }

  const allowHttp = options.allowHttp ?? false;
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    return { ok: false, error: `Disallowed URL protocol: ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials in outbound URLs are forbidden.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) {
    return { ok: false, error: 'Outbound URL hostname is missing.' };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return { ok: false, error: `Blocked internal/metadata hostname: ${hostname}` };
  }

  if (net.isIP(hostname) !== 0) {
    // Reject all direct IP literals when targeting private/reserved space (or block all raw IPs unless explicitly allowed)
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, error: `Blocked private or reserved IP address: ${hostname}` };
    }
  }

  const requireAllowlist = options.requireAllowlist ?? true;
  if (requireAllowlist) {
    const exactHosts = new Set([
      ...DEFAULT_ALLOWED_OUTBOUND_HOSTS,
      ...(options.allowedHosts || []).map((h) => h.toLowerCase().replace(/\.$/, '')),
    ]);
    const suffixes = [
      ...DEFAULT_ALLOWED_OUTBOUND_SUFFIXES,
      ...(options.allowedHostSuffixes || []).map((s) => s.toLowerCase()),
    ];

    const hostAllowed =
      exactHosts.has(hostname) ||
      suffixes.some((suffix) => hostname.endsWith(suffix) && hostname.length > suffix.length);

    if (!hostAllowed) {
      return { ok: false, error: `Outbound host "${hostname}" is not on the server allow-list.` };
    }
  }

  return { ok: true, url: parsed, hostname };
}

/**
 * Safe server-side fetch wrapper: enforces validateOutboundUrl(), resolves DNS to verify
 * no returned A/AAAA record points to loopback/private/link-local space, disables HTTP
 * redirects (redirect: 'error'), and applies an explicit timeout.
 */
export async function safeServerFetch(
  rawUrl: string,
  init: RequestInit = {},
  options: OutboundUrlValidationOptions & { timeoutMs?: number } = {}
): Promise<globalThis.Response> {
  const checked = validateOutboundUrl(rawUrl, options);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  if (net.isIP(checked.hostname) === 0) {
    const resolved = await dns.lookup(checked.hostname, { all: true });
    if (!resolved || resolved.length === 0) {
      throw new Error(`DNS lookup failed for outbound host ${checked.hostname}.`);
    }
    for (const record of resolved) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new Error(
          `Blocked outbound fetch: "${checked.hostname}" resolved to restricted IP ${record.address}.`
        );
      }
    }
  }

  const controller = new AbortController();
  const timeoutMs = Math.min(30_000, Math.max(500, options.timeoutMs ?? 8000));
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(checked.url.toString(), {
      ...init,
      redirect: 'error',
      signal: init.signal ?? controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
