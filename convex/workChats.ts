import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { trashGoesAt } from "../shared/trash";
import { artifactSummaryFor, findPrimaryNode, purgeSourceNodes } from "./orgTreeShared";
import { isActiveRunStatus } from "./spectraRunLifecycle";
import { ensureThreadWorkspacePlacement, requireSpectraActor } from "./spectraShared";

/*
 * The chat of a work (docs/product/WORK.md, "One chat"). A work has one chat
 * that everything about it is said in, however many sittings it takes: it
 * starts each time from the work's record, its own notes and the last few
 * messages, and looks older things up. Conversations about the work from
 * before stay readable as earlier chats.
 *
 * That chat does the work itself. Now and then it gives a separate job away to
 * a helper, a conversation of Spectra's own that nobody has to look at. Its
 * limits are kept here, not asked for in words: two at a time, none of their
 * own, and never two on one artifact.
 */

export const MAX_WORKING_HELPERS = 2;
export const MAX_HELPERS = 8;
/** Asked, and its run not there yet: held this long, so two asked at once are both counted. */
const ASKED_HELD_MS = 60_000;
const REPORT_CHARS = 6_000;
const EARLIER_SHOWN = 20;

type Thread = Doc<"spectraThreads">;
type Unit = Doc<"workUnits">;
type Actor = Awaited<ReturnType<typeof requireSpectraActor>>;
export type HelperState = "working" | "done" | "stopped";

const isTheirs = (thread: Thread | null, actor: Actor): thread is Thread =>
  Boolean(thread && thread.ownerAccountId === actor.accountId && thread.schoolId === actor.schoolId && thread.status === "active");

/** A conversation of the person's own: not a passport's reading, not a helper's job. */
export const isOwnChat = (thread: Pick<Thread, "passport" | "workRole">) => !thread.passport && thread.workRole !== "helper";

async function ownUnit(ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) {
  const actor = await requireSpectraActor(ctx);
  const unit = await ctx.db.get(workUnitId);
  if (!unit || unit.removedAt || unit.ownerAccountId !== actor.accountId || unit.schoolId !== actor.schoolId)
    throw new Error("WORK_UNIT_NOT_FOUND: That work isn't here any more.");
  return { actor, unit };
}

async function ownThread(ctx: QueryCtx | MutationCtx, threadId: Id<"spectraThreads">) {
  const actor = await requireSpectraActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!isTheirs(thread, actor)) throw new Error("THREAD_NOT_FOUND: That conversation isn't here any more.");
  return { actor, thread };
}

/** The work's chat, when it is still there. */
export async function mainThread(ctx: QueryCtx | MutationCtx, unit: Unit) {
  const thread = unit.mainThreadId ? await ctx.db.get(unit.mainThreadId) : null;
  return thread && thread.status === "active" && thread.workUnitId === unit._id && thread.workRole === "main" ? thread : null;
}

const threadsOf = (ctx: QueryCtx | MutationCtx, unit: Unit, role: "earlier" | "helper", limit: number) =>
  ctx.db
    .query("spectraThreads")
    .withIndex("by_work", (q) => q.eq("workUnitId", unit._id).eq("workRole", role))
    .order("desc")
    .take(limit);

/** The island shows a work's chat as the work. */
async function markTabs(ctx: MutationCtx, threadId: Id<"spectraThreads">, patch: Partial<Doc<"spectraRunTabs">>) {
  const tabs = await ctx.db
    .query("spectraRunTabs")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .take(32);
  for (const tab of tabs) await ctx.db.patch(tab._id, patch);
}

/** Makes this conversation the work's chat. It takes the work's name, and lives in the work rather than in the Library beside it. */
export async function becomeMain(ctx: MutationCtx, unit: Unit, thread: Thread) {
  const before = await mainThread(ctx, unit);
  if (before && before._id !== thread._id) {
    // One nothing was ever said in leaves nothing behind.
    if (!before.messageCount) await ctx.db.patch(before._id, { status: "deleted", workUnitId: undefined, workRole: undefined });
    else await becomeEarlier(ctx, unit, before);
  }
  await ctx.db.patch(thread._id, { workUnitId: unit._id, workRole: "main", title: unit.title, titleSetByOwner: true });
  await ctx.db.patch(unit._id, { mainThreadId: thread._id });
  await markTabs(ctx, thread._id, { workUnitId: unit._id });
  await purgeSourceNodes(ctx, "thread", thread._id);
}

