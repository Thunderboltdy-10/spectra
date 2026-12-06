/**
 * The semantic indexer: debounced queue dispatch, per-item re-index (embedding only changed
 * chunks), purge, and a resumable, rate-limited, idempotent backfill.
 *
 * Mutations here never do network work; `reindexItem` is the only action and it embeds through
 * ./embeddingProvider. A provider outage keeps full-text chunks current and retries vectors later.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { storedBytes } from "./blobStore";
import { internalAction, internalMutation, internalQuery } from "./functions";
import { embeddingConfig, embeddingVersion, requestEmbeddings, validEmbeddingVector } from "./embeddingProvider";
import { enqueueClaimEmbedding } from "./memory";
import { lexicalKeysFor, vectorKeysFor, vSemanticKind } from "./semanticKeys";
import { enqueueSemanticItem, scheduleSemanticDispatch } from "./semanticQueue";
import { loadSourceDoc, sourceFor, sourceIndexable, type DurableContent, type LoadedSource } from "./semanticSources";
import { chunkDrafts, finalizeChunks, sha256Hex } from "../shared/semantic-chunks";
import { centroid } from "../shared/semantic-ranking";
import { INDEXED_SEMANTIC_KINDS, type IndexedSemanticKind } from "../shared/semantic-types";
import { platformStopped } from "./platformControls";

const CONCURRENCY = 4;
const LEASE_MS = 3 * 60_000;
const APPLY_PAGE = 48;
const MAX_ATTEMPTS = 6;
/** Chunk rows read per item; above MAX_CHUNKS_PER_ITEM so stale rows are always seen. */
const MAX_STORED_CHUNKS = 400;
const BACKFILL_MAX_WAITING = 200;
const BACKFILL_STEP_MS = 2_000;
const BACKFILL_FULL_QUEUE_MS = 30_000;
const RECOVER_PAGE = 25;
const RECOVER_AFTER_MS = 30 * 60_000;
const RECOVER_SCAN = 200;
export const MAX_RECOVERIES = 4;
/** Recovery n waits RECOVER_AFTER_MS × 4ⁿ after the last try (30 min, 2 h, 8 h, 32 h), then stops. */
export function recoveryDue(recoveries: number, indexedAt: number, now: number) {
  return recoveries < MAX_RECOVERIES && now - indexedAt >= RECOVER_AFTER_MS * 4 ** recoveries;
}

const vKind = vSemanticKind;

// ---------------------------------------------------------------------------------------------
// Dispatch

/** Work due this soon starts with the work due now, so a sync's burst of saves shares one dispatch. */
const DUE_EARLY_MS = 10_000;

/** Leases due rows up to the free capacity and starts their re-index actions. */
async function startDue(ctx: MutationCtx, now: number) {
  const active = await ctx.db.query("semanticIndexQueue")
    .withIndex("by_status_due", (q) => q.eq("status", "running").gt("dueAt", now)).take(CONCURRENCY);
  let capacity = CONCURRENCY - active.length;
  let started = 0;
  if (capacity > 0) {
    // Expired leases first: their actions died, and the rows are the oldest work.
    const expired = await ctx.db.query("semanticIndexQueue")
      .withIndex("by_status_due", (q) => q.eq("status", "running").lte("dueAt", now)).take(capacity);
    const due = expired.length < capacity
      ? await ctx.db.query("semanticIndexQueue")
        .withIndex("by_status_due", (q) => q.eq("status", "waiting").lte("dueAt", now + DUE_EARLY_MS)).take(capacity - expired.length)
      : [];
    for (const row of [...expired, ...due]) {
      const leaseOwner = crypto.randomUUID();
      await ctx.db.patch(row._id, { status: "running", leaseOwner, dueAt: now + LEASE_MS });
      await ctx.scheduler.runAfter(0, internal.semanticIndex.reindexItem, { queueId: row._id, leaseOwner });
      started += 1;
      capacity -= 1;
    }
  }
  return { started, full: capacity <= 0 };
}

/**
 * The next dispatch, only for work nothing is already on its way to. While every
 * slot is busy nothing polls: each finished job starts the next one itself, and
 * the maintenance cron re-dispatches the leases of actions that died.
 */
