import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { MediFlowState, UserRole } from '../types/mediflow';

/**
 * Authenticated Queue & Clinical Operations Realtime Adapter
 * ----------------------------------------------------------
 * - Connects to Supabase Realtime (`postgres_changes`) when `VITE_SUPABASE_URL`
 *   and `VITE_SUPABASE_PUBLISHABLE_KEY` are configured.
 * - Supplies a verified short-lived JWT via `realtime.setAuth(token)` before
 *   subscribing and on reconnect so PostgreSQL RLS governs every Realtime event.
 * - Strictly scopes channel subscriptions by role (`patient`, `doctor`,
 *   `receptionist`, `pharmacist`, `admin`, `super-admin`) so patients NEVER
 *   subscribe to hospital-wide tables or receive another patient's private data.
 * - Treats Realtime messages strictly as invalidation/reconciliation triggers;
 *   NEVER trusts raw Realtime event payloads as authorization.
 * - Cleans up channels on logout/unmount, deduplicates events, and notifies
 *   callers on disconnect/reconnect so missed changes are reconciled from PostgreSQL.
 */

export type RealtimeTableName =
  | 'appointments'
  | 'queue_sessions'
  | 'queue_entries'
  | 'notifications'
  | 'pharmacy_orders'
  | 'document_access_requests'
  | 'document_access_sessions'
  | 'hospital_promotions';

export type RealtimeConnectionStatus = 'SUBSCRIBED' | 'DISCONNECTED' | 'RECONNECTED' | 'ERROR';

export interface QueueRealtimeScope {
  role?: UserRole;
  hospitalId?: string;
  branchId?: string;
  doctorId?: string;
  patientId?: string;
  enableLocalFallback?: boolean;
  getRealtimeAuthToken?: () => Promise<string | null>;
  onStatusChange?: (status: RealtimeConnectionStatus) => void;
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

interface TableSubscriptionSpec {
  table: RealtimeTableName;
  filter?: string;
}

/**
 * Computes strictly least-privilege table subscriptions for the caller's role & scope.
 * Never subscribes a patient to unfiltered or hospital-wide clinical tables.
 */
export function buildScopedRealtimeSubscriptions(scope?: QueueRealtimeScope): TableSubscriptionSpec[] {
  if (!scope?.role) return [];

  if (scope.role === 'patient') {
    if (!scope.patientId) return [];
    const pf = `patient_id=eq.${scope.patientId}`;
    return [
      { table: 'appointments', filter: pf },
      { table: 'notifications', filter: pf },
      { table: 'queue_entries', filter: pf },
      { table: 'pharmacy_orders', filter: pf },
      { table: 'document_access_requests', filter: pf },
      { table: 'document_access_sessions', filter: pf },
      { table: 'hospital_promotions', filter: 'active=eq.true' },
    ];
  }

  if (scope.role === 'doctor') {
    if (!scope.doctorId) return [];
    const df = `doctor_id=eq.${scope.doctorId}`;
    return [
      { table: 'appointments', filter: df },
      { table: 'queue_sessions', filter: df },
      { table: 'queue_entries', filter: df },
      { table: 'notifications', filter: df },
      { table: 'document_access_requests', filter: df },
      { table: 'document_access_sessions', filter: df },
    ];
  }

  if (scope.role === 'receptionist') {
    if (!scope.branchId) return [];
    const bf = `branch_id=eq.${scope.branchId}`;
    // Receptionist NEVER subscribes to private medical records or pharmacy orders
    return [
      { table: 'appointments', filter: bf },
      { table: 'queue_sessions', filter: bf },
      { table: 'queue_entries', filter: bf },
      { table: 'notifications', filter: bf },
    ];
  }

  if (scope.role === 'pharmacist') {
    if (!scope.branchId) return [];
    const bf = `branch_id=eq.${scope.branchId}`;
    // Pharmacist NEVER subscribes to private medical records or OPD queues
    return [
      { table: 'pharmacy_orders', filter: bf },
      { table: 'notifications', filter: bf },
    ];
  }

  if (scope.role === 'admin') {
    if (!scope.hospitalId) return [];
    const hf = `hospital_id=eq.${scope.hospitalId}`;
    return [
      { table: 'appointments', filter: hf },
      { table: 'queue_sessions', filter: hf },
      { table: 'queue_entries', filter: hf },
      { table: 'notifications', filter: hf },
      { table: 'pharmacy_orders', filter: hf },
      { table: 'hospital_promotions', filter: hf },
    ];
  }

  // Platform Super Admin: only operational notifications (clinical/patient documents remain strictly isolated)
  return [{ table: 'notifications' }];
}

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

