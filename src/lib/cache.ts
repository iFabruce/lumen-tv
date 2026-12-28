// Two-level cache: in-memory promises (instant tab switches) backed by
// IndexedDB (instant restart even with 100k+ items in the catalog).
const DB = 'lumen-cache';
const STORE = 'kv';
let dbp: Promise<IDBDatabase> | null = null;

function db() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((res, rej) => {
        const req = fn(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => res(req.result as T);
        req.onerror = () => rej(req.error);
      }),
  );
}

interface Entry<T> {
  t: number;
  v: T;
}

const mem = new Map<string, { t: number; p: Promise<unknown> }>();

export function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = mem.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.p as Promise<T>;
  const p = (async () => {
    const stored = await tx<Entry<T> | undefined>('readonly', (s) => s.get(key)).catch(() => undefined);
    if (stored && Date.now() - stored.t < ttl) return stored.v;
    let v: T;
    try {
      v = await load();
    } catch (e) {
      if (stored) return stored.v; // server away: yesterday's list beats none
      throw e;
    }
    tx('readwrite', (s) => s.put({ t: Date.now(), v } satisfies Entry<T>, key)).catch(() => {});
    return v;
  })();
  const entry = { t: Date.now(), p };
  mem.set(key, entry);
  p.catch(() => mem.get(key) === entry && mem.delete(key));
  return p;
}

export async function clearCache(prefix = '') {
  for (const k of [...mem.keys()]) if (k.startsWith(prefix)) mem.delete(k);
  const keys = await tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys()).catch(() => []);
  await Promise.all(
    keys.filter((k) => prefix ? String(k).startsWith(prefix) : !String(k).startsWith('playlist:')).map((k) => tx('readwrite', (s) => s.delete(k)).catch(() => {})),
  );
}

// Imported files are source data. Refreshing the catalog must preserve them.
export function saveImport<T>(id: string, channels: T) {
  return tx('readwrite', (store) => store.put({ time: Date.now(), channels }, 'playlist:' + id));
}

export function loadImport<T>(id: string) {
  return tx<{ time: number; channels: T } | undefined>('readonly', (store) => store.get('playlist:' + id));
}
