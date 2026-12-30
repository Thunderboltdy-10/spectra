import { v } from "convex/values";
import { mutation, query } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthenticatedActor } from "./identityShared";
import { reverseMemory } from "./spectraRunUndo";
import { noteNews } from "./backgroundWork";
import { finishedWorksTopic } from "./finishedWorksShared";
import { WRITING_SETTLE_MS } from "../shared/background-work";
import {
  FINISHED_WORKS_SLUG,
  MEMORY_CAPS,
  applyMemoryText,
  memorySlug,
  topicLoad,
  type MemoryChange,
  type MemoryChangeResult,
  type MemoryHead,
  type MemoryLoadedTopic,
  type MemoryTopicEntry,
  sameTopicText,
  withoutSourceTag,
} from "../shared/memory-files";

/*
 * The files Spectra keeps about a user (see shared/memory-files.ts). The head
 * row holds the about and preferences files and the list of topics, so starting
 * a run costs one small read however many topics exist. A topic's text is read
 * with the head only when it is meant to be: always, or in the place the run is
 * in. Every other topic waits for read_memory.
 */

async function requireActor(ctx: QueryCtx | MutationCtx) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_NO_SCHOOL: An active school membership is required.");
  return actor;
}

export const headRow = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) =>
  ctx.db.query("spectraMemoryHeads").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();

const topicRow = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, slug: string) =>
  ctx.db.query("spectraMemoryTopics").withIndex("by_account_slug", (q) => q.eq("accountId", accountId).eq("slug", slug)).unique();

export async function memoryEnabled(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) {
  const preferences = await ctx.db.query("memoryPreferences").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();
  return preferences?.enabled !== false;
}

/** What an account saved before these files existed, until its first write brings it across. */
async function earlierClaims(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) {
  const claims: Array<Doc<"memoryClaims">> = await ctx.db
    .query("memoryClaims")
    .withIndex("by_account_status_updated", (q) => q.eq("accountId", accountId).eq("status", "active"))
    .order("desc")
    .take(24);
  let about = "";
  for (const claim of claims) {
    const line = claim.proposition.replace(/\s+/g, " ").trim();
    if (line && about.length + line.length + 1 <= MEMORY_CAPS.about) about = about ? `${about}\n${line}` : line;
  }
  return about;
}

/** The topics whose text is read with the head: every "always" one, and the "place" ones for this place. */
async function loadedTopics(ctx: QueryCtx, accountId: Id<"accounts">, topics: MemoryTopicEntry[], placeId?: string) {
  const wanted = topics.filter((topic) => {
    const load = topicLoad(topic);
    return load === "always" || (load === "place" && Boolean(placeId) && (topic.placeIds ?? []).includes(placeId!));
  });
  const rows = await Promise.all(wanted.slice(0, 24).map((topic) => topicRow(ctx, accountId, topic.slug)));
  return rows.flatMap((row, index): MemoryLoadedTopic[] => {
    const entry = wanted[index]!;
    if (!row || !row.content.trim()) return [];
    return [{
      slug: row.slug,
      title: row.title,
      content: row.content,
      load: topicLoad(entry) === "always" ? "always" : "place",
      ...(row.source ? { source: row.source } : {}),
      ...(row.origin ? { origin: row.origin } : {}),
    }];
  });
}