async function becomeEarlier(ctx: MutationCtx, unit: Unit, thread: Thread) {
  const wasMain = thread.workRole === "main";
  await ctx.db.patch(thread._id, {
    workUnitId: unit._id,
    workRole: "earlier",
    // Its name was the work's: what it was about in short tells it from the next one.
    ...(wasMain ? { title: earlierTitle(thread), titleSetByOwner: undefined } : {}),
  });
  await markTabs(ctx, thread._id, { workUnitId: undefined, ...(wasMain ? { hiddenAt: Date.now(), selected: false } : {}) });
}

const earlierTitle = (thread: Thread) => (thread.summaryShort ?? thread.previewText ?? thread.title).replace(/\s+/g, " ").trim().slice(0, 60) || "Earlier chat";

/** It is an ordinary conversation again, in the Library as those are. */
async function letGo(ctx: MutationCtx, thread: Thread) {
  if (thread.workRole === "main" && !thread.messageCount) {
    await ctx.db.patch(thread._id, { status: "deleted", workUnitId: undefined, workRole: undefined });
    return;
  }
  await ctx.db.patch(thread._id, { workUnitId: undefined, workRole: undefined });
  await markTabs(ctx, thread._id, { workUnitId: undefined });
  await ensureThreadWorkspacePlacement(ctx, { threadId: thread._id, ownerAccountId: thread.ownerAccountId, workspaceId: thread.workspaceId, pinned: thread.pinned });
}

/** The work was taken away: its chat leaves the island with it, and is there again if the work comes back. */
export async function putChatAway(ctx: MutationCtx, unit: Unit) {
  const main = await mainThread(ctx, unit);
  if (main) await markTabs(ctx, main._id, { hiddenAt: Date.now(), selected: false });
}

/**
 * Deletes what was said around works finished or taken away long enough ago, a
 * budget of rows at a time: the chats before the main one and the helpers'.
 * The main chat always stays: with a finished work, or as an ordinary thread
 * once a work taken away is gone. What either linked is never touched.
 */
export async function sweepEndedWorks(ctx: MutationCtx, now: number, budget: number) {
  const removed: Record<string, number> = {};
  const count = (table: string, n: number) => {
    if (n) removed[table] = (removed[table] ?? 0) + n;
    budget -= n;
  };
  const due = await ctx.db.query("workUnits").withIndex("by_threads_end", (q) => q.gt("threadsEndAt", 0).lt("threadsEndAt", now)).take(10);
  for (const unit of due) {
    for (;;) {
      const aside = (workRole: "helper" | "earlier") => ctx.db.query("spectraThreads").withIndex("by_work", (q) => q.eq("workUnitId", unit._id).eq("workRole", workRole)).first();
      const thread = (await aside("helper")) ?? (await aside("earlier"));
      if (!thread) break;
      const messages = await ctx.db.query("spectraMessages").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).take(budget);
      for (const message of messages) await ctx.db.delete(message._id);
      count("spectraMessages", messages.length);
      if (budget <= 0) return { removed, more: true };
      const tabs = await ctx.db.query("spectraRunTabs").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).take(100);
      for (const tab of tabs) await ctx.db.delete(tab._id);
      count("spectraRunTabs", tabs.length);
      count("orgNodes", await purgeSourceNodes(ctx, "thread", thread._id));
      await ctx.db.delete(thread._id);
      count("spectraThreads", 1);
      if (budget <= 0) return { removed, more: true };
    }
    if (unit.removedAt) {
      const main = await mainThread(ctx, unit);
      if (main) await ctx.db.patch(main._id, { workUnitId: undefined, workRole: undefined });
      await ctx.db.delete(unit._id);
      count("workUnits", 1);
    } else await ctx.db.patch(unit._id, { threadsEndAt: undefined });
  }
  return { removed, more: due.length === 10 };
}

