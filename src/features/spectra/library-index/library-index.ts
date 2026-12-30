"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useConvex, useConvexAuth, type ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { accountStorageMatches, accountStorageRevision, accountStorageScope } from "@/lib/account-storage-scope";
import { answerFromIndex, INDEX_ANSWER_LIMIT, requestKey, WORKER_THRESHOLD, type IndexRequest, type IndexRow } from "./index-query";
import { deleteIndexDatabase, indexStoreAvailable, readIndex, writeIndex } from "./index-store";
import type { WorkerAnswer, WorkerMessage } from "./index.worker";

/*
 * The Library index on the device (06, "Loading fast"). Opening the Library
 * draws from it at once; then one query asks what changed since the cursor.
 * The rows on screen stay live through their own queries, and every live
 * answer is written back here, so the index is never further behind than the
 * last place the person looked at.
 */

/** Pages are re-read across this much time, so a write that committed late is never missed. */
const OVERLAP_MS = 10_000;
/** A catch-up runs at most this often while the Library is open. */
const CATCH_UP_EVERY_MS = 60_000;
/** Slower than this to build, and the device is treated as weak. */
const SLOW_BUILD_MS = 1_500;
const WEAK_KEY = "spectra.library.index.weak";
const PERSIST_AFTER_MS = 800;

type Listener = () => void;

/** Drops what only a flat listing carries, so a row is stored once. */
function stored(row: IndexRow): IndexRow {
  if (!row.parentPath) return row;
  const copy = { ...row };
  delete copy.parentPath;
  return copy;
}

function sameRow(a: IndexRow | undefined, b: IndexRow) {
  return a !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

/** Devices with 2 GB of memory or less, or that built slowly once, keep only what they've looked at. */
function weakDevice() {
  if (typeof navigator !== "undefined") {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof memory === "number" && memory <= 2) return true;
  }
  try {
    return window.localStorage.getItem(WEAK_KEY) === "1";
  } catch {
    return false;
  }
}

export class LibraryIndex {
  private rows = new Map<string, IndexRow>();
  private listeners = new Set<Listener>();
  private owner: string | null = null;
  private loading: Promise<void> | null = null;
  private catching: Promise<void> | null = null;
  private lastCatchUp = 0;
  private worker: Worker | null = null;
  private asks = new Map<number, { request: IndexRequest; limit: number; resolve: (answer: IndexRow[]) => void }>();
  private nextAsk = 1;
  private pending = { upsert: new Map<string, IndexRow>(), remove: new Set<string>() };
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  version = 0;
  /** True once the device's copy has been read, whether or not it held anything. */
  ready = false;
  weak = false;

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  get size() {
    return this.rows.size;
  }

  private changed() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private post(message: WorkerMessage) {
    this.worker?.postMessage(message);
  }

