import { v } from "convex/values";
import type { WithoutSystemFields } from "convex/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { DatabaseReader, DatabaseWriter } from "./_generated/server";
import { storedFidelityMap } from "../shared/fidelity-map-storage";
import { parsePosition, positionCursor, readSweepMark, takeAfter, writeSweepMark } from "./sweepMarks";

/*
 * A Bridge write carries the document Spectra had when it asked for the
 * write, so the acknowledgement can record it as the next merge base. That
 * body can be megabytes, and write requests are read in batches by every
 * claim, scan and conflict check. It lives beside the request instead, read
 * once at acknowledgement and dropped when the request is finished.
 * Requests written before this keep their inline body and are read as-is.
 */

type Fields = WithoutSystemFields<Doc<"bridgeWriteRequests">>;

export type WriteRequestBase = {
  projectionBaseContent?: unknown;
  projectionBaseTextIndex?: string;
  projectionBaseFidelityMap?: unknown;
};

const TERMINAL = new Set(["verified", "failed", "conflicted"]);

export async function insertWriteRequest(db: DatabaseWriter, fields: Fields): Promise<Id<"bridgeWriteRequests">> {
  const { projectionBaseContent, projectionBaseTextIndex, projectionBaseFidelityMap, ...light } = fields;
  const requestId = await db.insert("bridgeWriteRequests", light);
  if (projectionBaseContent !== undefined || projectionBaseTextIndex !== undefined || projectionBaseFidelityMap !== undefined)
    await db.insert("bridgeWriteBases", {
      requestId,
      content: projectionBaseContent,
      textIndex: projectionBaseTextIndex,
      fidelityMap: projectionBaseFidelityMap === undefined ? undefined : storedFidelityMap(projectionBaseFidelityMap),
      createdAt: fields.createdAt,
    });
  return requestId;
}

function hasInline(request: Doc<"bridgeWriteRequests">) {
  return request.projectionBaseContent !== undefined ||
    request.projectionBaseTextIndex !== undefined ||
    request.projectionBaseFidelityMap !== undefined;
}

export async function writeRequestBase(db: DatabaseReader, request: Doc<"bridgeWriteRequests">): Promise<WriteRequestBase> {
  if (hasInline(request)) return {
    projectionBaseContent: request.projectionBaseContent,
    projectionBaseTextIndex: request.projectionBaseTextIndex,
    projectionBaseFidelityMap: request.projectionBaseFidelityMap,
  };
  const row = await db.query("bridgeWriteBases").withIndex("by_request", (q) => q.eq("requestId", request._id)).unique();
  return row ? {
    projectionBaseContent: row.content,
    projectionBaseTextIndex: row.textIndex,
    projectionBaseFidelityMap: row.fidelityMap,
  } : {};
}

/** Frees a finished request's body (sidecar or inline). Returns whether there was one. */
export async function dropWriteRequestBase(db: DatabaseWriter, request: Doc<"bridgeWriteRequests">) {
  const row = await db.query("bridgeWriteBases").withIndex("by_request", (q) => q.eq("requestId", request._id)).unique();
  if (row) await db.delete(row._id);
  if (hasInline(request))
    await db.patch(request._id, { projectionBaseContent: undefined, projectionBaseTextIndex: undefined, projectionBaseFidelityMap: undefined });
  return Boolean(row) || hasInline(request);
}

export function isFinishedWriteRequest(request: Pick<Doc<"bridgeWriteRequests">, "state">) {
  return TERMINAL.has(request.state);
}

/** A finished request's body is freed within the hour, however it finished. */
const FINISHED_GRACE_MS = 60 * 60_000;

/**
 * The sweep walks finished requests (small rows) that finished since its last
 * pass, through `by_state_updated`, and frees their bodies. It never reads the
 * body of a write that is still open, and never reads a finished request
 * twice. An hourly pass usually reads a handful of rows.
 *
 * It used to walk the bodies by age and skip open ones, with `Date.now()` in
 * the index bound: the second page's cursor never matched, so every hour read
 * the same first page of multi-MB bodies again and freed almost nothing.
 */
const SWEEP_MARK = "bridge-write-bases";
const FINISHED_STATES = ["verified", "failed", "conflicted"] as const;
/** Rows read per call. A body is at most 1 MB, so the orphan pass stays well under the 16 MB read limit. */
const SWEEP_PAGE = 10;
const SWEEP_PAGES_PER_RUN = 100;
/** After the finished requests, one pass over bodies whose request is gone (erased accounts before bodies went with them). */
const ORPHAN_STEP = FINISHED_STATES.length;

