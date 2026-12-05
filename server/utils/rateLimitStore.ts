/**
 * Rate-limit storage.
 *  - MemoryRateLimitStore: sliding window, per process (default; fine for one instance).
 *  - UpstashRateLimitStore: shared across instances via the Upstash Redis REST API
 *    (set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN). Fixed window per key.
 * If the shared store errors, the limiter falls back to the in-memory store, so an outage of
 * the rate-limit service never takes the API down (and never silently disables limiting).
 */
export interface RateLimitStore {
  /** Record one hit for `key` and return how many hits are in the current window. */
  hit(key: string, windowMs: number): Promise<number>;
  reset?(): void;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, number[]>();
  private lastSweep = Date.now();

  async hit(key: string, windowMs: number): Promise<number> {
    const now = Date.now();
    const list = (this.buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    list.push(now);
    this.buckets.set(key, list);
    // Sweep stale keys periodically so memory cannot grow without bound.
    if (now - this.lastSweep > Math.max(windowMs, 60_000)) {
      this.lastSweep = now;
      for (const [k, v] of this.buckets) {
        if (v.length === 0 || now - v[v.length - 1] >= windowMs) this.buckets.delete(k);
      }
    }
    return list.length;
  }

  reset(): void {
    this.buckets.clear();
  }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  json: () => Promise<unknown>;
}>;

export class UpstashRateLimitStore implements RateLimitStore {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike
  ) {}

  async hit(key: string, windowMs: number): Promise<number> {
    const res = await this.fetchImpl(`${this.baseUrl.replace(/\/+$/, '')}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        ['INCR', key],
        ['PEXPIRE', key, String(windowMs), 'NX'],
      ]),
    });
    if (!res.ok) throw new Error('rate-limit store request failed');
    const out = (await res.json()) as Array<{ result?: unknown; error?: string }>;
    const count = Number(out?.[0]?.result);
    if (!Number.isFinite(count)) throw new Error('rate-limit store returned an invalid count');
    return count;
  }
}

let sharedStore: RateLimitStore | null = null;
const memoryFallback = new MemoryRateLimitStore();

export function getRateLimitStore(): RateLimitStore {
  if (sharedStore) return sharedStore;
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  sharedStore = url && token ? new UpstashRateLimitStore(url, token) : memoryFallback;
  return sharedStore;
}

/** Test hook / manual override. */
export function setRateLimitStore(store: RateLimitStore | null): void {
  sharedStore = store;
}

export function getFallbackStore(): RateLimitStore {
  return memoryFallback;
}
