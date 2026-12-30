/*
 * How Spectra and Spectra for desktop talk about one conversation with Codex or
 * Claude (docs/workspace/12-code.md). The program and its conversation live on
 * the person's computer. A server run, or a page there, attaches to it, reads
 * what happened after the last event it knows, and says what to do next.
 * The same words for both programs, wherever a thread was started.
 *
 * One connection is for one thread. Its first message is `AgentSessionHello`, the
 * answer `AgentSessionReady`; an older desktop app refuses it, and the server
 * then works through the older relay. After that, commands go one way and
 * replies come the other. Closing the connection only stops listening.
 *
 * Only add: an older desktop app must go on understanding this. Anything a side
 * doesn't know is left out, never refused.
 */

import type { CodePermissions } from "./permissions";

export const AGENT_SESSION_VERSION = 1;

export type AgentProvider = "codex" | "claude";
/**
 * How a conversation works (docs/workspace/12-code.md, "What asks"). `edits` is the default: as the person chose
 * in Settings, Permissions. `ask`, "Careful": asks before every change and command. `plan`, "Plan only": changes
 * nothing. Full access is not one of these: see `AgentProjectRules`.
 */
export type AgentMode = "ask" | "edits" | "plan";
export const USUAL_MODE: AgentMode = "edits";
/**
 * What the person decided for one project on one computer, and only that computer keeps: `POST /v1/code` with
 * `{ do: "rules", projectId }`, `{ do: "forget-rule", projectId, key }` or `{ do: "never-ask", projectId, on }`,
 * each answered with this. Turning `never-ask` on opens a window of the desktop app; a no leaves it off.
 */
export type AgentProjectRules = { neverAsk: boolean; /** They agreed to Full access for this whole computer. Apps from before don't say. */ fullAccess?: boolean; kept: { key: string; /** What isn't asked about any more. */ label: string; at: number }[] };
export type AgentSessionStatus = "idle" | "working" | "waiting";

/** What a desktop app answers when asked what it can do. Without an answer it is an older one. */
export type AgentSessionAbility = { version: number; providers: AgentProvider[]; projects: boolean };

export type AgentSessionHello = { session: { version: number; threadId: string } };
export type AgentSessionReady = {
  re: "ready";
  ability: AgentSessionAbility;
  computerId: string;
  /** What the person calls it. */
  computer?: string;
  /** What is open for this thread now. Null when nothing is; a kept conversation is then opened with `start`. */
  live: { openId: string; provider: AgentProvider; sessionId: string; seq: number; status: AgentSessionStatus; settings: AgentSettings; project: AgentProjectPlace | null } | null;
  /** The projects on this computer, by name. Their folders are never told. */
  projects: { projectId: string; name: string }[];
};

/** Kept with a thread, so the next message goes on where it was. */
export type AgentSessionRecord = {
  provider: AgentProvider;
  /** The program's own id for the conversation. */
  sessionId: string;
  computerId: string;
  /** The last message of the thread this conversation has seen. */
  throughMessageId: string;
};

/** Where the program's own tools work. The computer knows the folder; nobody else is told it. */
export type AgentProjectPlace = { projectId: string; /** A separate copy, by its id there. */ copyId?: string };

/** A project that is there, or a new empty one, made at `<home>/Spectra/Code/<name>` with git started. */
export type AgentProjectChoice = AgentProjectPlace | { new: string };

/** One of Spectra's tools, offered through the address on this computer. */
export type AgentToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> };

export type AgentSettings = {
  /** Null takes the program's own choice. */
  model: string | null;
  effort: string | null;
  mode: AgentMode;
  /** The rows of shared/permissions.ts a coding agent meets. They may always narrow; what is wider than Balanced counts once the person agreed in the desktop app's own window. */
  permissions?: CodePermissions;
};

