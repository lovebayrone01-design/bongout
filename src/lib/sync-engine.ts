import { useEffect, useState } from 'react';
import { apiFetch, resolveBearerToken } from './api';
import {
  getLocalOfflineStats,
  getOrCreateDeviceId,
  localDb,
  type LocalSyncOperation,
} from './db-local';

export type SyncEngineState =
  | 'EN_LIGNE'
  | 'HORS_LIGNE'
  | 'SYNCHRONISATION'
  | 'CONFLIT'
  | 'ERREUR';

export interface SyncStatusSnapshot {
  state: SyncEngineState;
  isOnline: boolean;
  pendingCount: number;
  conflictCount: number;
  failedCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  deviceId: string;
}

type Listener = (snapshot: SyncStatusSnapshot) => void;

const listeners = new Set<Listener>();
let currentSnapshot: SyncStatusSnapshot = {
  state: typeof navigator !== 'undefined' && navigator.onLine ? 'EN_LIGNE' : 'HORS_LIGNE',
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  pendingCount: 0,
  conflictCount: 0,
  failedCount: 0,
  lastSyncedAt: null,
  lastError: null,
  deviceId: 'rr-init',
};

let isSyncing = false;
let initialized = false;

function emit() {
  for (const fn of listeners) {
    fn(currentSnapshot);
  }
}

export async function refreshSyncSnapshot(extra?: Partial<SyncStatusSnapshot>): Promise<void> {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const stats = await getLocalOfflineStats();
  let state: SyncEngineState = 'EN_LIGNE';
  if (!isOnline) {
    state = 'HORS_LIGNE';
  } else if (isSyncing) {
    state = 'SYNCHRONISATION';
  } else if (stats.conflictCount > 0) {
    state = 'CONFLIT';
  } else if (stats.failedCount > 0 || extra?.lastError) {
    state = 'ERREUR';
  }
  currentSnapshot = {
    state,
    isOnline,
    pendingCount: stats.pendingQueueCount,
    conflictCount: stats.conflictCount,
    failedCount: stats.failedCount,
    lastSyncedAt: stats.lastSyncedAt,
    lastError: extra?.lastError ?? (state === 'EN_LIGNE' ? null : currentSnapshot.lastError),
    deviceId: stats.deviceId,
    ...extra,
  };
  if (extra && !extra.state) {
    currentSnapshot.state = state;
  }
  emit();
}

export function generateClientOpId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export async function enqueueOfflineOperation(input: {
  entityType: 'expense' | 'order' | 'stock_movement';
  label: string;
  operation?: 'CREATE' | 'UPDATE' | 'DELETE';
  payload: Record<string, unknown>;
  clientId?: string;
}): Promise<LocalSyncOperation> {
  const deviceId = await getOrCreateDeviceId();
  const entry: LocalSyncOperation = {
    clientId: input.clientId ?? generateClientOpId(input.entityType.slice(0, 3)),
    deviceId,
    entityType: input.entityType,
    label: input.label,
    operation: input.operation ?? 'CREATE',
    payload: input.payload,
    status: 'EN_ATTENTE',
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
    syncedAt: null,
  };
  const id = await localDb.syncQueue.add(entry);
  await refreshSyncSnapshot();
  return { ...entry, id };
}

export async function listLocalSyncOperations(): Promise<LocalSyncOperation[]> {
  try {
    return await localDb.syncQueue.orderBy('createdAt').reverse().limit(100).toArray();
  } catch {
    return [];
  }
}

export async function dismissLocalSyncOperation(id: number): Promise<void> {
  await localDb.syncQueue.delete(id);
  await refreshSyncSnapshot();
}

export async function retryFailedLocalOperations(): Promise<void> {
  const failed = await localDb.syncQueue.where('status').equals('ECHEC').toArray();
  for (const item of failed) {
    if (item.id !== undefined) {
      await localDb.syncQueue.update(item.id, { status: 'EN_ATTENTE', lastError: null });
    }
  }
  await flushSyncQueue();
}

