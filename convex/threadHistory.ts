import { onlyServer, vServerMark } from "./fromServer";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { DatabaseReader } from "./_generated/server";
import { query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { mutation } from "./orgNodeMutation";

/*
 * What a thread remembers for the AI that answers in it: its notes, and every
 * message after them (docs/ai/HARNESS.md, "Compaction").
 *
 * A message holds much more than what the AI is told of it (widgets, artifacts,
 * trace). So once enough have built up, the older ones are written down once
 * more, only as they are told, in a few large rows (`spectraThreadHistory`).
 * A turn reads those rows and the last messages, however long the thread is.
 * The messages stay the truth: what is written down can always be dropped.
 */

/** Messages read one by one before the older of them are written down together. */
export const WRITE_DOWN_AT = 40;
/** The newest that are always read as they are: a retry or an answer may still change them. */
const STAY = 12;
/** The most messages read one by one, and the most written down in one go. */
const READ_AT_ONCE = 200;
/** Letters in one row, well under what a row may hold. */
const ROW_CHARS = 200_000;
/** Letters of what a reply says it read. */
const DIGEST_CHARS = 4_000;
const NOTES_CHARS = 16_000;

type Thread = Doc<"spectraThreads">;
type Message = Doc<"spectraMessages">;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

async function ownThread(ctx: Parameters<typeof getAuthenticatedActor>[0], threadId: Id<"spectraThreads">) {
  const actor = await getAuthenticatedActor(ctx);
  const thread = actor ? await ctx.db.get(threadId) : null;
  if (!actor || !thread || thread.ownerAccountId !== actor.accountId || thread.schoolId !== actor.schoolId || thread.status === "deleted") throw new Error("Thread not found");
  return thread;
}

/**
 * What a run that broke off had got to, read from its last checkpoint: the
 * words it had written and the steps it had taken (each tool and the start of
 * its arguments, with whether it worked). Null when it had done nothing.
 */
function brokenOff(state: unknown): { text: string; work: string[] } | null {
  const loop = record(state);
  const messages = Array.isArray(loop.messages) ? (loop.messages as unknown[]).map(record) : [];
  const results = new Map(messages.filter((message) => message.role === "tool").map((message) => [String(message.tool_call_id ?? ""), String(message.content ?? "")]));
  const work: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.tool_calls)) continue;
    for (const call of (message.tool_calls as unknown[]).map(record)) {
      const fn = record(call.function);
      const name = String(fn.name ?? "");
      if (!name) continue;
      const args = String(fn.arguments ?? "").replace(/\s+/g, " ").slice(0, 160);
      const result = results.get(String(call.id ?? ""));
      const outcome = result === undefined ? "not finished" : /^\s*\{?\s*"?(error|ok"\s*:\s*false)/i.test(result) ? "failed" : "done";
      work.push(`${name}(${args}) ${outcome}`);
    }
  }
  const text = typeof loop.text === "string" ? loop.text.trim().slice(-4_000) : "";
  if (!text && !work.length) return null;
  return { text, work: work.slice(-30) };
}