async function scheduleFollowUp(ctx: MutationCtx, now: number, state: { full: boolean }) {
  if (state.full) return;
  const next = await ctx.db.query("semanticIndexQueue")
    .withIndex("by_status_due", (q) => q.eq("status", "waiting")).first();
  if (next) await scheduleSemanticDispatch(ctx, Math.max(next.dueAt, now + 1_000));
}

export const dispatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ started: number }> => {
    const now = Date.now();
    const state = await startDue(ctx, now);
    await scheduleFollowUp(ctx, now, state);
    return { started: state.started };
  },
});

/**
 * A finished job hands its slot to the next due one through a dispatch of its
 * own: leasing inside the finishing mutation read the whole due range, so jobs
 * finishing together (and every save queueing an item) conflicted with it and
 * re-ran it, chunks and all.
 */
async function continueQueue(ctx: MutationCtx) {
  await ctx.scheduler.runAfter(0, internal.semanticIndex.dispatch, {});
}


async function leasedRow(ctx: { db: MutationCtx["db"] } | { db: QueryCtx["db"] },
  queueId: Id<"semanticIndexQueue">, leaseOwner: string) {
  const row = await ctx.db.get(queueId);
  return row && row.status === "running" && row.leaseOwner === leaseOwner ? row : null;
}

// ---------------------------------------------------------------------------------------------
// Source loading (through the registry in ./semanticSources)

type SourcePayload = { exists: false } | (LoadedSource & { exists: true });

/**
 * The leased job, its source and the digest of the item's last complete index,
 * or null once the lease is lost. The stored chunks (with their vectors, most
 * of an item's bytes) are read only when the new index differs: see storedChunks.
 */
export const leasedSource = internalQuery({
  args: { queueId: v.id("semanticIndexQueue"), leaseOwner: v.string() },
  handler: async (ctx, args): Promise<{ kind: IndexedSemanticKind; itemId: string; source: SourcePayload; indexDigest?: string } | null> => {
    const row = await leasedRow(ctx, args.queueId, args.leaseOwner);
    if (!row) return null;
    const source = await loadSourcePayload(ctx, row.itemKind, row.itemId);
    const item = source.exists ? await indexedItem(ctx, row.itemKind, row.itemId) : null;
    return { kind: row.itemKind, itemId: row.itemId, source, ...(item?.indexDigest ? { indexDigest: item.indexDigest } : {}) };
  },
});

async function loadSourcePayload(ctx: QueryCtx, kind: IndexedSemanticKind, itemId: string): Promise<SourcePayload> {
  const source = sourceFor(kind);
  const doc = await loadSourceDoc(ctx, kind, itemId);
  if (!doc || !(await sourceIndexable(ctx, kind, doc))) return { exists: false };
  return { ...await source.load(ctx, doc), exists: true };
}

function indexedItem(ctx: { db: QueryCtx["db"] }, kind: IndexedSemanticKind, itemId: string) {
  return ctx.db.query("semanticItems").withIndex("by_item", (q) => q.eq("itemKind", kind).eq("itemId", itemId)).unique();
}

type ExistingChunk = { chunkKey: string; contentHash: string; embeddingVersion?: string; hasEmbedding: boolean };

/** What each stored chunk holds, for an index that changed: which chunks need a new vector. */
export const storedChunks = internalQuery({
  args: { kind: vKind, itemId: v.string() },
  handler: async (ctx, { kind, itemId }): Promise<ExistingChunk[]> =>
    (await ctx.db.query("semanticChunks").withIndex("by_item", (q) => q.eq("itemKind", kind).eq("itemId", itemId)).take(MAX_STORED_CHUNKS))
      .map((chunk) => ({ chunkKey: chunk.chunkKey, contentHash: chunk.contentHash, embeddingVersion: chunk.embeddingVersion,
        hasEmbedding: Boolean(chunk.embedding) })),
});

/**
 * Everything one complete index writes, as one digest: the chunks (but not
 * their vectors, which follow from the text and the embedding version), the
 * item's facts and audience. A re-index that comes to the same digest has
 * nothing to write.
 */