  subscribe(onRemoteSync: (msg: QueueRealtimeMessage) => void, scope?: QueueRealtimeScope): () => void {
    if (typeof window === 'undefined' || scope?.enableLocalFallback === false) {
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
    // PostgreSQL writes automatically emit Supabase postgres_changes; local BroadcastChannel is only for demo mode
    this.localFallback.publishSync(meta);
  }

  subscribe(
    onRemoteSync: (msg: QueueRealtimeMessage) => void,
    scope?: QueueRealtimeScope
  ): () => void {
    const unsubLocal = scope?.enableLocalFallback ? this.localFallback.subscribe(onRemoteSync, scope) : () => undefined;
    const specs = buildScopedRealtimeSubscriptions(scope);
    if (specs.length === 0) {
      return unsubLocal;
    }

    let disposed = false;
    let channel: RealtimeChannel | null = null;
    let reconnectTimer: number | null = null;
    let hadSubscribedOnce = false;
    let wasDisconnected = false;

    const cleanupChannel = () => {
      if (channel) {
        try {
          void this.client.removeChannel(channel);
        } catch {
          // ignore cleanup errors
        }
        channel = null;
      }
    };

    const connect = async () => {
      if (disposed) return;

      // Authenticate Realtime socket with verified Firebase/Supabase bridge token before subscribing
      if (scope?.getRealtimeAuthToken) {
        try {
          const authToken = await scope.getRealtimeAuthToken();
          if (disposed) return;
          if (authToken) {
            this.client.realtime.setAuth(authToken);
          }
        } catch {
          // Continue; RLS will deny unauthorized events on the server side
        }
      }

      if (disposed) return;
      cleanupChannel();

      const scopeTag = scope?.patientId || scope?.doctorId || scope?.branchId || scope?.hospitalId || scope?.role || 'auth';
      const channelName = `mediflow-rt-${scopeTag}-${Date.now().toString(36)}`;
      let nextChannel = this.client.channel(channelName);

      for (const spec of specs) {
        nextChannel = nextChannel.on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: spec.table,
            ...(spec.filter ? { filter: spec.filter } : {}),
          },
          (payload) => {
            const row = (payload.new || payload.old || {}) as Record<string, unknown>;
            const recordId = typeof row.id === 'string' ? row.id : undefined;
            const commitTs = payload.commit_timestamp || new Date().toISOString();
            const dedupeKey = `${spec.table}:${payload.eventType}:${recordId || ''}:${commitTs}`;
            if (this.recentEventKeys.has(dedupeKey)) return;
            this.recentEventKeys.add(dedupeKey);
            if (this.recentEventKeys.size > 400) {
              const first = this.recentEventKeys.values().next().value;
              if (first) this.recentEventKeys.delete(first);
            }

            onRemoteSync({
              type: 'SUPABASE_TABLE_CHANGE',
              senderId: 'supabase-realtime',
              table: spec.table,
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

      channel = nextChannel;
      nextChannel.subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          if (hadSubscribedOnce && wasDisconnected) {
            wasDisconnected = false;
            scope?.onStatusChange?.('RECONNECTED');
          } else {
            hadSubscribedOnce = true;
            scope?.onStatusChange?.('SUBSCRIBED');
          }
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR' || status === 'CLOSED') {
          wasDisconnected = true;
          scope?.onStatusChange?.(status === 'CHANNEL_ERROR' ? 'ERROR' : 'DISCONNECTED');
          if (!disposed && reconnectTimer === null) {
            reconnectTimer = window.setTimeout(() => {
              reconnectTimer = null;
              void connect();
            }, 4000);
          }
        }
      });
    };

    const handleOnline = () => {
      if (!disposed && wasDisconnected) {
        void connect();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
    }

    void connect();

    return () => {
      disposed = true;
      unsubLocal();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
      cleanupChannel();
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
 * Helper to load persisted state safely in explicit demo mode ONLY.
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
