import { MediFlowState } from '../types/mediflow';

/**
 * Queue Realtime & Persistence Adapter Seam
 * -----------------------------------------
 * Designed so the current local architecture (BroadcastChannel + storage event sync)
 * can be swapped directly for Supabase PostgreSQL + Supabase Realtime `postgres_changes`
 * without rewriting UI components or domain rules.
 *
 * Planned Supabase tables:
 * - `queue_sessions` (hospital_id, branch_id, doctor_id, session_id, is_paused, delay_minutes, revision, updated_at)
 * - `queue_entries` (id, hospital_id, branch_id, doctor_id, session_id, patient_id, queue_number, status, extended_status, checked_in_at, called_at, started_at, completed_at)
 * - `queue_events` (id, queue_entry_id, event_type, actor_id, actor_role, payload, created_at)
 * - `queue_notifications` (id, patient_id, doctor_id, dedupe_key, type, title, message, created_at)
 */

export interface QueueRealtimeMessage {
  type: 'QUEUE_STATE_SYNC';
  senderId: string;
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
  subscribe(onRemoteSync: (msg: QueueRealtimeMessage) => void): () => void;
}

const CHANNEL_NAME = 'mediflow-live-queue-realtime-v1';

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

export function createQueueRealtimeAdapter(storageKey: string): QueueRealtimeAdapter {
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
