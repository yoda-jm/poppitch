/** Minimal IndexedDB wrapper (takes, calibration profiles). */
const DB_NAME = "poppitch";
const DB_VERSION = 1;
export const STORE_TAKES = "takes";
export const STORE_PROFILES = "profiles";

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_TAKES)) {
          const s = db.createObjectStore(STORE_TAKES, { keyPath: "id" });
          s.createIndex("song", "songId");
        }
        if (!db.objectStoreNames.contains(STORE_PROFILES))
          db.createObjectStore(STORE_PROFILES, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
    });
  }
  return dbPromise;
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const r = fn(t.objectStore(store));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error ?? new Error("IndexedDB error"));
      }),
  );
}

export const db = {
  put: <T>(store: string, value: T) => tx(store, "readwrite", (s) => s.put(value)),
  get: <T>(store: string, key: string) =>
    tx<T | undefined>(store, "readonly", (s) => s.get(key) as IDBRequest<T | undefined>),
  all: <T>(store: string) => tx<T[]>(store, "readonly", (s) => s.getAll() as IDBRequest<T[]>),
  delete: (store: string, key: string) => tx(store, "readwrite", (s) => s.delete(key)),
  clear: (store: string) => tx(store, "readwrite", (s) => s.clear()),
};

/** Deletes every PopPitch database, cache and local setting (I08-R3). */
export async function deleteAllData(): Promise<void> {
  if (dbPromise) {
    (await dbPromise).close();
    dbPromise = null;
  }
  await new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(DB_NAME);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
  try {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("poppitch")) localStorage.removeItem(k);
  } catch {
    // ignore
  }
  if ("caches" in window) {
    for (const k of await caches.keys()) if (k.startsWith("poppitch")) await caches.delete(k);
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
