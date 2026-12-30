import { onlyServer, vServerMark } from "./fromServer";
import { projectOf as projectOfChat } from "./letIn";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { asksLeave } from "../shared/questions";
import { trashGoesAt } from "../shared/trash";
import { artifactCard, artifactSummaryFor, findPrimaryNode, isInTrash, trashNode } from "./orgTreeShared";
import { isActiveRunStatus } from "./spectraRunLifecycle";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { openHelpers } from "./helpers";
import { mainThread } from "./helpers";
import { chatFor, putChatAway, renameMain } from "./workChats";
import { vCodePlace, vCodeProject, vCodeRepository } from "./codeSchema";

/*
 * Code projects (docs/workspace/12-code.md). One works the way a work does:
 * one chat that everything is said in, with helpers beside it. So underneath
 * it is a unit of work with `code` on it, and the chat, the helpers and their
 * rules are the same (workChats.ts). It has its item in the Library, which
 * names it, and it is never listed among the works.
 */

const MAX_PROJECTS = 300;

export const projectsOf = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) =>
  ctx.db
    .query("workUnits")
    .withIndex("by_owner_code", (q) => q.eq("ownerAccountId", accountId).gt("code.artifactId", undefined))
    .take(MAX_PROJECTS);

export const codeUnit = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, artifactId: Id<"spectraArtifacts">) =>
  ctx.db
    .query("workUnits")
    .withIndex("by_owner_code", (q) => q.eq("ownerAccountId", accountId).eq("code.artifactId", artifactId))
    .first();

