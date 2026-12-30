import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./functions";
import { vJobFile, vJobKind } from "./deviceJobsSchema";
import { requireFreshUpload } from "./durableStorageBindings";
import { getAuthenticatedActor } from "./identityShared";
import { requireSpectraActor } from "./spectraShared";
import {
  deviceFileName,
  MOST_ANSWER_CHARS,
  MOST_AT_ONCE,
  MOST_BYTES,
  MOST_FILE_BYTES,
  MOST_FILES,
  MOST_INPUT_CHARS,
  OVER_AFTER_MS,
  QUIET_MS,
  TURNS,
  type DeviceFile,
  type DeviceWork,
} from "../shared/device-jobs";

/*
 * A run asks the person's own device to do a job, and waits (shared/device-jobs.ts).
 *
 *   ask → waiting → an open page takes it → doing → its answer → done
 *                      ↑ the page closed or went quiet ┘
 *
 * Taking a job is one transaction, so two pages never both do it. Every step
 * names the turn it belongs to: a page that was given up on can't answer any
 * more. Pages listen to what waits (`open`) and the run to its job (`follow`),
 * so nobody asks again and again.
 */

type Job = Doc<"deviceJobs">;
type Ctx = QueryCtx | MutationCtx;

const KEPT_MS = 60 * 60_000;
const ENDED = new Set<Job["state"]>(["done", "failed", "stopped"]);

async function own(ctx: Ctx, id: Id<"deviceJobs">) {
  const actor = await requireSpectraActor(ctx);
  const job = await ctx.db.get(id);
  return job && job.accountId === actor.accountId ? job : null;
}

/** The job, while this page has it. */
async function held(ctx: Ctx, args: { id: Id<"deviceJobs">; holder: string; turn: number }) {
  const job = await own(ctx, args.id);
  return job?.state === "doing" && job.holder === args.holder && job.turn === args.turn ? job : null;
}

const filesOf = (ctx: Ctx, id: Id<"deviceJobs">, way: "in" | "out") =>
  ctx.db.query("deviceJobFiles").withIndex("by_job", (q) => q.eq("jobId", id).eq("way", way)).take(MOST_FILES);

async function readable(ctx: Ctx, id: Id<"deviceJobs">, way: "in" | "out"): Promise<DeviceFile[]> {
  const found = await Promise.all((await filesOf(ctx, id, way)).map(async ({ name, mediaType, bytes, storageId }) => ({ name, mediaType, bytes, url: await ctx.storage.getUrl(storageId) })));
  return found.filter((file): file is DeviceFile => file.url !== null);
}

/** Keeps files that were just uploaded for a job. Its size is what arrived, never what somebody says. */
async function keepFiles(ctx: MutationCtx, job: { _id: Id<"deviceJobs">; accountId: Id<"accounts"> }, way: "in" | "out", files: Array<{ name: string; mediaType: string; storageId: Id<"_storage"> }>) {
  if (files.length > MOST_FILES) throw new Error("DEVICE_JOB_TOO_LARGE: That is too many files for one step.");
  let total = 0;
  for (const file of files) {
    const stored = await requireFreshUpload(ctx, file.storageId);
    total += stored.size;
    if (stored.size > MOST_FILE_BYTES || total > MOST_BYTES) throw new Error("DEVICE_JOB_TOO_LARGE: Those files are too large for one step.");
    if (Date.now() - stored._creationTime > KEPT_MS) throw new Error("UPLOAD_NOT_FOUND: What you sent did not arrive. Try again.");
    await ctx.db.insert("deviceJobFiles", { jobId: job._id, accountId: job.accountId, way, name: deviceFileName(file.name), mediaType: file.mediaType.slice(0, 120), bytes: stored.size, storageId: file.storageId });
  }
}

export async function dropJobBytes(ctx: MutationCtx, row: Doc<"deviceJobFiles">) {
  if (!(await ctx.db.system.get(row.storageId))) return 0;
  await ctx.storage.delete(row.storageId);
  return 1;
}

