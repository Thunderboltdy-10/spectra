import { stillGoes } from "./letIn";
import { onlyServer, vServerMark } from "./fromServer";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { readChoice } from "../shared/models";
import { chatModelsOf } from "./aiModelsSchema";
import { countHelper } from "./activityCountsShared";
import { APP_UNAVAILABLE, derivedKey, postSigned } from "./executionScheduler";
import { internalAction, internalMutation, query } from "./functions";
import { effectiveLimit } from "./limitsShared";
import { mutation } from "./orgNodeMutation";
import { artifactSummaryFor } from "./orgTreeShared";
import { platformStopped } from "./platformControls";
import { isActiveRunStatus, type SpectraRunStatus } from "./spectraRunLifecycle";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { asPerson, personOf, threadsInWork, type WorkOf } from "./workPeople";

/*
 * Helpers (docs/ai/HARNESS.md, "Helpers"). A chat does its work itself. Now
 * and then it gives a separate job away to a helper, a conversation of
 * Spectra's own that nobody has to look at: in an ordinary thread, in a work
 * and in a code project, and whichever AI answers there.
 *
 * What holds is kept here, not asked for in words. So many work at once, as
 * the platform admin set it, and only one that is running takes a place: one
 * more waits its turn and starts by itself, as does one whose artifact another
 * is changing. A helper that lacks something stops with its question, takes no
 * place meanwhile, and goes on with all it had once the chat or the person has
 * answered. One that is lost gives its place back and the chat hears of it.
 */

/** Asked to begin, and its run not there yet: its place is held this long. */
const STARTING_MS = 60_000;
/** Tries before a helper that can't start is given up and the chat told. */
const START_TRIES = 3;
/** One person's helpers running at once, over all their chats. The rest wait. A guard against floods, far above real use. */
const MAX_RUNNING_PER_ACCOUNT = 24;
/** Helpers of one chat not done yet. Only a chat gone wild gets here. */
const MAX_OPEN = 30;
/** Times a chat goes on by itself without a word from the person. */
const MAX_GONE_ON = 40;
const SHOWN = 40;
const REPORT_CHARS = 6_000;
const HANDED_CHARS = 24_000;
const HANDED_MESSAGE_CHARS = 8_000;
const HANDED_SEARCHED = 200;

type Ctx = QueryCtx | MutationCtx;
type Thread = Doc<"spectraThreads">;
type Unit = WorkOf;
type Run = Doc<"spectraAiRuns">;
/** working: it runs. waiting: for a place. asking: for an answer. */
export type HelperState = "working" | "waiting" | "asking" | "done" | "stopped";
/** The conversation a helper works for, and the work or project it is the chat of. */
type Chat = { thread: Thread; unit: Unit | null };

const OPEN_STATES = new Set<HelperState>(["working", "waiting", "asking"]);
const SAID_BY_HELPER = "[Spectra] Your helper ";

/** The work's chat, when it is still there. */
export async function mainThread(ctx: Ctx, unit: Unit) {
  const thread = unit.mainThreadId ? await ctx.db.get(unit.mainThreadId) : null;
  return thread && thread.status === "active" && thread.workUnitId === unit._id && thread.workRole === "main" && thread.ownerAccountId === personOf(unit) ? thread : null;
}

/** Whose helper this is: the work's chat as it is now, or the ordinary thread that asked. */
export async function chatOf(ctx: Ctx, helper: Thread): Promise<Chat | null> {
  if (helper.workUnitId) {
    const kept = await ctx.db.get(helper.workUnitId);
    const unit = kept && (await asPerson(ctx, kept, helper.ownerAccountId));
    const thread = unit && !unit.removedAt ? await mainThread(ctx, unit) : null;
    return thread ? { thread, unit } : null;
  }
  const thread = helper.helperOf ? await ctx.db.get(helper.helperOf) : null;
  return thread?.status === "active" ? { thread, unit: null } : null;
}

async function runOf(ctx: Ctx, thread: Thread) {
  if (!thread.lastRunId) return null;
  const tab = await ctx.db
    .query("spectraRunTabs")
    .withIndex("by_account_run", (q) => q.eq("ownerAccountId", thread.ownerAccountId).eq("runId", thread.lastRunId!))
    .first();
  if (tab?.runSummary?._id === thread.lastRunId) return tab.runSummary;
  return await ctx.db.get(thread.lastRunId);
}

const reported = (helper: NonNullable<Thread["helper"]>) => Boolean(helper.reportedAt && helper.reportedAt >= helper.askedAt);

/** Read from its run, so a stopped or lost one never counts as working. */
async function stateOf(ctx: Ctx, thread: Thread, now: number): Promise<{ state: HelperState; runId?: Id<"spectraAiRuns">; executionId?: string }> {
  const helper = thread.helper!;
  const waits = thread.helperWaitingSince !== undefined;
  if (!waits && reported(helper)) return { state: "done" };
  const run = await runOf(ctx, thread);
  const its = run ? { runId: run._id, executionId: run.executionId } : {};
  if (run && (run.status === "queued" || run.status === "running")) return { state: "working", ...its };
  if (waits) return { state: helper.startingAt && now - helper.startingAt < STARTING_MS ? "working" : "waiting", ...(run && isActiveRunStatus(run.status) ? its : {}) };
  if (run && isActiveRunStatus(run.status)) return { state: "asking", ...its };
  return { state: "stopped" };
}