export async function indexDigestOf(input: { embeddingVersion: string | undefined; title: string; subtype?: string;
  scope: Infer<typeof vScope>; lineageIds: string[]; workspaceId?: string; timeAt?: number; mirrors?: string;
  chunks: Array<Omit<Infer<typeof vChunk>, "embedding">> }) {
  const scope = input.scope;
  return (await sha256Hex(JSON.stringify([
    input.embeddingVersion ?? null, input.title.slice(0, 300), input.subtype ?? null,
    [scope.ownerAccountId ?? null, scope.schoolId ?? null, scope.workspaceKeys, scope.audienceKey ?? null, scope.grantable ?? null],
    input.lineageIds, input.workspaceId ?? null, input.timeAt ?? null, input.mirrors ?? null,
    input.chunks.map((chunk) => [chunk.chunkKey, chunk.ordinal, chunk.label ?? null, chunk.regionId ?? null, chunk.messageId ?? null,
      chunk.ownerOnly ?? null, chunk.text, chunk.searchText, chunk.contentHash]),
  ]))).slice(0, 32);
}

async function resolveDurable(ctx: ActionCtx, durable: DurableContent) {
  const blob = await storedBytes(ctx, durable);
  if (!blob || blob.size !== durable.byteLength) return undefined;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (digest !== durable.digest) return undefined;
  const body = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  return durable.path === "content" ? body.content : body;
}

// ---------------------------------------------------------------------------------------------
// Re-index one item

const vChunk = v.object({
  chunkKey: v.string(), ordinal: v.number(), label: v.optional(v.string()), regionId: v.optional(v.string()),
  messageId: v.optional(v.string()), ownerOnly: v.optional(v.boolean()), text: v.string(), searchText: v.string(), contentHash: v.string(),
  /** New vector for a changed chunk; absent keeps the stored vector when the hash is unchanged. */
  embedding: v.optional(v.array(v.float64())),
});
const vScope = v.object({
  ownerAccountId: v.optional(v.id("accounts")), schoolId: v.optional(v.id("schools")),
  workspaceKeys: v.array(v.string()), audienceKey: v.optional(v.string()), grantable: v.optional(v.boolean()),
});

export const reindexItem = internalAction({
  args: { queueId: v.id("semanticIndexQueue"), leaseOwner: v.string() },
  handler: async (ctx, args): Promise<{ status: string }> => {
    const job = await ctx.runQuery(internal.semanticIndex.leasedSource, args);
    if (!job) return { status: "lease_lost" };
    const source = job.source;
    if (!source.exists) {
      await ctx.runMutation(internal.semanticIndex.purgeItem, { ...args, kind: job.kind, itemId: job.itemId });
      return { status: "purged" };
    }
    let input = source.input;
    if (source.durable && input.builder === "artifact")
      input = { ...input, content: await resolveDurable(ctx, source.durable).catch(() => undefined) };
    const chunks = await finalizeChunks(source.title, chunkDrafts(input));
    const config = embeddingConfig();
    const lineageIds = source.lineageIds.slice(0, 50);
    const indexDigest = await indexDigestOf({ embeddingVersion: config?.version, title: source.title, subtype: source.subtype,
      scope: source.scope, lineageIds, workspaceId: source.workspaceId, timeAt: source.timeAt, mirrors: source.mirrors, chunks });
    // A save that changed nothing the index holds (a move, a stamp, the same text)
    // writes no chunk and keeps the item's generation, so Related stays cached.
    if (indexDigest === job.indexDigest) {
      await ctx.runMutation(internal.semanticIndex.finishUnchanged, { ...args, kind: job.kind, itemId: job.itemId, indexDigest,
        sourceUpdatedAt: source.sourceUpdatedAt });
      return { status: "unchanged" };
    }
    const stored = await ctx.runQuery(internal.semanticIndex.storedChunks, { kind: job.kind, itemId: job.itemId });
    const existing = new Map(stored.map((chunk) => [chunk.chunkKey, chunk]));
    const stale = chunks.filter((chunk) => {
      const stored = existing.get(chunk.chunkKey);
      return !config || !stored || stored.contentHash !== chunk.contentHash || stored.embeddingVersion !== config.version || !stored.hasEmbedding;
    });
    const vectors = new Map<string, number[]>();
    let failure: { code: string; retryable: boolean } | undefined;
    if (config && stale.length) {
      const result = await requestEmbeddings(stale.map((chunk) => chunk.embedText), { attempts: 2, retryTimeouts: true, timeoutMs: 20_000 });
      if (result.ok) stale.forEach((chunk, index) => vectors.set(chunk.chunkKey, result.vectors[index]!));
      else failure = { code: result.code, retryable: result.retryable };
    }
    const rows = chunks.map((chunk) => ({
      chunkKey: chunk.chunkKey, ordinal: chunk.ordinal, label: chunk.label, regionId: chunk.regionId, messageId: chunk.messageId,
      ownerOnly: chunk.ownerOnly, text: chunk.text, searchText: chunk.searchText, contentHash: chunk.contentHash,
      embedding: vectors.get(chunk.chunkKey),
    }));
    // Most items fit one page, which the finishing mutation writes itself.
    const inline = rows.length <= APPLY_PAGE;
    for (let start = 0; !inline && start < rows.length; start += APPLY_PAGE) {
      const applied = await ctx.runMutation(internal.semanticIndex.applyChunks, { ...args, kind: job.kind, itemId: job.itemId,
        title: source.title, scope: source.scope, embeddingVersion: config?.version, chunks: rows.slice(start, start + APPLY_PAGE) });
      if (!applied) return { status: "lease_lost" };
    }
    await ctx.runMutation(internal.semanticIndex.finalizeItem, { ...args, kind: job.kind, itemId: job.itemId,
      ...(inline ? { embeddingVersion: config?.version, chunks: rows } : {}),
      title: source.title, subtype: source.subtype, scope: source.scope, lineageIds, indexDigest,
      workspaceId: source.workspaceId, timeAt: source.timeAt, mirrors: source.mirrors,
      sourceUpdatedAt: source.sourceUpdatedAt, keepKeys: chunks.map((chunk) => chunk.chunkKey),
      // The body without the title, so a renamed copy ("Notes (copy)") is still recognised as a copy.
      contentDigest: (await sha256Hex(chunks.map((chunk) => `${chunk.label ?? ""}\n${chunk.text}`).join("\u0000"))).slice(0, 32),
      embeddingState: !config ? "disabled" : failure ? "pending" : "complete", failure });
    return { status: failure ? `embedding_${failure.code}` : "indexed" };
  },
});

