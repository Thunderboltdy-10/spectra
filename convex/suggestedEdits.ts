import { v } from "convex/values";
import { mutation, query } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { artifactSummaryFor } from "./orgTreeShared";
import { requireArtifactCapability, requireSpectraActor } from "./spectraShared";
import { heardIn } from "./workChats";
import { suggestedChange, suggestedSource } from "./suggestedEditSchema";
import { canSuggestIn } from "../shared/suggested-edits";

/*
 * Changes Spectra would make to an artifact, waiting in it until the person
 * accepts or declines each one (docs/ai/HARNESS.md, "Suggested edits"). They
 * are that person's alone: nobody else in the artifact sees them. Accepting
 * is done in the editor, as the person's own edit; this only keeps the list.
 *
 * A set is one person's suggestions in one artifact, and says how many wait
 * without reading them. It also remembers when Spectra last worked ahead there.
 */

const MAX_WAITING = 40;
const MAX_VALUE = 120_000;
const KEPT_ANSWERED_MS = 14 * 24 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
/** Work untouched for longer than this isn't worked ahead on, unless it is due soon. */
const LATELY_MS = 5 * DAY_MS;
const DUE_SOON_DAYS = 10;
/** Accepting a suggestion changes the artifact a moment later. That is no news: Spectra wrote it. */
const ACCEPTED_LANDS_MS = 2 * 60 * 1_000;
/** Works worked ahead on in one go; the rest follow right after. */
const PREPARED_AT_ONCE = 8;

type Ctx = QueryCtx | MutationCtx;

/** When what a run worked from was read, so what they write meanwhile counts as new, and a mark of it. */
const vRead = { readAt: v.optional(v.number()), mark: v.optional(v.string()) };
const readTo = (now: number, readAt: number | undefined, mark: string | undefined) => ({ preparedAt: Math.min(readAt ?? now, now), ...(mark ? { preparedMark: mark.slice(0, 64) } : {}) });

const setOf = (ctx: Ctx, artifactId: Id<"spectraArtifacts">, ownerAccountId: Id<"accounts">) =>
  ctx.db.query("suggestedEditSets").withIndex("by_artifact_owner", (q) => q.eq("artifactId", artifactId).eq("ownerAccountId", ownerAccountId)).unique();

/** How many wait in each artifact of this person's. */
export async function suggestedCounts(ctx: Ctx, ownerAccountId: Id<"accounts">) {
  const sets = await ctx.db.query("suggestedEditSets").withIndex("by_owner_waiting", (q) => q.eq("ownerAccountId", ownerAccountId).gt("waiting", 0)).take(100);
  return new Map(sets.map((set) => [set.artifactId, { waiting: set.waiting, ...(set.why ? { why: set.why } : {}), prepared: set.source === "prepared" }]));
}

/** What waits for this person in one artifact, in the order it reads. */
export const inArtifact = query({
  args: { artifactId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const artifactId = ctx.db.normalizeId("spectraArtifacts", args.artifactId);
    const set = artifactId && (await setOf(ctx, artifactId, actor.accountId));
    if (!set?.waiting) return null;
    const rows = await ctx.db.query("suggestedEdits").withIndex("by_set_status", (q) => q.eq("setId", set._id).eq("status", "waiting")).take(MAX_WAITING);
    return {
      why: set.why,
      source: set.source,
      changes: rows
        .sort((a, b) => a.order - b.order)
        .map(({ _id, kind, regionId, after, value, base, was, now, label, why }) => ({ id: _id, kind, regionId, after, value, base, was, now, label, why })),
    };
  },
});

async function recount(ctx: MutationCtx, setId: Id<"suggestedEditSets">, patch: Partial<Doc<"suggestedEditSets">> = {}) {
  const waiting = await ctx.db.query("suggestedEdits").withIndex("by_set_status", (q) => q.eq("setId", setId).eq("status", "waiting")).take(MAX_WAITING + 1);
  await ctx.db.patch(setId, { ...patch, waiting: waiting.length, updatedAt: Date.now() });
  return waiting.length;
}

