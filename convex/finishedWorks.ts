import { v } from "convex/values";
import { mutation, query } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { artifactSummaryFor } from "./orgTreeShared";
import { finishedAtOf, finishedRow, isFinishedWork } from "./finishedWorksShared";
import { memoryEnabled } from "./spectraMemory";
import { requireSpectraActor } from "./spectraShared";
import { mainThread } from "./helpers";
import { WORDS_MAX, type FinishedWork } from "../shared/finished-works";

/*
 * What was done in the works a person finished (Passport, "Works"). Each gets
 * two or three sentences once: written by the app right after it is finished,
 * or a few at a time when Passport is opened, for those from before.
 */

const READ = 200;
/** One that is being written is left to whoever is writing it. */
const ASKED_HELD_MS = 5 * 60_000;
const MOST_ASKS = 3;
const MESSAGES = 14;
const MESSAGE_CHARS = 500;

/** When each was finished and what was done in it. What it made is read with the works themselves. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = await ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(READ);
    const enabled = await memoryEnabled(ctx, actor.accountId);
    const works = await Promise.all(
      units.filter((unit) => isFinishedWork(unit) && unit.schoolId === actor.schoolId).map(async (unit) => {
        const row = await finishedRow(ctx, unit._id);
        return { workUnitId: unit._id, finishedAt: finishedAtOf(unit, row), words: row?.words, given: Boolean(row && !row.words && (row.asks ?? 0) >= MOST_ASKS) };
      }),
    );
    return { works, /** Some still have nothing written. */ untold: enabled && works.some((work) => !work.words && !work.given) };
  },
});

async function material(ctx: MutationCtx, unit: Doc<"workUnits">): Promise<FinishedWork> {
  const made = await Promise.all(unit.links.map(async (link) => {
    const summary = await artifactSummaryFor(ctx, link.artifactId);
    return summary && summary.ownerAccountId === unit.ownerAccountId && summary.status === "active"
      ? { title: String(summary.projection?.title ?? "Untitled"), type: summary.blueprintKey, role: link.role }
      : null;
  }));
  const chat = await mainThread(ctx, unit);
  const messages = chat ? await ctx.db.query("spectraMessages").withIndex("by_thread_created", (q) => q.eq("threadId", chat._id)).order("desc").take(MESSAGES * 2) : [];
  return {
    id: unit._id,
    title: unit.title,
    goal: unit.goal,
    decisions: unit.decisions.map((decision) => decision.choice),
    lastState: unit.cardMessage,
    made: made.filter((each) => each !== null),
    said: messages
      .filter((message) => (message.role === "user" || message.role === "assistant") && message.content.trim())
      .slice(0, MESSAGES)
      .reverse()
      .map((message) => ({ by: message.role === "user" ? ("them" as const) : ("spectra" as const), text: message.content.replace(/\s+/g, " ").trim().slice(0, MESSAGE_CHARS) })),
  };
}

/** The next few to be written, latest first, held for whoever asked so two pages don't write the same ones. */
export const claim = mutation({
  args: { most: v.number() },
  handler: async (ctx, { most }): Promise<FinishedWork[]> => {
    const actor = await requireSpectraActor(ctx);
    if (!(await memoryEnabled(ctx, actor.accountId))) return [];
    const now = Date.now();
    const units = await ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(READ);
    const waiting: { unit: Doc<"workUnits">; row: Doc<"finishedWorks"> | null }[] = [];
    for (const unit of units) {
      if (!isFinishedWork(unit) || unit.schoolId !== actor.schoolId) continue;
      const row = await finishedRow(ctx, unit._id);
      if (row?.words || (row?.asks ?? 0) >= MOST_ASKS || now - (row?.askedAt ?? 0) < ASKED_HELD_MS) continue;
      waiting.push({ unit, row });
    }
    waiting.sort((a, b) => finishedAtOf(b.unit, b.row) - finishedAtOf(a.unit, a.row));
    const taken = waiting.slice(0, Math.max(1, Math.min(6, Math.floor(most))));
    for (const { unit, row } of taken) {
      if (row) await ctx.db.patch(row._id, { askedAt: now, asks: (row.asks ?? 0) + 1 });
      else await ctx.db.insert("finishedWorks", { ownerAccountId: actor.accountId, workUnitId: unit._id, finishedAt: finishedAtOf(unit, null), askedAt: now, asks: 1 });
    }
    return Promise.all(taken.map(({ unit }) => material(ctx, unit)));
  },
});

/** Keeps what was written. A work taken up again meanwhile has nothing to be told yet. */
export const tell = mutation({
  args: { works: v.array(v.object({ workUnitId: v.string(), words: v.string() })) },
  handler: async (ctx, { works }) => {
    const actor = await requireSpectraActor(ctx);
    let kept = 0;
    for (const work of works.slice(0, 6)) {
      const id: Id<"workUnits"> | null = ctx.db.normalizeId("workUnits", work.workUnitId);
      const unit = id && (await ctx.db.get(id));
      const words = work.words.replace(/\s+/g, " ").trim();
      if (!unit || !isFinishedWork(unit) || unit.ownerAccountId !== actor.accountId || !words) continue;
      const row = await finishedRow(ctx, unit._id);
      if (!row || row.words) continue;
      await ctx.db.patch(row._id, { words: words.slice(0, WORDS_MAX), askedAt: undefined, asks: undefined });
      kept += 1;
    }
    return { kept };
  },
});
