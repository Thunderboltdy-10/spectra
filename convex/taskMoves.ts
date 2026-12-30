import { v } from "convex/values";
import { textEmbeds, wordsWithoutEmbeds } from "../shared/text-embeds";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { buildArtifactTextIndex } from "./spectraShared";
import { findNodesForSource, placeSourceNode, purgeNode } from "./orgTreeShared";
import { upsertCalendarItemReadModel } from "./calendarReadModels";
import { scheduleDeletion } from "./spectraArtifactDeletion";
import { planName, taskLayer } from "./school";
import { isTaskProjection, taskProjectionKey } from "./calendarTaskWork";

/*
 * School tasks become items (docs/workspace/04-calendar-tasks.md, "Moving
 * existing data over"). ManageBac used to make a task work, and a Library
 * node, for every deadline. Once per person, in batches:
 *
 * - a work nobody touched is taken out of the Library and archived;
 * - a work the person used becomes "Your plan for <task>", where it was,
 *   linked from the task.
 *
 * Every change is saved, so the move can be undone for 30 days. After that
 * the sweeper deletes the archived works and the saved list.
 *
 * A second round ("hand") does the same for tasks a person added by hand,
 * which used to be a task work each: a single task nobody wrote more into
 * becomes its calendar row, with its notes and links; one with more in it
 * (steps, attachments, comments, time given to it) stays a work.
 */

export type TaskMoveRound = "hand" | undefined;

export const TASK_MOVE_UNDO_MS = 30 * 24 * 60 * 60_000;
/** Projections read per batch: most of a person's projections are lessons and resources, skipped at once. */
export const TASK_MOVE_PAGE = 60;
/** Saved changes put back, or settled, per batch. */
export const TASK_MOVE_CHANGES_PAGE = 40;

const MOVED_TAGS = ["managebac", "source-linked"];

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function filled(value: unknown) {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return Object.keys(object(value)).length > 0;
}

/** What the person put into a task work themselves, read from its content alone. */
export function contentWasUsed(content: unknown) {
  const body = object(content);
  const status = typeof body.status === "string" ? body.status : "todo";
  return (
    status !== "todo" ||
    filled(body.subtasks) ||
    filled(body.attachments) ||
    filled(body.progressNote) ||
    filled(body.personalOverlay) ||
    filled(body.linkedArtifactIds) ||
    (Array.isArray(body.tasks) && body.tasks.length > 1)
  );
}

/** Spectra-only data a task work holds outside its content: comments, shares, named versions, links to it. */
async function holdsMore(ctx: MutationCtx, artifactId: Id<"spectraArtifacts">) {
  const [comment, grant, link, versions] = await Promise.all([
    ctx.db.query("artifactComments").withIndex("by_artifact_status", (q) => q.eq("artifactId", artifactId)).first(),
    ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", "artifact").eq("resourceId", artifactId)).first(),
    ctx.db.query("spectraArtifactLinks").withIndex("by_target", (q) => q.eq("targetArtifactId", artifactId)).first(),
    ctx.db.query("spectraArtifactVersions").withIndex("by_artifact_created", (q) => q.eq("artifactId", artifactId)).take(24),
  ]);
  return comment !== null || grant !== null || link !== null || versions.some((version) => version.name !== undefined);
}

async function linkLayer(ctx: MutationCtx, accountId: Id<"accounts">, recordId: Id<"externalRecords"> | undefined, artifactId: Id<"spectraArtifacts">, linked: boolean) {
  if (!recordId) return;
  const { layer } = await taskLayer(ctx, accountId, recordId);
  if (!layer) return;
  const has = layer.linkedArtifactIds.includes(artifactId);
  if (has === linked) return;
  const linkedArtifactIds = linked ? [artifactId, ...layer.linkedArtifactIds].slice(0, 50) : layer.linkedArtifactIds.filter((id) => id !== artifactId);
  await ctx.db.patch(layer._id, { linkedArtifactIds, revision: layer.revision + 1, updatedAt: Date.now() });
  await upsertCalendarItemReadModel(ctx, (await ctx.db.get(layer._id))!);
}