/** The project of a code item, for someone who may change it. Made the first time it is opened. */
async function projectOf(ctx: MutationCtx, artifactId: Id<"spectraArtifacts">) {
  await requireArtifactAuthority(ctx, artifactId, "modify");
  const item = await artifactCard(ctx, artifactId);
  if (item?.blueprintKey !== "code" || item.status !== "active") throw new Error("CODE_PROJECT_NOT_FOUND: That project isn't here any more.");
  const actor = await requireSpectraActor(ctx);
  const known = await codeUnit(ctx, actor.accountId, artifactId);
  const now = Date.now();
  const title = String(item.title ?? "").trim().slice(0, 120) || "Code project";
  if (!known) {
    const unitId = await ctx.db.insert("workUnits", {
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      title,
      goal: title,
      cardMessage: "",
      criteria: [],
      decisions: [],
      openQuestions: [],
      links: [{ artifactId, role: "draft" }],
      status: "active",
      fixture: false,
      code: { artifactId },
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    return (await ctx.db.get(unitId))!;
  }
  const again = {
    ...(known.title === title ? {} : { title }),
    ...(known.removedAt ? { removedAt: undefined, threadsEndAt: undefined } : {}),
  };
  if (Object.keys(again).length) await ctx.db.patch(known._id, again);
  if (known.title !== title) await renameMain(ctx, known, title);
  return { ...known, ...again };
}

/** Opens a project: its chat is there from the first time on. */
export const open = mutation({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, { artifactId }) => {
    const unit = await projectOf(ctx, artifactId);
    const thread = await chatFor(ctx, unit);
    return { workUnitId: unit._id, threadId: thread._id, title: unit.title };
  },
});

async function read(ctx: QueryCtx, unit: Doc<"workUnits">) {
  const code = unit.code!;
  const summary = await artifactSummaryFor(ctx, code.artifactId);
  if (!summary || summary.status !== "active" || (await isInTrash(ctx, unit.ownerAccountId, code.artifactId))) return null;
  const main = await mainThread(ctx, unit);
  const last = main?.lastRunId ? await ctx.db.get(main.lastRunId) : null;
  return {
    ...code,
    workUnitId: unit._id,
    threadId: main?._id,
    title: String(summary.projection?.title ?? unit.title),
    /** The last thing said in its chat, in short. */
    last: main?.previewText?.replace(/\s+/g, " ").trim().slice(0, 160),
    working: Boolean(last && isActiveRunStatus(last.status)),
    helpers: main ? (await openHelpers(ctx, { workUnitId: unit._id, accountId: unit.ownerAccountId })).filter((helper) => helper.state === "working").length : 0,
    workedAt: Math.max(unit.updatedAt, summary.updatedAt),
    begunAt: unit.createdAt,
  };
}

/** Every project of the person, the last worked on first. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = (await projectsOf(ctx, actor.accountId)).filter((unit) => !unit.removedAt && unit.schoolId === actor.schoolId);
    return (await Promise.all(units.map((unit) => read(ctx, unit)))).filter((row) => row !== null).sort((a, b) => b.workedAt - a.workedAt);
  },
});

export const get = query({
  args: { artifactId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const artifactId = ctx.db.normalizeId("spectraArtifacts", args.artifactId);
    const unit = artifactId && (await codeUnit(ctx, actor.accountId, artifactId));
    return unit && !unit.removedAt ? await read(ctx, unit) : null;
  },
});

/**
 * The computer a conversation's runs work on, for a page that is about to say
 * something there: that computer is told first (docs/workspace/12-code.md,
 * "From another device"). Null for a conversation without a project. `leave`:
 * the run waits for a yes or no to something it wants to do there.
 */
export const worksOn = query({
  args: { threadId: v.optional(v.string()), runId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const runId = args.runId ? ctx.db.normalizeId("spectraAiRuns", args.runId) : null;
    const run = runId && (await ctx.db.get(runId));
    const threadId = run ? run.threadId : args.threadId ? ctx.db.normalizeId("spectraThreads", args.threadId) : null;
    const thread = threadId && (await ctx.db.get(threadId));
    if (!thread || thread.ownerAccountId !== actor.accountId) return null;
    const project = await projectOfChat(ctx, thread);
    if (!project) return null;
    const deviceId = project.computerId ? ctx.db.normalizeId("bridgeDevices", project.computerId) : null;
    const device = deviceId && (await ctx.db.get(deviceId));
    const state = run && (await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", run._id)).unique());
    return { computerId: project.computerId ?? "", name: device?.name ?? project.computer ?? "that computer", leave: asksLeave(state?.pending ?? {}) };
  },
});

/**
 * The item a folder already has, for another that was just made for it: the page, a second
 * tab and the chat can each begin one at the same moment. The later one goes to the Trash.
 */
async function itemOfFolder(ctx: MutationCtx, artifactId: Id<"spectraArtifacts">, projectId: string) {
  const actor = await requireSpectraActor(ctx);
  if (await codeUnit(ctx, actor.accountId, artifactId)) return null;
  for (const unit of await projectsOf(ctx, actor.accountId)) {
    const first = unit.code!;
    if (unit.removedAt || first.place?.projectId !== projectId) continue;
    if ((await artifactSummaryFor(ctx, first.artifactId))?.status !== "active" || (await isInTrash(ctx, actor.accountId, first.artifactId))) continue;
    await requireArtifactAuthority(ctx, artifactId, "modify");
    const node = await findPrimaryNode(ctx, actor.accountId, "work", artifactId);
    if (node) await trashNode(ctx, node);
    return first.artifactId;
  }
  return null;
}

/** Sets what is known about a project. `null` forgets it. Says which item is the project's. */
export const set = mutation({
  args: {
    ...vServerMark,
    artifactId: v.id("spectraArtifacts"),
    place: v.optional(v.union(vCodePlace, v.null())),
    repository: v.optional(v.union(vCodeRepository, v.null())),
    start: v.optional(v.union(v.string(), v.null())),
    coauthor: v.optional(v.union(v.boolean(), v.null())),
    mode: v.optional(vCodeProject.fields.mode),
    copyId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { artifactId, server, ...given }) => {
    // What runs on the person's computer when they press Start: no page sets it.
    if (given.start !== undefined) await onlyServer("codeProjects:set", server);
    const first = given.place ? await itemOfFolder(ctx, artifactId, given.place.projectId) : null;
    if (first) return { artifactId: first };
    const unit = await projectOf(ctx, artifactId);
    const code = { ...unit.code! };
    if (given.place !== undefined) code.place = given.place ?? undefined;
    if (given.repository !== undefined) code.repository = given.repository ?? undefined;
    if (given.start !== undefined) code.start = given.start?.replace(/[\r\n]+/g, " ").trim().slice(0, 300) || undefined;
    if (given.coauthor !== undefined) code.coauthor = given.coauthor ?? undefined;
    if (given.mode !== undefined) code.mode = given.mode;
    if (given.copyId !== undefined) code.copyId = given.copyId?.replace(/[^a-z0-9-]/g, "").slice(0, 60) || undefined;
    if (JSON.stringify(code) !== JSON.stringify(unit.code)) await ctx.db.patch(unit._id, { code });
    return { artifactId };
  },
});

/** Its item was deleted for good: the project goes the way a work that is taken away goes. Its folder stays on the computer. */
export async function dropCodeProject(ctx: MutationCtx, accountId: Id<"accounts">, artifactId: Id<"spectraArtifacts">) {
  const unit = await codeUnit(ctx, accountId, artifactId);
  if (!unit || unit.removedAt) return;
  const now = Date.now();
  await putChatAway(ctx, unit);
  await ctx.db.patch(unit._id, { removedAt: now, threadsEndAt: trashGoesAt(now) });
}