/** The work's chat is called what the work is called. */
export async function renameMain(ctx: MutationCtx, unit: Unit, title: string) {
  const main = await mainThread(ctx, unit);
  if (main && main.title !== title) await ctx.db.patch(main._id, { title });
}

/** Said in its chat: the work moves up wherever works are listed. */
export async function touchWork(ctx: MutationCtx, thread: Thread, now: number) {
  if (thread.workRole !== "main" || !thread.workUnitId) return;
  const unit = await ctx.db.get(thread.workUnitId);
  // Still talked about after it was finished: what is around its chat stays as long again.
  if (unit && !unit.removedAt) await ctx.db.patch(unit._id, { updatedAt: now, ...(unit.threadsEndAt ? { threadsEndAt: trashGoesAt(now) } : {}) });
}

/** Where what the chat makes is filed: the workspace the work's own things are in. */
async function workspaceOf(ctx: MutationCtx, unit: Unit) {
  for (const link of unit.links.slice(0, 8)) {
    const node = await findPrimaryNode(ctx, unit.ownerAccountId, "work", link.artifactId);
    const workspace = node && node.deletedAt === undefined && node.workspaceContextId ? await ctx.db.get(node.workspaceContextId) : null;
    if (workspace && workspace.ownerAccountId === unit.ownerAccountId && workspace.schoolId === unit.schoolId && workspace.status === "active") return workspace._id;
  }
  return undefined;
}

/**
 * The work's chat, made the first time it is asked for. A work from before
 * works had one takes the conversation that was open beside it, when that was
 * about something in the work.
 */