  private ensureWorker() {
    if (this.worker || this.rows.size <= WORKER_THRESHOLD || typeof Worker === "undefined") return;
    try {
      this.worker = new Worker(new URL("./index.worker.ts", import.meta.url), { type: "module", name: "spectra-library-index" });
      this.worker.onmessage = (event: MessageEvent<WorkerAnswer>) => {
        this.asks.get(event.data.id)?.resolve(event.data.answer);
        this.asks.delete(event.data.id);
      };
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
        // The page answers what the worker was asked.
        for (const ask of this.asks.values()) ask.resolve(answerFromIndex(this.rows, ask.request, ask.limit));
        this.asks.clear();
      };
      this.post({ type: "load", rows: [...this.rows.values()] });
    } catch {
      this.worker = null;
    }
  }

  /** Reads the device's copy for the signed-in account. */
  open() {
    const owner = typeof window === "undefined" ? null : accountStorageScope();
    if (!owner) return Promise.resolve();
    if (owner === this.owner && this.loading) return this.loading;
    this.reset(owner);
    this.weak = weakDevice();
    const revision = accountStorageRevision();
    this.loading = (async () => {
      if (!this.weak && indexStoreAvailable()) {
        const copy = await readIndex(owner).catch(() => null);
        if (copy && accountStorageMatches(revision) && this.owner === owner) {
          for (const row of copy.rows) this.rows.set(row.nodeId, row);
          this.cursor = copy.meta.cursor;
        }
      }
      this.ready = true;
      this.ensureWorker();
      this.changed();
    })();
    return this.loading;
  }

  private cursor: number | null = null;

  /** From when to ask what changed, where this device holds the whole Library; null where it doesn't. */
  get since() {
    return this.ready && !this.weak && this.rows.size > 0 ? this.cursor : null;
  }

  private reset(owner: string | null) {
    this.owner = owner;
    this.rows = new Map();
    this.cursor = null;
    this.ready = false;
    this.lastCatchUp = 0;
    this.catching = null;
    this.pending = { upsert: new Map(), remove: new Set() };
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.worker?.terminate();
    this.worker = null;
    for (const ask of this.asks.values()) ask.resolve([]);
    this.asks.clear();
  }

  /** Forget everything: sign-out, or another account. */
  clear() {
    this.reset(null);
    this.loading = null;
    deleteIndexDatabase();
    this.changed();
  }

  private persistSoon() {
    if (this.weak || !this.owner || !indexStoreAvailable() || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      const { upsert, remove } = this.pending;
      this.pending = { upsert: new Map(), remove: new Set() };
      if (!this.owner || (!upsert.size && !remove.size)) return;
      void writeIndex({ owner: this.owner, upsert: [...upsert.values()], remove: [...remove] }).catch(() => undefined);
    }, PERSIST_AFTER_MS);
  }

  /** Rows a live query just answered with. */
  upsert(rows: readonly IndexRow[]) {
    if (!this.owner) return;
    const fresh: IndexRow[] = [];
    for (const raw of rows) {
      const row = stored(raw);
      if (sameRow(this.rows.get(row.nodeId), row)) continue;
      this.rows.set(row.nodeId, row);
      this.pending.upsert.set(row.nodeId, row);
      this.pending.remove.delete(row.nodeId);
      fresh.push(row);
    }
    if (!fresh.length) return;
    this.post({ type: "upsert", rows: fresh });
    this.ensureWorker();
    this.persistSoon();
    this.changed();
  }

  /** Rows a complete live answer no longer holds. */
  remove(ids: readonly string[]) {
    const gone = ids.filter((id) => this.rows.delete(id));
    if (!gone.length) return;
    for (const id of gone) {
      this.pending.upsert.delete(id);
      this.pending.remove.add(id);
    }
    this.post({ type: "remove", ids: gone });
    this.persistSoon();
    this.changed();
  }

  /** Asks once what changed since the cursor; a full reload comes in pages of 500. */
  catchUp(client: ConvexReactClient, { force = false } = {}) {
    if (this.weak || !this.owner) return Promise.resolve();
    if (this.catching) return this.catching;
    if (!force && Date.now() - this.lastCatchUp < CATCH_UP_EVERY_MS) return Promise.resolve();
    const owner = this.owner;
    const revision = accountStorageRevision();
    const startedAt = performance.now();
    const firstBuild = this.rows.size === 0;
    this.catching = (async () => {
      await this.loading;
      let since = this.cursor ?? undefined;
      let cursor: string | null = null;
      let at: number | null = null;
      let reload = false;
      const incoming: IndexRow[] = [];
      let removed: string[] = [];
      for (let page = 0; page < 200; page++) {
        const answer: FunctionReturnType<typeof api.libraryIndex.changesSince> = await client.query(api.libraryIndex.changesSince, { since, paginationOpts: { cursor, numItems: 500 } });
        if (!accountStorageMatches(revision) || this.owner !== owner) return;
        if (page === 0) {
          at = answer.at;
          reload = answer.reload;
          removed = answer.removed;
          if (reload) since = undefined;
        }
        incoming.push(...(answer.page as IndexRow[]));
        if (answer.isDone) break;
        cursor = answer.continueCursor;
      }
      const next = reload ? new Map<string, IndexRow>() : new Map(this.rows);
      for (const id of removed) next.delete(id);
      for (const row of incoming) next.set(row.nodeId, row);
      this.rows = next;
      this.cursor = at === null ? null : at - OVERLAP_MS;
      this.lastCatchUp = Date.now();
      this.post({ type: "load", rows: [...next.values()] });
      this.ensureWorker();
      this.changed();
      if (firstBuild && performance.now() - startedAt > SLOW_BUILD_MS) {
        try {
          window.localStorage.setItem(WEAK_KEY, "1");
        } catch {
          // Storage can be unavailable; the device simply stays on the full index.
        }
      }
      if (indexStoreAvailable())
        await writeIndex(
          reload
            ? { owner, reset: true, upsert: [...next.values()], cursor: this.cursor }
            : { owner, upsert: incoming, remove: removed, cursor: this.cursor },
        ).catch(() => undefined);
    })()
      .catch(() => undefined)
      .finally(() => {
        this.catching = null;
      });
    return this.catching;
  }

  /** The Library's own row for a work (not a link to it), with the folders above it, when the index holds it. */
  workNode(workId: string): IndexRow | undefined {
    for (const row of this.rows.values()) {
      if (row.kind !== "work" || row.sourceId !== workId || row.trashedAt !== undefined) continue;
      const parentPath: string[] = [];
      for (let parent = row.parentId ? this.rows.get(row.parentId) : undefined; parent && parentPath.length < 32; parent = parent.parentId ? this.rows.get(parent.parentId) : undefined)
        parentPath.unshift(parent.name);
      return { ...row, parentPath };
    }
    return undefined;
  }

  private spacesAt = -1;
  private spacesKept: Array<{ nodeId: string; workspaceId?: string; name: string }> = [];
  /** The spaces of this Library, to be named in a search. The same list until the index changes them. */
  spaces() {
    if (this.spacesAt === this.version) return this.spacesKept;
    this.spacesAt = this.version;
    const now = [...this.rows.values()]
      .filter((row) => row.kind === "workspace" && row.trashedAt === undefined && row.workspace?.status !== "archived")
      .map((row) => ({ nodeId: row.nodeId, ...(row.workspace?.workspaceId ? { workspaceId: row.workspace.workspaceId } : {}), name: row.name }));
    if (JSON.stringify(now) !== JSON.stringify(this.spacesKept)) this.spacesKept = now;
    return this.spacesKept;
  }

  /** An answer now, from the page, for an index small enough. */
  answerNow(request: IndexRequest, limit = INDEX_ANSWER_LIMIT) {
    return answerFromIndex(this.rows, request, limit);
  }

  /** An answer from the worker once the index is large. */
  answerLater(request: IndexRequest, limit = INDEX_ANSWER_LIMIT) {
    if (!this.worker) return Promise.resolve(this.answerNow(request, limit));
    const id = this.nextAsk++;
    return new Promise<IndexRow[]>((resolve) => {
      this.asks.set(id, { request, limit, resolve });
      this.post({ type: "ask", id, request, limit });
    });
  }

  get usesWorker() {
    return this.worker !== null;
  }
}