export const applyChunks = internalMutation({
  args: { queueId: v.id("semanticIndexQueue"), leaseOwner: v.string(), kind: vKind, itemId: v.string(), title: v.string(),
    scope: vScope, embeddingVersion: v.optional(v.string()), chunks: v.array(vChunk) },
  handler: async (ctx, args): Promise<boolean> => {
    if (!(await leasedRow(ctx, args.queueId, args.leaseOwner))) return false;
    await writeChunks(ctx, args);
    return true;
  },
});

async function writeChunks(ctx: MutationCtx, args: { kind: IndexedSemanticKind; itemId: string; title: string;
  scope: Infer<typeof vScope>; embeddingVersion?: string; chunks: Array<Infer<typeof vChunk>> }) {
    const now = Date.now();
    const title = args.title.slice(0, 300);
    for (const chunk of args.chunks) {
      const stored = await ctx.db.query("semanticChunks")
        .withIndex("by_item", (q) => q.eq("itemKind", args.kind).eq("itemId", args.itemId).eq("chunkKey", chunk.chunkKey)).unique();
      const freshVector = chunk.embedding && validEmbeddingVector(chunk.embedding) ? chunk.embedding : undefined;
      const keepVector = !freshVector && stored?.contentHash === chunk.contentHash && stored.embedding && stored.embeddingVersion === args.embeddingVersion
        ? stored.embedding : undefined;
      const embedding = freshVector ?? keepVector;
      const version = embedding ? args.embeddingVersion : undefined;
      const ownerOnly = chunk.ownerOnly ? true : undefined;
      const fields = { title, ...lexicalKeysFor(args.scope, ownerOnly), ownerOnly, ordinal: chunk.ordinal, label: chunk.label,
        regionId: chunk.regionId, messageId: chunk.messageId, text: chunk.text, searchText: chunk.searchText,
        contentHash: chunk.contentHash, embedding, embeddingVersion: version,
        ...vectorKeysFor(version, args.kind, args.itemId, args.scope, ownerOnly) };
      if (!stored) {
        await ctx.db.insert("semanticChunks", { itemKind: args.kind, itemId: args.itemId, chunkKey: chunk.chunkKey, ...fields, updatedAt: now });
        continue;
      }
      const { embedding: storedEmbedding, ...storedRest } = stored;
      const { embedding: nextEmbedding, ...nextRest } = fields;
      const same = storedEmbedding === nextEmbedding &&
        (Object.keys(nextRest) as Array<keyof typeof nextRest>).every((key) => storedRest[key] === nextRest[key]);
      if (!same) await ctx.db.patch(stored._id, { ...fields, updatedAt: now });
    }
}