export async function chatFor(ctx: MutationCtx, unit: Unit) {
  const main = await mainThread(ctx, unit);
  if (main) return main;
  const beside = unit.arrangement?.thread ? ctx.db.normalizeId("spectraThreads", unit.arrangement.thread.id) : null;
  const known = beside ? await ctx.db.get(beside) : null;
  const linked = new Set(unit.links.map((link) => link.artifactId));
  if (
    known && known.status === "active" && known.ownerAccountId === unit.ownerAccountId && known.schoolId === unit.schoolId &&
    !known.workUnitId && !known.passport && !unit.mainThreadId &&
    [known.artifactId, ...(known.contextArtifactIds ?? [])].some((id) => id && linked.has(id))
  ) {
    await becomeMain(ctx, unit, known);
    return (await ctx.db.get(known._id))!;
  }
  const now = Date.now();
  const threadId = await ctx.db.insert("spectraThreads", {
    ownerAccountId: unit.ownerAccountId,
    schoolId: unit.schoolId,
    title: unit.title,
    titleSetByOwner: true,
    origin: "chat",
    workspaceId: await workspaceOf(ctx, unit),
    workUnitId: unit._id,
    workRole: "main",
    status: "active",
    messageCount: 0,
    readSchemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.patch(unit._id, { mainThreadId: threadId });
  return (await ctx.db.get(threadId))!;
}

/** Opens a work's chat, wherever the work was pressed. */
export const open = mutation({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => {
    const { unit } = await ownUnit(ctx, workUnitId);
    const thread = await chatFor(ctx, unit);
    return { threadId: thread._id, title: unit.title };
  },
});

/** The conversation a work was started in is where it goes on. */
export async function adoptInto(ctx: MutationCtx, workUnitId: Id<"workUnits">, threadId: string | undefined) {
  const id = threadId ? ctx.db.normalizeId("spectraThreads", threadId) : null;
  const [unit, thread] = await Promise.all([ctx.db.get(workUnitId), id ? ctx.db.get(id) : null]);
  if (!unit || !thread || thread.workUnitId || thread.passport || thread.status !== "active" || thread.ownerAccountId !== unit.ownerAccountId || thread.schoolId !== unit.schoolId)
    return false;
  const main = await mainThread(ctx, unit);
  if (main?.messageCount) return false;
  await becomeMain(ctx, unit, thread);
  return true;
}

/**
 * Puts a conversation in a work, or takes it out (null). It becomes the work's
 * chat when nothing has been said in that yet, and one of its earlier chats
 * otherwise, which the work's chat can read.
 */
export const move = mutation({
  args: { threadId: v.id("spectraThreads"), workUnitId: v.union(v.id("workUnits"), v.null()) },
  handler: async (ctx, { threadId, workUnitId }) => {
    const { thread } = await ownThread(ctx, threadId);
    if (!isOwnChat(thread)) throw new Error("THREAD_NOT_MOVABLE: That conversation can't be moved.");
    const from = thread.workUnitId ?? null;
    const title = thread.title;
    if (from === workUnitId) return { threadId, from, title, role: thread.workRole ?? null, work: null };
    if (thread.workRole === "main") throw new Error("THREAD_IS_THE_WORK: This is the work's own chat, so it stays with it.");
    if (!workUnitId) {
      await letGo(ctx, thread);
      return { threadId, from, title, role: null, work: null };
    }
    const { unit } = await ownUnit(ctx, workUnitId);
    const main = await mainThread(ctx, unit);
    if (main?.messageCount) await becomeEarlier(ctx, unit, thread);
    else await becomeMain(ctx, unit, thread);
    return { threadId, from, title, role: main?.messageCount ? ("earlier" as const) : ("main" as const), work: { id: unit._id, title: unit.title } };
  },
});

/** Undoes a move that made the conversation the work's chat, giving it its own name back. */
export const undoMove = mutation({
  args: { threadId: v.id("spectraThreads"), to: v.union(v.id("workUnits"), v.null()), title: v.string() },
  handler: async (ctx, { threadId, to, title }) => {
    const { thread } = await ownThread(ctx, threadId);
    if (!thread.workUnitId || !isOwnChat(thread)) return null;
    const unit = await ctx.db.get(thread.workUnitId);
    if (unit && unit.mainThreadId === thread._id) await ctx.db.patch(unit._id, { mainThreadId: undefined });
    await letGo(ctx, thread);
    await ctx.db.patch(thread._id, { title: title.trim().slice(0, 88) || thread.title });
    if (to) {
      const { unit: back } = await ownUnit(ctx, to);
      await becomeEarlier(ctx, back, (await ctx.db.get(thread._id))!);
    }
    return null;
  },
});

/** Starts the work's chat afresh. What was said stays, with the earlier chats. */
export const renew = mutation({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => {
    const { unit } = await ownUnit(ctx, workUnitId);
    const main = await chatFor(ctx, unit);
    if (!main.messageCount) return { threadId: main._id, before: null };
    const last = main.lastRunId ? await ctx.db.get(main.lastRunId) : null;
    if (last && isActiveRunStatus(last.status)) throw new Error("WORK_CHAT_BUSY: Spectra is still answering here. Stop it first.");
    await becomeEarlier(ctx, unit, main);
    const thread = await chatFor(ctx, (await ctx.db.get(unit._id))!);
    return { threadId: thread._id, before: main._id };
  },
});

/** Goes on in one of the earlier chats: it is the work's chat again. */
export const bringBack = mutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }) => {
    const { thread } = await ownThread(ctx, threadId);
    if (thread.workRole !== "earlier" || !thread.workUnitId) throw new Error("THREAD_NOT_EARLIER: That isn't one of a work's earlier chats.");
    const { unit } = await ownUnit(ctx, thread.workUnitId);
    await becomeMain(ctx, unit, thread);
    return { workUnitId: unit._id };
  },
});

/* ------------------------------------------------------------ helpers */

async function runOf(ctx: QueryCtx | MutationCtx, thread: Thread) {
  if (!thread.lastRunId) return null;
  const tab = await ctx.db
    .query("spectraRunTabs")
    .withIndex("by_account_run", (q) => q.eq("ownerAccountId", thread.ownerAccountId).eq("runId", thread.lastRunId!))
    .first();
  if (tab?.runSummary?._id === thread.lastRunId) return tab.runSummary;
  return await ctx.db.get(thread.lastRunId);
}

/** Working, back with something, or ended without it. Read from its run, so a stopped or lost one never counts as working. */
async function stateOf(ctx: QueryCtx | MutationCtx, thread: Thread, now: number): Promise<{ state: HelperState; runId?: Id<"spectraAiRuns">; executionId?: string }> {
  const helper = thread.helper!;
  const run = await runOf(ctx, thread);
  const since = run && "createdAt" in run ? run.createdAt : 0;
  if (run && isActiveRunStatus(run.status)) return { state: "working", runId: run._id, executionId: run.executionId };
  if (since < helper.askedAt && !helper.reportedAt && now - helper.askedAt < ASKED_HELD_MS) return { state: "working" };
  return { state: helper.reportedAt ? "done" : "stopped" };
}

