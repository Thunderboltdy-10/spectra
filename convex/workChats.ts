import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { helperForRun, helperRead, helpersJoin, helpersOf, helpedThread, mainThread } from "./helpers";
import { mutation } from "./orgNodeMutation";
import { trashGoesAt } from "../shared/trash";
import { findPrimaryNode, purgeSourceNodes } from "./orgTreeShared";
import { isActiveRunStatus } from "./spectraRunLifecycle";
import { dropWrittenDown } from "./threadHistoryShared";
import { ensureThreadWorkspacePlacement, requireSpectraActor } from "./spectraShared";
import { forgetPlace } from "./placeForgetting";
import { asPerson, keepForPerson, personOf, threadsInWork, workFor, type WorkOf } from "./workPeople";

/*
 * The chat of a work (docs/product/WORK.md, "One chat"). A work has one chat
 * that everything about it is said in, however many sittings it takes: it
 * starts each time from the work's record, its own notes and the last few
 * messages, and looks older things up. Conversations about the work from
 * before stay readable as earlier chats.
 *
 * That chat does the work itself. Now and then it gives a separate job away to
 * a helper (helpers.ts).
 */

const EARLIER_SHOWN = 20;

type Thread = Doc<"spectraThreads">;
type Unit = WorkOf;
type Actor = Awaited<ReturnType<typeof requireSpectraActor>>;

const isTheirs = (thread: Thread | null, actor: Actor): thread is Thread =>
  Boolean(thread && thread.ownerAccountId === actor.accountId && thread.schoolId === actor.schoolId && thread.status === "active");

/** A conversation of the person's own: not a passport's reading, not a helper's job, not a schedule's run. */
export const isOwnChat = (thread: Pick<Thread, "passport" | "workRole" | "scheduleRunId">) => !thread.passport && thread.workRole !== "helper" && !thread.scheduleRunId;

/** The work as this person has it, theirs or shared with them: its chats are always their own. */
async function ownUnit(ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) {
  const actor = await requireSpectraActor(ctx);
  const found = await workFor(ctx, actor, workUnitId);
  if (!found) throw new Error("WORK_UNIT_NOT_FOUND: That work isn't here any more.");
  return { actor, unit: found.unit };
}

async function ownThread(ctx: QueryCtx | MutationCtx, threadId: Id<"spectraThreads">) {
  const actor = await requireSpectraActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!isTheirs(thread, actor)) throw new Error("THREAD_NOT_FOUND: That conversation isn't here any more.");
  return { actor, thread };
}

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
  await keepForPerson(ctx, unit, { mainThreadId: thread._id });
  await markTabs(ctx, thread._id, { workUnitId: unit._id });
  await purgeSourceNodes(ctx, "thread", thread._id);
  await helpersJoin(ctx, thread, unit);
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

/** Someone is no longer in a work that was shared with them: what they said about it stays theirs, as ordinary conversations. */
export async function letChatsGo(ctx: MutationCtx, workUnitId: Id<"workUnits">, accountId: Id<"accounts">) {
  const threads = await ctx.db.query("spectraThreads").withIndex("by_work_person", (q) => q.eq("workUnitId", workUnitId).eq("ownerAccountId", accountId)).take(100);
  for (const thread of threads) {
    // A helper's report is in the chat that asked for it.
    if (thread.workRole === "helper") await ctx.db.patch(thread._id, { status: "deleted", workUnitId: undefined });
    else await letGo(ctx, thread);
  }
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
    // In a shared work everybody has chats of their own.
    const members = await ctx.db.query("workMembers").withIndex("by_work", (q) => q.eq("workUnitId", unit._id)).take(200);
    const left = [unit.ownerAccountId, ...members.map((member) => member.accountId)];
    while (left.length) {
      const aside = (workRole: "helper" | "earlier") => ctx.db.query("spectraThreads").withIndex("by_work_person", (q) => q.eq("workUnitId", unit._id).eq("ownerAccountId", left[0]!).eq("workRole", workRole)).first();
      const thread = (await aside("helper")) ?? (await aside("earlier"));
      if (!thread) {
        left.shift();
        continue;
      }
      const messages = await ctx.db.query("spectraMessages").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).take(budget);
      for (const message of messages) await ctx.db.delete(message._id);
      count("spectraMessages", messages.length);
      if (budget <= 0) return { removed, more: true };
      const tabs = await ctx.db.query("spectraRunTabs").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).take(100);
      for (const tab of tabs) await ctx.db.delete(tab._id);
      count("spectraRunTabs", tabs.length);
      count("spectraThreadHistory", await dropWrittenDown(ctx, thread._id));
      count("orgNodes", await purgeSourceNodes(ctx, "thread", thread._id));
      await ctx.db.delete(thread._id);
      count("spectraThreads", 1);
      if (budget <= 0) return { removed, more: true };
    }
    if (unit.removedAt) {
      count("workLog", await forgetPlace(ctx, "work", unit._id));
      const main = await mainThread(ctx, unit);
      if (main) await letGo(ctx, main);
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
  // Somebody else's chat about it is their own: their talking moves nothing for the others.
  if (unit && !unit.removedAt && unit.ownerAccountId === thread.ownerAccountId) await ctx.db.patch(unit._id, { updatedAt: now, ...(unit.threadsEndAt ? { threadsEndAt: trashGoesAt(now) } : {}) });
}

