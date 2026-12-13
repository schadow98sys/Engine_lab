import { openDB, type IDBPDatabase } from 'idb';

/** Local persistence (IndexedDB). Phase 1 stores only settings like the sound profile. */
let dbp: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  dbp ??= openDB('engine-lab', 1, {
    upgrade(d) {
      d.createObjectStore('settings');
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
