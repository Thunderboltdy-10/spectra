import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * What was changed in a shared work, and by whom: "what the others did". Only
 * the change itself, never why somebody's Spectra made it or what was said.
 */

/** How far back it goes. */
const KEPT = 120;
const TEXT = 240;

export async function noteChange(
  ctx: MutationCtx,
  unit: Doc<"workUnits">,
  change: { accountId: Id<"accounts">; byAi?: boolean; kind: string; text?: string; artifactId?: Id<"spectraArtifacts"> },
) {
  if (unit.sharedAt === undefined) return;
  // The words on a card and what isn't suggested to someone are nobody else's, and other ways to go on aren't something done.
  if (change.kind === "set_card_message" || change.kind === "not_for" || change.kind === "set_options") return;
  await ctx.db.insert("workLog", {
    workUnitId: unit._id,
    accountId: change.accountId,
    ...(change.byAi ? { byAi: true } : {}),
    kind: change.kind,
    ...(change.text ? { text: change.text.slice(0, TEXT) } : {}),
    ...(change.artifactId ? { artifactId: change.artifactId } : {}),
    at: Date.now(),
  });
  const rows = await ctx.db.query("workLog").withIndex("by_work", (q) => q.eq("workUnitId", unit._id)).order("desc").take(KEPT + 10);
  // The same thing done again (put in, kept private, shared again) is told once, as it was last done.
  const again = rows.slice(1).filter((row) => row.accountId === rows[0].accountId && row.kind === rows[0].kind && row.artifactId === rows[0].artifactId && row.text === rows[0].text);
  for (const row of new Set([...again, ...rows.slice(KEPT)])) await ctx.db.delete(row._id);
}