export type AgentSessionStart = {
  version: number;
  threadId: string;
  provider: AgentProvider;
  settings: AgentSettings;
  /** Spectra's own instructions, whole. Nothing that changes from message to message. */
  instructions: string;
  tools: AgentToolSpec[];
  /** Null: no tools for files and commands. */
  project: AgentProjectPlace | null;
  /** Go on with this one. Where it can't be, `started.resumed` is false and the server says the transcript. */
  resume: { sessionId: string } | null;
  /** The program sums the conversation up once it is this many tokens long, or sooner where its model has less room. An older desktop app leaves it to the program. */
  compactAt?: number;
};

/** A picture; for Claude also a PDF (`application/pdf`). */
export type AgentPicture = { mediaType: string; base64: string };
/** `allow-always`: not asked again in this project, for what `ask.again` said. Only when it said something. */
export type AgentAnswer = { decision: "allow" | "allow-thread" | "allow-always" | "deny"; answers?: Record<string, string>; /** No answer came from the person: it doesn't go ahead, and it isn't their no. An older Spectra for desktop reads a no. */ unanswered?: true };

/**
 * What attached to a session may say. `id` makes one sent twice count once. `by` is what the computer knows the
 * person's words by: a page there, or on a device that was let in, told it so before they were sent (`go-ahead`).
 * In a project `start`, `say`, `set`, `open-project` and an `answer` that isn't a no are refused as `not-let-in`
 * without one. An older desktop app doesn't look at it.
 */
export type AgentSessionCommand = { by?: string } & (
  /** Opens the conversation, or finds it open, and attaches to what comes. The answer is `started`. */
  | { do: "start"; id: string; session: AgentSessionStart }
  /** Everything after this event, then what comes. 0 is from the beginning of what is still held. Refused as `gone` when `openId` isn't open any more. */
  | { do: "attach"; id: string; openId: string; after: number }
  /** Joins the turn that is going on, or begins one. `context`: the time, the open page and the like. */
  | { do: "say"; id: string; messageId: string; text: string; context?: string; pictures?: AgentPicture[] }
  | { do: "tool-result"; id: string; callId: string; text: string; pictures?: AgentPicture[]; failed?: boolean }
  | { do: "answer"; id: string; askId: string; answer: AgentAnswer }
  | { do: "set"; id: string; settings: AgentSettings }
  /**
   * The program's own tools, in this project, from now on. The conversation stays. In the middle of a turn it
   * happens once the tool call that asked for it has its result, and the turn goes on. The answer is `project`.
   */
  | { do: "open-project"; id: string; project: AgentProjectChoice }
  /** The next message takes the place of this one: it and what came after are forgotten. Refused as `gone` when that point isn't known. */
  | { do: "go-back"; id: string; beforeMessageId: string }
  /** Ends the turn and keeps the conversation. */
  | { do: "stop"; id: string }
  /** The thread was deleted: its saved conversation and its copy go too. */
  | { do: "forget"; id: string }
);

export type AgentStepKind = "command" | "edit" | "read" | "search" | "web" | "agent" | "other";
export type AgentStepState = "running" | "waiting" | "done" | "failed" | "denied";
export type AgentFileChange = { path: string; kind: "added" | "changed" | "removed"; added: number | null; removed: number | null };
export type AgentQuestion = { question: string; choices: { label: string; about?: string }[]; several: boolean };
export type AgentUsage = { model: string; input: number; cached: number; cacheWritten: number; output: number; thinking: number; /** How long the conversation was at the last question to the model. */ context?: number; /** How long it can be. */ window?: number };