export const head = query({
  args: {
    /** The workspace the run is in: its "place" topics are read too. */
    placeId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<MemoryHead> => {
    const actor = await requireActor(ctx);
    const [row, enabled] = await Promise.all([headRow(ctx, actor.accountId), memoryEnabled(ctx, actor.accountId)]);
    if (!enabled) return { enabled: false, about: "", preferences: "", topics: [] };
    const finished = await finishedWorksTopic(ctx, actor.accountId);
    const { content: _content, ...works } = finished ?? { content: "" };
    const also = finished ? [works as MemoryTopicEntry] : [];
    if (!row) return { enabled, about: await earlierClaims(ctx, actor.accountId), preferences: "", topics: also };
    const loaded = await loadedTopics(ctx, actor.accountId, row.topics, args.placeId);
    const topics = [...row.topics.filter((topic) => !finished || topic.slug !== FINISHED_WORKS_SLUG), ...also];
    return { enabled, about: row.about, preferences: row.preferences, topics, ...(loaded.length ? { loaded } : {}) };
  },
});

export const readTopic = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const slug = memorySlug(args.slug);
    const topic = (slug === FINISHED_WORKS_SLUG ? await finishedWorksTopic(ctx, actor.accountId) : null) ?? (await topicRow(ctx, actor.accountId, slug));
    return topic ? { slug: topic.slug, title: topic.title, summary: topic.summary, content: topic.content, updatedAt: topic.updatedAt } : null;
  },
});

const CHANGES_KEPT_MS = 30 * 24 * 60 * 60 * 1_000;

type ChangeArgs = Omit<MemoryChange, "source"> & {
  runId?: string;
  source?: "spectra" | "you" | "passport";
  restore?: boolean;
};

type Actor = NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>>;

