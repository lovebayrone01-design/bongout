import Dexie, { type Table } from 'dexie';

export interface LocalSyncOperation {
  id?: number;
  clientId: string;
  deviceId: string;
  entityType: 'expense' | 'order' | 'stock_movement';
  entityId?: string;
  label: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE';
  payload: Record<string, unknown>;
  status: 'EN_ATTENTE' | 'SYNCHRONISE' | 'CONFLIT' | 'ECHEC';
  attempts: number;
  lastError?: string | null;
  createdAt: string;
  syncedAt?: string | null;
}

export interface LocalMetaEntry {
  key: string;
  value: string;
  updatedAt: string;
}

export interface LocalCachedRecord {
  id: string;
  data: Record<string, unknown>;
  updatedAt: string;
}

class RestaurantRougeLocalDB extends Dexie {
  syncQueue!: Table<LocalSyncOperation, number>;
  meta!: Table<LocalMetaEntry, string>;
  cachedExpenses!: Table<LocalCachedRecord, string>;
  cachedProducts!: Table<LocalCachedRecord, string>;
  cachedRecipes!: Table<LocalCachedRecord, string>;
  cachedSuppliers!: Table<LocalCachedRecord, string>;
  cachedOrders!: Table<LocalCachedRecord, string>;
  cachedCategories!: Table<LocalCachedRecord, string>;
  cachedReports!: Table<LocalCachedRecord, string>;

  constructor() {
    super('restaurant_rouge_local_v1');
    this.version(1).stores({
      syncQueue: '++id, status, entityType, createdAt',
      meta: 'key, updatedAt',
    });
    this.version(2).stores({
      syncQueue: '++id, clientId, status, entityType, createdAt',
      meta: 'key, updatedAt',
      cachedExpenses: 'id, updatedAt',
      cachedProducts: 'id, updatedAt',
      cachedRecipes: 'id, updatedAt',
      cachedSuppliers: 'id, updatedAt',
      cachedOrders: 'id, updatedAt',
      cachedCategories: 'id, updatedAt',
      cachedReports: 'id, updatedAt',
    });
  }
}

export const localDb = new RestaurantRougeLocalDB();

let cachedDeviceId: string | null = null;

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const existing = await localDb.meta.get('device_id');
    if (existing?.value && /^[a-zA-Z0-9._-]{6,80}$/.test(existing.value)) {
      cachedDeviceId = existing.value;
      return cachedDeviceId;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 12)
        : Math.random().toString(36).slice(2, 14);
    const id = `rr-dev-${randomPart}`;
    await localDb.meta.put({
      key: 'device_id',
      value: id,
      updatedAt: new Date().toISOString(),
    });
    cachedDeviceId = id;
    return id;
  } catch {
    if (!cachedDeviceId) {
      cachedDeviceId = `rr-mem-${Math.random().toString(36).slice(2, 10)}`;
    }
    return cachedDeviceId;
  }
}

export async function recordOfflineBootMetadata(): Promise<void> {
  try {
    const now = new Date().toISOString();
    await localDb.meta.put({ key: 'last_boot_at', value: now, updatedAt: now });
    await localDb.meta.put({ key: 'locale_currency', value: 'XOF / Africa/Lome', updatedAt: now });
    await getOrCreateDeviceId();
  } catch (err) {
    console.warn('IndexedDB unavailable:', err);
  }
}

export async function cacheRecords<T extends { id: string | number }>(
  table: Table<LocalCachedRecord, string>,
  items: T[],
  replaceAll = true,
): Promise<void> {
  try {
    const now = new Date().toISOString();
    if (replaceAll) {
      await table.clear();
    }
    if (items.length === 0) return;
    await table.bulkPut(
      items.map((item) => ({
        id: String(item.id),
        data: item as unknown as Record<string, unknown>,
        updatedAt: now,
      })),
    );
  } catch {
    // Non-fatal in private browsing
  }
}

export async function readCachedRecords<T>(table: Table<LocalCachedRecord, string>): Promise<T[]> {
  try {
    const rows = await table.toArray();
    return rows.map((r) => r.data as unknown as T);
  } catch {
    return [];
  }
}

export async function getLocalOfflineStats(): Promise<{
  pendingQueueCount: number;
  conflictCount: number;
  failedCount: number;
  lastBootAt: string | null;
  lastSyncedAt: string | null;
  deviceId: string;
}> {
  try {
    const [pendingQueueCount, conflictCount, failedCount, lastBoot, lastSync, deviceId] = await Promise.all([
      localDb.syncQueue.where('status').equals('EN_ATTENTE').count(),
      localDb.syncQueue.where('status').equals('CONFLIT').count(),
      localDb.syncQueue.where('status').equals('ECHEC').count(),
      localDb.meta.get('last_boot_at'),
      localDb.meta.get('last_synced_at'),
      getOrCreateDeviceId(),
    ]);
    return {
      pendingQueueCount,
      conflictCount,
      failedCount,
      lastBootAt: lastBoot?.value ?? null,
      lastSyncedAt: lastSync?.value ?? null,
      deviceId,
    };
  } catch {
    return {
      pendingQueueCount: 0,
      conflictCount: 0,
      failedCount: 0,
      lastBootAt: null,
      lastSyncedAt: null,
      deviceId: 'rr-unknown',
    };
  }
}

export async function exportLocalDatabaseSnapshot(): Promise<Record<string, unknown>> {
  const [meta, syncQueue, expenses, products, recipes, suppliers, orders, categories, reports] = await Promise.all([
    localDb.meta.toArray(),
    localDb.syncQueue.toArray(),
    localDb.cachedExpenses.toArray(),
    localDb.cachedProducts.toArray(),
    localDb.cachedRecipes.toArray(),
    localDb.cachedSuppliers.toArray(),
    localDb.cachedOrders.toArray(),
    localDb.cachedCategories.toArray(),
    localDb.cachedReports.toArray(),
  ]);
  return {
    application: 'RESTAURANT ROUGE',
    source: 'IndexedDB-Local',
    exportedAt: new Date().toISOString(),
    deviceId: await getOrCreateDeviceId(),
    counts: {
      syncQueue: syncQueue.length,
      cachedExpenses: expenses.length,
      cachedProducts: products.length,
      cachedRecipes: recipes.length,
      cachedSuppliers: suppliers.length,
      cachedOrders: orders.length,
      cachedCategories: categories.length,
      cachedReports: reports.length,
    },
    data: { meta, syncQueue, expenses, products, recipes, suppliers, orders, categories, reports },
  };
}
