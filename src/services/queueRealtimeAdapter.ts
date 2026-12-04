import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { MediFlowState } from '../types/mediflow';

/**
 * Queue & Clinical Operations Realtime Adapter
 * --------------------------------------------
 * Automatically uses real Supabase Realtime (`postgres_changes`) whenever
 * `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are configured,
 * subscribing to:
 *  - `queue_sessions`
 *  - `queue_entries`
 *  - `notifications`
 *  - `pharmacy_orders`
 *  - `document_access_requests`
 *  - `document_access_sessions`
 *
 * When Supabase client environment variables are not yet configured, falls back
 * gracefully to browser BroadcastChannel + storage events for multi-tab live sync.
 */

export type RealtimeTableName =
  | 'queue_sessions'
  | 'queue_entries'
  | 'notifications'
  | 'pharmacy_orders'
  | 'document_access_requests'
  | 'document_access_sessions';

export interface QueueRealtimeScope {
  hospitalId?: string;
  branchId?: string;
  doctorId?: string;
  patientId?: string;
}

export interface QueueRealtimeMessage {
  type: 'QUEUE_STATE_SYNC' | 'SUPABASE_TABLE_CHANGE';
  senderId: string;
  table?: RealtimeTableName;
  eventType?: 'INSERT' | 'UPDATE' | 'DELETE';
  recordId?: string;
  doctorId?: string;
  hospitalId?: string;
  sessionId?: string;
  revision?: number;
  timestamp: string;
}

export interface QueueRealtimeAdapter {
  readonly mode: 'local-broadcast' | 'supabase-realtime';
  publishSync(meta: {
    doctorId?: string;
    hospitalId?: string;
    sessionId?: string;
    revision?: number;
  }): void;
  subscribe(
    onRemoteSync: (msg: QueueRealtimeMessage) => void,
    scope?: QueueRealtimeScope
  ): () => void;
}

const CHANNEL_NAME = 'mediflow-live-queue-realtime-v1';

const REALTIME_TABLES: RealtimeTableName[] = [
  'queue_sessions',
  'queue_entries',
  'notifications',
  'pharmacy_orders',
  'document_access_requests',
  'document_access_sessions',
];

function getSupabaseClientConfig(): { url: string; key: string } | null {
  const url = String(import.meta.env?.VITE_SUPABASE_URL || '').trim();
  const key = String(import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!url || !key || url.includes('YOUR_PROJECT_REF') || key.includes('YOUR_KEY')) {
    return null;
  }
  try {
    const parsed = new URL(url);
    return { url: `${parsed.protocol}//${parsed.host}`, key };
  } catch {
    return null;
  }
}

class LocalBroadcastQueueRealtimeAdapter implements QueueRealtimeAdapter {
  readonly mode = 'local-broadcast' as const;
  private senderId: string;
  private storageKey: string;

  constructor(storageKey: string) {
    this.storageKey = storageKey;
    this.senderId = `tab-${Math.random().toString(36).slice(2, 10)}`;
  }

  publishSync(meta: {
    doctorId?: string;
    hospitalId?: string;
    sessionId?: string;
    revision?: number;
  }): void {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
      return;
    }
    try {
      const channel = new BroadcastChannel(CHANNEL_NAME);
      const message: QueueRealtimeMessage = {
        type: 'QUEUE_STATE_SYNC',
        senderId: this.senderId,
        doctorId: meta.doctorId,
        hospitalId: meta.hospitalId,
        sessionId: meta.sessionId,
        revision: meta.revision,
        timestamp: new Date().toISOString(),
      };
      channel.postMessage(message);
      channel.close();
    } catch {
      // Ignore BroadcastChannel unavailability in restricted browser contexts
    }
  }

  subscribe(onRemoteSync: (msg: QueueRealtimeMessage) => void): () => void {
    if (typeof window === 'undefined') {
      return () => undefined;
    }

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(CHANNEL_NAME);
        channel.onmessage = (event: MessageEvent<QueueRealtimeMessage>) => {
          const data = event.data;
          if (!data || data.type !== 'QUEUE_STATE_SYNC' || data.senderId === this.senderId) {
            return;
          }
          onRemoteSync(data);
        };
      } catch {
        channel = null;
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== this.storageKey || !event.newValue) return;
      onRemoteSync({
        type: 'QUEUE_STATE_SYNC',
        senderId: 'storage-event',
        timestamp: new Date().toISOString(),
      });
    };

    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore close errors
        }
      }
    };
  }
}