export const sweepFinishedBases = internalMutation({
  args: { pages: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const mark = await readSweepMark(ctx.db, SWEEP_MARK);
    const cutoff = mark.cutoff ?? Date.now() - FINISHED_GRACE_MS;
    let step = mark.step ?? 0;
    let position = parsePosition(mark.cursor);
    let budget = SWEEP_PAGE;
    let freed = 0;
    let next: { step: number; cursor?: string } | null = null;
    while (step < ORPHAN_STEP) {
      const state = FINISHED_STATES[step];
      const requests = await takeAfter(position, mark.through, budget,
        (at, ct, n) => ctx.db.query("bridgeWriteRequests")
          .withIndex("by_state_updated", (q) => q.eq("state", state).eq("updatedAt", at).gt("_creationTime", ct)).take(n),
        (at, n) => ctx.db.query("bridgeWriteRequests")
          .withIndex("by_state_updated", (q) => q.eq("state", state).gt("updatedAt", at).lte("updatedAt", cutoff)).take(n));
      for (const request of requests) if (await dropWriteRequestBase(ctx.db, request)) freed += 1;
      budget -= requests.length;
      const last = requests.at(-1);
      if (budget <= 0 && last) { next = { step, cursor: positionCursor(last, last.updatedAt) }; break; }
      step += 1;
      position = null;
    }
    // Bodies whose request is gone (an account erased before bodies went
    // with it): read once, with the first full pass (`through` is 0 until it
    // finishes), so open bodies are never read again after that.
    if (!next && step === ORPHAN_STEP && mark.through === 0 && budget > 0) {
      const bases = await takeAfter(position, -1, budget,
        (at, ct, n) => ctx.db.query("bridgeWriteBases").withIndex("by_created", (q) => q.eq("createdAt", at).gt("_creationTime", ct)).take(n),
        (at, n) => ctx.db.query("bridgeWriteBases").withIndex("by_created", (q) => q.gt("createdAt", at).lte("createdAt", cutoff)).take(n));
      for (const row of bases) {
        if (await ctx.db.get(row.requestId)) continue;
        await ctx.db.delete(row._id);
        freed += 1;
      }
      const last = bases.at(-1);
      if (bases.length === budget && last) next = { step, cursor: positionCursor(last, last.createdAt) };
    } else if (!next && step === ORPHAN_STEP && mark.through === 0) {
      next = { step };
    }
    if (!next) {
      await writeSweepMark(ctx.db, SWEEP_MARK, { through: cutoff });
      return { freed, done: true };
    }
    await writeSweepMark(ctx.db, SWEEP_MARK, { through: mark.through, cutoff, step: next.step, cursor: next.cursor });
    const pages = (args.pages ?? 0) + 1;
    // A long backlog stops at the page budget and the next hourly run carries on from the mark.
    if (pages < SWEEP_PAGES_PER_RUN) await ctx.scheduler.runAfter(0, internal.bridgeWriteBase.sweepFinishedBases, { pages });
    return { freed, done: false };
  },
});

/** One-time move of bodies written inline before the sidecar; finished requests just drop theirs. */
export const moveInlineBasesMigration = internalMutation({
  args: {},
  handler: async (ctx) => {
    const key = "write-request-base-sidecar-v1";
    let migration = await ctx.db.query("replicaTruthMigrations").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (migration?.state === "complete") return { state: "complete" as const, moved: 0 };
    const now = Date.now();
    if (!migration) {
      const id = await ctx.db.insert("replicaTruthMigrations", { key, state: "running", scanned: 0, repaired: 0, conflicts: 0, createdAt: now, updatedAt: now });
      migration = await ctx.db.get(id);
    }
    if (!migration) throw new Error("WRITE_BASE_MIGRATION_MISSING");
    const page = await ctx.db.query("bridgeWriteRequests").paginate({ cursor: migration.cursor ?? null, numItems: 20 });
    let moved = 0;
    for (const request of page.page) {
      if (!hasInline(request)) continue;
      if (!isFinishedWriteRequest(request)) {
        const existing = await ctx.db.query("bridgeWriteBases").withIndex("by_request", (q) => q.eq("requestId", request._id)).unique();
        if (!existing) await ctx.db.insert("bridgeWriteBases", {
          requestId: request._id,
          content: request.projectionBaseContent,
          textIndex: request.projectionBaseTextIndex,
          fidelityMap: request.projectionBaseFidelityMap === undefined ? undefined : storedFidelityMap(request.projectionBaseFidelityMap),
          createdAt: request.createdAt,
        });
      }
      await ctx.db.patch(request._id, { projectionBaseContent: undefined, projectionBaseTextIndex: undefined, projectionBaseFidelityMap: undefined });
      moved += 1;
    }
    await ctx.db.patch(migration._id, {
      state: page.isDone ? "complete" : "running",
      cursor: page.isDone ? undefined : page.continueCursor,
      scanned: migration.scanned + page.page.length,
      repaired: migration.repaired + moved,
      updatedAt: Date.now(),
    });
    if (!page.isDone) await ctx.scheduler.runAfter(2_000, internal.bridgeWriteBase.moveInlineBasesMigration, {});
    return { state: page.isDone ? "complete" as const : "running" as const, moved };
  },
});