/** Where what the chat makes is filed: the workspace the work's own things are in. */
async function workspaceOf(ctx: MutationCtx, unit: Unit) {
  for (const link of unit.links.slice(0, 8)) {
    const node = await findPrimaryNode(ctx, personOf(unit), "work", link.artifactId);
    const workspace = node && node.deletedAt === undefined && node.workspaceContextId ? await ctx.db.get(node.workspaceContextId) : null;
    if (workspace && workspace.ownerAccountId === personOf(unit) && workspace.schoolId === unit.schoolId && workspace.status === "active") return workspace._id;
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
    known && known.status === "active" && known.ownerAccountId === personOf(unit) && known.schoolId === unit.schoolId &&
    !known.workUnitId && !known.passport && !unit.mainThreadId &&
    [known.artifactId, ...(known.contextArtifactIds ?? [])].some((id) => id && linked.has(id))
  ) {
    await becomeMain(ctx, unit, known);
    return (await ctx.db.get(known._id))!;
  }
  const now = Date.now();
  const threadId = await ctx.db.insert("spectraThreads", {
    ownerAccountId: personOf(unit),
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
  await keepForPerson(ctx, unit, { mainThreadId: threadId });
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
    const kept = await ctx.db.get(thread.workUnitId);
    const unit = kept && (await asPerson(ctx, kept, thread.ownerAccountId));
    if (unit && unit.mainThreadId === thread._id) await keepForPerson(ctx, unit, { mainThreadId: undefined });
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
    const thread = await chatFor(ctx, await asPerson(ctx, (await ctx.db.get(unit._id))!, personOf(unit)));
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

/** The work's chat, who is helping, and the conversations from before: what its page shows, folded. */
export const about = query({
  args: { workUnitId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("workUnits", args.workUnitId);
    const unit = id && (await workFor(ctx, actor, id))?.unit;
    if (!unit) return null;
    const [main, helpers, kept, ...aboutLinks] = await Promise.all([
      mainThread(ctx, unit),
      helpersOf(ctx, { unit }, Date.now()),
      threadsInWork(ctx, unit, "earlier", EARLIER_SHOWN),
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
  if (!thread.workUnitId || !thread.workRole) return await helpedThread(ctx, thread);
  const unit = (await workFor(ctx, actor, thread.workUnitId))?.unit;
  if (!unit) return null;
  const work = await read(actor, unit);
  if (thread.workRole === "helper") return { role: "helper" as const, work, helper: await helperForRun(ctx, thread) };
  const [helpers, earlier] = await Promise.all([helpersOf(ctx, { unit }, Date.now()), threadsInWork(ctx, unit, "earlier", EARLIER_SHOWN)]);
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
    threadsInWork(ctx, unit, "helper", 4),
  ]);
  return {
    notes: (main.summaryLong ?? "").slice(-HEARD_NOTES),
    last: messages.reverse().flatMap((message) => (message.role === "user" || message.role === "assistant") && !message.metadata?.helper && message.content.trim() ? [{ who: message.role, said: message.content.replace(/\s+/g, " ").trim().slice(0, HEARD_CHARS) }] : []),
    reports: helpers.flatMap((thread) => (thread.helper?.report ? [{ name: thread.helper.name, said: thread.helper.report.slice(0, HEARD_CHARS) }] : [])),
  };
}