/** Messages as the AI is told of them. */
async function told(ctx: { db: DatabaseReader }, thread: Thread, page: Message[]) {
  const replied = new Set(page.flatMap((message) => (message.role === "assistant" && message.runId ? [message.runId] : [])));
  // What came with a message, so a later run can open it again.
  const files = new Map(
    await Promise.all(
      page
        .filter((message) => message.role === "user" && message.runId && Array.isArray(record(message.metadata).attachments))
        .map(async (message) => {
          const names = new Set((record(message.metadata).attachments as unknown[]).map((file) => String(record(file).name ?? "")));
          const rows = await ctx.db.query("spectraRunAttachments").withIndex("by_run_execution", (q) => q.eq("runId", message.runId!)).take(60);
          const own = rows.filter((row) => row.ownerAccountId === thread.ownerAccountId && row.status !== "quarantined" && row.status !== "uploading" && (row.storageId || row.blobKey) && names.has(row.name));
          return [message._id, [...new Map(own.map((row) => [row.sha256 ?? row.name, row])).values()].map((row) => ({ id: row._id, name: row.name, ...(row.handling === "image" ? { image: true, size: row.size } : {}) }))] as const;
        }),
    ),
  );
  // A run left without a reply: stopped at its question, or broken off mid-way (a runtime that went quiet, a
  // failure). Its question, the words it had written and the work it had done are part of what was said, so a
  // "carry on" picks up there instead of starting the request over. Only the last few: a checkpoint is large.
  const leftOff = new Map(
    await Promise.all(
      [...new Map(page.filter((message) => message.role === "user" && message.runId && !replied.has(message.runId)).map((message) => [message.runId!, message])).values()]
        .slice(-4)
        .map(async (message) => {
          const row = await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", message.runId!)).unique();
          const pending = record(row?.pending);
          const asked = pending.kind === "question" && typeof pending.question === "string" ? pending.question : null;
          const checkpoint = asked ? null : await ctx.db.query("spectraHarnessCheckpoints").withIndex("by_run", (q) => q.eq("runId", message.runId!)).unique();
          return [message._id, { asked, brokeOff: asked ? null : brokenOff(checkpoint?.state ?? row?.state) }] as const;
        }),
    ),
  );
  return page.map((message) => {
    const metadata = record(message.metadata);
    const reply = message.role === "assistant";
    const left = leftOff.get(message._id);
    return {
      id: message._id,
      role: message.role,
      content: message.content,
      runId: message.runId,
      createdAt: message.createdAt,
      ...(files.get(message._id)?.length ? { files: files.get(message._id) } : {}),
      ...(left?.asked ? { asked: left.asked } : {}),
      ...(left?.brokeOff ? { brokeOff: left.brokeOff } : {}),
      ...(message.role === "user" && typeof metadata.answersInput === "string" ? { answersInput: metadata.answersInput } : {}),
      ...(reply && Array.isArray(metadata.answers) ? { answers: metadata.answers as unknown[] } : {}),
      // Course guides the run read, so the next run starts with them instead of reading again.
      ...(reply && Array.isArray(metadata.carriedReads) ? { carriedReads: metadata.carriedReads as unknown[] } : {}),
      // What the reply read, in short, so a follow-up knows what is already known.
      ...(reply && typeof metadata.readDigest === "string" ? { readDigest: metadata.readDigest.slice(0, DIGEST_CHARS) } : {}),
      // The sources the reply cited, so a follow-up can cite them again without searching again.
      ...(reply && Array.isArray(metadata.sources) ? { sources: (metadata.sources as unknown[]).slice(0, 12) } : {}),
      // The runtime that wrote the reply, so a run can tell it is taking the conversation over.
      ...(reply && typeof metadata.answeredWith === "string" ? { answeredWith: metadata.answeredWith } : {}),
      ...(reply && metadata.answeredBy ? { answeredBy: metadata.answeredBy as unknown } : {}),
      ...(reply && metadata.insteadOf ? { insteadOf: metadata.insteadOf as unknown } : {}),
    };
  });
}
type Told = Awaited<ReturnType<typeof told>>[number];

const rowsAfter = (db: DatabaseReader, threadId: Id<"spectraThreads">, after: number) =>
  db.query("spectraThreadHistory").withIndex("by_thread", (q) => q.eq("threadId", threadId).gt("through", after));

