import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/*
 * Whose words a run may take to the person's computer (docs/workspace/12-code.md,
 * "From another device"). A page on that computer, or on a device let in there,
 * tells the computer that it is about to say something, under an id nobody else
 * can use. The run carries that id, and the computer refuses to work in a
 * project without one. What is kept here only says it early, before a message
 * is written down; the computer decides.
 */

export const vGoAhead = {
  /** The id the computer knows the person's words under. */
  goAhead: v.optional(v.string()),
  /** The computer that said so when it was asked just now, or "chat": Spectra goes on with what was said there before. */
  letIn: v.optional(v.string()),
};
type Given = { goAhead?: string; letIn?: string };

/** The project on a computer that this conversation's runs work in. */
export async function projectOf(ctx: QueryCtx | MutationCtx, thread: Doc<"spectraThreads">): Promise<{ computerId?: string; computer?: string } | null> {
  if (thread.passport || thread.scheduleRunId) return null;
  if (thread.agentProject) return thread.agentProject;
  const unit = thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
  return unit?.code?.place ?? null;
}

export async function mustBeLetIn(ctx: QueryCtx | MutationCtx, thread: Doc<"spectraThreads"> | null, { goAhead, letIn }: Given) {
  const project = thread && (await projectOf(ctx, thread));
  if (!project) return;
  if (!goAhead || !letIn || (letIn !== "chat" && project.computerId && project.computerId !== letIn))
    throw new Error("NOT_LET_IN: This device isn't let in on the computer this project is on yet, so it can only look.");
}

/** A run keeps its go-ahead only while everything said into it came with one. */
export const stillGoes = (run: { goAhead?: string }, given: string | undefined) => (run.goAhead && given ? given : undefined);