/** One change to the files, journalled under its run so undoing the run puts it back. */
export async function applyChange(ctx: MutationCtx, actor: Pick<Actor, "accountId" | "schoolId">, args: ChangeArgs): Promise<MemoryChangeResult> {
    if (args.file === "topic" && memorySlug(args.slug ?? args.title ?? "") === FINISHED_WORKS_SLUG)
      return { ok: false, message: "That note is made from the summaries of finished works, so nothing is written to it." };
    const now = Date.now();
    const row = await headRow(ctx, actor.accountId);
    const current = row
      ? { about: row.about, preferences: row.preferences, topics: row.topics }
      : { about: await earlierClaims(ctx, actor.accountId), preferences: "", topics: [] as MemoryTopicEntry[] };
    const journal = async (slug: string | undefined, before: unknown, after: unknown) => {
      if (!args.runId) return;
      await ctx.db.insert("spectraMemoryChanges", {
        accountId: actor.accountId,
        runId: args.runId,
        file: args.file,
        ...(slug ? { slug } : {}),
        before,
        after,
        at: now,
      });
      const stale = await ctx.db
        .query("spectraMemoryChanges")
        .withIndex("by_account_at", (q) => q.eq("accountId", actor.accountId).lt("at", now - CHANGES_KEPT_MS))
        .take(8);
      await Promise.all(stale.map((change) => ctx.db.delete(change._id)));
    };
    const save = async (patch: Partial<typeof current>) => {
      // What Spectra knows about them may make something else worth offering, once the conversation is over.
      await noteNews(ctx, actor.accountId, "look", { settleMs: WRITING_SETTLE_MS });
      if (row) await ctx.db.patch(row._id, { ...patch, updatedAt: now });
      else await ctx.db.insert("spectraMemoryHeads", { accountId: actor.accountId, schoolId: actor.schoolId, ...current, ...patch, updatedAt: now });
    };

    if (args.file !== "topic") {
      const label = args.file === "about" ? "The about file" : "The preferences file";
      const applied = applyMemoryText(current[args.file], args, MEMORY_CAPS[args.file], label);
      if (!applied.ok) return { ok: false, message: applied.message };
      if (applied.text !== current[args.file] || !row) await save({ [args.file]: applied.text });
      if (applied.text !== current[args.file]) await journal(undefined, current[args.file], applied.text);
      return { ok: true, message: `Saved. ${label} is ${applied.text.length} of ${MEMORY_CAPS[args.file]} characters.` };
    }

    let slug = memorySlug(args.slug ?? args.title ?? "");
    if (!slug) return { ok: false, message: "A topic needs a slug, such as mit-interview." };
    let existing = await topicRow(ctx, actor.accountId, slug);
    let beside: string | undefined;
    if (args.restore && existing && !args.remove) {
      // Someone wrote this name again after the forget: their note stays, the old one returns as "earlier".
      const taken = slug;
      for (let n = 1; n <= 20 && existing; n += 1) {
        slug = memorySlug(`${taken}-earlier${n > 1 ? `-${n}` : ""}`);
        existing = await topicRow(ctx, actor.accountId, slug);
      }
      if (existing) return { ok: false, message: "A newer note has that name, so the forgotten one wasn't put back." };
      beside = taken;
    }
    if (args.remove) {
      if (existing) {
        await ctx.db.delete(existing._id);
        await journal(slug, { title: existing.title, summary: existing.summary, content: existing.content }, null);
      }
      await save({ topics: current.topics.filter((entry) => entry.slug !== slug) });
      return { ok: true, message: `Erased the topic ${slug}.` };
    }
    if (!existing && current.topics.length >= MEMORY_CAPS.topics)
      return { ok: false, message: `There are already ${current.topics.length} topics, which is far more than help. Merge the ones that overlap and erase the ones that no longer matter first.` };
    const title = (beside && args.title?.trim() ? `${args.title.trim()} (earlier)` : args.title?.trim() || existing?.title || slug.replace(/-/g, " ")).slice(0, MEMORY_CAPS.topicTitle);
    const summary = (args.summary?.trim() || existing?.summary || "").slice(0, MEMORY_CAPS.topicSummary);
    if (!summary)
      return { ok: false, message: "A new topic needs a one-line summary, so it can be found later without opening it." };
    const hasText = args.add !== undefined || args.find !== undefined || args.rewrite !== undefined;
    const applied = hasText
      ? applyMemoryText(existing?.content ?? "", args, MEMORY_CAPS.topic, `The topic ${slug}`)
      : { ok: true as const, text: existing?.content ?? "" };
    if (!applied.ok) return { ok: false, message: applied.message };
    const placeIds = (args.placeIds ?? existing?.placeIds ?? []).map((id) => id.trim()).filter(Boolean).slice(0, 12);
    const load = args.load ?? existing?.load ?? (placeIds.length && args.placeIds ? "place" : "ask");
    if (load === "place" && !placeIds.length)
      return { ok: false, message: "A topic read in a space needs placeIds: the spaces it belongs to, from the environment." };
    // A passport note stays one until a conversation or the person writes it again.
    const source = args.source ?? (hasText && existing?.source === "passport" ? "spectra" : existing?.source ?? "spectra");
    const origin = source === "passport" ? (args.origin?.trim().slice(0, 40) || existing?.origin) : undefined;
    const placement = {
      load,
      ...(load === "place" ? { placeIds } : { placeIds: undefined }),
      source,
      origin,
    };
    if (existing) await ctx.db.patch(existing._id, { title, summary, content: applied.text, updatedAt: now, ...placement });
    else
      await ctx.db.insert("spectraMemoryTopics", {
        accountId: actor.accountId,
        slug,
        title,
        summary,
        content: applied.text,
        updatedAt: now,
        load,
        ...(load === "place" ? { placeIds } : {}),
        source,
        ...(origin ? { origin } : {}),
      });
    const entry: MemoryTopicEntry = {
      slug,
      title,
      summary,
      chars: applied.text.length,
      updatedAt: now,
      load,
      ...(load === "place" ? { placeIds } : {}),
      source,
      ...(origin ? { origin } : {}),
    };
    await save({ topics: [entry, ...current.topics.filter((candidate) => candidate.slug !== slug)] });
    const before = existing ? { title: existing.title, summary: existing.summary, content: existing.content } : null;
    const after = { title, summary, content: applied.text };
    if (!sameTopicText(before, after)) await journal(slug, before, after);
    const where = load === "always" ? "read before every message" : load === "place" ? "read in its spaces" : "opened when it matters";
    if (beside) return { ok: true, message: `A newer note took that name, so the forgotten one is back beside it as “${title}”.` };
    return { ok: true, message: `Saved. The topic ${slug} is ${applied.text.length} of ${MEMORY_CAPS.topic} characters, ${where}.` };
}

