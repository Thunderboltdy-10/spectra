import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

/**
 * Whether a thread keeps to Careful, whatever the person chose in general: it or
 * the project it works in was set to ask first, or it helps a chat that was. A
 * helper's asker is another thread; the few steps up end at the person's own.
 */
export async function asksFirst(ctx: QueryCtx, start: Doc<"spectraThreads"> | null) {
  let thread = start;
  for (let up = 0; thread && up < 4; up += 1) {
    const unit = thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
    if ((unit?.code?.mode ?? thread.agentMode) === "ask") return true;
    const asker = thread.helper?.askedByRunId ? await ctx.db.get(thread.helper.askedByRunId) : null;
    thread = asker?.threadId && asker.threadId !== thread._id ? await ctx.db.get(asker.threadId) : null;
  }
  return false;
}
