/*
 * Artifacts read before, kept so an unchanged one is never sent down twice
 * (data/reads.ts, "artifact"). A kept body is only ever shown after the server
 * has said it still stands: the read carries its stamp, and the answer is
 * either "the same", with the person's access checked again, or the new one.
 *
 * In memory for going back to what was just closed, and on this device for the
 * next visit. Both go with the account's other kept things (account-storage.ts).
 */

export const KEPT_BODIES_DATABASE = "spectra-kept-bodies-v1";
const STORE = "bodies";
const BY_USE = "usedAt";
/** Characters held in memory at once, and the longest one worth writing to the device. */
const MEMORY_LIMIT = 12_000_000;
const DEVICE_LIMIT_EACH = 4_000_000;
const DEVICE_COUNT = 80;
/** A device slower than this to answer is not waited for: the server is asked in full. */
const DEVICE_WAIT_MS = 120;

export type KeptBody = { stamp: string; body: string };
type Row = KeptBody & { id: string; usedAt: number };

const memory = new Map<string, KeptBody>();
let held = 0;
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(KEPT_BODIES_DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" }).createIndex(BY_USE, BY_USE);
    request.onsuccess = () => {
      // Another tab signing out deletes it: this one lets go.
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

function remember(id: string, kept: KeptBody) {
  held -= memory.get(id)?.body.length ?? 0;
  memory.delete(id);
  memory.set(id, kept);
  held += kept.body.length;
  for (const [oldest, other] of memory) {
    if (held <= MEMORY_LIMIT || oldest === id) break;
    memory.delete(oldest);
    held -= other.body.length;
  }
}

async function fromDevice(id: string): Promise<KeptBody | null> {
  if (typeof indexedDB === "undefined") return null;
  const reading = open().then(
    (db) =>
      new Promise<KeptBody | null>((resolve, reject) => {
        const request = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
        request.onsuccess = () => {
          const row = request.result as Row | undefined;
          resolve(row ? { stamp: row.stamp, body: row.body } : null);
        };
        request.onerror = () => reject(request.error);
      }),
  );
  const late = new Promise<null>((resolve) => setTimeout(resolve, DEVICE_WAIT_MS, null));
  return Promise.race([reading.catch(() => null), late]);
}

async function toDevice(id: string, kept: KeptBody | null) {
  if (typeof indexedDB === "undefined") return;
  const db = await open();
  const store = db.transaction(STORE, "readwrite").objectStore(STORE);
  if (!kept || kept.body.length > DEVICE_LIMIT_EACH) return void store.delete(id);
  store.put({ id, ...kept, usedAt: Date.now() } satisfies Row);
  const count = store.count();
  count.onsuccess = () => {
    let extra = count.result - DEVICE_COUNT;
    if (extra <= 0) return;
    const oldest = store.index(BY_USE).openKeyCursor();
    oldest.onsuccess = () => {
      const at = oldest.result;
      if (!at || extra-- <= 0) return;
      store.delete(at.primaryKey);
      at.continue();
    };
  };
}

export async function keptBody(id: string): Promise<KeptBody | null> {
  const here = memory.get(id);
  if (here) {
    remember(id, here);
    return here;
  }
  const stored = await fromDevice(id);
  if (stored) remember(id, stored);
  return stored;
}

export function keepBody(id: string, kept: KeptBody) {
  const unchanged = memory.get(id)?.stamp === kept.stamp;
  remember(id, kept);
  if (!unchanged) void toDevice(id, kept).catch(() => undefined);
}

/** Gone, or no longer theirs to read. */
export function dropBody(id: string) {
  held -= memory.get(id)?.body.length ?? 0;
  memory.delete(id);
  void toDevice(id, null).catch(() => undefined);
}

export function clearKeptBodies() {
  memory.clear();
  held = 0;
  const closing = opening;
  opening = null;
  void closing?.then((db) => db.close()).catch(() => undefined);
  try {
    if (typeof indexedDB !== "undefined") indexedDB.deleteDatabase(KEPT_BODIES_DATABASE);
  } catch {
    // Retried by the next account change.
  }
}