/** What a run needs of its thread's past: the notes, and what was said after them. */
export const read = query({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, args) => {
    const thread = await ownThread(ctx, args.threadId);
    const through = thread.summaryThrough ?? 0;
    const rows = await rowsAfter(ctx.db, args.threadId, through).collect();
    const from = rows.at(-1)?.through ?? through;
    const last = (
      await ctx.db
        .query("spectraMessages")
        .withIndex("by_thread_created", (q) => q.eq("threadId", args.threadId).gt("createdAt", from))
        .order("desc")
        .take(READ_AT_ONCE)
    ).reverse();
    // A reply written anew has moved to the end: the one written down is the old one.
    const again = new Set(last.flatMap((message) => (message.role === "assistant" && message.runId ? [String(message.runId)] : [])));
    const earlier = rows
      .flatMap((row) => JSON.parse(row.messages) as Told[])
      .filter((message) => message.createdAt > through && !(message.role === "assistant" && again.has(String(message.runId))));
    return {
      notes: thread.summaryLong,
      through,
      /** Enough has built up for `writeDown`. */
      long: last.length >= WRITE_DOWN_AT,
      messages: [...earlier, ...(await told(ctx, thread, last))],
    };
  },
});

/** Writes the older messages down together, once a thread's last turn read many of them one by one. */
export const writeDown = mutation({
  args: { ...vServerMark, threadId: v.id("spectraThreads") },
  handler: async (ctx, args) => {
    await onlyServer("threadHistory:writeDown", args.server);
    const thread = await ownThread(ctx, args.threadId);
    const newest = await rowsAfter(ctx.db, args.threadId, 0).order("desc").first();
    const after = Math.max(newest?.through ?? 0, thread.summaryThrough ?? 0);
    const page = await ctx.db
      .query("spectraMessages")
      .withIndex("by_thread_created", (q) => q.eq("threadId", args.threadId).gt("createdAt", after))
      .take(READ_AT_ONCE);
    if (page.length < WRITE_DOWN_AT) return { written: 0 };
    // Cut where a new request begins, so a request and its reply are never apart.
    const begins = (message: Message, before: Message) => message.role === "user" && (!message.runId || message.runId !== before.runId) && message.createdAt > before.createdAt;
    let end = page.length - STAY;
    while (end > 0 && !begins(page[end]!, page[end - 1]!)) end -= 1;
    if (end <= 0) return { written: 0 };
    let row: Told[] = [];
    let size = 0;
    const put = async () => {
      if (!row.length) return;
      await ctx.db.insert("spectraThreadHistory", {
        threadId: args.threadId,
        ...(thread.schoolId ? { schoolId: thread.schoolId } : {}),
        through: row.at(-1)!.createdAt,
        messages: JSON.stringify(row),
      });
      row = [];
      size = 0;
    };
    for (const message of await told(ctx, thread, page.slice(0, end))) {
      // Only the last reply's course guides are carried on, and that one is never here.
      delete message.carriedReads;
      const letters = JSON.stringify(message).length;
      if (row.length && size + letters > ROW_CHARS && message.createdAt > row.at(-1)!.createdAt) await put();
      row.push(message);
      size += letters;
    }
    await put();
    return { written: end };
  },
});

/** A run folds the thread's oldest messages into its notes. Notes only move forward. */
export const fold = mutation({
  args: {
    ...vServerMark,
    threadId: v.id("spectraThreads"),
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    notes: v.string(),
    through: v.number(),
  },
  handler: async (ctx, args) => {
    await onlyServer("threadHistory:fold", args.server);
    const thread = await ownThread(ctx, args.threadId);
    const run = await ctx.db.get(args.runId);
    if (!run || run.threadId !== args.threadId || run.executionId !== args.executionId) throw new Error("These notes belong to an older run attempt.");
    const notes = args.notes.trim().slice(0, NOTES_CHARS);
    if (!notes || args.through <= (thread.summaryThrough ?? 0)) return { recorded: false };
    // Not a change the user made: the thread keeps its place in their lists.
    await ctx.db.patch(args.threadId, { summaryLong: notes, summaryThrough: args.through });
    const folded = await ctx.db.query("spectraThreadHistory").withIndex("by_thread", (q) => q.eq("threadId", args.threadId).lte("through", args.through)).collect();
    for (const row of folded) await ctx.db.delete(row._id);
    return { recorded: true };
  },
});
