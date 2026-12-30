import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";

/*
 * What an AI did and thought for a reply, read from its run's own events, for
 * another AI that goes on with the chat and for read_thread. The events of a
 * finished run go after a week (sweeper.ts); its words stay.
 */

const EVENTS = 800;
const THOUGHT_CHARS = 6_000;
const STEPS = 200;
const OUTPUT_CHARS = 1_500;
const DETAIL_CHARS = 400;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
const words = (value: unknown) => (typeof value === "string" ? value : "");

async function ownThread(ctx: QueryCtx, threadId: Id<"spectraThreads">) {
  const actor = await getAuthenticatedActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!actor || !thread || thread.ownerAccountId !== actor._id || thread.status === "deleted") throw new Error("Thread not found");
  return thread;
}

async function eventsOf(ctx: QueryCtx, thread: Doc<"spectraThreads">, runId: Id<"spectraAiRuns">) {
  const run = await ctx.db.get(runId);
  if (!run || run.threadId !== thread._id || run.ownerAccountId !== thread.ownerAccountId) return [];
  const events = await ctx.db.query("spectraRunEvents").withIndex("by_run_sequence", (q) => q.eq("runId", runId)).order("desc").take(EVENTS);
  return events.reverse().filter((event) => event.executionId === run.executionId);
}

/** The thinking that was shown, one stretch after the other; the newest is kept when it is long. */
function thoughtOf(events: Doc<"spectraRunEvents">[]) {
  const parts = new Map<string, string>();
  for (const event of events) {
    if (event.type !== "reasoning_delta") continue;
    const { id, content } = record(event.payload);
    parts.set(words(id), `${parts.get(words(id)) ?? ""}${words(content)}`);
  }
  return [...parts.values()].map((part) => part.trim()).filter(Boolean).join("\n\n").slice(-THOUGHT_CHARS);
}

/** What was thought for a few replies of a chat. */
export const thoughts = query({
  args: { threadId: v.id("spectraThreads"), runIds: v.array(v.id("spectraAiRuns")) },
  handler: async (ctx, { threadId, runIds }) => {
    const thread = await ownThread(ctx, threadId);
    const found = await Promise.all(runIds.slice(0, 4).map(async (runId) => ({ runId: String(runId), thought: thoughtOf(await eventsOf(ctx, thread, runId)) })));
    return found.filter(({ thought }) => thought);
  },
});

/** Everything done for one reply, in order: each step, how it went, and the end of what it printed. */
export const ofReply = query({
  args: { threadId: v.id("spectraThreads"), messageId: v.id("spectraMessages") },
  handler: async (ctx, { threadId, messageId }) => {
    const thread = await ownThread(ctx, threadId);
    const message = await ctx.db.get(messageId);
    if (!message || message.threadId !== threadId || !message.runId) return { steps: [], thought: "" };
    const events = await eventsOf(ctx, thread, message.runId);
    const steps = new Map<string, { label: string; status: string; detail?: string; output?: string }>();
    for (const event of events) {
      const { id, label, status, detail, output } = record(event.payload);
      const known = steps.get(words(id));
      if (event.type === "step") steps.set(words(id), { ...known, label: words(label) || known?.label || "", status: words(status), ...(words(detail) ? { detail: words(detail).slice(0, DETAIL_CHARS) } : {}) });
      else if (event.type === "step_output" && known) steps.set(words(id), { ...known, output: words(output).slice(-OUTPUT_CHARS) });
    }
    return { steps: [...steps.values()].filter((step) => step.label).slice(-STEPS), thought: thoughtOf(events) };
  },
});