/**
 * The item's embedding in words: the passages nearest its centroid, so an
 * agent told only a title knows what the work is about without reading it.
 * Without vectors, the first passages stand in. Computed once per index.
 */
function aboutInWords(chunks: Doc<"semanticChunks">[], center: number[] | undefined, version: string | null | undefined) {
  if (!chunks.length) return undefined;
  const norm = (vector: number[]) => Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  const centerNorm = center ? norm(center) : 1;
  const scored = chunks.map((chunk, index) => {
    const vector = chunk.embedding && chunk.embeddingVersion === version ? chunk.embedding : undefined;
    const score = center && vector
      ? vector.reduce((sum, value, at) => sum + value * (center[at] ?? 0), 0) / (norm(vector) * centerNorm)
      : -index;
    return { chunk, score };
  }).sort((left, right) => right.score - left.score);
  const labels = [...new Set(scored.map(({ chunk }) => chunk.label?.replace(/\s+/g, " ").trim()).filter((label): label is string => Boolean(label)))]
    .slice(0, 4);
  const lead = scored[0]!.chunk.text.replace(/\s+/g, " ").trim();
  const sentence = (lead.match(/^.{20,180}?[.!?](?=\s|$)/)?.[0] ?? lead.slice(0, 160)).trim();
  const words = [labels.length ? labels.join("; ") : "", sentence].filter(Boolean).join(" — ");
  return words ? words.slice(0, 260) : undefined;
}

export const finalizeItem = internalMutation({
  args: { queueId: v.id("semanticIndexQueue"), leaseOwner: v.string(), kind: vKind, itemId: v.string(), title: v.string(),
    subtype: v.optional(v.string()), scope: vScope, lineageIds: v.array(v.string()), sourceUpdatedAt: v.number(),
    workspaceId: v.optional(v.id("spectraWorkspaces")), timeAt: v.optional(v.number()), mirrors: v.optional(v.string()),
    keepKeys: v.array(v.string()), contentDigest: v.string(), indexDigest: v.optional(v.string()),
    embeddingState: v.union(v.literal("complete"), v.literal("pending"), v.literal("disabled")),
    failure: v.optional(v.object({ code: v.string(), retryable: v.boolean() })),
    /** The chunks themselves when they fit one page; a larger item's arrive through applyChunks first. */
    embeddingVersion: v.optional(v.string()), chunks: v.optional(v.array(vChunk)) },
  handler: async (ctx, args): Promise<void> => {
    const row = await leasedRow(ctx, args.queueId, args.leaseOwner);
    if (!row) return;
    if (args.chunks?.length)
      await writeChunks(ctx, { kind: args.kind, itemId: args.itemId, title: args.title, scope: args.scope,
        embeddingVersion: args.embeddingVersion, chunks: args.chunks });
    const now = Date.now();
    const keep = new Set(args.keepKeys);
    const chunks = await ctx.db.query("semanticChunks").withIndex("by_item", (q) => q.eq("itemKind", args.kind).eq("itemId", args.itemId))
      .take(MAX_STORED_CHUNKS);
    const version = embeddingVersion();
    const vectors: number[][] = [];
    const kept: Doc<"semanticChunks">[] = [];
    for (const chunk of chunks) {
      if (!keep.has(chunk.chunkKey)) await ctx.db.delete(chunk._id);
      else {
        kept.push(chunk);
        if (chunk.embedding && chunk.embeddingVersion === version) vectors.push(chunk.embedding);
      }
    }
    const complete = args.embeddingState === "complete" && vectors.length === args.keepKeys.length;
    const itemCentroid = version && vectors.length ? centroid(vectors) : undefined;
    // Owner-only passages (quiz answers) never describe the work to anyone.
    const about = aboutInWords(kept.filter((chunk) => !chunk.ownerOnly), itemCentroid, version);
    const embeddingState = args.embeddingState === "disabled" ? "disabled" as const : complete ? "complete" as const : "pending" as const;
    const fields = { schoolId: args.scope.schoolId, ownerAccountId: args.scope.ownerAccountId, title: args.title.slice(0, 300),
      subtype: args.subtype, contentDigest: args.contentDigest, lineageIds: args.lineageIds, sourceUpdatedAt: args.sourceUpdatedAt,
      workspaceId: args.workspaceId, timeAt: args.timeAt, mirrors: args.mirrors,
      indexedAt: now, chunkCount: args.keepKeys.length, ...(about ? { about } : {}), embeddingVersion: itemCentroid ? version! : undefined,
      embeddingState, centroid: itemCentroid,
      // Only a finished index is one a later re-index may match; a pending one still owes vectors.
      indexDigest: embeddingState === "pending" ? undefined : args.indexDigest,
      ...vectorKeysFor(itemCentroid ? version! : undefined, args.kind, args.itemId, args.scope) };
    const item = await indexedItem(ctx, args.kind, args.itemId);
    // A new outcome starts the recovery count over.
    if (item) await ctx.db.patch(item._id, { ...fields, recoveries: fields.embeddingState === "pending" ? item.recoveries : undefined });
    else await ctx.db.insert("semanticItems", { itemKind: args.kind, itemId: args.itemId, ...fields });
    await settleJob(ctx, row, now, args.failure);
  },
});