/** Puts changes in an artifact to wait. A newer one for the same part replaces the one there; one declined before isn't offered again. */
export const offer = mutation({
  args: { artifactId: v.id("spectraArtifacts"), source: suggestedSource, why: v.optional(v.string()), changes: v.array(v.object(suggestedChange)), ...vRead },
  handler: async (ctx, { artifactId, source, why, changes, readAt, mark }) => {
    const { artifact } = await requireArtifactCapability(ctx, artifactId, "modify");
    const actor = await requireSpectraActor(ctx);
    if (!canSuggestIn(artifact.blueprintKey)) throw new Error("SUGGESTED_EDITS_UNAVAILABLE: Suggestions can't wait in this kind of artifact.");
    const now = Date.now();
    const known = await setOf(ctx, artifactId, actor.accountId);
    const setId = known?._id ?? (await ctx.db.insert("suggestedEditSets", { ownerAccountId: actor.accountId, schoolId: actor.schoolId, artifactId, waiting: 0, source, updatedAt: now }));
    const rows = known ? await ctx.db.query("suggestedEdits").withIndex("by_set_status", (q) => q.eq("setId", setId)).take(200) : [];
    const declined = new Set<string>();
    const waiting = new Map<string, Id<"suggestedEdits">>();
    for (const row of rows) {
      if (row.status === "waiting") waiting.set(row.regionId, row._id);
      else if (now - row.createdAt > KEPT_ANSWERED_MS) await ctx.db.delete(row._id);
      else if (row.status === "declined") declined.add(`${row.regionId} ${row.kind} ${row.now ?? ""}`);
    }
    let room = MAX_WAITING - waiting.size;
    let offered = 0;
    let order = rows.reduce((most, row) => Math.max(most, row.order), 0);
    for (const change of changes) {
      if ((change.value?.length ?? 0) > MAX_VALUE || declined.has(`${change.regionId} ${change.kind} ${change.now ?? ""}`)) continue;
      const there = waiting.get(change.regionId);
      if (!there && room <= 0) break;
      if (there) await ctx.db.delete(there);
      else room -= 1;
      order += 1;
      offered += 1;
      waiting.set(change.regionId, await ctx.db.insert("suggestedEdits", { ...change, why: change.why?.slice(0, 240), setId, ownerAccountId: actor.accountId, artifactId, order, status: "waiting", createdAt: now }));
    }
    await recount(ctx, setId, { source, ...(offered ? { why: why?.trim().slice(0, 200) || undefined } : {}), ...(source === "prepared" ? readTo(now, readAt, mark) : {}) });
    return { offered, left: changes.length - offered };
  },
});

/** The person's answers. `outdated`: what it was about has changed since, so it goes without counting as a no. */
export const settle = mutation({
  args: { ids: v.array(v.id("suggestedEdits")), answer: v.union(v.literal("accepted"), v.literal("declined"), v.literal("outdated"), v.literal("waiting")) },
  handler: async (ctx, { ids, answer }) => {
    const actor = await requireSpectraActor(ctx);
    const sets = new Set<Id<"suggestedEditSets">>();
    for (const id of ids.slice(0, MAX_WAITING)) {
      const row = await ctx.db.get(id);
      if (!row || row.ownerAccountId !== actor.accountId || row.status === answer) continue;
      if (answer === "outdated") await ctx.db.delete(id);
      else await ctx.db.patch(id, { status: answer });
      sets.add(row.setId);
    }
    for (const setId of sets) {
      const left = await recount(ctx, setId);
      const set = left || answer !== "accepted" ? null : await ctx.db.get(setId);
      if (set?.source === "prepared") await ctx.db.patch(setId, { preparedAt: Math.max(set.preparedAt ?? 0, Date.now() + ACCEPTED_LANDS_MS) });
    }
  },
});

/** What a work is writing when nobody called it the draft: its document last worked on, else the last of anything suggestions fit in. */
async function beingWritten(ctx: QueryCtx, unit: Doc<"workUnits">) {
  const made = await Promise.all(unit.links.filter((link) => link.role === "material").slice(0, 12).map((link) => ctx.db.get(link.artifactId)));
  return made
    .filter((artifact) => artifact !== null && artifact.status === "active" && canSuggestIn(artifact.blueprintKey))
    .sort((a, b) => Number(b!.blueprintKey === "document") - Number(a!.blueprintKey === "document") || b!.updatedAt - a!.updatedAt)[0]?._id;
}

/**
 * What is worth working ahead on now, with what each work is for: every work
 * whose artifact, sources or own record changed since Spectra last looked, and
 * with nothing waiting in it already. The soonest due comes first.
 */