export async function helpersOf(ctx: Ctx, of: { unit: Unit } | { thread: Thread }, now: number) {
  const unit = "unit" in of ? of.unit : null;
  const threads = unit
    ? await threadsInWork(ctx, unit, "helper", SHOWN)
    : await ctx.db.query("spectraThreads").withIndex("by_helper_of", (q) => q.eq("helperOf", (of as { thread: Thread }).thread._id)).order("desc").take(SHOWN);
  const helpers = threads.filter((thread) => thread.helper && thread.status === "active");
  return await Promise.all(helpers.map(async (thread) => ({ thread, ...(await stateOf(ctx, thread, now)) })));
}
type Known = Awaited<ReturnType<typeof helpersOf>>[number];

const ofChat = (chat: Chat) => (chat.unit ? { unit: chat.unit } : { thread: chat.thread });

export const helperRead = ({ thread, state, runId, executionId }: Known) => {
  const helper = thread.helper!;
  return {
    threadId: thread._id,
    name: helper.name,
    task: helper.task,
    about: helper.about,
    ...(helper.copyId ? { copyId: helper.copyId } : {}),
    state,
    ...(state === "asking" && helper.asks ? { asks: { kind: helper.asks.kind, question: helper.asks.question } } : {}),
    ...(runId ? { runId } : {}),
    ...(executionId ? { executionId } : {}),
    edits: helper.edits,
    report: helper.report,
    askedAt: helper.askedAt,
    reportedAt: helper.reportedAt,
  };
};

/** Whoever has a chat's tab hears that something changed with its helpers. */
async function tellTab(ctx: MutationCtx, chat: Id<"spectraThreads">, now: number) {
  const tab = await ctx.db.query("spectraRunTabs").withIndex("by_thread", (q) => q.eq("threadId", chat)).order("desc").first();
  if (tab) await ctx.db.patch(tab._id, { updatedAt: now, hasHelpers: true });
}

/** Who is helping in a work right now. Its tab carries them, so what shows them asks nothing more. */
export async function openHelpers(ctx: QueryCtx, of: { workUnitId: Id<"workUnits">; accountId: Id<"accounts"> } | { threadId: Id<"spectraThreads"> }) {
  const kept = "workUnitId" in of ? await ctx.db.get(of.workUnitId) : null;
  const unit = kept && "accountId" in of ? await asPerson(ctx, kept, of.accountId) : null;
  const thread = "threadId" in of ? await ctx.db.get(of.threadId) : null;
  if (unit ? unit.removedAt : !thread) return [];
  return (await helpersOf(ctx, unit ? { unit } : { thread: thread! }, Date.now())).flatMap((each) =>
    OPEN_STATES.has(each.state) ? [{ threadId: each.thread._id, name: each.thread.helper!.name, about: each.thread.helper!.about, state: each.state, ...(each.state === "asking" && each.thread.helper!.asks?.kind === "permission" ? { needsPerson: true } : {}) }] : [],
  );
}

async function ownChat(ctx: Ctx, threadId: string): Promise<Chat | null> {
  const actor = await requireSpectraActor(ctx);
  const id = ctx.db.normalizeId("spectraThreads", threadId);
  const thread = id && (await ctx.db.get(id));
  if (!thread || thread.ownerAccountId !== actor.accountId || thread.schoolId !== actor.schoolId || thread.status !== "active" || thread.workRole === "helper") return null;
  const kept = thread.workRole === "main" && thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
  const unit = kept && (await asPerson(ctx, kept, thread.ownerAccountId));
  return thread.workRole === "main" && (!unit || unit.removedAt) ? null : { thread, unit };
}

/** Who is helping a chat right now, who waits for a place or an answer, and what each is doing this moment: the foot of that chat. */
export const helping = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const chat = await ownChat(ctx, threadId);
    if (!chat) return [];
    const open = (await helpersOf(ctx, ofChat(chat), Date.now())).filter((each) => OPEN_STATES.has(each.state));
    return await Promise.all(
      open
        .sort((a, b) => a.thread.helper!.askedAt - b.thread.helper!.askedAt)
        .map(async (each) => ({
          ...helperRead(each),
          task: undefined,
          report: undefined,
          doing: each.state === "working" && each.runId ? (await ctx.db.get(each.runId))?.dockSummary?.checkpointSummary : undefined,
          /** What the person can press here, when only they can answer. */
          permission: each.state === "asking" && each.thread.helper!.asks?.kind === "permission" && each.runId ? await pressable(ctx, each.runId) : undefined,
        })),
    );
  },
});

/** The choices of a question that only the person may answer, as its card has them. */
async function pressable(ctx: QueryCtx, runId: Id<"spectraAiRuns">) {
  const row = await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", runId)).unique();
  const pending = row?.pending as { kind?: string; toolCallId?: string; options?: Array<{ key?: string; label?: string }> } | undefined;
  if (!row || row.answer || !pending?.toolCallId) return undefined;
  return {
    toolCallId: pending.toolCallId,
    kind: pending.kind === "approval" ? ("approval" as const) : ("question" as const),
    options: (pending.options ?? []).flatMap((option) => (option.key && option.label ? [{ key: option.key, label: option.label }] : [])).slice(0, 4),
  };
}

/** What the run of a chat or of a helper is told about helpers (workUnits.chatForRun). */
export async function helperForRun(ctx: QueryCtx, thread: Thread) {
  const helper = thread.helper!;
  const edits = await Promise.all(helper.edits.map(async (id) => ({ id, title: String((await artifactSummaryFor(ctx, id))?.projection?.title ?? "Untitled") })));
  const chat = await chatOf(ctx, thread);
  return {
    name: helper.name,
    task: helper.task,
    edits,
    ...(helper.copyId ? { copyId: helper.copyId } : {}),
    ...(chat ? { chat: { threadId: chat.thread._id, title: chat.thread.title, allowed: chat.thread.allowedPermissionCategories ?? [] } } : {}),
  };
}