/** The leased row after its job: again if a save came in meanwhile, later after a retryable failure, else gone. */
async function settleJob(ctx: MutationCtx, row: Doc<"semanticIndexQueue">, now: number, failure?: { retryable: boolean }) {
  if (row.rerun) {
    await ctx.db.patch(row._id, { status: "waiting", rerun: false, leaseOwner: undefined, attempts: 0, dueAt: now + 2_000,
      firstQueuedAt: now, lastTouchedAt: now });
  } else if (failure?.retryable && row.attempts + 1 < MAX_ATTEMPTS) {
    const backoff = Math.min(30 * 60_000, 30_000 * 2 ** row.attempts);
    await ctx.db.patch(row._id, { status: "waiting", leaseOwner: undefined, attempts: row.attempts + 1, dueAt: now + backoff,
      firstQueuedAt: now, lastTouchedAt: now });
  } else await ctx.db.delete(row._id);
  await continueQueue(ctx);
}

/**
 * A re-index that came to the stored digest: only the source's time moves
 * (search orders recent work by it). The item keeps its generation, so its
 * Related neighbours stay cached. If the item changed under the job, it runs again.
 */
export const finishUnchanged = internalMutation({
  args: { queueId: v.id("semanticIndexQueue"), leaseOwner: v.string(), kind: vKind, itemId: v.string(), indexDigest: v.string(),
    sourceUpdatedAt: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const row = await leasedRow(ctx, args.queueId, args.leaseOwner);
    if (!row) return;
    const now = Date.now();
    const item = await indexedItem(ctx, args.kind, args.itemId);
    if (item?.indexDigest !== args.indexDigest) {
      await ctx.db.patch(row._id, { status: "waiting", rerun: false, leaseOwner: undefined, dueAt: now, lastTouchedAt: now });
      await continueQueue(ctx);
      return;
    }
    if (item.sourceUpdatedAt !== args.sourceUpdatedAt) await ctx.db.patch(item._id, { sourceUpdatedAt: args.sourceUpdatedAt });
    await settleJob(ctx, row, now);
  },
});

export const purgeItem = internalMutation({
  args: { queueId: v.id("semanticIndexQueue"), leaseOwner: v.string(), kind: vKind, itemId: v.string() },
  handler: async (ctx, args): Promise<void> => {
    const row = await leasedRow(ctx, args.queueId, args.leaseOwner);
    if (!row) return;
    await purgeItemRows(ctx, args.kind, args.itemId);
    if (row.rerun) await ctx.db.patch(row._id, { status: "waiting", rerun: false, leaseOwner: undefined, dueAt: Date.now() });
    else await ctx.db.delete(row._id);
    await continueQueue(ctx);
  },
});