export const toPrepare = query({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const actor = await requireSpectraActor(ctx);
    const found = [];
    const taken = new Set<string>();
    const units = (await ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(30))
      .filter((unit) => unit.schoolId === actor.schoolId && !unit.removedAt && !unit.fixture && !unit.code && unit.status === "active")
      .sort((a, b) => (a.dueDay ?? "9999").localeCompare(b.dueDay ?? "9999") || b.updatedAt - a.updatedAt);
    for (const unit of units) {
      const target = unit.next?.artifactId ?? unit.links.find((link) => link.role === "draft")?.artifactId ?? (await beingWritten(ctx, unit));
      if (!target || taken.has(target)) continue;
      const opened = await requireArtifactCapability(ctx, target, "modify").catch(() => null);
      if (!opened || opened.artifact.status !== "active" || !canSuggestIn(opened.artifact.blueprintKey)) continue;
      const daysLeft = unit.dueDay ? (Date.parse(`${unit.dueDay}T00:00:00Z`) - now) / DAY_MS : null;
      if (daysLeft !== null && daysLeft < -1) continue;
      const sources = unit.links.filter((link) => link.artifactId !== target && (link.role === "criteria" || link.role === "evidence")).slice(0, 3);
      const changed = await Promise.all(sources.map(async (link) => (await artifactSummaryFor(ctx, link.artifactId))?.updatedAt ?? 0));
      const touched = Math.max(opened.artifact.updatedAt, unit.updatedAt, ...changed);
      if (now - touched > LATELY_MS && !(daysLeft !== null && daysLeft <= DUE_SOON_DAYS)) continue;
      const set = await setOf(ctx, target, actor.accountId);
      if (set?.waiting) continue;
      if (set?.preparedAt && touched <= set.preparedAt) continue;
      taken.add(target);
      if (found.length === PREPARED_AT_ONCE) return { works: found, more: true };
      const declined = set ? await ctx.db.query("suggestedEdits").withIndex("by_set_status", (q) => q.eq("setId", set._id).eq("status", "declined")).order("desc").take(8) : [];
      found.push({
        artifactId: target,
        mark: set?.preparedMark,
        workUnitId: unit._id,
        work: { title: unit.title, goal: unit.goal, next: unit.next?.text, criteria: unit.criteria, decisions: unit.decisions, openQuestions: unit.openQuestions, dueDay: unit.dueDay, dueTime: unit.dueTime },
        /** What the work's own chat knows: the same knowledge, whoever is working for it. */
        heard: await heardIn(ctx, unit),
        /** Nobody has thought of other ways to go on yet, so this look may. Never in a shared work: it has heard this person's own chat, and everybody reads those. */
        wantsWays: !unit.options?.length && unit.sharedAt === undefined,
        sources: sources.map(({ artifactId, role }) => ({ artifactId, role })),
        declined: declined.map((row) => (row.now || row.why || row.was || "").slice(0, 200)).filter(Boolean),
      });
    }
    return { works: found, more: false };
  },
});

/** Other ways to go on, thought of while working ahead. Only where there are none, and it doesn't count as working on it. */
export const leaveWays = mutation({
  args: { workUnitId: v.id("workUnits"), ways: v.array(v.object({ text: v.string(), why: v.optional(v.string()) })) },
  handler: async (ctx, { workUnitId, ways }) => {
    const actor = await requireSpectraActor(ctx);
    const unit = await ctx.db.get(workUnitId);
    if (!unit || unit.ownerAccountId !== actor.accountId || unit.removedAt || unit.status !== "active" || unit.options?.length || unit.sharedAt !== undefined) return;
    const plain = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);
    const options = ways.slice(0, 3).flatMap(({ text, why }) => (plain(text, 240) && plain(text, 240) !== unit.next?.text ? [{ text: plain(text, 240), ...(why && plain(why, 160) ? { why: plain(why, 160) } : {}) }] : []));
    if (options.length) await ctx.db.patch(unit._id, { options });
  },
});

/** Spectra looked and had nothing worth offering: it doesn't look again until the person has changed something. */
export const lookedOver = mutation({
  args: { artifactId: v.id("spectraArtifacts"), ...vRead },
  handler: async (ctx, { artifactId, readAt, mark }) => {
    const actor = await requireSpectraActor(ctx);
    const now = Date.now();
    const set = await setOf(ctx, artifactId, actor.accountId);
    if (set) await ctx.db.patch(set._id, readTo(now, readAt, mark));
    else await ctx.db.insert("suggestedEditSets", { ownerAccountId: actor.accountId, schoolId: actor.schoolId, artifactId, waiting: 0, source: "prepared", ...readTo(now, readAt, mark), updatedAt: now });
  },
});
