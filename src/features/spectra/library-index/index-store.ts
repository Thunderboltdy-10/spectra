import type { IndexRow } from "./index-query";

/*
 * The Library index on the device, kept in IndexedDB (06, "Loading fast"):
 * every row the person's Library holds, a few hundred bytes each, and the
 * cursor of the last catch-up. One database per browser profile; the account
 * it belongs to is stored with it, and a different account starts it over.
 */

export const LIBRARY_INDEX_DATABASE = "spectra-library-index-v1";
const ROWS = "rows";
const META = "meta";

export type IndexMeta = { owner: string; cursor: number | null; builtAt: number };

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(LIBRARY_INDEX_DATABASE, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ROWS)) db.createObjectStore(ROWS, { keyPath: "nodeId" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab deleting the database (a sign-out) closes this copy.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

export const indexStoreAvailable = () => typeof indexedDB !== "undefined";

/** Everything the device holds for this owner, or nothing when it belongs to someone else. */
export async function readIndex(owner: string): Promise<{ meta: IndexMeta; rows: IndexRow[] } | null> {
  const db = await open();
  const tx = db.transaction([ROWS, META], "readonly");
  const meta = (await request(tx.objectStore(META).get("meta"))) as IndexMeta | undefined;
  if (!meta || meta.owner !== owner) return null;
  const rows = (await request(tx.objectStore(ROWS).getAll())) as IndexRow[];
  return { meta, rows };
}

/** Rows in, rows out and the new cursor, in one transaction. */
export async function writeIndex(change: {
  owner: string;
  upsert?: readonly IndexRow[];
  remove?: readonly string[];
  cursor?: number | null;
  reset?: boolean;
}) {
  const db = await open();
  const tx = db.transaction([ROWS, META], "readwrite");
  const rows = tx.objectStore(ROWS);
  const metaStore = tx.objectStore(META);
  if (change.reset) rows.clear();
  for (const row of change.upsert ?? []) rows.put(row);
  for (const id of change.remove ?? []) rows.delete(id);
  const previous = change.reset ? undefined : ((await request(metaStore.get("meta"))) as IndexMeta | undefined);
  metaStore.put(
    {
      owner: change.owner,
      cursor: change.cursor !== undefined ? change.cursor : (previous?.owner === change.owner ? previous.cursor : null),
      builtAt: Date.now(),
    } satisfies IndexMeta,
    "meta",
  );
  await done(tx);
}

/** Forget the index: on sign-out and when another account signs in. */
export function deleteIndexDatabase() {
  if (!indexStoreAvailable()) return;
  const closing = opening;
  opening = null;
  void closing?.then((db) => db.close()).catch(() => undefined);
  try {
    indexedDB.deleteDatabase(LIBRARY_INDEX_DATABASE);
  } catch {
    // A blocked delete is retried by the next account change.
  }
}
