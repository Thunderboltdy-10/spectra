import { defineTable } from "convex/server";
import { v, type Infer } from "convex/values";

/*
 * What a thread knows of its conversation with Codex or Claude on the person's
 * computer (shared/agent-session.ts, docs/workspace/12-code.md). The words stay
 * in the thread itself; this only says where the program's own copy is.
 */

export const vAgentProvider = v.union(v.literal("codex"), v.literal("claude"));
export const vAgentMode = v.union(v.literal("ask"), v.literal("edits"), v.literal("plan"));

export const vAgentSession = v.object({
  provider: vAgentProvider,
  /** The program's own id for the conversation. */
  sessionId: v.string(),
  computerId: v.string(),
  /** The last message it has taken in, by the run it began. */
  throughMessageId: v.string(),
  /** The person took the thread back to before this message; the next one goes back there first. "gone" when it can't. */
  backTo: v.optional(v.string()),
  /** Which lines of the environment it has been told, in short, so a message only brings what is new. */
  told: v.optional(v.array(v.string())),
  /** Billed to a key, not the plan. */
  apiKey: v.optional(v.boolean()),
  /** Its instructions hold the guide for working in a project, as they did when it began. */
  coding: v.optional(v.boolean()),
  /** How long it had become, in tokens, when it last answered. */
  context: v.optional(v.number()),
  /** It is as long as it may get, or was summed up by its program: a main chat starts a fresh one from its own summary. */
  full: v.optional(v.boolean()),
  /** The model and thinking level it last answered with. */
  model: v.optional(v.string()),
  level: v.optional(v.string()),
});
export type AgentSession = Infer<typeof vAgentSession>;

/** Conversations kept for one thread: one for each AI on each computer, the last used first. */
export const SESSIONS_KEPT = 6;

/** A thread's conversations. The single one of older rows is read as the first of them. */
export function sessionsOf(thread: { agentSessions?: AgentSession[]; agentSession?: AgentSession }): AgentSession[] {
  const own = thread.agentSessions ?? [];
  const older = thread.agentSession;
  return older && !own.some((session) => session.provider === older.provider && session.computerId === older.computerId) ? [...own, older] : own;
}

/** The project whose files and commands the thread works with. The computer knows the folder; it is never told here. */
export const vAgentProject = v.object({
  projectId: v.string(),
  computerId: v.optional(v.string()),
  name: v.string(),
  /** A separate copy of its files, by its id there. */
  copyId: v.optional(v.string()),
});

/** Added to `spectraThreads`. */
export const threadAgentFields = {
  agentSessions: v.optional(v.array(vAgentSession)),
  /** Of the time when a thread kept only one. Read, no longer written. */
  agentSession: v.optional(vAgentSession),
  agentProject: v.optional(vAgentProject),
  /** How freely it works with files and commands. Asks first when unset. */
  agentMode: v.optional(vAgentMode),
};

export const agentSessionTables = {
  /** Deleted threads whose conversation is still on a computer that was off. Gone once that computer has deleted it. */
  agentForgets: defineTable({
    ownerAccountId: v.id("accounts"),
    threadId: v.string(),
    computerId: v.string(),
    at: v.number(),
  }).index("by_owner", ["ownerAccountId"]),
};