const DRAFT_CHANGES = 160;

export const update = mutation({
  args: {
    /** The run making this change, so undoing that run can put it back. */
    runId: v.optional(v.string()),
    file: v.union(v.literal("about"), v.literal("preferences"), v.literal("topic")),
    slug: v.optional(v.string()),
    title: v.optional(v.string()),
    summary: v.optional(v.string()),
    add: v.optional(v.string()),
    find: v.optional(v.string()),
    replace: v.optional(v.string()),
    rewrite: v.optional(v.string()),
    remove: v.optional(v.boolean()),
    load: v.optional(v.union(v.literal("always"), v.literal("place"), v.literal("ask"))),
    placeIds: v.optional(v.array(v.string())),
    source: v.optional(v.union(v.literal("spectra"), v.literal("you"), v.literal("passport"))),
    origin: v.optional(v.string()),
    /** Undo of a forget: never writes over a note made under the same name since; it comes back beside it. */
    restore: v.optional(v.boolean()),
    /** A passport run: the change waits in the person's draft until they save it (08). */
    draft: v.optional(v.object({ app: v.string() })),
  },
  handler: async (ctx, { draft, ...args }): Promise<MemoryChangeResult> => {
    const actor = await requireActor(ctx);
    if (!(await memoryEnabled(ctx, actor.accountId)))
      return { ok: false, message: "Memory is turned off in the user's settings, so nothing was saved." };
    if (!draft || !args.runId) return applyChange(ctx, actor, args);
    // A passport's notes wait for the person: they read them, change or remove lines, and save at once.
    const runId = args.runId;
    const now = Date.now();
    const own = await ctx.db.query("passportDrafts").withIndex("by_account_run", (q) => q.eq("accountId", actor.accountId).eq("runId", runId)).unique();
    if (own && own.state !== "open") return { ok: false, message: "The person already saved or put away this passport's notes." };
    // One draft waits at a time: a second passport read before the first is saved (another app, a project) adds to it.
    const row = own ?? (await openDraft(ctx, actor.accountId));
    if ((row?.changes.length ?? 0) >= DRAFT_CHANGES)
      return { ok: false, message: `A passport saves at most ${DRAFT_CHANGES} changes. Merge what is left into fewer, fuller notes.` };
    if (args.file === "topic" && !memorySlug(args.slug ?? args.title ?? "")) return { ok: false, message: "A topic needs a slug, such as mit-interview." };
    const change = draftChange(args);
    if (await alreadyKnown(ctx, actor.accountId, change, row?.changes ?? []))
      return { ok: true, message: "Already in the notes or the draft, so nothing was added. Go on with what is new." };
    const app = draft.app.slice(0, 40);
    if (row) {
      const apps = row.app.split(", ").includes(app) ? row.app : `${row.app}, ${app}`.slice(0, 80);
      await ctx.db.patch(row._id, { changes: [...row.changes, change], app: apps, updatedAt: now });
    } else await ctx.db.insert("passportDrafts", { accountId: actor.accountId, runId, app, state: "open", changes: [change], createdAt: now, updatedAt: now });
    return { ok: true, message: "Added to the draft. The person reads every note before it is saved, so keep each line plain and true to the passport." };
  },
});

/** Words only, so the same line written twice with other commas or capitals is still the same line. */
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * A passport line the notes or the waiting draft already hold, so bringing
 * from two apps, or the same app twice, never writes anything twice.
 */