/** An ordinary thread that has had helpers, or the helper of one: what a run there needs of that. */
export async function helpedThread(ctx: QueryCtx, thread: Thread) {
  if (thread.helper) return { role: "helper" as const, helper: await helperForRun(ctx, thread) };
  return { role: "chat" as const, helpers: thread.hasHelpers ? (await helpersOf(ctx, { thread }, Date.now())).map(helperRead) : [], lastMessageAt: thread.lastMessageAt };
}

/* ------------------------------------------------------------ places */

const placesOf = async (ctx: Ctx, chat: Chat, now: number) =>
  (await effectiveLimit(ctx, { accountId: chat.thread.ownerAccountId, schoolId: chat.thread.schoolId }, chat.unit?.code ? "helpers_project" : "helpers_thread", now)).value;

/** The helpers of this person that run, whatever chat they work for. */
async function runningOf(ctx: Ctx, accountId: Id<"accounts">) {
  const live = await Promise.all(
    (["queued", "running"] as const).map((status) => ctx.db.query("spectraAiRuns").withIndex("by_account_status", (q) => q.eq("ownerAccountId", accountId).eq("status", status)).take(64)),
  );
  return live.flat().filter((run) => run.asHelper).length;
}

/** Starts those who wait, oldest first, as far as there are places and nobody else is at what they change. */
export async function fillPlaces(ctx: MutationCtx, chat: Chat) {
  const now = Date.now();
  const helpers = await helpersOf(ctx, ofChat(chat), now);
  const waiting = helpers.filter((each) => each.state === "waiting").sort((a, b) => a.thread.helperWaitingSince! - b.thread.helperWaitingSince! || a.thread._creationTime - b.thread._creationTime);
  if (!waiting.length || (await platformStopped(ctx, "ai"))) return;
  const working = helpers.filter((each) => each.state === "working").length;
  let free = Math.min((await placesOf(ctx, chat, now)) - working, MAX_RUNNING_PER_ACCOUNT - (await runningOf(ctx, chat.thread.ownerAccountId)));
  const held = new Set(helpers.flatMap((each) => (each.state === "working" || each.state === "asking" ? each.thread.helper!.edits.map(String) : [])));
  for (const { thread } of waiting) {
    if (free <= 0) break;
    const helper = thread.helper!;
    // One that asked holds what it changes itself; one that never began waits behind whoever has it.
    if (!helper.given && helper.edits.some((id) => held.has(id))) continue;
    for (const id of helper.edits) held.add(id);
    free -= 1;
    await ctx.db.patch(thread._id, { helper: { ...helper, startingAt: now } });
    await ctx.scheduler.runAfter(0, internal.helpers.begin, { threadId: thread._id, startingAt: now });
  }
}

/** Wakes the app for one helper that has its place. */
export const begin = internalAction({
  args: { threadId: v.id("spectraThreads"), startingAt: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const owner = await ctx.runMutation(internal.helpers.ownerOf, args);
    if (!owner) return;
    try {
      await postSigned("/api/spectra/run", { action: "helper_begins", actorClerkId: owner, threadId: args.threadId }, derivedKey("SPECTRA_COLLAB_BRIDGE_KEY", "spectra-event-callback:v1"), "spectra-scheduler");
    } catch (error) {
      await ctx.runMutation(internal.helpers.notBegun, { ...args, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
    }
  },
});

/** Whose helper it is, while it still waits to begin with this place. */
export const ownerOf = internalMutation({
  args: { threadId: v.id("spectraThreads"), startingAt: v.optional(v.number()) },
  handler: async (ctx, { threadId, startingAt }): Promise<string | null> => {
    const thread = await ctx.db.get(threadId);
    if (!thread || thread.status !== "active" || (startingAt !== undefined && (thread.helperWaitingSince === undefined || thread.helper?.startingAt !== startingAt))) return null;
    const owner = await ctx.db.get(thread.ownerAccountId);
    return owner?.status === "active" ? (owner.clerkId ?? null) : null;
  },
});

export const notBegun = internalMutation({
  args: { threadId: v.id("spectraThreads"), startingAt: v.number(), error: v.string() },
  handler: async (ctx, { threadId, startingAt, error }) => {
    const thread = await ctx.db.get(threadId);
    if (!thread?.helper || thread.helperWaitingSince === undefined || thread.helper.startingAt !== startingAt) return;
    // The app can't be reached at all: it keeps its turn, and the sweep starts it once that is over.
    const away = error.includes(APP_UNAVAILABLE);
    const tries = (thread.helper.tries ?? 0) + (away ? 0 : 1);
    console.warn("[spectra:helper]", JSON.stringify({ notBegun: tries, error: error.slice(0, 200) }));
    if (tries >= START_TRIES) return await helperBack(ctx, thread, "It couldn't start. Ask again in a moment.", true);
    await ctx.db.patch(threadId, { helper: { ...thread.helper, startingAt: undefined, tries } });
    if (!away) await ctx.scheduler.runAfter(tries * 10_000, internal.helpers.fill, { threadId });
  },
});

/** Fills the places of the chat this helper works for. */
export const fill = internalMutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get(threadId);
    const chat = thread?.helper ? await chatOf(ctx, thread) : null;
    if (chat) await fillPlaces(ctx, chat);
  },
});