async function helpersOf(ctx: QueryCtx | MutationCtx, unit: Unit, now: number) {
  const threads = (await threadsOf(ctx, unit, "helper", 40)).filter((thread) => thread.helper && thread.status === "active");
  return await Promise.all(threads.map(async (thread) => ({ thread, ...(await stateOf(ctx, thread, now)) })));
}

const helperRead = ({ thread, state, runId, executionId }: Awaited<ReturnType<typeof helpersOf>>[number]) => ({
  threadId: thread._id,
  name: thread.helper!.name,
  task: thread.helper!.task,
  about: thread.helper!.about,
  state,
  ...(runId ? { runId } : {}),
  ...(executionId ? { executionId } : {}),
  edits: thread.helper!.edits,
  report: thread.helper!.report,
  askedAt: thread.helper!.askedAt,
  reportedAt: thread.helper!.reportedAt,
});

/** Who is helping in a work right now. Its tab carries them, so what shows them asks nothing more. */
export async function workingHelpers(ctx: QueryCtx, workUnitId: Id<"workUnits">) {
  const unit = await ctx.db.get(workUnitId);
  if (!unit || unit.removedAt) return [];
  return (await helpersOf(ctx, unit, Date.now())).flatMap((each) => (each.state === "working" ? [{ threadId: each.thread._id, name: each.thread.helper!.name, about: each.thread.helper!.about }] : []));
}

/** Who is helping a work's chat right now and what each is doing this moment, for the foot of that chat. */
export const helping = query({
  args: { threadId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("spectraThreads", args.threadId);
    const thread = id && (await ctx.db.get(id));
    if (!thread || !isTheirs(thread, actor) || thread.workRole !== "main" || !thread.workUnitId) return [];
    const unit = await ctx.db.get(thread.workUnitId);
    if (!unit || unit.removedAt) return [];
    const working = (await helpersOf(ctx, unit, Date.now())).filter((each) => each.state === "working");
    return await Promise.all(
      working.map(async ({ thread: helper, runId }) => ({
        threadId: helper._id,
        name: helper.helper!.name,
        about: helper.helper!.about,
        doing: runId ? (await ctx.db.get(runId))?.dockSummary?.checkpointSummary : undefined,
      })),
    );
  },
});

/** The work's chat, who is helping, and the conversations from before: what its page shows, folded. */
export const about = query({
  args: { workUnitId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("workUnits", args.workUnitId);
    const unit = id && (await ctx.db.get(id));
    if (!unit || unit.removedAt || unit.ownerAccountId !== actor.accountId || unit.schoolId !== actor.schoolId) return null;
    const [main, helpers, kept, ...aboutLinks] = await Promise.all([
      mainThread(ctx, unit),
      helpersOf(ctx, unit, Date.now()),
      threadsOf(ctx, unit, "earlier", EARLIER_SHOWN),
      ...unit.links.map((link) => ctx.db.query("spectraThreads").withIndex("by_artifact", (q) => q.eq("artifactId", link.artifactId)).order("desc").take(10)),
    ]);
    // Those kept in it, and those from before works had a chat that are about something in it.
    const earlier = new Map(kept.map((thread) => [thread._id, thread]));
    for (const thread of aboutLinks.flat()) if (!thread.workUnitId) earlier.set(thread._id, thread);
    const shown = [...earlier.values()]
      .filter((thread) => isTheirs(thread, actor) && isOwnChat(thread) && thread.messageCount !== 0)
      .sort((a, b) => (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt))
      .slice(0, EARLIER_SHOWN);
    const trashed = await Promise.all(shown.map(async (thread) => (await findPrimaryNode(ctx, actor.accountId, "thread", thread._id))?.deletedAt !== undefined));
    return {
      main: main && { threadId: main._id, title: unit.title, messageCount: main.messageCount ?? 0, lastRunId: main.lastRunId, lastMessageAt: main.lastMessageAt, previewText: main.previewText },
      helpers: helpers.map(helperRead),
      earlier: shown.flatMap((thread, index) =>
        trashed[index] ? [] : [{ threadId: thread._id, title: thread.title, kept: thread.workUnitId === unit._id, lastRunId: thread.lastRunId, lastMessageAt: thread.lastMessageAt ?? thread.updatedAt }],
      ),
    };
  },
});

