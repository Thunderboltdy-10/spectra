import { v } from "convex/values";
import { mutation, query } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthenticatedActor } from "./identityShared";
import {
  MEMORY_CAPS,
  applyMemoryText,
  memorySlug,
  topicLoad,
  type MemoryChangeResult,
  type MemoryHead,
  type MemoryLoadedTopic,
  type MemoryTopicEntry,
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

const headRow = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) =>
  ctx.db.query("spectraMemoryHeads").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();

const topicRow = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, slug: string) =>
  ctx.db.query("spectraMemoryTopics").withIndex("by_account_slug", (q) => q.eq("accountId", accountId).eq("slug", slug)).unique();

async function memoryEnabled(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) {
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
    if (!row) return { enabled, about: await earlierClaims(ctx, actor.accountId), preferences: "", topics: [] };
    const loaded = await loadedTopics(ctx, actor.accountId, row.topics, args.placeId);
    return { enabled, about: row.about, preferences: row.preferences, topics: row.topics, ...(loaded.length ? { loaded } : {}) };
  },
});

export const readTopic = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const topic = await topicRow(ctx, actor.accountId, memorySlug(args.slug));
    return topic ? { slug: topic.slug, title: topic.title, summary: topic.summary, content: topic.content, updatedAt: topic.updatedAt } : null;
  },
});

const CHANGES_KEPT_MS = 30 * 24 * 60 * 60 * 1_000;

type TopicText = { title: string; summary: string; content: string };

export const sameTopicText = (a: TopicText | null | undefined, b: TopicText | null | undefined) =>
  a && b ? a.title === b.title && a.summary === b.summary && a.content === b.content : !a && !b;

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
  },
  handler: async (ctx, args): Promise<MemoryChangeResult> => {
    const actor = await requireActor(ctx);
    if (!(await memoryEnabled(ctx, actor.accountId)))
      return { ok: false, message: "Memory is turned off in the user's settings, so nothing was saved." };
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
      return { ok: false, message: "A topic read in a workspace needs placeIds: the workspaces it belongs to, from the environment." };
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
    const where = load === "always" ? "read before every message" : load === "place" ? "read in its workspaces" : "opened when it matters";
    if (beside) return { ok: true, message: `A newer note took that name, so the forgotten one is back beside it as “${title}”.` };
    return { ok: true, message: `Saved. The topic ${slug} is ${applied.text.length} of ${MEMORY_CAPS.topic} characters, ${where}.` };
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