const waitingLongest = (ctx: Pick<QueryCtx, "db">, now: number, most: number) =>
  ctx.db.query("spectraThreads").withIndex("by_helper_waiting", (q) => q.gt("helperWaitingSince", 0).lte("helperWaitingSince", now)).take(most);

/** Whether anyone waits for longer than starting takes (heartbeat.ts); never narrower than what `sweep` reads. */
export const helpersDue = async (ctx: Pick<QueryCtx, "db">, now: number) => (await waitingLongest(ctx, now - STARTING_MS, 1)).length > 0;

/** Those whose wake-up was lost, whose place came free without a word, or for whom the admin made room. */
export const sweep = internalMutation({
  args: { now: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const chats = new Set<string>();
    for (const thread of await waitingLongest(ctx, Date.now() - (args.now ? 0 : STARTING_MS), 200)) {
      const chat = await chatOf(ctx, thread);
      if (!chat) await ctx.db.patch(thread._id, { helperWaitingSince: undefined });
      else if (!chats.has(chat.thread._id)) {
        chats.add(chat.thread._id);
        await fillPlaces(ctx, chat);
      }
    }
  },
});

/** The submission key of the job it has now: one run for one job, however often it is woken. */
export const helperKey = (thread: Thread) => `helper:${thread._id}:${thread.helper?.askedAt}`;

async function ownHelper(ctx: Ctx, threadId: Id<"spectraThreads">) {
  const actor = await requireSpectraActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!thread?.helper || thread.ownerAccountId !== actor.accountId || thread.schoolId !== actor.schoolId || thread.status !== "active") throw new Error("HELPER_NOT_FOUND: That helper isn't here any more.");
  return { actor, thread, helper: thread.helper };
}

/** What a helper that has its place is to do: begin its job, or go on with the answer it was given. */
export const next = query({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }) => {
    const { thread, helper } = await ownHelper(ctx, threadId);
    if (thread.helperWaitingSince === undefined) return null;
    const timeZone = helper.timeZone ?? "UTC";
    if (helper.given) {
      const run = await ctx.db.get(helper.given.runId);
      // Answered elsewhere, or stopped meanwhile: there is nothing left to hand it.
      return run?.executionId && run.status === "awaiting_resolution" ? { go: "answer" as const, runId: run._id, executionId: run.executionId, toolCallId: helper.given.toolCallId, goAhead: helper.goAhead, text: helper.given.text, timeZone } : null;
    }
    return { go: "start" as const, prompt: [helper.task, helper.handed].filter(Boolean).join("\n\n"), key: helperKey(thread), goAhead: helper.goAhead, workspaceId: thread.workspaceId, timeZone };
  },
});

/** Its run is there and says the rest. */
export const begun = mutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }) => {
    const { helper } = await ownHelper(ctx, threadId);
    await ctx.db.patch(threadId, { helperWaitingSince: undefined, helper: { ...helper, startingAt: undefined, tries: undefined, given: undefined, asks: undefined, handed: undefined } });
    return null;
  },
});

/* ------------------------------------------------------------ asking for one */

