// What this device keeps for offline play, in IndexedDB: game versions, their files, and tables. A value the browser
// won't store (no room, or storage switched off) stays in memory, so a game goes on until the page closes.
const NAME = 'bgc:local';
const STORES = ['games', 'files', 'tables'] as const;
export type Store = (typeof STORES)[number];

let opening: Promise<IDBDatabase | null> | undefined;
const memory: Record<Store, Map<string, unknown>> = { games: new Map(), files: new Map(), tables: new Map() };

function open(): Promise<IDBDatabase | null> {
  return (opening ??= new Promise((done) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(NAME, 1);
    } catch {
      return done(null);
    }
    req.onupgradeneeded = () => {
      for (const store of STORES) req.result.createObjectStore(store);
    };
    req.onsuccess = () => {
      const db = req.result;
      const drop = () => (opening = undefined); // the next call opens it again
      db.onclose = drop;
      db.onversionchange = () => (db.close(), drop());
      done(db);
    };
    req.onerror = () => done(null);
  }));
}

/** Runs one request in its own transaction. Resolves once the transaction is safely on disk, or rejects. */
async function run<T>(store: Store, mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  if (!db) throw new Error('This browser keeps nothing.');
  return new Promise((done, fail) => {
    const tx = db.transaction(store, mode);
    const req = job(tx.objectStore(store));
    tx.oncomplete = () => done(req.result);
    tx.onabort = tx.onerror = () => fail(tx.error ?? req.error);
  });
}

export async function read<T>(store: Store, key: string): Promise<T | undefined> {
  if (memory[store].has(key)) return memory[store].get(key) as T;
  return run<T | undefined>(store, 'readonly', (s) => s.get(key)).catch(() => undefined);
}

/** Like `read`, but storage that can't be read is an error, so it never looks like something that was deleted. */
export async function mustRead<T>(store: Store, key: string): Promise<T | undefined> {
  if (memory[store].has(key)) return memory[store].get(key) as T;
  return run<T | undefined>(store, 'readonly', (s) => s.get(key));
}

export async function readAll<T>(store: Store): Promise<T[]> {
  const [keys, values] = await Promise.all([
    run(store, 'readonly', (s) => s.getAllKeys()).catch(() => []),
    run<T[]>(store, 'readonly', (s) => s.getAll()).catch(() => []),
  ]);
  return [...values.filter((_, i) => !memory[store].has(String(keys[i]))), ...(memory[store].values() as Iterable<T>)];
}

/** Whether a value is safely on disk, rather than only in memory. */
export const isStored = async (store: Store, key: string): Promise<boolean> =>
  !memory[store].has(key) && (await run(store, 'readonly', (s) => s.count(key)).catch(() => 0)) > 0;

export async function putStored(store: Store, key: string, value: unknown): Promise<boolean> {
  try {
    await run(store, 'readwrite', (s) => s.put(value, key));
    memory[store].delete(key);
    return true;
  } catch {
    return false;
  }
}

/** False when the value is only in memory. */
export async function write(store: Store, key: string, value: unknown): Promise<boolean> {
  if (await putStored(store, key, value)) return true;
  memory[store].set(key, value);
  return false;
}

/** Deletes one key, or every key that starts with `key` when it ends in a line break (see `fileKey`). */
export async function remove(store: Store, key: string): Promise<void> {
  const many = key.endsWith('\n');
  for (const k of [...memory[store].keys()]) if (k === key || (many && k.startsWith(key))) memory[store].delete(k);
  await run(store, 'readwrite', (s) => s.delete(many ? IDBKeyRange.bound(key, `${key}\uffff`) : key)).catch(() => {});
}

export const fileKey = (versionId: string, path = '') => `${versionId}\n${path}`;
