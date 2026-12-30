import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { noteNews } from "./backgroundWork";
import { FINISHED_WORKS_SLUG, MEMORY_CAPS, type MemoryTopicEntry } from "../shared/memory-files";
import { TRASH_KEEP_MS } from "../shared/trash";

/*
 * Works that are finished, as Spectra remembers them: one line each in a note
 * of their own that nobody writes by hand. It is made from the summaries as it
 * is read, so it is never out of step with them.
 */

type Unit = Doc<"workUnits">;

/** The latest ones are what is remembered; the Library keeps everything they made. */
const REMEMBERED = 60;

export const finishedRow = (ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) =>
  ctx.db.query("finishedWorks").withIndex("by_work", (q) => q.eq("workUnitId", workUnitId)).unique();

/** Works finished before this was kept: the day their chats go was set as they were finished. */
export const finishedAtOf = (unit: Unit, row: Doc<"finishedWorks"> | null) => row?.finishedAt ?? (unit.threadsEndAt ? unit.threadsEndAt - TRASH_KEEP_MS : unit.updatedAt);

export const isFinishedWork = (unit: Unit | null): unit is Unit => Boolean(unit && unit.status === "completed" && !unit.removedAt && !unit.fixture && !unit.code);

/** It has just been finished. Finished a second time, what was written the first time no longer tells all of it. */
export async function noteFinished(ctx: MutationCtx, unit: Unit, now: number) {
  if (unit.fixture || unit.code) return;
  const row = await finishedRow(ctx, unit._id);
  if (row) await ctx.db.patch(row._id, { finishedAt: now, words: undefined, askedAt: undefined, asks: undefined });
  else await ctx.db.insert("finishedWorks", { ownerAccountId: unit.ownerAccountId, workUnitId: unit._id, finishedAt: now });
  // What was done is written soon after, in the background (backgroundWork.ts).
  await noteNews(ctx, unit.ownerAccountId, "finished");
}

async function remembered(ctx: QueryCtx, accountId: Id<"accounts">) {
  const rows = await ctx.db
    .query("finishedWorks")
    .withIndex("by_owner_finished", (q) => q.eq("ownerAccountId", accountId))
    .order("desc")
    .take(REMEMBERED);
  const told = await Promise.all(
    rows.map(async (row) => {
      const unit = row.words ? await ctx.db.get(row.workUnitId) : null;
      return row.words && isFinishedWork(unit) ? { title: unit.title, words: row.words, finishedAt: row.finishedAt } : null;
    }),
  );
  return told.filter((work) => work !== null);
}

/** The note that lists them, or nothing while there are none. */
export async function finishedWorksTopic(ctx: QueryCtx, accountId: Id<"accounts">): Promise<(MemoryTopicEntry & { content: string }) | null> {
  const works = await remembered(ctx, accountId);
  if (!works.length) return null;
  let content = "";
  for (const work of works) {
    const line = `${new Date(work.finishedAt).toISOString().slice(0, 10)}, ${work.title}: ${work.words}`;
    if (content.length + line.length + 1 > MEMORY_CAPS.topic) break;
    content = content ? `${content}\n${line}` : line;
  }
  const latest = works.slice(0, 3).map((work) => work.title).join(", ");
  return {
    slug: FINISHED_WORKS_SLUG,
    title: "Finished works",
    summary: `What was done in works the user finished, the latest: ${latest}`.slice(0, MEMORY_CAPS.topicSummary),
    content,
    chars: content.length,
    updatedAt: works[0]!.finishedAt,
    load: "ask",
    source: "spectra",
  };
}