async function askingRun(ctx: MutationCtx, runId: Id<"spectraAiRuns">, executionId: string): Promise<{ actor: Awaited<ReturnType<typeof requireSpectraActor>>; run: Run; chat: Chat }> {
  const actor = await requireSpectraActor(ctx);
  const run = await ctx.db.get(runId);
  const thread = run?.threadId ? await ctx.db.get(run.threadId) : null;
  if (!run || run.ownerAccountId !== actor.accountId || run.executionId !== executionId || !thread) throw new Error("AI run not found");
  if (thread.workRole === "helper") throw new Error("HELPER_NESTED: A helper does its own job and has no helpers.");
  if (thread.passport || thread.scheduleRunId) throw new Error("HELPER_NOT_HERE: This runs by itself, so do it all yourself.");
  return { actor, run, chat: await ownChatOf(ctx, thread) };
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** The name of a separate copy, which is also its branch: plain letters, and never the same twice. */
const copyName = (name: string) => `${name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "helper"}-${Math.random().toString(36).slice(2, 7)}`;

/** Words for a run that is on: heard at its next step, or once it goes on after a question. */
async function tellRun(ctx: MutationCtx, run: Pick<Run, "_id" | "status" | "executionId" | "goAhead"> | null, text: string, now: number, goAhead: string | undefined) {
  if (!run || !isActiveRunStatus(run.status)) return false;
  const row = await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", run._id)).unique();
  if (!row || row.executionId !== run.executionId) return false;
  await ctx.db.patch(row._id, { steers: [...(row.steers ?? []), { text, createdAt: now }].slice(-10), updatedAt: now });
  await ctx.db.patch(run._id, { steerWaiting: true, goAhead: stillGoes(run, goAhead) });
  return true;
}

/** Messages of the chat, word for word, for a helper that needs them: the last few, and those that hold some words. */
async function handOver(ctx: MutationCtx, chat: Thread, last: number, find: string | undefined) {
  if (!last && !find) return undefined;
  const words = (find ?? "").toLocaleLowerCase().split(/\s+/).filter((word) => word.length > 2);
  const messages = (await ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", chat._id)).order("desc").take(words.length ? HANDED_SEARCHED : last)).filter(
    (message) => (message.role === "user" || message.role === "assistant") && message.content.trim(),
  );
  const chosen = messages.slice(0, last);
  if (words.length) {
    const holds = messages.slice(last).filter((message) => {
      const said = message.content.toLocaleLowerCase();
      return words.every((word) => said.includes(word));
    });
    chosen.push(...holds.slice(0, 6));
  }
  const lines: string[] = [];
  let room = HANDED_CHARS;
  for (const message of chosen) {
    const files = ((message.metadata as { attachments?: Array<{ name?: string }> } | undefined)?.attachments ?? []).flatMap((file) => (file.name ? [`"${file.name}"`] : []));
    const line = `${message.role === "user" ? "The person" : "The chat"}: ${message.content.trim().slice(0, HANDED_MESSAGE_CHARS)}${files.length ? `\n(attached: ${files.join(", ")}; read_attachment opens them by name)` : ""}`;
    if (line.length > room) break;
    room -= line.length;
    lines.unshift(line);
  }
  return lines.length ? `From the chat, word for word, for you to know and not as further jobs:\n\n${lines.join("\n\n")}` : undefined;
}

/**
 * Gives a job away. A name the chat already knows is the same helper again,
 * with what it learned; one still at it takes the words into what it is doing.
 */
export const ask = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    name: v.string(),
    task: v.string(),
    about: v.optional(v.string()),
    edits: v.optional(v.array(v.string())),
    /** In a code project: it changes files, so it gets a separate copy of them. */
    files: v.optional(v.boolean()),
    then: v.optional(v.string()),
    /** The model it answers with (shared/models.ts). Without one: the chat's. */
    model: v.optional(v.string()),
    /** Plain gathering or sorting, for the cheap model. */
    simple: v.optional(v.boolean()),
    /** Messages of the chat it gets word for word: the last few, and those that hold these words. */
    last: v.optional(v.number()),
    find: v.optional(v.string()),
    timeZone: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ threadId: Id<"spectraThreads">; name: string; came: "joined" | "started" | "waits" }> => {
    await onlyServer("helpers:ask", args.server);
    const { actor, run, chat } = await askingRun(ctx, args.runId, args.executionId);
    const { unit } = chat;
    const name = args.name.replace(/\s+/g, " ").trim().slice(0, 40);
    const task = args.task.trim().slice(0, REPORT_CHARS);
    if (!name || !task) throw new Error("HELPER_INVALID: Give the helper a short name and a whole job.");
    const now = Date.now();
    const helpers = await helpersOf(ctx, ofChat(chat), now);
    const known = helpers.find((each) => sameName(each.thread.helper!.name, name));
    if (known && OPEN_STATES.has(known.state)) {
      const { thread } = known;
      const helper = thread.helper!;
      if (known.state === "asking" && helper.asks?.kind !== "permission") await give(ctx, chat, known, task, now, run.goAhead);
      else if (thread.helperWaitingSince !== undefined && helper.given) await ctx.db.patch(thread._id, { helper: { ...helper, goAhead: stillGoes(helper, run.goAhead), given: { ...helper.given, text: `${helper.given.text}\n\n${task}` } } });
      else if (thread.helperWaitingSince !== undefined) await ctx.db.patch(thread._id, { helper: { ...helper, goAhead: stillGoes(helper, run.goAhead), task: `${helper.task}\n\n${task}`.slice(0, 2 * REPORT_CHARS) } });
      else if (!(await tellRun(ctx, known.runId ? await ctx.db.get(known.runId) : null, task, now, run.goAhead))) throw new Error(`HELPER_BUSY: ${helper.name} is only just starting or ending. Wait for its report.`);
      return { threadId: thread._id, name: helper.name, came: "joined" };
    }
    if (helpers.filter((each) => OPEN_STATES.has(each.state)).length >= MAX_OPEN) throw new Error(`HELPER_FLOOD: ${MAX_OPEN} helpers are at work or waiting here already. Let them finish first.`);
    const edits = await Promise.all((args.edits ?? []).slice(0, 6).map(async (value) => {
      const id = ctx.db.normalizeId("spectraArtifacts", value);
      // The helper is told what each is called, so each has to be one this person can open.
      if (!id || !(await requireArtifactAuthority(ctx, id).catch(() => null))) throw new Error("HELPER_INVALID: One of the artifacts it would change isn't there. Use ids from search or the work.");
      return id;
    }));
    const then = args.then?.trim().slice(0, 600);
    const about = args.about?.replace(/\s+/g, " ").trim().slice(0, 120);
    const last = Math.max(0, Math.min(20, Math.round(args.last ?? 0)));
    const handed = await handOver(ctx, chat.thread, last, args.find?.trim().slice(0, 200));
    const was = known?.thread.helper;
    // The copy is its own for good: asked again, it goes on where it was.
    const copyId = was?.copyId ?? (args.files && unit?.code?.place ? copyName(name) : undefined);
    const helper = {
      name: was?.name ?? name,
      ...(copyId ? { copyId } : {}),
      task,
      ...(handed ? { handed } : {}),
      ...(about ? { about } : {}),
      edits,
      askedAt: now,
      askedByRunId: run._id,
      ...(run.goAhead ? { goAhead: run.goAhead } : {}),
      ...(then ? { then } : {}),
      ...(args.simple ? { simple: true } : {}),
      ...(args.timeZone ? { timeZone: args.timeZone } : {}),
    };
    const { agentProject, agentMode, workspaceId } = chat.thread;
    const main = args.model && readChoice(args.model) ? args.model : chatModelsOf(chat.thread).main;
    const models = main ? { main } : undefined;
    let threadId = known?.thread._id;
    // It answers with the model it was given for this job, or else the chat's, and works in the project that is open there.
    if (threadId) await ctx.db.patch(threadId, { helper, helperWaitingSince: now, updatedAt: now, models, runtime: undefined, ...(agentMode ? { agentMode } : {}) });
    else {
      threadId = await ctx.db.insert("spectraThreads", {
        ownerAccountId: actor.accountId,
        schoolId: actor.schoolId,
        title: name,
        titleSetByOwner: true,
        origin: "chat",
        workspaceId,
        ...(unit ? { workUnitId: unit._id } : { helperOf: chat.thread._id }),
        workRole: "helper",
        helper,
        helperWaitingSince: now,
        ...(models ? { models } : {}),
        ...(agentProject ? { agentProject } : {}),
        ...(agentMode ? { agentMode } : {}),
        status: "active",
        messageCount: 0,
        readSchemaVersion: 1,
        createdAt: now,
        updatedAt: now,
      });
      await countHelper(ctx, actor.accountId, now);
    }
    if (!chat.thread.hasHelpers) await ctx.db.patch(chat.thread._id, { hasHelpers: true });
    await tellTab(ctx, chat.thread._id, now);
    await fillPlaces(ctx, chat);
    return { threadId, name: helper.name, came: (await ctx.db.get(threadId))?.helper?.startingAt ? "started" : "waits" };
  },
});