export const libraryIndex = new LibraryIndex();
const NO_SPACES: ReturnType<LibraryIndex["spaces"]> = [];

/** Forget the device's index (account-storage.ts calls this on every account change). */
export function clearLibraryIndex() {
  libraryIndex.clear();
}

/**
 * An answer from the index while the live query loads: null until the device's
 * copy is read, or when the index has nothing to say. Pass null to ask nothing.
 */
export function useIndexAnswer(request: IndexRequest | null, limit = INDEX_ANSWER_LIMIT): IndexRow[] | null {
  const version = useSyncExternalStore(libraryIndex.subscribe, libraryIndex.getVersion, () => 0);
  const key = request ? requestKey(request) : null;
  // The key stands for the request: equal requests are the same question.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => request, [key]);
  const [late, setLate] = useState<{ key: string; version: number; answer: IndexRow[] } | null>(null);
  const large = libraryIndex.usesWorker;
  const now = useMemo(
    () => (stable && libraryIndex.ready && !large ? libraryIndex.answerNow(stable, limit) : null),
    // The version marks every change to the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stable, version, large, limit],
  );
  useEffect(() => {
    if (!stable || !key || !large || !libraryIndex.ready) return;
    let live = true;
    void libraryIndex.answerLater(stable, limit).then((answer) => {
      if (live) setLate({ key, version, answer });
    });
    return () => {
      live = false;
    };
  }, [stable, key, version, large, limit]);
  if (!stable || !libraryIndex.ready || libraryIndex.size === 0) return null;
  if (!large) return now;
  return late && late.key === key ? late.answer : null;
}

/** From when the device's whole copy of the Library stands, or null without one. */
export const useIndexSince = () => useSyncExternalStore(libraryIndex.subscribe, () => libraryIndex.since, () => null);

/** The spaces on this device, by name (understand.ts). */
export const useIndexedSpaces = () => useSyncExternalStore(libraryIndex.subscribe, () => libraryIndex.spaces(), () => NO_SPACES);

/** While the Library is open: one catch-up now, and again when the window comes back (at most once a minute). */
export function useLibraryIndexCatchUp() {
  const client = useConvex();
  const { isAuthenticated } = useConvexAuth();
  useEffect(() => {
    if (!isAuthenticated) return;
    void libraryIndex.open().then(() => libraryIndex.catchUp(client));
    const again = () => {
      if (document.visibilityState === "visible") void libraryIndex.catchUp(client);
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [client, isAuthenticated]);
}