export type AgentSessionNews =
  /**
   * First in every opening. `openId` is this opening: events are numbered within it. Said again when the model,
   * the key or the conversation's id turns out to be another (going back can give it a new id).
   */
  | { is: "started"; openId: string; sessionId: string; resumed: boolean; model: string | null; /** Billed to a key, not the plan. */ apiKey: boolean; /** It was summed up since the last message, with nobody there. */ compacted?: boolean }
  /** A turn began with this message. */
  | { is: "turn"; messageId: string }
  /** `partId` is one paragraph run or one stretch of thinking; words arrive in pieces. */
  | { is: "words"; partId: string; text: string }
  | { is: "thinking"; partId: string; text: string }
  /** One of Spectra's own tools is being called and its arguments are still being written: `text` is the next piece of them. Only from programs that tell. */
  | { is: "tool-draft"; callId: string; name: string; text: string }
  /** One of Spectra's own tools: the answer is a `tool-result`. It waits when nobody is attached. */
  | { is: "tool-call"; callId: string; name: string; input: Record<string, unknown> }
  /** One of the program's own steps on this computer. `title`: the command, the path, the words searched for. */
  | { is: "step"; stepId: string; kind: AgentStepKind; title: string }
  | { is: "step-output"; stepId: string; text: string }
  /** `tail`: the end of what it printed, at most `STEP_TAIL_CHARS`. The rest stays on the computer. */
  | { is: "step-done"; stepId: string; state: AgentStepState; tail?: string; files?: AgentFileChange[] }
  | { is: "ask"; askId: string; stepId?: string; what: "command" | "edit" | "plan" | "question" | "other"; title: string; reason?: string; /** What a command is for, in words, as the program put it. */ about?: string; /** "Allow in this thread" can be offered. */ keep: boolean; /** "Don't ask again" can be offered, for this; `reason` is then why it asks at all. */ again?: string; questions?: AgentQuestion[] }
  | { is: "answered"; askId: string; decision: AgentAnswer["decision"] }
  | { is: "project"; project: AgentProjectPlace; name: string }
  | { is: "settings"; settings: AgentSettings }
  | { is: "usage"; usage: AgentUsage }
  | { is: "status"; status: AgentSessionStatus }
  /** What is used of the person's plan, as the program itself said it (`saidWindows`, shared/plan-windows.ts). An older app never sends it. */
  | { is: "windows"; provider: "codex" | "claude"; limits: unknown }
  /** It can't begin yet, and why, in a plain sentence: the program is just being updated. It begins by itself. An older app never sends it. */
  | { is: "waits"; said: string }
  /** The program summed up the conversation so far to make room. */
  | { is: "compacted" }
  | { is: "turn-done"; /** The last `say` it has taken in. */ messageId: string; end: "finished" | "stopped" | "failed"; error?: AgentSessionError }
  /** The program was closed. The conversation is kept, and the next message opens it again. */
  | { is: "ended"; reason: "quiet" | "stopped" | "failed"; error?: AgentSessionError };

export type AgentSessionError = {
  kind: "signed-out" | "not-installed" | "limit" | "model" | "too-long" | "gone" | "not-let-in" | "other";
  /** For the person, in plain words. */
  message: string;
  /** When a limit ends, in ms. */
  until?: number;
  /** A limit of this family alone. */
  family?: string;
  /** A limit of the whole plan: none of its models answer until then. */
  whole?: true;
};

/** Numbered from 1 for each opening, with no gaps. */
export type AgentSessionEvent = { seq: number; at: number } & AgentSessionNews;

/** What comes back on the connection. `missed`: some of what was asked for is no longer held; read the thread again. */
export type AgentSessionReply =
  | AgentSessionReady
  | { re: "event"; event: AgentSessionEvent }
  | { re: "done"; id: string }
  | { re: "refused"; id: string; error: AgentSessionError }
  | { re: "missed"; from: number };

/**
 * One step whole, for a page on the same computer: `POST /v1/code` with
 * `{ do: "step", threadId, stepId }`. It is never sent to Spectra's servers.
 */
export type AgentStepWhole = { title: string; kind: AgentStepKind; output: string; files: { path: string; diff: string }[] };

export const STEP_TAIL_CHARS = 4_096;
/** A program with nothing to do is closed after this long. */
export const SESSION_QUIET_MS = 10 * 60_000;