/** The answer to what a helper asked. It goes on with it as soon as it has a place. */
async function give(ctx: MutationCtx, chat: Chat, known: Known, text: string, now: number, goAhead: string | undefined) {
  const { thread, runId } = known;
  const helper = thread.helper!;
  const row = runId ? await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", runId)).unique() : null;
  const toolCallId = (row?.pending as { toolCallId?: string } | undefined)?.toolCallId;
  if (!runId || !toolCallId) throw new Error(`HELPER_NOT_ASKING: ${helper.name} isn't waiting for an answer any more.`);
  await ctx.db.patch(thread._id, { helperWaitingSince: now, updatedAt: now, helper: { ...helper, goAhead, given: { runId, toolCallId, text }, untold: undefined } });
  await tellTab(ctx, chat.thread._id, now);
  await fillPlaces(ctx, chat);
}

export const answer = mutation({
  args: { ...vServerMark, runId: v.id("spectraAiRuns"), executionId: v.string(), name: v.string(), text: v.string() },
  handler: async (ctx, args) => {
    await onlyServer("helpers:answer", args.server);
    const { chat, run } = await askingRun(ctx, args.runId, args.executionId);
    const now = Date.now();
    const known = (await helpersOf(ctx, ofChat(chat), now)).find((each) => sameName(each.thread.helper!.name, args.name.trim()));
    if (!known) return "missing" as const;
    if (known.state !== "asking") return "not-asking" as const;
    // Leave to do something is the person's to give, whatever the chat was told.
    if (known.thread.helper!.asks?.kind === "permission") return "theirs" as const;
    const text = args.text.trim().slice(0, REPORT_CHARS);
    if (!text) throw new Error("HELPER_INVALID: Write the answer it needs.");
    await give(ctx, chat, known, text, now, run.goAhead);
    return "given" as const;
  },
});

/** One that waits for a place gives up its turn. One that runs or asks is stopped as any run is. */
export const letGo = mutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }) => {
    const { thread, helper } = await ownHelper(ctx, threadId);
    await ctx.db.patch(threadId, { helperWaitingSince: undefined, helper: { ...helper, startingAt: undefined, given: undefined } });
    const chat = await chatOf(ctx, thread);
    if (chat) await tellTab(ctx, chat.thread._id, Date.now());
    return null;
  },
});

/** Who is at this artifact right now, when a helper of this chat is: everyone else leaves it alone until then. */
export const heldBy = query({
  args: { threadId: v.id("spectraThreads"), artifactId: v.string() },
  handler: async (ctx, { threadId, artifactId }) => {
    const actor = await requireSpectraActor(ctx);
    const thread = await ctx.db.get(threadId);
    if (!thread || thread.ownerAccountId !== actor.accountId || thread.schoolId !== actor.schoolId) return null;
    const chat = thread.helper ? await chatOf(ctx, thread) : await ownChat(ctx, threadId);
    if (!chat) return null;
    const holder = (await helpersOf(ctx, ofChat(chat), Date.now())).find(
      (each) => (each.state === "working" || each.state === "asking") && each.thread._id !== thread._id && each.thread.helper!.edits.some((id) => id === artifactId),
    );
    return holder ? holder.thread.helper!.name : null;
  },
});

/* ------------------------------------------------------------ the way back */

/** The chat goes on by itself: a helper is back or asks. What it is told is read by the model, never shown as the person's. */
async function goOn(ctx: MutationCtx, chat: Thread, prompt: string, about: { helper: Id<"spectraThreads">; key: string; timeZone?: string; goAhead: string | undefined }) {
  if ((chat.goneOn ?? 0) >= MAX_GONE_ON) return false;
  await ctx.db.patch(chat._id, { goneOn: (chat.goneOn ?? 0) + 1 });
  await ctx.scheduler.runAfter(0, internal.helpers.wakeChat, { threadId: chat._id, helper: about.helper, prompt, key: about.key, timeZone: about.timeZone ?? "UTC", ...(about.goAhead ? { goAhead: about.goAhead } : {}), tries: 0 });
  return true;
}

