import { openDB, type IDBPDatabase } from 'idb';

/** Local persistence (IndexedDB): settings (sound profile, maps, test cell), saved logs, dyno runs. */
let dbp: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  dbp ??= openDB('engine-lab', 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) d.createObjectStore('settings');
      if (oldVersion < 2) {
        // phase 3: saved data logs and dyno runs, keyed by id
        d.createObjectStore('logs', { keyPath: 'id' });
        d.createObjectStore('runs', { keyPath: 'id' });
      }
    },
  });
  return dbp;
}

export async function loadSetting<T>(key: string): Promise<T | undefined> {
  try {
    return (await (await db()).get('settings', key)) as T | undefined;
  } catch {
    return undefined;
  }
}

export async function saveSetting<T>(key: string, value: T): Promise<void> {
  try {
    await (await db()).put('settings', value, key);
  } catch {
    // storage unavailable (private mode): settings just are not persisted
  }
}

export type RecordStore = 'logs' | 'runs';

/** all records of a store (optionally filtered by engine) */
export async function listRecords<T extends { engineId: string }>(store: RecordStore, engineId: string): Promise<T[]> {
  try {
    const all = (await (await db()).getAll(store)) as T[];
    return all.filter((r) => r.engineId === engineId);
  } catch {
    return [];
  }
}

export async function putRecord<T>(store: RecordStore, value: T): Promise<void> {
  try {
    await (await db()).put(store, value);
  } catch {
    // storage unavailable: kept in memory only
  }
}

export async function deleteRecord(store: RecordStore, id: string): Promise<void> {
  try {
    await (await db()).delete(store, id);
  } catch {
    // ignore
  }
}

export async function deleteSetting(key: string): Promise<void> {
  try {
    await (await db()).delete('settings', key);
  } catch {
    // ignore
  }
}

/** delete every log/run record of one engine slot */
export async function deleteRecordsOf(store: RecordStore, engineId: string): Promise<void> {
  try {
    const d = await db();
    const all = (await d.getAll(store)) as { id: string; engineId: string }[];
    for (const r of all) if (r.engineId === engineId) await d.delete(store, r.id);
  } catch {
    // ignore
  }
}