async function retitle(ctx: MutationCtx, artifact: Doc<"spectraArtifacts">, title: string, nodeName: string) {
  await ctx.db.patch(artifact._id, {
    title,
    textIndex: buildArtifactTextIndex({ title, summary: artifact.summary, content: artifact.content, tags: artifact.tags ?? MOVED_TAGS }),
    updatedAt: Date.now(),
  });
  const nodes = (await findNodesForSource(ctx, "work", artifact._id)).filter((node) => node.accountId === artifact.ownerAccountId && node.deletedAt === undefined);
  for (const node of nodes) if (node.name !== nodeName) await ctx.db.patch(node._id, { name: nodeName, updatedAt: Date.now() });
}

/** The task a work was made for, by its own title. */
function taskTitleOf(artifact: Doc<"spectraArtifacts">) {
  const title = object(artifact.content).taskTitle;
  return typeof title === "string" && title.trim() ? title.trim() : artifact.title;
}

/** One task work of the move. Returns what happened to it, or null when it isn't one to move. */
async function moveOne(ctx: MutationCtx, move: Doc<"taskMoves">, projection: Doc<"externalProjections">) {
  const id = ctx.db.normalizeId("spectraArtifacts", projection.projectionId);
  const artifact = id ? await ctx.db.get(id) : null;
  if (!artifact || artifact.status !== "active" || artifact.deletionRequestedAt !== undefined) return null;
  if (artifact.ownerAccountId !== move.accountId || object(object(artifact.content).source).provider !== "managebac") return null;
  const nodes = (await findNodesForSource(ctx, "work", artifact._id)).filter((node) => node.accountId === move.accountId);
  const primary = nodes.find((node) => node.deletedAt === undefined) ?? null;

  if (contentWasUsed(artifact.content) || (await holdsMore(ctx, artifact._id))) {
    const name = artifact.title.startsWith("Your plan for ") ? artifact.title : planName(taskTitleOf(artifact));
    await ctx.db.insert("taskMoveChanges", {
      moveId: move._id,
      accountId: move.accountId,
      artifactId: artifact._id,
      recordId: projection.recordId,
      action: "plan",
      oldTitle: artifact.title,
      oldNodeName: primary?.name,
    });
    if (name !== artifact.title || (primary && primary.name !== name)) await retitle(ctx, artifact, name, name);
    await linkLayer(ctx, move.accountId, projection.recordId, artifact._id, true);
    return "plan" as const;
  }

  const { _id: _projectionId, _creationTime: _created, ...kept } = projection;
  await ctx.db.insert("taskMoveChanges", {
    moveId: move._id,
    accountId: move.accountId,
    artifactId: artifact._id,
    recordId: projection.recordId,
    action: "removed",
    oldTitle: artifact.title,
    oldNodeName: primary?.name,
    oldParentId: primary?.parentId ?? undefined,
    projection: kept,
  });
  for (const node of nodes) await purgeNode(ctx, node);
  await ctx.db.delete(projection._id);
  await ctx.db.patch(artifact._id, { status: "archived", updatedAt: Date.now() });
  return "removed" as const;
}

/** What a hand-made task work holds beyond a title, notes, a time and links: then it stays a work. */
function handWorkWasUsed(content: unknown) {
  const body = object(content);
  return (
    filled(body.subtasks) ||
    filled(body.attachments) ||
    filled(body.progressNote) ||
    filled(body.personalOverlay) ||
    (Array.isArray(body.tasks) && body.tasks.length > 1)
  );
}