class SupabaseQueueRealtimeAdapter implements QueueRealtimeAdapter {
  readonly mode = 'supabase-realtime' as const;
  private client: SupabaseClient;
  private localFallback: LocalBroadcastQueueRealtimeAdapter;
  private recentEventKeys = new Set<string>();

  constructor(storageKey: string, url: string, publishableKey: string) {
    this.localFallback = new LocalBroadcastQueueRealtimeAdapter(storageKey);
    this.client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 10 } },
    });
  }

  publishSync(meta: {
    doctorId?: string;
    hospitalId?: string;
    sessionId?: string;
    revision?: number;
  }): void {
    // Database writes automatically trigger Supabase postgres_changes; also keep cross-tab sync responsive
    this.localFallback.publishSync(meta);
  }

  subscribe(
    onRemoteSync: (msg: QueueRealtimeMessage) => void,
    scope?: QueueRealtimeScope
  ): () => void {
    const unsubLocal = this.localFallback.subscribe(onRemoteSync);
    const channelName = `mediflow-rt-${scope?.hospitalId || 'global'}-${Date.now().toString(36)}`;
    let channel: RealtimeChannel | null = this.client.channel(channelName);

    const buildFilter = (table: RealtimeTableName): string | undefined => {
      if (table === 'notifications' && scope?.patientId) {
        return `patient_id=eq.${scope.patientId}`;
      }
      if (scope?.hospitalId) {
        return `hospital_id=eq.${scope.hospitalId}`;
      }
      return undefined;
    };

    for (const table of REALTIME_TABLES) {
      const filter = buildFilter(table);
      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table,
          ...(filter ? { filter } : {}),
        },
        (payload) => {
          const row = (payload.new || payload.old || {}) as Record<string, unknown>;
          const recordId = typeof row.id === 'string' ? row.id : undefined;
          const commitTs = payload.commit_timestamp || new Date().toISOString();
          const dedupeKey = `${table}:${payload.eventType}:${recordId || ''}:${commitTs}`;
          if (this.recentEventKeys.has(dedupeKey)) return;
          this.recentEventKeys.add(dedupeKey);
          if (this.recentEventKeys.size > 300) {
            const first = this.recentEventKeys.values().next().value;
            if (first) this.recentEventKeys.delete(first);
          }

          onRemoteSync({
            type: 'SUPABASE_TABLE_CHANGE',
            senderId: 'supabase-realtime',
            table,
            eventType: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
            recordId,
            hospitalId: typeof row.hospital_id === 'string' ? row.hospital_id : scope?.hospitalId,
            doctorId: typeof row.doctor_id === 'string' ? row.doctor_id : scope?.doctorId,
            sessionId: typeof row.session_id === 'string' ? row.session_id : undefined,
            timestamp: commitTs,
          });
        }
      );
    }

    channel.subscribe();

    return () => {
      unsubLocal();
      if (channel) {
        void this.client.removeChannel(channel);
        channel = null;
      }
    };
  }
}

export function createQueueRealtimeAdapter(storageKey: string): QueueRealtimeAdapter {
  const sbConfig = getSupabaseClientConfig();
  if (sbConfig) {
    return new SupabaseQueueRealtimeAdapter(storageKey, sbConfig.url, sbConfig.key);
  }
  return new LocalBroadcastQueueRealtimeAdapter(storageKey);
}

/**
 * Helper to load persisted state safely when a remote tab broadcasts a queue sync event.
 */
export function readPersistedQueueState(
  storageKey: string,
  expectedVersion: number
): MediFlowState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MediFlowState;
    if (!parsed || parsed.version !== expectedVersion || !Array.isArray(parsed.hospitals)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