async function dropFiles(ctx: MutationCtx, id: Id<"deviceJobs">, way: "in" | "out") {
  for (const row of await filesOf(ctx, id, way)) {
    await dropJobBytes(ctx, row);
    await ctx.db.delete(row._id);
  }
}

async function end(ctx: MutationCtx, job: Job, patch: Pick<Job, "state"> & Partial<Job>) {
  await ctx.db.patch(job._id, { ...patch, endedAt: Date.now() });
  await dropFiles(ctx, job._id, "in");
}

/** Back to waiting for another page, or over when it has gone round enough. */
async function handBack(ctx: MutationCtx, job: Job) {
  if (job.turn >= TURNS || job.until <= Date.now())
    return end(ctx, job, { state: "failed", error: "The page doing it closed before it was finished." });
  await ctx.db.patch(job._id, { state: "waiting", holder: undefined, where: undefined, heardAt: undefined, startedAt: undefined });
}

/** Where a run puts files that go along with a job, or a page those it made. */
export const places = mutation({
  args: { count: v.number(), job: v.optional(v.object({ id: v.id("deviceJobs"), holder: v.string(), turn: v.number() })) },
  handler: async (ctx, args): Promise<string[]> => {
    await requireSpectraActor(ctx);
    if (args.job && !(await held(ctx, args.job))) return [];
    const count = Math.min(Math.max(0, Math.floor(args.count)), MOST_FILES);
    return Promise.all(Array.from({ length: count }, () => ctx.storage.generateUploadUrl()));
  },
});

export const ask = mutation({
  args: { key: v.string(), kind: vJobKind, title: v.string(), input: v.string(), files: v.array(vJobFile), threadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const before = await ctx.db.query("deviceJobs").withIndex("by_account_key", (q) => q.eq("accountId", actor.accountId).eq("key", args.key)).first();
    // The same call again, after its worker was lost: it goes on waiting for the same job.
    if (before) return { id: before._id, until: before.until };
    if (args.input.length > MOST_INPUT_CHARS) throw new Error("DEVICE_JOB_TOO_LARGE: That is too much for one step.");
    let open = 0;
    for (const state of ["waiting", "doing"] as const)
      open += (await ctx.db.query("deviceJobs").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", state)).take(MOST_AT_ONCE)).length;
    if (open >= MOST_AT_ONCE) throw new Error("DEVICE_JOBS_BUSY: Too much is waiting for this person's device already. Wait for it to finish.");
    const now = Date.now();
    const until = now + OVER_AFTER_MS;
    const { files, ...job } = args;
    const id = await ctx.db.insert("deviceJobs", { ...job, title: args.title.slice(0, 200), accountId: actor.accountId, state: "waiting", turn: 0, until, createdAt: now });
    await keepFiles(ctx, { _id: id, accountId: actor.accountId }, "in", files);
    // The run ends its own job. This is for one whose worker was lost.
    await ctx.scheduler.runAt(until, internal.deviceJobs.over, { id });
    return { id, until };
  },
});

/** What waits for a device of this person. Nothing else about a job is read here, so its progress wakes no page. */
export const open = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const jobs = await ctx.db.query("deviceJobs").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "waiting")).take(MOST_AT_ONCE);
    return jobs.map(({ _id, kind, turn, threadId }) => ({ id: _id, kind, turn, threadId }));
  },
});

/** Takes a job. Null when another page was quicker. */
export const take = mutation({
  args: { id: v.id("deviceJobs"), turn: v.number(), holder: v.string(), where: v.string() },
  handler: async (ctx, args): Promise<DeviceWork | null> => {
    const job = await own(ctx, args.id);
    const now = Date.now();
    if (job?.state !== "waiting" || job.turn !== args.turn || job.until <= now) return null;
    const turn = job.turn + 1;
    await ctx.db.patch(job._id, { state: "doing", turn, holder: args.holder.slice(0, 80), where: args.where.slice(0, 80), heardAt: now, startedAt: now });
    return { id: job._id, turn, kind: job.kind, title: job.title, input: JSON.parse(job.input), files: await readable(ctx, job._id, "in"), until: job.until };
  },
});

const vHeld = { id: v.id("deviceJobs"), holder: v.string(), turn: v.number() };