async function alreadyKnown(ctx: MutationCtx, accountId: Id<"accounts">, change: DraftChange, waiting: DraftChange[]) {
  const line = change.add ?? change.replace;
  if (!line || change.remove || change.rewrite !== undefined) return false;
  const wanted = plain(line);
  if (!wanted) return false;
  const sameFile = (entry: DraftChange) => entry.file === change.file && (change.file !== "topic" || memorySlug(entry.slug ?? entry.title ?? "") === memorySlug(change.slug ?? change.title ?? ""));
  if (waiting.some((entry) => sameFile(entry) && plain(entry.add ?? entry.replace ?? entry.rewrite ?? "").includes(wanted))) return true;
  if (change.file === "topic") {
    const slug = memorySlug(change.slug ?? change.title ?? "");
    const topic = slug ? await topicRow(ctx, accountId, slug) : null;
    return Boolean(topic && plain(topic.content).includes(wanted));
  }
  const head = await headRow(ctx, accountId);
  return plain(change.file === "about" ? head?.about ?? "" : head?.preferences ?? "").includes(wanted);
}

/**
 * Every passport the person brought, newest first, and how each went: Profile
 * shows them as done, with their dates, and picks up where an unfinished one stopped.
 */
export const passports = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const [threads, account] = await Promise.all([
      ctx.db
        .query("spectraThreads")
        .withIndex("by_account_school_status_updated", (q) => q.eq("ownerAccountId", actor.accountId).eq("schoolId", actor.schoolId).eq("status", "active"))
        .order("desc")
        .take(400),
      ctx.db.get(actor.accountId),
    ]);
    const read = await Promise.all(
      threads
        .filter((thread) => thread.passport)
        .slice(0, 40)
        .map(async (thread) => {
          const run = thread.lastRunId ? await ctx.db.get(thread.lastRunId) : null;
          const status = run?.status;
          const state = !run || status === "queued" || status === "running" || status === "awaiting_confirmation" || status === "awaiting_resolution" ? "reading" : status === "completed" ? "done" : "stopped";
          return { kind: thread.passport!.kind, app: thread.passport!.app, title: thread.passport!.title, at: thread.passport!.at, state };
        }),
    );
    return { passports: read, apps: account?.aiApps ?? null };
  },
});

/** The AI apps the person uses, as they said on the passport. */
export const setAiApps = mutation({
  args: { apps: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const apps = [...new Set(args.apps.map((app) => app.trim().slice(0, 40)).filter(Boolean))].slice(0, 8);
    await ctx.db.patch(actor.accountId, { aiApps: apps, aiAppsAt: Date.now() });
    return { apps };
  },
});

const DRAFT_FIELDS = ["slug", "title", "summary", "add", "find", "replace", "rewrite", "origin"] as const;
type DraftChange = Doc<"passportDrafts">["changes"][number];

function draftChange(args: ChangeArgs): DraftChange {
  const change: DraftChange = { file: args.file };
  for (const field of DRAFT_FIELDS) {
    const value = args[field];
    if (value !== undefined) change[field] = (field === "find" ? value : withoutSourceTag(value)).slice(0, 8_000);
  }
  if (args.remove) change.remove = true;
  if (args.load) change.load = args.load;
  if (args.placeIds) change.placeIds = args.placeIds.slice(0, 12);
  return change;
}

const openDraft = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) =>
  ctx.db.query("passportDrafts").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "open")).order("desc").first();

/** The passport's notes waiting to be saved, newest passport only. */
export const draft = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const row = await openDraft(ctx, actor.accountId);
    if (!row) return null;
    const head = await headRow(ctx, actor.accountId);
    const titles: Record<string, string> = Object.fromEntries((head?.topics ?? []).map((topic) => [topic.slug, topic.title]));
    return { draftId: row._id, app: row.app, createdAt: row.createdAt, changes: row.changes, titles };
  },
});