/** What a run needs of the work its conversation belongs to (workUnits.chatForRun): the record as `read` reads it, who is helping, and how many chats came before. */
export async function chatInWork<Work>(ctx: QueryCtx, threadId: Id<"spectraThreads">, read: (actor: Awaited<ReturnType<typeof ownThread>>["actor"], unit: Unit) => Promise<Work>) {
  const { actor, thread } = await ownThread(ctx, threadId);
  if (!thread.workUnitId || !thread.workRole) return null;
  const unit = await ctx.db.get(thread.workUnitId);
  if (!unit || unit.removedAt || unit.ownerAccountId !== actor.accountId) return null;
  const work = await read(actor, unit);
  if (thread.workRole === "helper") {
    const helper = thread.helper!;
    const titles = await Promise.all(helper.edits.map(async (id) => ({ id, title: String((await artifactSummaryFor(ctx, id))?.projection?.title ?? "Untitled") })));
    return { role: "helper" as const, work, helper: { name: helper.name, task: helper.task, edits: titles } };
  }
  const [helpers, earlier] = await Promise.all([helpersOf(ctx, unit, Date.now()), threadsOf(ctx, unit, "earlier", EARLIER_SHOWN)]);
  return {
    role: thread.workRole,
    work,
    helpers: helpers.map(helperRead),
    earlier: earlier.filter((each) => each.status === "active").map((each) => ({ threadId: each._id, title: each.title })),
    /** It was a conversation before it was this work's chat, so what the work needs to know may only be said in it. */
    older: thread._creationTime < unit._creationTime,
    /** The last thing said here: a report newer than this has not been heard yet. */
    lastMessageAt: thread.lastMessageAt,
  };
}

const HEARD_MESSAGES = 6;
const HEARD_CHARS = 700;
const HEARD_NOTES = 5_000;

/**
 * What has been said in a work, short enough to be read by something else that
 * works for it (what Spectra prepares while the person is away): its chat's
 * running notes, the last things said, and what its helpers came back with.
 */
export async function heardIn(ctx: QueryCtx, unit: Unit) {
  const main = await mainThread(ctx, unit);
  if (!main?.messageCount) return null;
  const [messages, helpers] = await Promise.all([
    ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", main._id)).order("desc").take(HEARD_MESSAGES),
    threadsOf(ctx, unit, "helper", 4),
  ]);
  return {
    notes: (main.summaryLong ?? "").slice(-HEARD_NOTES),
    last: messages.reverse().flatMap((message) => (message.role === "user" || message.role === "assistant") && !message.metadata?.helper && message.content.trim() ? [{ who: message.role, said: message.content.replace(/\s+/g, " ").trim().slice(0, HEARD_CHARS) }] : []),
    reports: helpers.flatMap((thread) => (thread.helper?.report ? [{ name: thread.helper.name, said: thread.helper.report.slice(0, HEARD_CHARS) }] : [])),
  };
}

const vHelperAsk = {
  runId: v.id("spectraAiRuns"),
  executionId: v.string(),
  name: v.string(),
  task: v.string(),
  about: v.optional(v.string()),
  edits: v.optional(v.array(v.string())),
  then: v.optional(v.string()),
};

async function askingRun(ctx: MutationCtx, runId: Id<"spectraAiRuns">, executionId: string) {
  const actor = await requireSpectraActor(ctx);
  const run = await ctx.db.get(runId);
  const thread = run?.threadId ? await ctx.db.get(run.threadId) : null;
  if (!run || run.ownerAccountId !== actor.accountId || run.executionId !== executionId || !thread) throw new Error("AI run not found");
  if (thread.workRole === "helper") throw new Error("HELPER_NESTED: A helper does its own job and has no helpers.");
  const unit = thread.workRole === "main" && thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
  if (!unit || unit.removedAt) throw new Error("HELPER_NEEDS_WORK: Helpers belong to a work's own chat. Do this yourself here.");
  return { actor, run, thread, unit };
}