/** The page is still at it. */
export const still = mutation({
  args: vHeld,
  handler: async (ctx, args) => {
    const job = await held(ctx, args);
    if (job) await ctx.db.patch(job._id, { heardAt: Date.now() });
    return Boolean(job);
  },
});

/** Whether the page may go on: false once the run stopped it or it was given to another. */
export const mine = query({ args: vHeld, handler: async (ctx, args) => Boolean(await held(ctx, args)) });

/** The page closes, or can't do it after all: another one may. */
export const letGo = mutation({
  args: vHeld,
  handler: async (ctx, args) => {
    const job = await held(ctx, args);
    if (job) await handBack(ctx, job);
    return Boolean(job);
  },
});

/** The page's answer, once, and only from the page that has the job. */
export const answer = mutation({
  args: { ...vHeld, answer: v.optional(v.string()), error: v.optional(v.string()), files: v.array(vJobFile) },
  handler: async (ctx, args) => {
    const job = await held(ctx, args);
    if (!job || job.until <= Date.now()) {
      // Too late: what it brought is kept by nothing.
      for (const file of args.files) if (await requireFreshUpload(ctx, file.storageId).catch(() => null)) await ctx.storage.delete(file.storageId);
      return false;
    }
    if ((args.answer?.length ?? 0) > MOST_ANSWER_CHARS) throw new Error("DEVICE_JOB_TOO_LARGE: The answer is too large.");
    await keepFiles(ctx, job, "out", args.files);
    await end(ctx, job, { state: args.error ? "failed" : "done", answer: args.answer, error: args.error?.slice(0, 8_000), heardAt: Date.now() });
    return true;
  },
});

/** How a job stands, for the run that waits for it. */
export const follow = query({
  args: { id: v.id("deviceJobs") },
  handler: async (ctx, args) => {
    const job = await own(ctx, args.id);
    return job ? { state: job.state, turn: job.turn, where: job.where, heardAt: job.heardAt, startedAt: job.startedAt } : null;
  },
});

/** What came of it. */
export const outcome = query({
  args: { id: v.id("deviceJobs") },
  handler: async (ctx, args) => {
    const job = await own(ctx, args.id);
    if (!job || !ENDED.has(job.state)) return null;
    return { state: job.state, answer: job.answer, error: job.error, where: job.where, ms: job.startedAt && job.endedAt ? job.endedAt - job.startedAt : 0, files: await readable(ctx, job._id, "out") };
  },
});

/** The run has what it wanted, or doesn't want it any more. A page at work on it stops. */
export const close = mutation({
  args: { id: v.id("deviceJobs") },
  handler: async (ctx, args) => {
    const job = await own(ctx, args.id);
    if (!job) return null;
    if (!ENDED.has(job.state)) await end(ctx, job, { state: "stopped" });
    // The answer stays for the hour: the same call asked again after a lost worker finds it.
    else if (job.state !== "done") await dropFiles(ctx, job._id, "out");
    return null;
  },
});

/** The page at work went quiet: the run that waits hands its job on. */
export const handOn = mutation({
  args: { id: v.id("deviceJobs"), turn: v.number() },
  handler: async (ctx, args) => {
    const job = await own(ctx, args.id);
    if (job?.state !== "doing" || job.turn !== args.turn || Date.now() - (job.heardAt ?? 0) < QUIET_MS) return null;
    await handBack(ctx, job);
    return null;
  },
});

export const over = internalMutation({
  args: { id: v.id("deviceJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.id);
    if (job && !ENDED.has(job.state)) await end(ctx, job, { state: "failed", error: "It took too long." });
    return null;
  },
});

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const jobs = await ctx.db.query("deviceJobs").withIndex("by_created", (q) => q.lt("createdAt", Date.now() - KEPT_MS)).take(50);
    for (const job of jobs) {
      await dropFiles(ctx, job._id, "in");
      await dropFiles(ctx, job._id, "out");
      await ctx.db.delete(job._id);
    }
    if (jobs.length === 50) await ctx.scheduler.runAfter(0, internal.deviceJobs.sweep, {});
    return null;
  },
});