/** One line of the draft changed or taken out, by its place in the list. */
export const editDraft = mutation({
  args: { draftId: v.id("passportDrafts"), index: v.number(), text: v.optional(v.string()), remove: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const row = await ctx.db.get(args.draftId);
    if (!row || row.accountId !== actor.accountId || row.state !== "open") throw new Error("PASSPORT_DRAFT_GONE");
    if (!row.changes[args.index]) throw new Error("PASSPORT_DRAFT_LINE_GONE");
    const text = args.text?.trim();
    const changes = args.remove || text === ""
      ? row.changes.filter((_, index) => index !== args.index)
      : row.changes.map((entry, index) => {
          if (index !== args.index || text === undefined) return entry;
          const field = entry.rewrite !== undefined ? "rewrite" : entry.replace !== undefined ? "replace" : "add";
          return { ...entry, [field]: text.slice(0, 8_000) };
        });
    await ctx.db.patch(row._id, { changes, updatedAt: Date.now() });
    return { lines: changes.length };
  },
});

/** Everything in the draft written at once; what fails is reported, the rest is kept. */
export const saveDraft = mutation({
  args: { draftId: v.id("passportDrafts") },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const row = await ctx.db.get(args.draftId);
    if (!row || row.accountId !== actor.accountId || row.state !== "open") throw new Error("PASSPORT_DRAFT_GONE");
    if (!(await memoryEnabled(ctx, actor.accountId))) throw new Error("MEMORY_OFF: Memory is turned off in Settings.");
    let saved = 0;
    let failed = 0;
    for (const change of row.changes) {
      const result = await applyChange(ctx, actor, { ...change, runId: `passport:${row._id}`, ...(change.file === "topic" ? { source: "passport" as const } : {}) });
      if (!result.ok) failed += 1;
      else if (change.add !== undefined || change.replace !== undefined || change.rewrite !== undefined) saved += 1;
    }
    await ctx.db.patch(row._id, { state: "saved", saved, updatedAt: Date.now() });
    return { saved, failed };
  },
});

/** Takes the whole save back, and puts back any notes it replaced. */
export const undoDraft = mutation({
  args: { draftId: v.id("passportDrafts") },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const row = await ctx.db.get(args.draftId);
    if (!row || row.accountId !== actor.accountId || row.state !== "saved") throw new Error("PASSPORT_DRAFT_GONE");
    const result = await reverseMemory(ctx, actor.accountId, `passport:${row._id}`);
    await ctx.db.patch(row._id, { state: "undone", updatedAt: Date.now() });
    return result;
  },
});

/** The person doesn't want any of it. */
export const discardDraft = mutation({
  args: { draftId: v.id("passportDrafts") },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const row = await ctx.db.get(args.draftId);
    if (!row || row.accountId !== actor.accountId || row.state !== "open") return null;
    await ctx.db.patch(row._id, { state: "discarded", updatedAt: Date.now() });
    return null;
  },
});

/** Everything, for the user's own copy. */
export const exportFiles = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireActor(ctx);
    const [row, topics] = await Promise.all([
      headRow(ctx, actor.accountId),
      ctx.db.query("spectraMemoryTopics").withIndex("by_account_slug", (q) => q.eq("accountId", actor.accountId)).take(MEMORY_CAPS.topics * 2),
    ]);
    return {
      about: row?.about ?? "",
      preferences: row?.preferences ?? "",
      topics: topics.map(({ slug, title, summary, content, updatedAt }) => ({ slug, title, summary, content, updatedAt })),
    };
  },
});

export const clear = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await requireActor(ctx);
    const [row, topics] = await Promise.all([
      headRow(ctx, actor.accountId),
      ctx.db.query("spectraMemoryTopics").withIndex("by_account_slug", (q) => q.eq("accountId", actor.accountId)).take(MEMORY_CAPS.topics * 2),
    ]);
    if (row) await ctx.db.delete(row._id);
    await Promise.all(topics.map((topic) => ctx.db.delete(topic._id)));
    return { cleared: topics.length + (row ? 1 : 0) };
  },
});