/**
 * Gives a job away. A name the work already knows is the same helper again,
 * with what it learned; one still working takes the words into what it is
 * doing. Every limit is checked here, whatever the asking chat was told.
 */
/** Whoever watches the work's tab hears that someone else, or one fewer, is helping. */
async function tellTab(ctx: MutationCtx, main: Id<"spectraThreads">, now: number) {
  const tab = await ctx.db.query("spectraRunTabs").withIndex("by_thread", (q) => q.eq("threadId", main)).order("desc").first();
  if (tab) await ctx.db.patch(tab._id, { updatedAt: now });
}

export const ask = mutation({
  args: vHelperAsk,
  handler: async (ctx, args) => {
    const { actor, run, unit } = await askingRun(ctx, args.runId, args.executionId);
    const name = args.name.replace(/\s+/g, " ").trim().slice(0, 40);
    const task = args.task.trim().slice(0, 6_000);
    if (!name || !task) throw new Error("HELPER_INVALID: Give the helper a short name and a whole job.");
    const now = Date.now();
    const helpers = await helpersOf(ctx, unit, now);
    const known = helpers.find((each) => each.thread.helper!.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (known?.state === "working") {
      if (!known.runId || !known.executionId) throw new Error(`HELPER_BUSY: ${name} is only just starting. It has its job already.`);
      return { threadId: known.thread._id, name: known.thread.helper!.name, joined: { runId: known.runId, executionId: known.executionId }, task };
    }
    const working = helpers.filter((each) => each.state === "working");
    if (working.length >= MAX_WORKING_HELPERS)
      throw new Error(`HELPER_LIMIT: ${working.map((each) => each.thread.helper!.name).join(" and ")} are still working, and two at a time is the most. Do this yourself, or once one is back.`);
    if (!known && helpers.length >= MAX_HELPERS)
      throw new Error(`HELPER_LIMIT: This work has had ${MAX_HELPERS} helpers. Ask one of them again: ${helpers.map((each) => each.thread.helper!.name).join(", ")}.`);
    const edits: Id<"spectraArtifacts">[] = [];
    for (const value of args.edits ?? []) {
      const id = ctx.db.normalizeId("spectraArtifacts", value);
      if (!id) throw new Error("HELPER_INVALID: One of the artifacts it would change isn't there. Use ids from search or the work.");
      const holder = working.find((each) => each.thread.helper!.edits.includes(id));
      if (holder) throw new Error(`HELPER_HOLDS: ${holder.thread.helper!.name} is changing that artifact now, and only one at a time may.`);
      edits.push(id);
    }
    const then = args.then?.trim().slice(0, 600);
    const about = args.about?.replace(/\s+/g, " ").trim().slice(0, 120);
    const helper = { name: known?.thread.helper!.name ?? name, task, ...(about ? { about } : {}), edits: edits.slice(0, 6), askedAt: now, askedByRunId: run._id, ...(then ? { then } : {}) };
    await tellTab(ctx, unit.mainThreadId!, now);
    if (known) {
      await ctx.db.patch(known.thread._id, { helper });
      return { threadId: known.thread._id, name: helper.name, joined: null, task };
    }
    const main = (await mainThread(ctx, unit))!;
    const threadId = await ctx.db.insert("spectraThreads", {
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      title: name,
      titleSetByOwner: true,
      origin: "chat",
      workspaceId: main.workspaceId,
      workUnitId: unit._id,
      workRole: "helper",
      helper,
      ...(main.runtime ? { runtime: main.runtime } : {}),
      status: "active",
      messageCount: 0,
      readSchemaVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { threadId, name, joined: null, task };
  },
});

/** Its run could not start: it holds no place. */
export const unask = mutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }) => {
    const { thread } = await ownThread(ctx, threadId);
    if (!thread.helper) return null;
    if (!thread.messageCount) await ctx.db.patch(thread._id, { status: "deleted" });
    else await ctx.db.patch(thread._id, { helper: { ...thread.helper, askedAt: 0 } });
    return null;
  },
});