/** One hand-made task work: it becomes its calendar row, or stays as it is. */
async function rowOne(ctx: MutationCtx, move: Doc<"taskMoves">, item: Doc<"calendarItems">, givenTime: ReadonlySet<string>) {
  if (!isTaskProjection(item) || item.ownerAccountId !== move.accountId) return null;
  const artifact = await ctx.db.get(item.planArtifactId!);
  if (!artifact || artifact.status !== "active" || artifact.deletionRequestedAt !== undefined || artifact.ownerAccountId !== move.accountId) return null;
  const content = object(artifact.content);
  if (object(content.source).provider === "managebac" || handWorkWasUsed(content) || (await holdsMore(ctx, artifact._id))) return null;
  // Time given to it on the calendar points at the work: it stays one.
  if (givenTime.has(artifact._id)) return null;
  const nodes = (await findNodesForSource(ctx, "work", artifact._id)).filter((node) => node.accountId === move.accountId);
  const primary = nodes.find((node) => node.deletedAt === undefined) ?? null;
  // A task in the Trash stays there, as a work.
  if (nodes.length && !primary) return null;
  await ctx.db.insert("taskMoveChanges", {
    moveId: move._id,
    accountId: move.accountId,
    artifactId: artifact._id,
    itemId: item._id,
    action: "row",
    oldTitle: artifact.title,
    oldNodeName: primary?.name,
    oldParentId: primary?.parentId ?? undefined,
  });
  // Embedded among its words before, they stay beside it as links.
  const embedded = textEmbeds(content.description).flatMap(({ workId }) => {
    const linked = workId && ctx.db.normalizeId("spectraArtifacts", workId);
    return linked ? [String(linked)] : [];
  });
  const notes = typeof content.description === "string" ? wordsWithoutEmbeds(content.description).trim().slice(0, 20_000) : "";
  const links = [...(Array.isArray(content.linkedArtifactIds) ? content.linkedArtifactIds : []), ...embedded].filter(
    (id): id is string => typeof id === "string" && id !== artifact._id,
  );
  // The row first, so the work's archiving no longer finds it as its own.
  await ctx.db.patch(item._id, {
    sourceKey: undefined,
    planArtifactId: undefined,
    planTaskId: undefined,
    notes: notes || undefined,
    linkedArtifactIds: [...new Set([...item.linkedArtifactIds.map(String), ...links])].slice(0, 50) as Id<"spectraArtifacts">[],
    revision: item.revision + 1,
    updatedAt: Date.now(),
  });
  for (const node of nodes) await purgeNode(ctx, node);
  await ctx.db.patch(artifact._id, { status: "archived", updatedAt: Date.now() });
  return "removed" as const;
}

async function moveOf(ctx: MutationCtx, accountId: Id<"accounts">, round?: TaskMoveRound) {
  const moves = await ctx.db.query("taskMoves").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(4);
  return moves.find((move) => move.round === round) ?? null;
}

const roundArg = { round: v.optional(v.literal("hand")) };

/** What the person sees of their move: whether it can still be undone, and what it did. */
function shown(move: Doc<"taskMoves"> | null, now: number) {
  if (!move) return null;
  return {
    state: move.state,
    removed: move.removed,
    plans: move.plans,
    finishedAt: move.finishedAt ?? null,
    undoUntil: move.undoUntil ?? null,
    canUndo: move.state === "done" && move.removed + move.plans > 0 && (move.undoUntil ?? 0) > now,
    noticed: move.noticedAt !== undefined,
  };
}

/** Starts the person's moves the first time the app opens after they shipped. Safe to call again. */
export const begin = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const now = Date.now();
    for (const round of [undefined, "hand"] as const) {
      if (await moveOf(ctx, actor.accountId, round)) continue;
      const moveId = await ctx.db.insert("taskMoves", {
        accountId: actor.accountId,
        state: "running",
        startedAt: now,
        removed: 0,
        plans: 0,
        ...(round ? { round } : {}),
      });
      await ctx.scheduler.runAfter(0, round ? internal.taskMoves.handStep : internal.taskMoves.step, { moveId, cursor: null });
    }
    return shown(await moveOf(ctx, actor.accountId), now);
  },
});

/** The person's move, for the note that tells them and the Settings row that undoes it. */
export const mine = query({
  args: roundArg,
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const moves = await ctx.db.query("taskMoves").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(4);
    return shown(moves.find((move) => move.round === args.round) ?? null, Date.now());
  },
});

/** The note about the move has been seen. */
export const notice = mutation({
  args: roundArg,
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const move = await moveOf(ctx, actor.accountId, args.round);
    if (move && move.noticedAt === undefined) await ctx.db.patch(move._id, { noticedAt: Date.now() });
    return null;
  },
});

/** Puts every task work back as it was, within 30 days. */
export const undo = mutation({
  args: roundArg,
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_NO_SCHOOL: An active school membership is required.");
    const move = await moveOf(ctx, actor.accountId, args.round);
    const now = Date.now();
    if (!move || move.state !== "done" || (move.undoUntil ?? 0) <= now)
      throw new Error(`TASK_MOVE_FINAL: Your ${args.round ? "" : "school "}tasks can no longer be put back in the Library.`);
    await ctx.db.patch(move._id, { state: "undoing", noticedAt: move.noticedAt ?? now });
    await ctx.scheduler.runAfter(0, internal.taskMoves.undoStep, { moveId: move._id });
    return shown({ ...move, state: "undoing" }, now);
  },
});