export async function purgeItemRows(ctx: MutationCtx, kind: IndexedSemanticKind, itemId: string) {
  for (const chunk of await ctx.db.query("semanticChunks").withIndex("by_item", (q) => q.eq("itemKind", kind).eq("itemId", itemId)).take(MAX_STORED_CHUNKS))
    await ctx.db.delete(chunk._id);
  const item = await ctx.db.query("semanticItems").withIndex("by_item", (q) => q.eq("itemKind", kind).eq("itemId", itemId)).unique();
  if (item) await ctx.db.delete(item._id);
}

// ---------------------------------------------------------------------------------------------
// Backfill: `npx convex run semanticIndex:startBackfill` (resumable, rate-limited, idempotent).
// Phases: every registered kind, then a sweep of index rows whose source vanished, then memory
// claims that lack a current-version vector.

const PHASES = [...INDEXED_SEMANTIC_KINDS, "sweep", "memory", "done"] as const;
type Phase = (typeof PHASES)[number];
const MEMORY_PAGE = 40;

export const startBackfill = internalMutation({
  args: { pageSize: v.optional(v.number()), restart: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<{ backfillId: Id<"semanticBackfills">; resumed: boolean }> => {
    const now = Date.now();
    const current = await ctx.db.query("semanticBackfills").withIndex("by_started").order("desc").first();
    if (current && current.phase !== "done" && !args.restart) {
      await ctx.scheduler.runAfter(0, internal.semanticIndex.backfillStep, { backfillId: current._id });
      return { backfillId: current._id, resumed: true };
    }
    const backfillId = await ctx.db.insert("semanticBackfills", { phase: PHASES[0], pageSize: Math.max(10, Math.min(200, args.pageSize ?? 100)),
      scanned: 0, enqueued: 0, startedAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.semanticIndex.backfillStep, { backfillId });
    return { backfillId, resumed: false };
  },
});

/** `npx convex run semanticIndex:backfillStatus` */
export const backfillStatus = internalQuery({
  args: {},
  handler: async (ctx) => {
    const current = await ctx.db.query("semanticBackfills").withIndex("by_started").order("desc").first();
    const waiting = await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "waiting")).take(1_000);
    const running = await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "running")).take(100);
    const pending = await ctx.db.query("semanticItems").withIndex("by_state", (q) => q.eq("embeddingState", "pending")).take(1_000);
    return { backfill: current, waiting: waiting.length, running: running.length, pendingVectors: pending.length,
      embeddingVersion: embeddingVersion() };
  },
});

function upToDate(item: Doc<"semanticItems"> | null, sourceUpdatedAt: number, version: string | null) {
  return Boolean(item && item.sourceUpdatedAt >= sourceUpdatedAt &&
    (version ? item.embeddingState === "complete" && item.embeddingVersion === version : item.embeddingState === "disabled"));
}