/** Who is changing this artifact right now, when a helper of this work is: the chat leaves it alone until then. */
export const heldBy = query({
  args: { threadId: v.id("spectraThreads"), artifactId: v.string() },
  handler: async (ctx, { threadId, artifactId }) => {
    const { thread } = await ownThread(ctx, threadId);
    const unit = thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
    if (!unit) return null;
    const holder = (await helpersOf(ctx, unit, Date.now())).find((each) => each.state === "working" && each.thread._id !== thread._id && each.thread.helper!.edits.some((id) => id === artifactId));
    return holder ? holder.thread.helper!.name : null;
  },
});

/**
 * A helper is back. What it found is always kept in the chat as a folded
 * message, so no answer that was only just starting or ending can lose it. A
 * chat that is answering hears it in the middle of that too, and one at rest
 * goes on with what was to come after (`goOn`), which the caller starts.
 */
export const report = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string(), report: v.string(), failed: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const run = await ctx.db.get(args.runId);
    const thread = run?.threadId ? await ctx.db.get(run.threadId) : null;
    if (!run || run.ownerAccountId !== actor.accountId || run.executionId !== args.executionId || !thread?.helper || !thread.workUnitId) throw new Error("AI run not found");
    if (thread.helper.reportedAt && thread.helper.reportedAt >= thread.helper.askedAt) return { goOn: null };
    const now = Date.now();
    const unit = await ctx.db.get(thread.workUnitId);
    const main = unit && !unit.removedAt ? await mainThread(ctx, unit) : null;
    const said = args.report.trim().slice(0, REPORT_CHARS) || (args.failed ? "It stopped before it had anything." : "Done.");
    await ctx.db.patch(thread._id, { helper: { ...thread.helper, report: said, reportedAt: now } });
    if (main) await tellTab(ctx, main._id, now);
    if (!main) return { goOn: null };
    const { name, then } = thread.helper;
    const heard = `[Spectra] Your helper ${name} ${args.failed ? "stopped before finishing" : "is back"}. The person has not seen this:\n${said}${then ? `\n\nYou meant to go on with: ${then}` : ""}`;
    const last = main.lastRunId ? await ctx.db.get(main.lastRunId) : null;
    if (last && (last.status === "running" || last.status === "queued")) {
      const row = await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", last._id)).unique();
      if (row && row.executionId === last.executionId) {
        await ctx.db.patch(row._id, { steers: [...(row.steers ?? []), { text: heard, createdAt: now }].slice(-10), updatedAt: now });
        await ctx.db.patch(last._id, { steerWaiting: true });
      }
    }
    if (then && !args.failed && !(last && isActiveRunStatus(last.status))) return { goOn: { threadId: main._id, prompt: heard, workspaceId: main.workspaceId } };
    const lastMessage = await ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", main._id)).order("desc").first();
    await ctx.db.insert("spectraMessages", {
      threadId: main._id,
      schoolId: main.schoolId,
      role: "assistant",
      // Its report names what it made by id, which means nothing to a reader.
      content: said.replace(/\s*\((?:artifact )?id:?\s*`?[a-z0-9]{24,}`?\)/gi, ""),
      metadata: { helper: { threadId: thread._id, name, ...(args.failed ? { failed: true } : {}) } },
      createdAt: now,
      ordinal: (lastMessage?.ordinal ?? 0) + 1,
    });
    await ctx.db.patch(main._id, { ...(main.messageCount === undefined ? {} : { messageCount: main.messageCount + 1 }), lastMessageAt: now, updatedAt: now });
    return { goOn: null };
  },
});

/** The helpers a run asked for that still work: stopping the chat stops them. */
export async function helpersAskedBy(ctx: MutationCtx, run: Doc<"spectraAiRuns">) {
  const thread = run.threadId ? await ctx.db.get(run.threadId) : null;
  const unit = thread?.workRole === "main" && thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
  if (!unit) return [];
  return (await helpersOf(ctx, unit, Date.now())).flatMap((each) =>
    each.state === "working" && each.runId && each.executionId && each.thread.helper!.askedByRunId === run._id ? [{ runId: each.runId, executionId: each.executionId }] : [],
  );
}