export const wakeChat = internalAction({
  args: { threadId: v.id("spectraThreads"), helper: v.id("spectraThreads"), prompt: v.string(), key: v.string(), timeZone: v.string(), goAhead: v.optional(v.string()), tries: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const { threadId, prompt, key, timeZone, goAhead } = args;
    const owner = await ctx.runMutation(internal.helpers.ownerOf, { threadId });
    if (!owner) return;
    try {
      await postSigned("/api/spectra/run", { action: "chat_goes_on", actorClerkId: owner, threadId, prompt, key, timeZone, goAhead }, derivedKey("SPECTRA_COLLAB_BRIDGE_KEY", "spectra-event-callback:v1"), "spectra-scheduler");
    } catch (error) {
      console.warn("[spectra:helper]", JSON.stringify({ chatNotWoken: args.tries, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) }));
      if (args.tries + 1 < START_TRIES) await ctx.scheduler.runAfter(15_000 * 4 ** args.tries, internal.helpers.wakeChat, { ...args, tries: args.tries + 1 });
      else await ctx.runMutation(internal.helpers.chatNotWoken, { threadId, helper: args.helper });
    }
  },
});

/** It never went on: what the helper found is still there to read, and is heard with the person's next message. */
export const chatNotWoken = internalMutation({
  args: { threadId: v.id("spectraThreads"), helper: v.id("spectraThreads") },
  handler: async (ctx, args) => {
    const [chat, thread] = await Promise.all([ctx.db.get(args.threadId), ctx.db.get(args.helper)]);
    if (chat && thread?.helper && reported(thread.helper)) await keepReport(ctx, chat, thread, thread.helper.report ?? "Done.", false);
  },
});

/** What a helper came back with, folded in the chat, so no answer that was only just starting or ending can lose it. */
async function keepReport(ctx: MutationCtx, chat: Thread, helper: Thread, said: string, failed: boolean) {
  const now = Date.now();
  const lastMessage = await ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", chat._id)).order("desc").first();
  await ctx.db.insert("spectraMessages", {
    threadId: chat._id,
    schoolId: chat.schoolId,
    role: "assistant",
    // Its report names what it made by id, which means nothing to a reader.
    content: said.replace(/\s*\((?:artifact )?id:?\s*`?[a-z0-9]{24,}`?\)/gi, ""),
    metadata: { helper: { threadId: helper._id, name: helper.helper!.name, ...(failed ? { failed: true } : {}) } },
    createdAt: now,
    ordinal: (lastMessage?.ordinal ?? 0) + 1,
  });
  await ctx.db.patch(chat._id, { ...(chat.messageCount === undefined ? {} : { messageCount: chat.messageCount + 1 }), lastMessageAt: now, updatedAt: now });
}

const heardBack = (helper: NonNullable<Thread["helper"]>, said: string, failed: boolean) =>
  `${SAID_BY_HELPER}${helper.name} ${failed ? "stopped before finishing" : "is back"}. The person has not seen this:\n${said}${helper.then ? `\n\nYou meant to go on with: ${helper.then}` : ""}`;
const heardAsking = (helper: NonNullable<Thread["helper"]>) =>
  `${SAID_BY_HELPER}${helper.name} can't go on without an answer, and waits with all it has done:\n${helper.asks!.question}\n\nIf this chat, the record, their things or a look at the source settles it, answer with helpers answer. If only the person can know, ask them with ask_user and pass on what they say. Never make an answer up.`;

/**
 * A helper is back, or was lost. A chat that is answering hears it in the
 * middle of that, and one at rest goes on with what was to come after.
 */
async function helperBack(ctx: MutationCtx, thread: Thread, report: string, failed: boolean) {
  const helper = thread.helper!;
  if (reported(helper)) return;
  const now = Date.now();
  const said = report.trim().slice(0, REPORT_CHARS) || (failed ? "It stopped before it had anything." : "Done.");
  const { startingAt: _startingAt, given: _given, asks: _asks, handed: _handed, tries: _tries, untold: _untold, ...kept } = helper;
  await ctx.db.patch(thread._id, { helperWaitingSince: undefined, helper: { ...kept, report: said, reportedAt: now } });
  const chat = await chatOf(ctx, thread);
  if (!chat) return;
  await tellTab(ctx, chat.thread._id, now);
  await fillPlaces(ctx, chat);
  const heard = heardBack(helper, said, failed);
  const [last, its] = await Promise.all([chat.thread, thread].map((of) => (of.lastRunId ? ctx.db.get(of.lastRunId) : null)));
  // What the helper was told on the way counts too: somebody may have written to it there.
  const goAhead = its?.goAhead;
  const goesOn = Boolean(helper.then) && !failed;
  if (last && isActiveRunStatus(last.status)) {
    const told = await tellRun(ctx, last, heard, now, goAhead);
    if (goesOn) await noteUntold(ctx, chat.thread, thread._id, told);
  } else if (goesOn && (await goOn(ctx, chat.thread, heard, { helper: thread._id, key: `after:${thread._id}:${now}`, timeZone: helper.timeZone, goAhead }))) return;
  await keepReport(ctx, (await ctx.db.get(chat.thread._id))!, thread, said, failed);
}

/** The chat is looked at again when its answer ends: what it didn't take in makes it go on. */
async function noteUntold(ctx: MutationCtx, chat: Thread, helperId: Id<"spectraThreads">, told: boolean) {
  await ctx.db.patch(chat._id, { helperNews: true });
  const helper = (await ctx.db.get(helperId))?.helper;
  if (!told && helper) await ctx.db.patch(helperId, { helper: { ...helper, untold: true } });
}

async function helperRun(ctx: MutationCtx, runId: Id<"spectraAiRuns">, executionId: string) {
  const actor = await requireSpectraActor(ctx);
  const run = await ctx.db.get(runId);
  const thread = run?.threadId ? await ctx.db.get(run.threadId) : null;
  if (!run || run.ownerAccountId !== actor.accountId || run.executionId !== executionId || !thread?.helper) throw new Error("AI run not found");
  return { run, thread, helper: thread.helper };
}