export const step = internalMutation({
  args: { moveId: v.id("taskMoves"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const move = await ctx.db.get(args.moveId);
    if (!move || move.state !== "running" || move.round) return null;
    const page = await ctx.db
      .query("externalProjections")
      .withIndex("by_account_updated", (q) => q.eq("accountId", move.accountId))
      .paginate({ numItems: TASK_MOVE_PAGE, cursor: args.cursor });
    let removed = 0;
    let plans = 0;
    for (const projection of page.page) {
      if (projection.projectionType !== "planner_task" || projection.state !== "active") continue;
      const done = await moveOne(ctx, move, projection);
      if (done === "removed") removed += 1;
      if (done === "plan") plans += 1;
    }
    const counts = { removed: move.removed + removed, plans: move.plans + plans };
    if (!page.isDone) {
      await ctx.db.patch(move._id, counts);
      await ctx.scheduler.runAfter(0, internal.taskMoves.step, { moveId: move._id, cursor: page.continueCursor });
      return null;
    }
    await finish(ctx, move, counts);
    return null;
  },
});

/** Ends a move: the counts, before and after, and 30 days to undo it. */
async function finish(ctx: MutationCtx, move: Doc<"taskMoves">, counts: { removed: number; plans: number }) {
  const now = Date.now();
  // Before: every task work in the Library. After: the plans left there.
  console.log(JSON.stringify({ event: "task_move.done", round: move.round ?? "school", before: counts.removed + counts.plans, after: counts.plans }));
  await ctx.db.patch(move._id, { ...counts, state: "done", finishedAt: now, undoUntil: now + TASK_MOVE_UNDO_MS });
}

/** The hand-made round: the calendar rows that are task works' own, a page at a time. */
export const handStep = internalMutation({
  args: { moveId: v.id("taskMoves"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const move = await ctx.db.get(args.moveId);
    if (!move || move.state !== "running" || move.round !== "hand") return null;
    const page = await ctx.db
      .query("calendarItems")
      .withIndex("by_source_key", (q) => q.eq("ownerAccountId", move.accountId).gte("sourceKey", "task:").lt("sourceKey", "task;"))
      .paginate({ numItems: TASK_MOVE_PAGE, cursor: args.cursor });
    let removed = 0;
    const blocks = page.page.length
      ? await ctx.db
          .query("calendarItems")
          .withIndex("by_account_kind", (q) => q.eq("ownerAccountId", move.accountId).eq("kind", "scheduled_work_block"))
          .take(400)
      : [];
    const givenTime = new Set(blocks.flatMap((block) => (block.planArtifactId && block.status !== "removed" ? [String(block.planArtifactId)] : [])));
    for (const item of page.page) if ((await rowOne(ctx, move, item, givenTime)) === "removed") removed += 1;
    const counts = { removed: move.removed + removed, plans: 0 };
    if (!page.isDone) {
      await ctx.db.patch(move._id, counts);
      await ctx.scheduler.runAfter(0, internal.taskMoves.handStep, { moveId: move._id, cursor: page.continueCursor });
      return null;
    }
    await finish(ctx, move, counts);
    return null;
  },
});

/** A row back to the task work it was, with what was written on the row since. */
async function rowBack(ctx: MutationCtx, change: Doc<"taskMoveChanges">, artifact: Doc<"spectraArtifacts">) {
  const item = change.itemId ? await ctx.db.get(change.itemId) : null;
  // Deleted since: the person's choice stands, and the work stays archived.
  if (!item || item.status === "removed") return;
  const content = object(artifact.content);
  await ctx.db.patch(item._id, {
    sourceKey: taskProjectionKey(artifact._id),
    planArtifactId: artifact._id,
    planTaskId: "task-1",
    notes: undefined,
    revision: item.revision + 1,
    updatedAt: Date.now(),
  });
  const span = item.kind === "personal_event" && item.startAt !== undefined && item.endAt !== undefined && item.endAt > item.startAt;
  const time = item.startAt === undefined ? {} : span ? { startAt: item.startAt, dueAt: item.endAt } : { dueAt: item.startAt, startAt: undefined, allDay: item.allDay };
  await ctx.db.patch(artifact._id, {
    status: "active",
    title: item.title,
    content: {
      ...content,
      ...time,
      taskTitle: item.title,
      description: item.notes ?? "",
      status: item.status === "completed" ? "done" : "todo",
      ...(item.linkedArtifactIds.length ? { linkedArtifactIds: item.linkedArtifactIds.map(String) } : {}),
    },
    updatedAt: Date.now(),
  });
  const parent = change.oldParentId ? await ctx.db.get(change.oldParentId) : null;
  await placeSourceNode(ctx, {
    accountId: change.accountId,
    schoolId: artifact.schoolId,
    kind: "work",
    sourceId: artifact._id,
    name: change.oldNodeName ?? item.title,
    target: parent && parent.deletedAt === undefined ? { parentId: parent._id } : {},
    placedByAccountId: change.accountId,
    mayShare: true,
  });
}

async function putBack(ctx: MutationCtx, change: Doc<"taskMoveChanges">) {
  const artifact = await ctx.db.get(change.artifactId);
  if (!artifact || artifact.deletionRequestedAt !== undefined || artifact.status === "deleted") return;
  if (change.action === "row") {
    if (artifact.status === "archived") await rowBack(ctx, change, artifact);
    return;
  }
  if (change.action === "plan") {
    if (artifact.status === "active") await retitle(ctx, artifact, change.oldTitle, change.oldNodeName ?? change.oldTitle);
    await linkLayer(ctx, change.accountId, change.recordId, artifact._id, false);
    return;
  }
  if (artifact.status !== "archived") return;
  await ctx.db.patch(artifact._id, { status: "active", updatedAt: Date.now() });
  const parent = change.oldParentId ? await ctx.db.get(change.oldParentId) : null;
  await placeSourceNode(ctx, {
    accountId: change.accountId,
    schoolId: artifact.schoolId,
    kind: "work",
    sourceId: artifact._id,
    name: change.oldNodeName ?? change.oldTitle,
    target: parent && parent.deletedAt === undefined ? { parentId: parent._id } : {},
    placedByAccountId: change.accountId,
    mayShare: true,
  });
  // A plan the person made since then keeps its place; the old work comes back beside it, unlinked.
  const projection = change.projection as Omit<Doc<"externalProjections">, "_id" | "_creationTime"> | undefined;
  if (!projection || !change.recordId) return;
  const recordId = change.recordId;
  const current = await ctx.db
    .query("externalProjections")
    .withIndex("by_account_record", (q) => q.eq("accountId", change.accountId).eq("recordId", recordId))
    .take(8);
  if (!current.some((row) => row.projectionType === "planner_task" && row.state === "active"))
    await ctx.db.insert("externalProjections", { ...projection, updatedAt: Date.now() });
}

export const undoStep = internalMutation({
  args: { moveId: v.id("taskMoves") },
  handler: async (ctx, args) => {
    const move = await ctx.db.get(args.moveId);
    if (!move || move.state !== "undoing") return null;
    const changes = await ctx.db.query("taskMoveChanges").withIndex("by_move", (q) => q.eq("moveId", move._id)).take(TASK_MOVE_CHANGES_PAGE);
    for (const change of changes) {
      await putBack(ctx, change);
      await ctx.db.delete(change._id);
    }
    if (changes.length === TASK_MOVE_CHANGES_PAGE) await ctx.scheduler.runAfter(0, internal.taskMoves.undoStep, args);
    else await ctx.db.patch(move._id, { state: "undone", finishedAt: Date.now() });
    return null;
  },
});

/**
 * The sweeper's part: a move past its 30 days deletes the works it archived
 * and forgets what it changed. The move row stays, so the move never runs twice.
 */
export async function settleTaskMoves(ctx: MutationCtx, now: number) {
  const removed: Record<string, number> = {};
  const moves = await ctx.db.query("taskMoves").withIndex("by_state_undo", (q) => q.eq("state", "done").lt("undoUntil", now)).take(4);
  let more = moves.length === 4;
  for (const move of moves) {
    const changes = await ctx.db.query("taskMoveChanges").withIndex("by_move", (q) => q.eq("moveId", move._id)).take(TASK_MOVE_CHANGES_PAGE);
    for (const change of changes) {
      if (change.action === "removed" || change.action === "row") {
        const artifact = await ctx.db.get(change.artifactId);
        if (artifact && artifact.status === "archived") await scheduleDeletion(ctx, artifact._id, artifact, change.accountId);
      }
      await ctx.db.delete(change._id);
    }
    if (changes.length) removed.taskMoveChanges = (removed.taskMoveChanges ?? 0) + changes.length;
    if (changes.length === TASK_MOVE_CHANGES_PAGE) more = true;
    else await ctx.db.patch(move._id, { state: "settled" });
  }
  return { removed, compacted: {}, more };
}