export const backfillStep = internalMutation({
  args: { backfillId: v.id("semanticBackfills") },
  handler: async (ctx, args): Promise<{ phase: string; scanned: number; enqueued: number }> => {
    const state = await ctx.db.get(args.backfillId);
    if (!state || state.phase === "done") return { phase: "done", scanned: 0, enqueued: 0 };
    const phase = state.phase as Phase;
    const now = Date.now();
    const waiting = await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "waiting")).take(BACKFILL_MAX_WAITING);
    if (waiting.length >= BACKFILL_MAX_WAITING) {
      await ctx.scheduler.runAfter(BACKFILL_FULL_QUEUE_MS, internal.semanticIndex.backfillStep, args);
      return { phase, scanned: 0, enqueued: 0 };
    }
    const version = embeddingVersion();
    const page = { cursor: state.cursor ?? null, numItems: phase === "memory" ? MEMORY_PAGE : state.pageSize };
    let scanned = 0;
    let enqueued = 0;
    let result: { continueCursor: string; isDone: boolean };
    if (phase === "sweep") {
      // Index rows whose source vanished without a trigger (physical deletes, retention).
      const rows = await ctx.db.query("semanticItems").paginate(page);
      for (const item of rows.page) {
        scanned += 1;
        const doc = await loadSourceDoc(ctx, item.itemKind, item.itemId);
        if (!doc || !(await sourceIndexable(ctx, item.itemKind, doc))) {
          await enqueueSemanticItem(ctx, item.itemKind, item.itemId, { immediate: true });
          enqueued += 1;
        }
      }
      result = rows;
    } else if (phase === "memory") {
      const rows = await ctx.db.query("memoryClaims").withIndex("by_status_updated", (q) => q.eq("status", "active")).paginate(page);
      for (const claim of rows.page) {
        scanned += 1;
        if (await enqueueClaimEmbedding(ctx, claim, false, false)) enqueued += 1;
      }
      if (enqueued) await ctx.scheduler.runAfter(0, internal.memory.dispatchEmbeddings, {});
      result = rows;
    } else if (phase === "done") {
      return { phase, scanned: 0, enqueued: 0 };
    } else {
      const source = sourceFor(phase);
      const rows = await ctx.db.query(source.table).paginate(page);
      for (const doc of rows.page) {
        scanned += 1;
        const itemId = String(doc._id);
        const item = await ctx.db.query("semanticItems").withIndex("by_item", (q) => q.eq("itemKind", phase).eq("itemId", itemId)).unique();
        if (source.indexable(doc) ? upToDate(item, source.updatedAt(doc), version) : !item) continue;
        await enqueueSemanticItem(ctx, phase, itemId, { schoolId: source.schoolId(doc) });
        enqueued += 1;
      }
      result = rows;
    }
    const nextPhase = result.isDone ? PHASES[PHASES.indexOf(phase) + 1]! : phase;
    await ctx.db.patch(state._id, { phase: nextPhase, cursor: result.isDone ? undefined : result.continueCursor,
      scanned: state.scanned + scanned, enqueued: state.enqueued + enqueued, updatedAt: now,
      ...(nextPhase === "done" ? { finishedAt: now } : {}) });
    if (nextPhase !== "done") await ctx.scheduler.runAfter(BACKFILL_STEP_MS, internal.semanticIndex.backfillStep, args);
    return { phase: nextPhase, scanned, enqueued };
  },
});

// ---------------------------------------------------------------------------------------------
// Maintenance cron: recover lost dispatches and expired leases, drop expired Related rows.

/** Whether maintain has work (heartbeat.ts); never narrower than what it reads. */
export async function semanticUpkeepDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("semanticRelatedCache").withIndex("by_expires", (q) => q.lte("expiresAt", now)).first() ??
    await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "waiting").lte("dueAt", now)).first() ??
    await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "running").lte("dueAt", now)).first() ??
    await ctx.db.query("semanticItems").withIndex("by_state", (q) => q.eq("embeddingState", "pending").lte("indexedAt", now - RECOVER_AFTER_MS)).first());
}

export const maintain = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ expiredRelated: number; recovered: number }> => {
    if (await platformStopped(ctx, "background")) return { expiredRelated: 0, recovered: 0 };
    const now = Date.now();
    const expired = await ctx.db.query("semanticRelatedCache").withIndex("by_expires", (q) => q.lte("expiresAt", now)).take(256);
    for (const row of expired) await ctx.db.delete(row._id);
    const due = await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "waiting").lte("dueAt", now)).first() ??
      await ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "running").lte("dueAt", now)).first();
    if (due) await ctx.scheduler.runAfter(0, internal.semanticIndex.dispatch, {});
    // Items whose vectors failed through every retry (a long outage) try again, a page at a time.
    // Each item is recovered at most MAX_RECOVERIES times, further apart each
    // time; one that can never be embedded would otherwise cost six embedding
    // tries every half hour, forever. Editing the item indexes it afresh.
    const stalled = await ctx.db.query("semanticItems")
      .withIndex("by_state", (q) => q.eq("embeddingState", "pending").lte("indexedAt", now - RECOVER_AFTER_MS)).take(RECOVER_SCAN);
    let recovered = 0;
    for (const item of stalled) {
      if (recovered >= RECOVER_PAGE) break;
      if (!recoveryDue(item.recoveries ?? 0, item.indexedAt, now)) continue;
      const queued = await ctx.db.query("semanticIndexQueue")
        .withIndex("by_item", (q) => q.eq("itemKind", item.itemKind).eq("itemId", item.itemId)).unique();
      if (queued) continue;
      await ctx.db.patch(item._id, { recoveries: (item.recoveries ?? 0) + 1 });
      await enqueueSemanticItem(ctx, item.itemKind, item.itemId, { schoolId: item.schoolId });
      recovered += 1;
    }
    return { expiredRelated: expired.length, recovered };
  },
});