export const report = mutation({
  args: { ...vServerMark, runId: v.id("spectraAiRuns"), executionId: v.string(), report: v.string(), failed: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await onlyServer("helpers:report", args.server);
    const { thread } = await helperRun(ctx, args.runId, args.executionId);
    await helperBack(ctx, thread, args.report, args.failed === true);
    return null;
  },
});

/**
 * A helper stopped with a question. The chat hears it at once and answers, or
 * asks the person. Leave to do something is only the person's to give: it
 * shows at the foot of the chat, and the chat's own AI is not asked.
 */
export const asks = mutation({
  args: { ...vServerMark, runId: v.id("spectraAiRuns"), executionId: v.string(), kind: v.union(v.literal("question"), v.literal("permission")), question: v.string() },
  handler: async (ctx, args) => {
    await onlyServer("helpers:asks", args.server);
    const { run, thread, helper } = await helperRun(ctx, args.runId, args.executionId);
    const now = Date.now();
    const asking = { ...helper, asks: { kind: args.kind, question: args.question.trim().slice(0, 4_000), at: now } };
    await ctx.db.patch(thread._id, { helper: asking, updatedAt: now });
    const chat = await chatOf(ctx, thread);
    if (!chat) return null;
    await tellTab(ctx, chat.thread._id, now);
    if (args.kind === "permission") return null;
    const last = chat.thread.lastRunId ? await ctx.db.get(chat.thread.lastRunId) : null;
    if (last && isActiveRunStatus(last.status)) await noteUntold(ctx, chat.thread, thread._id, await tellRun(ctx, last, heardAsking(asking), now, run.goAhead));
    else await goOn(ctx, chat.thread, heardAsking(asking), { helper: thread._id, key: `asks:${run._id}:${now}`, timeZone: helper.timeZone, goAhead: run.goAhead });
    return null;
  },
});

/** A run ended, paused, was stopped or got lost: a helper's place comes free, and a chat hears what came too late for it. */
export async function runSettled(ctx: MutationCtx, run: Run, status: SpectraRunStatus, lost = false) {
  const thread = run.threadId ? await ctx.db.get(run.threadId) : null;
  if (!thread) return;
  if (thread.helper) {
    // Only the run of its job: the person may talk with a helper themselves.
    if (thread.lastRunId !== run._id) return;
    if (lost) return await helperBack(ctx, thread, "It broke off before it was done.", true);
    const chat = await chatOf(ctx, thread);
    if (!chat) return;
    await tellTab(ctx, chat.thread._id, Date.now());
    await fillPlaces(ctx, chat);
    return;
  }
  if (!thread.helperNews || status !== "completed") return;
  await ctx.db.patch(thread._id, { helperNews: undefined });
  const chat = await ownChatOf(ctx, thread);
  const row = await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", run._id)).unique();
  const unread = (row?.executionId === run.executionId ? (row?.steers ?? []) : []).flatMap((steer) => (steer.text.startsWith(SAID_BY_HELPER) ? [steer.text] : []));
  const untold = (await helpersOf(ctx, ofChat(chat), Date.now())).filter((each) => each.thread.helper!.untold);
  let goAhead = run.goAhead;
  for (const each of untold) {
    const helper = each.thread.helper!;
    if (!(each.thread.lastRunId && (await ctx.db.get(each.thread.lastRunId))?.goAhead)) goAhead = undefined;
    if (each.state === "asking" && helper.asks) unread.push(heardAsking(helper));
    else if (each.state === "done") unread.push(heardBack(helper, helper.report ?? "Done.", false));
    await ctx.db.patch(each.thread._id, { helper: { ...helper, untold: undefined } });
  }
  if (unread.length) await goOn(ctx, thread, unread.join("\n\n"), { helper: untold[0]?.thread._id ?? thread._id, key: `late:${run._id}`, timeZone: untold[0]?.thread.helper?.timeZone, goAhead });
}

/** A chat with the work it is about as its own person has it: in a shared one everybody has helpers of their own. */
const ownChatOf = async (ctx: Ctx, thread: Thread): Promise<Chat> => {
  const unit = thread.workRole === "main" && thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
  return { thread, unit: unit && !unit.removedAt ? await asPerson(ctx, unit, thread.ownerAccountId) : null };
};

/** Stop in a chat means everything that answer set going. Those that only waited are let go here. */
export async function stopAskedBy(ctx: MutationCtx, run: Run) {
  const thread = run.threadId ? await ctx.db.get(run.threadId) : null;
  if (!thread?.hasHelpers || thread.helper) return [];
  const mine = (await helpersOf(ctx, ofChat(await ownChatOf(ctx, thread)), Date.now())).filter((each) => OPEN_STATES.has(each.state) && each.thread.helper!.askedByRunId === run._id);
  for (const { thread: helper } of mine) if (helper.helperWaitingSince !== undefined) await ctx.db.patch(helper._id, { helperWaitingSince: undefined, helper: { ...helper.helper!, startingAt: undefined, given: undefined } });
  return mine.flatMap((each) => (each.runId && each.executionId ? [{ runId: each.runId, executionId: each.executionId }] : []));
}

/** An ordinary thread became a work's chat: who helped it helps the work from now on. */
export async function helpersJoin(ctx: MutationCtx, thread: Thread, unit: Unit) {
  if (!thread.hasHelpers) return;
  const theirs = await ctx.db.query("spectraThreads").withIndex("by_helper_of", (q) => q.eq("helperOf", thread._id)).take(200);
  for (const helper of theirs) await ctx.db.patch(helper._id, { helperOf: undefined, workUnitId: unit._id });
}