export async function flushSyncQueue(): Promise<{
  synced: number;
  conflicts: number;
  failed: number;
}> {
  if (isSyncing) return { synced: 0, conflicts: 0, failed: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await refreshSyncSnapshot();
    return { synced: 0, conflicts: 0, failed: 0 };
  }

  const token = await resolveBearerToken();
  if (!token) {
    await refreshSyncSnapshot();
    return { synced: 0, conflicts: 0, failed: 0 };
  }

  const pending = await localDb.syncQueue.where('status').equals('EN_ATTENTE').toArray();
  if (pending.length === 0) {
    await refreshSyncSnapshot();
    return { synced: 0, conflicts: 0, failed: 0 };
  }

  isSyncing = true;
  await refreshSyncSnapshot({ state: 'SYNCHRONISATION', lastError: null });

  let synced = 0;
  let conflicts = 0;
  let failed = 0;

  try {
    const res = await apiFetch<{
      results: Array<{
        clientId: string;
        status: 'SYNCHRONISE' | 'CONFLIT' | 'ECHEC';
        entityId?: string | null;
        message: string;
      }>;
    }>('/api/sync/push', {
      method: 'POST',
      body: JSON.stringify({
        operations: pending.map((p) => ({
          clientId: p.clientId,
          deviceId: p.deviceId,
          entityType: p.entityType,
          operation: p.operation,
          payload: p.payload,
          createdAt: p.createdAt,
        })),
      }),
    });

    const resultMap = new Map(res.results.map((r) => [r.clientId, r]));
    const now = new Date().toISOString();

    for (const item of pending) {
      const outcome = resultMap.get(item.clientId);
      if (!item.id) continue;
      if (!outcome) {
        await localDb.syncQueue.update(item.id, {
          status: 'ECHEC',
          attempts: item.attempts + 1,
          lastError: 'Réponse serveur manquante.',
        });
        failed += 1;
        continue;
      }

      if (outcome.status === 'SYNCHRONISE') {
        await localDb.syncQueue.update(item.id, {
          status: 'SYNCHRONISE',
          entityId: outcome.entityId ?? undefined,
          attempts: item.attempts + 1,
          lastError: null,
          syncedAt: now,
        });
        synced += 1;
      } else if (outcome.status === 'CONFLIT') {
        await localDb.syncQueue.update(item.id, {
          status: 'CONFLIT',
          attempts: item.attempts + 1,
          lastError: outcome.message,
        });
        conflicts += 1;
      } else {
        await localDb.syncQueue.update(item.id, {
          status: 'ECHEC',
          attempts: item.attempts + 1,
          lastError: outcome.message,
        });
        failed += 1;
      }
    }

    if (synced > 0) {
      await localDb.meta.put({ key: 'last_synced_at', value: now, updatedAt: now });
      window.dispatchEvent(new CustomEvent('rr:data-synced', { detail: { synced, conflicts, failed } }));
    }

    isSyncing = false;
    await refreshSyncSnapshot({
      lastError: failed > 0 ? `${failed} opération(s) en erreur de synchronisation.` : null,
    });
  } catch (err) {
    isSyncing = false;
    await refreshSyncSnapshot({
      lastError: err instanceof Error ? err.message : 'Erreur réseau lors de la synchronisation.',
    });
  }

  return { synced, conflicts, failed };
}

export function initSyncEngine(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  void refreshSyncSnapshot();

  window.addEventListener('online', () => {
    void refreshSyncSnapshot().then(() => flushSyncQueue());
  });
  window.addEventListener('offline', () => {
    void refreshSyncSnapshot();
  });

  // Periodic background flush every 45 seconds when online
  window.setInterval(() => {
    if (navigator.onLine) {
      void flushSyncQueue();
    }
  }, 45_000);
}

export function useSyncStatus(): SyncStatusSnapshot {
  const [snap, setSnap] = useState<SyncStatusSnapshot>(currentSnapshot);

  useEffect(() => {
    initSyncEngine();
    const handleUpdate: Listener = (next) => setSnap(next);
    listeners.add(handleUpdate);
    setSnap(currentSnapshot);
    void refreshSyncSnapshot();
    return () => {
      listeners.delete(handleUpdate);
    };
  }, []);

  return snap;
}
