import type { Answerer, InsteadOf, Move } from "../../../../../shared/model-switch";
import { visualDrafts, type VisualDraftPart } from "./visual-draft";
import { describeToolFailure } from "./failures";
import { askingCategory, deniedResult, heldOptions } from "./permissions";
import { NOT_CHECKED } from "../../../../../shared/permissions";
import { permissionAreaForTool } from "../../commands/ai-reach";
import type { PermissionArea } from "@/features/spectra/settings/schema/ai-permissions";
import { mergeSources, type RunSource } from "./sources";
import { pictureWasGiven } from "../../pictures/outside-pictures";
import {
  BROKE_OFF,
  ProviderUnavailableError,
  RunStalledError,
  providerToolSpec,
  toolEffect,
  ToolInputError,
  type AgentHandoff,
  type AgentRef,
  type AnsweredInputRecord,
  type AnyHarnessTool,
  type ComputerStep,
  type ArtifactTouch,
  type HarnessContentPart,
  type HarnessMessage,
  type HarnessToolCall,
  type InputAnswer,
  type ModelTurn,
  type PendingInput,
  type PermissionCategory,
  type ProviderToolSpec,
  type Steer,
  type TodoItem,
  type ToolEffect,
  type ToolOutcome,
  type ShownWidget,
  type WidgetOutput,
  stepLine,
  goOnInside,
  BLOCK_AGAIN,
} from "./types";
import { fencesOf } from "../harness-exchange";
import { thoughtNote } from "./handover";
import type { AgentLink } from "./session-runtime";
import { answersLine, partsOf, SKIP_QUESTION } from "../../../../../shared/questions";

/*
 * One model <-> tools loop.
 *
 *   repeat:
 *     stream the model's response with every tool available
 *     no tool calls -> done
 *     run the calls (independent ones in parallel, same-artifact writes in order)
 *     append every result, checkpoint, take any user message sent meanwhile
 *
 * The only terminal failure is the provider being unreachable after retries.
 * Every other problem becomes a tool result the model reads and handles.
 */

export const DEFAULT_LOOP_BUDGETS = {
  wallClockMs: 20 * 60_000,
  maxTurns: 200,
} as const;

export type LoopBudgets = { wallClockMs: number; maxTurns: number };

/*
 * A run going round in circles costs the same as one that gets somewhere. The
 * model is told when a call repeats; past these it is stopped, far above what
 * work that moves on ever reaches. A message from the user starts the count again.
 */
/** A call that failed this often, the same way each time, is not run again. */
export const SAME_FAILURE_LIMIT = 5;
/** The same call with the same result this often ends the run with an account of what is done. */
export const SAME_RESULT_LIMIT = 15;
/** So does this many turns in a row in which no call worked. */
export const FAILED_TURNS_LIMIT = 15;

/** Widgets a reply keeps; older ones stay in the transcript only. */
const MAX_WIDGETS = 8;

/** Lines kept of what was done on the person's computer. */
const MAX_DID = 60;

/** Answers a reply keeps; a run asks a handful at most. */
const MAX_ANSWERS = 12;
/** Past this, what the user said is an answer given later. */
const LATE_ANSWER_MS = 6 * 60 * 60 * 1000;

const SAID_NO = "Not done: the user already said no to exactly this. Do not ask again or try another way. Go on with the rest, and tell them in one sentence what you did not do.";

/** The answer in the words shown afterwards. */
export function answeredLabel(pending: PendingInput | null | undefined, answer: InputAnswer) {
  if (answer.kind === "approval") return pending?.options?.find((option) => option.key === (answer.allowed ? "allow" : "deny"))?.label ?? (answer.allowed ? (answer.alwaysAllow ? "Allowed in this thread" : "Allowed") : "Not allowed");
  if (answer.text === SKIP_QUESTION) return "Skipped";
  if (answer.parts?.length && pending) return answersLine(partsOf(pending), answer.parts);
  const chosen = answer.choiceLabel || pending?.options?.find((option) => option.key === answer.choiceKey)?.label;
  const note = answer.text?.trim();
  if (chosen && note) return `${chosen}. ${note}`;
  return note || chosen || "Answered";
}

/** Keeps an answer tied to its question and the request behind it, however late it comes. */
function answerContext(pending: PendingInput, now: number) {
  const waited = pending.askedAt ? now - pending.askedAt : 0;
  const days = Math.round(waited / 86_400_000);
  const late =
    waited > LATE_ANSWER_MS
      ? ` It came ${days >= 1 ? `${days} day${days === 1 ? "" : "s"}` : `${Math.round(waited / 3_600_000)} hours`} after you asked, so anything above about dates, "today" or what exists may have changed: go by the current date and read again what matters.`
      : "";
  return `\n(This answers your question "${pending.question.slice(0, 600)}". Carry on with the request it came from, using everything above; it is not a new request.${late})`;
}

/** `choice` is what the person had chosen then: another one since takes its place. */
export type AnsweredBy = { by: Answerer; instead?: InsteadOf; choice?: string; moves: Move[] };

export type RepeatRecord = { resultHash: string; count: number; failed?: boolean };

/** Everything needed to resume a run after a pause, a reload or a restart. */
export type LoopState = {
  /** The transcript after the system prompt. */
  messages: HarnessMessage[];
  /** Where the environment goes among the messages: before the request that began the run. Unset is the start. */
  environmentAt?: number;
  turns: number;
  elapsedMs: number;
  /** The reply the user has seen so far, across turns. */
  text: string;
  artifacts: ArtifactTouch[];
  /** What the run read that its reply may cite. */
  sources?: RunSource[];
  todos?: TodoItem[];
  /** The last widgets shown, newest last; the saved reply shows them again. */
  widgets?: ShownWidget[];
  /** The agent the run began with; unset is Spectra. A resumed run keeps it, so its prompt stays the same. */
  agentStart?: AgentRef;
  /** Each time the conversation changed hands in this run, in order. */
  handoffs?: AgentHandoff[];
  /** Calls still waiting for the user; the first is the open question. */
  pendingCalls: HarnessToolCall[];
  /** Messages that came as the run stopped in the middle of a turn. They are read once its last call has its result. */
  unheard?: Steer[];
  pending?: PendingInput;
  /** What the user was asked and answered so far, so the saved reply keeps it. */
  answers?: AnsweredInputRecord[];
  /** Files a tool opened, waiting for the turn's results to be in. */
  opened?: HarnessContentPart[];
  repeats: Record<string, RepeatRecord>;
  /** Calls the person said no to. The same one again is refused, not asked. */
  saidNo?: string[];
  /** Turns in a row in which every call failed. */
  failedTurns?: number;
  budgetNoticeGiven?: boolean;
  /** Where the budget counts from, once a message from the user has renewed it. */
  budgetFrom?: { turns: number; elapsedMs: number };
  /** Codex or Claude is in the middle of its work: the next call only goes on listening. "apart": what it writes next is a new paragraph. */
  goesOn?: "on" | "apart";
  /** What it did on the person's computer, a line for each, the latest kept. */
  did?: string[];
  /** Who answers, whose place it took, and where that changed in this run (who-answers.ts). */
  answered?: AnsweredBy;
  /** Where to go on listening to the conversation on the person's computer (session-runtime.ts). */
  agentLink?: AgentLink;
};

export function emptyLoopState(messages: HarnessMessage[]): LoopState {
  return {
    messages,
    turns: 0,
    elapsedMs: 0,
    text: "",
    artifacts: [],
    pendingCalls: [],
    repeats: {},
  };
}

/**
 * What one model call is sent. A provider charges a tenth for the start of a
 * request it has just seen, so what stays the same comes first: the shared
 * instructions, then the conversation so far, then the environment (new each
 * run) right before the request it belongs to, then this run's own work.
 */
export function messagesForModel(system: HarnessMessage, environment: string | undefined, state: Pick<LoopState, "messages" | "environmentAt">): HarnessMessage[] {
  if (!environment) return [system, ...state.messages];
  const at = Math.max(0, Math.min(state.environmentAt ?? 0, state.messages.length));
  return [system, ...state.messages.slice(0, at), { role: "system", content: environment }, ...state.messages.slice(at)];
}

export type ModelCaller = (input: {
  messages: HarnessMessage[];
  tools: ProviderToolSpec[];
  toolChoice: "auto" | "none";
  signal: AbortSignal;
  onText: (delta: string) => void;
  /** A failed attempt streamed text; the retry starts the turn again. */
  onRetry: () => void;
  /** A tool call is being written: its id, name and the arguments so far. */
  onToolDraft?: (draft: { id: string; name: string; arguments: string }) => void;
  /** The model's reasoning (or its summary, where a provider gives only that). */
  onReasoning?: (delta: string) => void;
  /** The provider is working with nothing to show yet (a CLI thinking, retrying on its own): not a stall. */
  onAlive?: () => void;
  /** One of Codex's or Claude's own steps on the person's computer began or ended. */
  onStep?: (step: ComputerStep) => void;
  /** The person sent a message meanwhile: a caller in a long stretch of its own work stops to let it in. */
  steerWaiting?: () => boolean;
  /** The worker is to hand the run on: the same, for that. */
  shouldYield?: () => boolean;
}) => Promise<ModelTurn>;

export type PermissionDecision = "allow" | "ask" | "deny";

/** What there is to decide a call by. `args` are missing while the model still writes them. */
export type CallToDecide = { tool: string; effect: ToolEffect; category?: PermissionCategory; area?: PermissionArea; args?: Record<string, unknown> };

export type ToolStepInfo = {
  call: HarnessToolCall;
  tool?: AnyHarnessTool;
  args?: Record<string, unknown>;
  label: string;
  effect: ToolEffect;
  /** It is shown but will not run (declined, stopped, not allowed): nothing on the page is pressed for it. */
  refused?: true;
};

export type LoopHooks = {
  onTurnStart?: (turn: number) => void;
  onText?: (delta: string) => void;
  /** Replace the visible reply (a failed provider attempt is withdrawn). */
  onTextReset?: (text: string) => void;
  onModelTurn?: (turn: ModelTurn) => void;
  onToolStart?: (step: ToolStepInfo) => void;
  /** The running step learned a better name for itself. */
  onToolLabel?: (step: ToolStepInfo) => void;
  /**
   * The model is still writing a call's arguments (a whole deck, a long
   * document): the step is named early so the turn never looks frozen.
   */
  onToolDraft?: (draft: { id: string; name: string; tool: AnyHarnessTool; args: Record<string, unknown>; label: string }) => void;
  /** A visual or program being written: its new text, or that it is withdrawn. */
  onVisualDraft?: (draft: VisualDraftPart | { id: string; withdrawn: true } | { id: string; kind: "work"; workId: string }) => void;
  /** Reasoning while the model thinks, for the trace. */
  onReasoning?: (delta: string) => void;
  onToolEnd?: (
    step: ToolStepInfo & { outcome: ToolOutcome; durationMs: number },
  ) => void;
  onComputerStep?: (step: ComputerStep) => void;
  onTodos?: (todos: TodoItem[]) => void;
  onWidget?: (widget: WidgetOutput & { id: string }, step: ToolStepInfo) => void;
  onHandoff?: (handoff: AgentHandoff) => void;
  onUiEvents?: (
    events: NonNullable<ToolOutcome["uiEvents"]>,
    step: ToolStepInfo,
  ) => void;
  onCompacted?: (summary: string) => void;
  onPause?: (pending: PendingInput) => void;
  /**
   * Durable checkpoint at a tool boundary. Returns user messages sent while
   * the run worked; they join the next turn. Never throws into the loop.
   */
  checkpoint?: (
    state: LoopState,
    info?: { ending: boolean },
  ) => Promise<{ steers?: Steer[] } | void> | { steers?: Steer[] } | void;
};

export type Compactor = (input: {
  system: HarnessMessage;
  messages: HarnessMessage[];
  signal: AbortSignal;
}) => Promise<{ messages: HarnessMessage[]; summary: string } | null>;

export type LoopDeps = {
  /** The instructions every run shares, word for word. */
  systemPrompt: string;
  /** This run's own part of what the model is told: the time, the page, the person. */
  environment?: () => string;
  /**
   * What changed in the environment, asked between the model's turns: a note
   * that joins the conversation. Null when nothing did.
   */
  environmentChange?: () => Promise<string | null>;
  tools: readonly AnyHarnessTool[];
  callModel: ModelCaller;
  /** The one place a call is allowed, asked about or refused (permissions.ts); the person's choices are bound in. */
  decide: (call: CallToDecide) => PermissionDecision;
  runId: string;
  signal: AbortSignal;
  budgets?: LoopBudgets;
  hooks?: LoopHooks;
  compact?: Compactor;
  now?: () => number;
  /**
   * The host must hand the run to a fresh worker (a serverless time limit).
   * Checked at tool boundaries only, so the run resumes from a checkpoint.
   */
  shouldYield?: () => boolean;
  /** The person wants another model from this moment: the reply breaks off where it is, and the next worker goes on with that one. */
  changeNow?: AbortSignal;
  /** A message from the person waits to join the run. */
  steerWaiting?: () => boolean;
  /** Nobody can answer (a schedule's run): what would ask them is not done, and the run goes on without it. */
  nobodyThere?: boolean;
  /** What the person allows couldn't be read: what is refused was not refused by them. */
  permissionsUnread?: boolean;
  /** The conversation is held by another assistant (ChatGPT, Claude): what it was told isn't known here. */
  heldElsewhere?: boolean;
  /** How long one tool call may take before it becomes a tool error. */
  toolLimitMs?: number;
  /** How long the model may send nothing before the run stops as stalled. */
  stallLimitMs?: number;
};

/**
 * The loop checks its budgets between turns only, so a tool that never
 * returns would hold the run forever. Five minutes is well past the slowest
 * healthy call (a long code run or a large sync).
 */
export const TOOL_LIMIT_MS = 5 * 60_000;

/**
 * A model stream that sends nothing (no text, reasoning, tool call or retry)
 * for this long has stalled: the run stops and offers Retry (07). Tool calls
 * have their own limit above.
 */
export const STALL_LIMIT_MS = 90_000;

export type LoopOutcome =
  | { status: "completed"; state: LoopState }
  | { status: "paused"; state: LoopState; pending: PendingInput }
  | { status: "stopped"; state: LoopState }
  | { status: "yielded"; state: LoopState }
  | { status: "failed"; state: LoopState; error: ProviderUnavailableError };

const STOPPED_RESULT =
  "Stopped by the user before this finished. Nothing more was done for this step.";

/** Letters of its thinking a run keeps at hand. */
const THOUGHT_KEPT = 4_000;
/** Words that end here can stand as they are; what follows is a new paragraph. */
const SENTENCE_END = /[.!?:;…。！？]["'”’)*_`\]]*\s*$|\n\s*$/;
/** The last word with what sticks to it. A long run without spaces is a language that has none, and stays. */
const HALF_WORD = /(?<!\S)\S{1,40}$/;

function isAbort(error: unknown, signal: AbortSignal) {
  return (
    signal.aborted ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

export const ALREADY_READ_RESULT =
  "You already made this exact call in this conversation, and its full result is above, unchanged. Use that result instead of calling again. If it is no longer in your context, make the same call once more and it will run.";

/** Shorter answers cost less than the words that would point at them. */
const POINT_BACK_FROM = 600;
export const UNCHANGED_RESULT =
  "Read again just now: it is exactly as in the result you already have above in this conversation. Use that. If it is no longer in your context, make the same call once more and it comes in full.";

function canonicalArguments(raw: string) {
  try {
    return JSON.stringify(sortKeys(JSON.parse(raw)));
  } catch {
    return raw.trim();
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  return value;
}

function hashText(value: string) {
  // FNV-1a: stable, cheap, enough to tell "the same result again".
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function mergeArtifactTouches(
  current: ArtifactTouch[],
  incoming: ArtifactTouch[] | undefined,
) {
  if (!incoming?.length) return current;
  const rank = { created: 3, edited: 2, referenced: 1 } as const;
  const byId = new Map(current.map((touch) => [touch.id, touch]));
  for (const touch of incoming) {
    const existing = byId.get(touch.id);
    if (!existing) {
      byId.set(touch.id, touch);
      continue;
    }
    byId.set(touch.id, {
      ...existing,
      title: touch.title || existing.title,
      action:
        rank[touch.action] > rank[existing.action] ? touch.action : existing.action,
      // A card for something made in this run says what it is, not its latest tweak.
      change:
        existing.action === "created" && touch.action !== "created"
          ? (existing.change ?? touch.change)
          : (touch.change ?? existing.change),
    });
  }
  return [...byId.values()];
}

type Prepared = {
  call: HarnessToolCall;
  tool?: AnyHarnessTool;
  args?: Record<string, unknown>;
  effect: ToolEffect;
  label: string;
  category?: PermissionCategory;
  area?: PermissionArea;
  error?: string;
  targets: string[];
  exclusive?: boolean;
};

function prepare(call: HarnessToolCall, tools: Map<string, AnyHarnessTool>): Prepared {
  const tool = tools.get(call.name);
  if (!tool)
    return {
      call,
      effect: "read",
      label: "Checking a step",
      targets: [],
      error: `There is no tool called "${call.name}". Available tools: ${[...tools.keys()].join(", ")}.`,
    };
  let raw: Record<string, unknown>;
  try {
    const parsed = call.arguments.trim() ? JSON.parse(call.arguments) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("not an object");
    raw = parsed as Record<string, unknown>;
  } catch {
    return {
      call,
      tool,
      effect: "read",
      label: fallbackLabel(tool.name),
      targets: [],
      error: `The arguments for ${tool.name} were not one valid JSON object. Send them again as a single JSON object.`,
    };
  }
  let args = raw;
  try {
    args = tool.parse ? tool.parse(raw) : raw;
  } catch (error) {
    return {
      call,
      tool,
      effect: "read",
      label: safeLabel(tool, raw),
      targets: [],
      error:
        error instanceof ToolInputError || error instanceof Error
          ? `${tool.name}: ${error.message}`
          : `${tool.name}: the arguments are invalid.`,
    };
  }
  let effect: ToolEffect = "write";
  try {
    effect = toolEffect(tool, args);
  } catch {
    effect = "write";
  }
  let targets: string[] = [];
  try {
    targets = tool.targets?.(args) ?? [];
  } catch {
    targets = [];
  }
  let category: PermissionCategory | undefined;
  try {
    category = tool.category?.(args);
  } catch {
    category = undefined;
  }
  const area = permissionAreaForTool(tool.name, args);
  category = askingCategory(effect, category, area);
  const exclusive = typeof tool.exclusive === "function" ? tool.exclusive(args) : tool.exclusive;
  return { call, tool, args, effect, category, area, label: safeLabel(tool, args), targets, exclusive };
}

function fallbackLabel(name: string) {
  return name.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

function safeQuestion(prepared: Prepared) {
  try {
    const question = prepared.tool?.question?.(prepared.args ?? {})?.trim();
    if (question) return question;
  } catch {
    // Fall through to the label.
  }
  return `Allow Spectra to continue: ${prepared.label.replace(/^\w/, (letter) => letter.toLowerCase())}?`;
}

/** The short string fields a call's arguments already hold, while they still stream. */
function partialArguments(text: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const match of text.slice(0, 4_000).matchAll(/"(\w{1,40})"\s*:\s*"((?:[^"\\]|\\.){0,200})"/g)) {
    if (match[1]! in fields) continue;
    try {
      fields[match[1]!] = JSON.parse(`"${match[2]}"`);
    } catch {
      // A half-written escape waits for the next chunk.
    }
  }
  return fields;
}

function safeLabel(tool: AnyHarnessTool, args: Record<string, unknown>) {
  try {
    const label = tool.label(args).trim();
    return label || fallbackLabel(tool.name);
  } catch {
    return fallbackLabel(tool.name);
  }
}

export async function runHarnessLoop(
  initial: LoopState,
  deps: LoopDeps,
  resumeAnswer?: InputAnswer,
): Promise<LoopOutcome> {
  const now = deps.now ?? Date.now;
  const budgets = deps.budgets ?? DEFAULT_LOOP_BUDGETS;
  const hooks = deps.hooks ?? {};
  const tools = new Map(deps.tools.map((tool) => [tool.name, tool]));
  const providerTools = deps.tools.filter((tool) => !tool.hidden).map(providerToolSpec);
  const system: HarnessMessage = { role: "system", content: deps.systemPrompt };
  let environment = deps.environment?.();
  const segmentStartedAt = now();
  const state: LoopState = {
    ...initial,
    messages: [...initial.messages],
    artifacts: [...initial.artifacts],
    pendingCalls: [...initial.pendingCalls],
    repeats: { ...initial.repeats },
  };
  const baseElapsed = state.elapsedMs;
  const elapsed = () => baseElapsed + (now() - segmentStartedAt);

  const checkpoint = async (ending = false) => {
    state.elapsedMs = elapsed();
    try {
      const result = await hooks.checkpoint?.(state, { ending });
      return result && Array.isArray(result.steers) ? result.steers : [];
    } catch {
      return [];
    }
  };

  const showOpened = () => {
    if (!state.opened?.length) return;
    state.messages.push({ role: "user", content: [{ type: "text", text: "[Spectra] The files you opened:" }, ...state.opened] });
    state.opened = undefined;
  };

  /** The user has spoken: what failed before may work now. */
  const startCountsAgain = () => {
    state.repeats = {};
    state.failedTurns = 0;
  };

  const appendSteers = (steers: Steer[]) => {
    showOpened();
    if (steers.length) startCountsAgain();
    for (const steer of steers) {
      const text = steer.text.trim();
      if (steer.parts?.length)
        state.messages.push({ role: "user", content: [{ type: "text", text: text || "Files I attached:" }, ...steer.parts] });
      else if (text) state.messages.push({ role: "user", content: text });
    }
  };

  /** What was thought last in this run, for one that takes over in the middle of it. */
  let thinking = "";
  /** What was written of a turn that ended before its end stays said, and whoever goes on knows where. */
  const breakOff = (said: string) => {
    let written = said;
    // What the person stopped stays as they saw it.
    const goesOnHere = Boolean(written.trim()) && !deps.signal.aborted;
    // A half drawing or half a program can't be finished by another hand: it is begun again.
    const block = goesOnHere ? fencesOf(state.text).at(-1) : undefined;
    const inside = goesOnHere && !block?.open && !SENTENCE_END.test(state.text);
    // Of a word that may be half there nobody can tell: it is written again whole.
    const half = inside ? (HALF_WORD.exec(written)?.[0].length ?? 0) : 0;
    if (block?.open) state.text = state.text.slice(0, block.from);
    if (half) {
      written = written.slice(0, -half);
      state.text = state.text.slice(0, -half);
    }
    if (block?.open || half) hooks.onTextReset?.(state.text);
    if (written.trim()) state.messages.push({ role: "assistant", content: written });
    const thought = thinking.trim();
    state.messages.push({ role: "user", content: [BROKE_OFF, block?.open ? BLOCK_AGAIN : inside && state.text ? goOnInside(state.text) : "", state.did?.length ? `Done on the person's computer so far:\n${state.did.join("\n")}` : "", thought && thoughtNote(thought)].filter(Boolean).join("\n\n") });
    // Nothing new was written: it still stands where it stood.
    if (written.trim() || !state.goesOn) state.goesOn = inside && state.text ? "on" : state.text ? "apart" : undefined;
  };

  /** Stable reads already answered by pointing back, so a second repeat runs for real. */
  const pointedBack = new Set<string>();

  /** Whether an identical stable read still has its full, successful result in the transcript. */
  const answeredAbove = (prepared: Prepared) => {
    if (!prepared.tool?.stable || prepared.error) return false;
    const signature = `${prepared.call.name}:${canonicalArguments(prepared.call.arguments)}`;
    if (pointedBack.has(signature)) return false;
    const earlier = new Set<string>();
    for (const message of state.messages) {
      if (message.role === "assistant")
        for (const call of message.tool_calls ?? [])
          if (call.id !== prepared.call.id && call.function.name === prepared.call.name && canonicalArguments(call.function.arguments) === canonicalArguments(prepared.call.arguments))
            earlier.add(call.id);
      if (message.role === "tool" && earlier.has(message.tool_call_id) && typeof message.content === "string" &&
          message.content !== ALREADY_READ_RESULT && !message.content.startsWith(`${prepared.call.name} failed`) && !message.content.startsWith(`${prepared.call.name} did not finish`) &&
          message.content !== STOPPED_RESULT) {
        pointedBack.add(signature);
        return true;
      }
    }
    return false;
  };

  /** A read that ran and found exactly what the conversation already holds: said in a line, not sent in full a second time. */
  const sameAsAbove = (prepared: Prepared, outcome: ToolOutcome): ToolOutcome => {
    if (!outcome.ok || prepared.effect !== "read" || outcome.parts?.length || outcome.content.length < POINT_BACK_FROM) return outcome;
    const signature = `same:${prepared.call.name}:${hashText(outcome.content)}`;
    if (pointedBack.has(signature)) return outcome;
    if (!state.messages.some((message) => message.role === "tool" && typeof message.content === "string" && message.content.endsWith(outcome.content))) return outcome;
    pointedBack.add(signature);
    return { ...outcome, content: UNCHANGED_RESULT };
  };

  const repeatKey = (prepared: Prepared) => hashText(`${prepared.call.name}:${canonicalArguments(prepared.call.arguments)}`);

  /** The answer to a call that has only ever failed the same way, without running it once more. */
  const failsEveryTime = (prepared: Prepared): ToolOutcome | null => {
    const record = state.repeats[repeatKey(prepared)];
    if (!record?.failed || record.count < SAME_FAILURE_LIMIT) return null;
    record.count += 1;
    return {
      ok: false,
      content: `Not run: this exact call has failed ${SAME_FAILURE_LIMIT} times with the same error, so it will fail again. Change the arguments, take another way, or tell the user plainly what could not be done.`,
    };
  };

  const noteRepeat = (prepared: Prepared, outcome: ToolOutcome): ToolOutcome => {
    const key = repeatKey(prepared);
    const resultHash = hashText(outcome.content);
    const previous = state.repeats[key];
    const count = previous && previous.resultHash === resultHash ? previous.count + 1 : 1;
    state.repeats[key] = { resultHash, count, ...(outcome.ok ? {} : { failed: true }) };
    const keys = Object.keys(state.repeats);
    if (keys.length > 64) delete state.repeats[keys[0]!];
    if (count < 3) return outcome;
    return {
      ...outcome,
      content: `${outcome.content}\n\nNote: this is call ${count} with exactly the same arguments and exactly the same result. Repeating it will not change anything.`,
    };
  };

  const asksOrDenied = (tool: AnyHarnessTool, effect: ToolEffect) => {
    const area = permissionAreaForTool(tool.name, {});
    return deps.decide({ tool: tool.name, effect, category: askingCategory(effect, undefined, area), area }) !== "allow";
  };
  const begun = new Set<string>();
  /** Makes ready what a call will fill, when nothing has to be asked first. It never holds the call up. */
  const beginWork = (call: { id: string; name: string; arguments: string }, tool: AnyHarnessTool) => {
    if (!tool.begin || begun.has(call.id) || deps.signal.aborted || typeof tool.effect === "function") return;
    if (asksOrDenied(tool, tool.effect)) return;
    const beginning = tool.begin(partialArguments(call.arguments), { signal: deps.signal, runId: deps.runId, toolCallId: call.id });
    if (!beginning) return;
    begun.add(call.id);
    void beginning
      .then((workId) => {
        if (workId) hooks.onVisualDraft?.({ id: call.id, kind: "work", workId });
      })
      .catch(() => undefined);
  };

  /** Whether any call of the turn did what it was asked to. */
  let turnWorked = false;

  const finishStep = (prepared: Prepared, outcome: ToolOutcome, startedAt: number) => {
    if (outcome.ok) turnWorked = true;
    const step: ToolStepInfo = {
      call: prepared.call,
      tool: prepared.tool,
      args: prepared.args,
      label: prepared.label,
      effect: prepared.effect,
    };
    state.artifacts = mergeArtifactTouches(state.artifacts, outcome.artifacts);
    if (outcome.parts?.length) state.opened = [...(state.opened ?? []), ...outcome.parts];
    if (outcome.sources?.length) state.sources = mergeSources(state.sources, outcome.sources);
    if (outcome.todos) {
      state.todos = outcome.todos;
      hooks.onTodos?.(outcome.todos);
    }
    // The first keeps the call's id; more of one call are told apart by their number.
    for (const [index, widget] of [...(outcome.widget ? [outcome.widget] : []), ...(outcome.widgets ?? [])].entries()) {
      const shown = { ...widget, id: index ? `${prepared.call.id}:${index + 1}` : prepared.call.id };
      state.widgets = [...(state.widgets ?? []).filter(({ id }) => id !== shown.id), { ...shown, textAt: state.text.length }].slice(-MAX_WIDGETS);
      hooks.onWidget?.(shown, step);
    }
    if (outcome.handoff) {
      const handoff: AgentHandoff = { ...outcome.handoff, callId: prepared.call.id, textAt: state.text.length };
      state.handoffs = [...(state.handoffs ?? []).filter((entry) => entry.callId !== handoff.callId), handoff];
      hooks.onHandoff?.(handoff);
    }
    if (outcome.uiEvents?.length) hooks.onUiEvents?.(outcome.uiEvents, step);
    hooks.onToolEnd?.({ ...step, outcome, durationMs: now() - startedAt });
  };

  /** The decision on a call; `category` is what a tool found out its effect to be once it ran. */
  const saidNo = (prepared: Prepared) => Boolean(state.saidNo?.includes(repeatKey(prepared)));
  const decided = (prepared: Prepared, found?: { category: PermissionCategory | undefined }) =>
    saidNo(prepared) ? "deny" : deps.decide({ tool: prepared.call.name, effect: found ? "irreversible" : prepared.effect, category: found ? found.category : prepared.category, area: found ? undefined : prepared.area, args: prepared.args });

  const asksFirst = (prepared: Prepared) =>
    Boolean(prepared.tool && prepared.args && !prepared.error) && prepared.effect !== "read" && decided(prepared) === "ask";

  const executeOne = async (prepared: Prepared, approved = false): Promise<ToolOutcome> => {
    const startedAt = now();
    const step: ToolStepInfo = {
      call: prepared.call,
      tool: prepared.tool,
      args: prepared.args,
      label: prepared.label,
      effect: prepared.effect,
    };
    const hopeless = failsEveryTime(prepared);
    const denied = decided(prepared) === "deny";
    hooks.onToolStart?.(hopeless || denied || prepared.error || deps.signal.aborted ? { ...step, refused: true } : step);
    let outcome: ToolOutcome;
    if (hopeless) {
      outcome = hopeless;
    } else if (prepared.error || !prepared.tool || !prepared.args) {
      outcome = { ok: false, content: prepared.error ?? "This call could not run." };
    } else if (deps.signal.aborted) {
      outcome = { ok: false, content: STOPPED_RESULT };
    } else if (answeredAbove(prepared)) {
      outcome = { ok: true, content: ALREADY_READ_RESULT, doneLabel: "Used what it already read" };
    } else if (denied) {
      outcome = { ok: false, content: saidNo(prepared) ? SAID_NO : deps.permissionsUnread ? NOT_CHECKED : deniedResult(prepared.category, prepared.area, prepared.effect) };
    } else {
      const limit = deps.toolLimitMs ?? TOOL_LIMIT_MS;
      const call = new AbortController();
      const stopCall = () => call.abort(deps.signal.reason);
      deps.signal.addEventListener("abort", stopCall, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const limited = (work: Promise<ToolOutcome>) =>
          Promise.race([
            work,
            new Promise<ToolOutcome>((resolve) => {
              timer = setTimeout(() => {
                call.abort(new Error("TOOL_LIMIT"));
                resolve({
                  ok: false,
                  content: `${prepared.tool!.name} did not finish within ${Math.round(limit / 60_000) || "a few"} minutes and was stopped. Tell the user it took too long, or try a smaller request.`,
                });
              }, limit);
            }),
          ]).finally(() => clearTimeout(timer));
        const run = (granted: boolean) =>
          limited(prepared.tool!.execute(prepared.args!, {
            signal: call.signal,
            runId: deps.runId,
            toolCallId: prepared.call.id,
            textAt: state.text.length,
            approved: granted,
            ...(deps.shouldYield ? { shouldHandOn: deps.shouldYield } : {}),
            ...(deps.heldElsewhere ? {} : { given: (address) => state.sources?.some((source) => "url" in source && (source.picture === address || source.pictures?.includes(address))) || pictureWasGiven(address, state.messages) }),
            relabel: (label) => {
              if (label === prepared.label) return;
              prepared.label = label;
              hooks.onToolLabel?.({ ...step, label });
            },
            ...(granted && state.pending?.toolCallId === prepared.call.id && state.pending.approvalScope
              ? { approvalScope: state.pending.approvalScope } : {}),
          }));
        outcome = await run(approved);
        // A tool can discover mid-call that its effect needs approval (a
        // Bridge move that touches desktop files). The user's stored choices
        // apply exactly as they do to declared effects.
        if (outcome.pause?.kind === "approval") {
          if (approved)
            outcome = {
              ok: false,
              content: `${prepared.tool.name} asked for approval again after it was given. Nothing more was done for this step.`,
            };
          else if (decided(prepared, { category: outcome.pause.category }) === "deny")
            outcome = { ok: false, content: deps.permissionsUnread ? NOT_CHECKED : deniedResult(outcome.pause.category) };
          else if (decided(prepared, { category: outcome.pause.category }) === "allow")
            outcome = await run(true);
        }
      } catch (error) {
        outcome = isAbort(error, deps.signal)
          ? { ok: false, content: STOPPED_RESULT }
          : {
              ok: false,
              content: describeToolFailure(prepared.tool.name, error),
            };
      } finally {
        deps.signal.removeEventListener("abort", stopCall);
      }
    }
    if (outcome.later) handOn = true;
    else if (!outcome.pause) {
      if (!hopeless) outcome = sameAsAbove(prepared, noteRepeat(prepared, outcome));
      finishStep(prepared, outcome, startedAt);
    }
    return outcome;
  };

  /** A step still waits while this worker's time is up: the next one makes its call again. */
  let handOn = false;

  /** Pauses a call already returned this segment, so it is not run twice. */
  const knownPauses = new Map<string, NonNullable<ToolOutcome["pause"]>>();

  const toolMessage = (call: HarnessToolCall, outcome: ToolOutcome): HarnessMessage => ({
    role: "tool",
    tool_call_id: call.id,
    content: outcome.content,
  });

  /** What an outside answer makes of the call that waited for it: every kind of pause ends here. */
  const takeAnswer = async (prepared: Prepared, open: PendingInput, answer: InputAnswer): Promise<ToolOutcome> => {
    const startedAt = now();
    if (open.kind === "approval" && answer.kind === "approval" && answer.allowed) return await executeOne(prepared, true);
    let outcome: ToolOutcome;
    if (open.kind === "approval" && answer.kind === "approval") {
      hooks.onToolStart?.({ call: prepared.call, tool: prepared.tool, args: prepared.args, label: prepared.label, effect: prepared.effect, refused: true });
      state.saidNo = [...(state.saidNo ?? []), repeatKey(prepared)].slice(-64);
      outcome = {
        ok: false,
        content: `The user did not allow this (${prepared.label}). Do not try it again in this run. Continue with anything else that is left, then tell the user what was not done.`,
      };
    } else if (open.kind === "question" && answer.kind === "question") {
      outcome =
        prepared.tool?.answer && prepared.args
          ? prepared.tool.answer(prepared.args, answer)
          : { ok: true, content: `The user answered: ${answer.text ?? answer.choiceLabel ?? answer.choiceKey ?? "(no answer)"}` };
      outcome = { ...outcome, content: `${outcome.content}${answerContext(open, now())}` };
    } else outcome = { ok: false, content: "The answer did not match the question, so this step was skipped." };
    finishStep(prepared, outcome, startedAt);
    return outcome;
  };

  /**
   * Work through calls that wait for the user, in order. Returns a pause when
   * one still needs an answer.
   */
  const drainDeferred = async (answer?: InputAnswer): Promise<PendingInput | null> => {
    let pendingAnswer = answer;
    while (state.pendingCalls.length && !handOn) {
      const call = state.pendingCalls[0]!;
      const prepared = prepare(call, tools);
      const open = state.pending && state.pending.toolCallId === call.id ? state.pending : undefined;
      if (open && pendingAnswer) {
        state.messages.push(toolMessage(call, await takeAnswer(prepared, open, pendingAnswer)));
        state.answers = [
          ...(state.answers ?? []).filter((entry) => entry.toolCallId !== call.id),
          { toolCallId: call.id, kind: open.kind, question: open.question, label: answeredLabel(open, pendingAnswer), textAt: state.text.length, ...(open.kind === "question" ? { parts: partsOf(open), ...(pendingAnswer.kind === "question" && pendingAnswer.parts ? { said: pendingAnswer.parts } : {}) } : {}) },
        ].slice(-MAX_ANSWERS);
        state.pendingCalls.shift();
        state.pending = undefined;
        pendingAnswer = undefined;
        continue;
      }
      const unanswered = (question: string) => {
        const outcome: ToolOutcome = { ok: false, content: `Not done. It would need the person to answer this, and nobody is there: "${question}" Don't try it again. Go another way, or put what you have in your answer itself.` };
        finishStep(prepared, outcome, now());
        state.messages.push(toolMessage(call, outcome));
        state.pendingCalls.shift();
      };
      // A fresh deferred call: ask for approval, or run it to get its question.
      if (deps.nobodyThere && asksFirst(prepared)) {
        hooks.onToolStart?.({ call, tool: prepared.tool, args: prepared.args, label: prepared.label, effect: prepared.effect, refused: true });
        unanswered(safeQuestion(prepared));
        continue;
      }
      if (asksFirst(prepared)) {
        if (prepared.tool?.stage && !(open && open.kind === "approval")) {
          try {
            await prepared.tool.stage(prepared.args, {
              signal: deps.signal,
              runId: deps.runId,
              toolCallId: call.id,
            });
          } catch (error) {
            const startedAt = now();
            hooks.onToolStart?.({ call, tool: prepared.tool, args: prepared.args, label: prepared.label, effect: prepared.effect, refused: true });
            const outcome: ToolOutcome = isAbort(error, deps.signal)
              ? { ok: false, content: STOPPED_RESULT }
              : { ok: false, content: describeToolFailure(prepared.tool.name, error) };
            finishStep(prepared, outcome, startedAt);
            state.messages.push(toolMessage(call, outcome));
            state.pendingCalls.shift();
            continue;
          }
        }
        const pending: PendingInput = {
          kind: "approval",
          toolCallId: call.id,
          toolName: call.name,
          question: safeQuestion(prepared),
          category: prepared.category,
          ...(heldOptions(prepared.category) ? { options: heldOptions(prepared.category) } : {}),
        };
        state.pending = pending;
        return pending;
      }
      const known = knownPauses.get(call.id);
      knownPauses.delete(call.id);
      const outcome = known ? { ok: true, content: "", pause: known } : await executeOne(prepared);
      if (outcome.pause && deps.nobodyThere) {
        unanswered(outcome.pause.question);
        continue;
      }
      if (outcome.pause) {
        const pending: PendingInput = {
          ...outcome.pause,
          toolCallId: call.id,
          toolName: call.name,
        };
        state.pending = pending;
        return pending;
      }
      if (outcome.later) break;
      state.messages.push(toolMessage(call, outcome));
      state.pendingCalls.shift();
    }
    return null;
  };

  const runCalls = async (calls: HarnessToolCall[]): Promise<PendingInput | null> => {
    const prepared = calls.map((call) => prepare(call, tools));
    const deferred = new Set<string>();
    const outcomes = new Map<string, ToolOutcome>();
    const chains = new Map<string, Promise<void>>();
    const tasks: Promise<void>[] = [];
    let deferFollowing = false;
    for (const item of prepared) {
      if (item.exclusive) {
        await Promise.all(tasks);
        if (deferred.size) deferFollowing = true;
      }
      if (deferFollowing) {
        deferred.add(item.call.id);
        continue;
      }
      if (asksFirst(item)) {
        deferred.add(item.call.id);
        if (item.exclusive) deferFollowing = true;
        continue;
      }
      if (item.exclusive) {
        const outcome = await executeOne(item);
        if (outcome.pause) {
          deferred.add(item.call.id);
          knownPauses.set(item.call.id, outcome.pause);
          deferFollowing = true;
        } else if (outcome.later) {
          deferred.add(item.call.id);
          deferFollowing = true;
        } else outcomes.set(item.call.id, outcome);
        continue;
      }
      const waits = item.targets.flatMap((target) => {
        const chain = chains.get(target);
        return chain ? [chain] : [];
      });
      const task = Promise.all(waits).then(async () => {
        const outcome = await executeOne(item);
        if (outcome.pause) {
          deferred.add(item.call.id);
          knownPauses.set(item.call.id, outcome.pause);
        } else if (outcome.later) deferred.add(item.call.id);
        else outcomes.set(item.call.id, outcome);
      });
      const settled = task.then(
        () => undefined,
        () => undefined,
      );
      for (const target of item.targets) chains.set(target, settled);
      tasks.push(settled);
    }
    await Promise.all(tasks);
    for (const item of prepared) {
      const outcome = outcomes.get(item.call.id);
      if (outcome) state.messages.push(toolMessage(item.call, outcome));
    }
    state.pendingCalls = prepared
      .filter((item) => deferred.has(item.call.id))
      .map((item) => item.call);
    return drainDeferred();
  };

  const keepUnheard = async () => {
    const steers = await checkpoint();
    if (state.pendingCalls.length) state.unheard = [...(state.unheard ?? []), ...steers];
    else appendSteers(steers);
  };

  const pause = async (pending: PendingInput): Promise<LoopOutcome> => {
    pending.askedAt ??= now();
    hooks.onPause?.(pending);
    await keepUnheard();
    return { status: "paused", state, pending };
  };

  const yielded = async (): Promise<LoopOutcome> => {
    await keepUnheard();
    return { status: "yielded", state };
  };

  // Resume: answer the open question, then finish the turn's other calls.
  if (state.pendingCalls.length) {
    if (resumeAnswer) startCountsAgain();
    const pending = await drainDeferred(resumeAnswer);
    if (pending) return pause(pending);
    if (handOn) return yielded();
    appendSteers([...(state.unheard ?? []), ...(await checkpoint())]);
    state.unheard = undefined;
  }

  const turnsAtStart = state.turns;
  // A turn that stalls is started again once by itself (07, "Fix it, don't explain it").
  let stallRestarted = false;
  while (true) {
    if (deps.signal.aborted) {
      await checkpoint();
      return { status: "stopped", state };
    }
    if (deps.changeNow?.aborted || (state.turns > turnsAtStart && deps.shouldYield?.())) return yielded();
    const circling =
      (state.failedTurns ?? 0) >= FAILED_TURNS_LIMIT || Object.values(state.repeats).some((record) => record.count >= SAME_RESULT_LIMIT);
    const budgetSpent =
      circling ||
      state.turns - (state.budgetFrom?.turns ?? 0) >= budgets.maxTurns ||
      elapsed() - (state.budgetFrom?.elapsedMs ?? 0) >= budgets.wallClockMs;
    if (budgetSpent && !state.budgetNoticeGiven) {
      state.budgetNoticeGiven = true;
      state.messages.push({
        role: "user",
        content: circling
          ? "[Spectra] The same steps keep giving the same result, so this run stops here. Do not call any more tools. Tell the user plainly what is done, what did not work and why, and what they could try, so they can continue in a new message."
          : "[Spectra] This run has used its time and step budget. Do not call any more tools. Tell the user plainly what is done and what is still left, so they can continue in a new message.",
      });
    }
    if (state.turns > turnsAtStart && deps.environmentChange) {
      const note = await deps.environmentChange().catch(() => null);
      if (note) state.messages.push({ role: "user", content: note });
    }
    if (deps.compact) {
      try {
        const compacted = await deps.compact({
          system,
          messages: state.messages,
          signal: deps.signal,
        });
        if (compacted) {
          state.messages = compacted.messages;
          // The notes about what changed may be in the summary now, so the environment is told afresh.
          state.environmentAt = 0;
          environment = deps.environment?.();
          hooks.onCompacted?.(compacted.summary);
        }
      } catch {
        // Compaction is an optimisation; the next turn still has the full context.
      }
    }
    hooks.onTurnStart?.(state.turns + 1);
    const textBeforeTurn = state.text;
    // Each drafted call is named once, as soon as its arguments say enough to name it.
    const drafted = new Set<string>();
    const drafts = visualDrafts();
    // Words that go on where they were are not a new paragraph.
    const wentOn = state.goesOn;
    state.goesOn = undefined;
    let separatorPending = wentOn !== "on" && Boolean(state.text) && !/\n\n$/.test(state.text);
    let turn: ModelTurn;
    // The stall watch: any sign of life from the stream restarts it.
    const stallLimit = deps.stallLimitMs ?? STALL_LIMIT_MS;
    const turnControl = new AbortController();
    const stopTurn = () => turnControl.abort(deps.signal.reason);
    deps.signal.addEventListener("abort", stopTurn, { once: true });
    deps.changeNow?.addEventListener("abort", stopTurn, { once: true });
    /** What a program did in this turn, for whoever goes on when it is cut short. */
    const stepsDone: string[] = [];
    let stalled = false;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stalled = true;
        turnControl.abort(new RunStalledError(stallLimit));
      }, stallLimit);
    };
    alive();
    try {
      turn = await deps.callModel({
        messages: messagesForModel(system, environment, state),
        tools: providerTools,
        toolChoice: budgetSpent ? "none" : "auto",
        signal: turnControl.signal,
        onText: (delta) => {
          alive();
          if (!delta) return;
          if (separatorPending) {
            separatorPending = false;
            // A block that was stopped half done is closed first, or everything after it would stand in it.
            const closes = wentOn === "apart" && fencesOf(state.text).at(-1)?.open ? "\n```" : "";
            const separator = !closes && state.text.endsWith("\n") ? "\n" : `${closes}\n\n`;
            state.text += separator;
            hooks.onText?.(separator);
          }
          state.text += delta;
          hooks.onText?.(delta);
        },
        ...(hooks.onReasoning
          ? {
              onReasoning: (delta: string) => {
                alive();
                thinking = `${thinking}${delta}`.slice(-THOUGHT_KEPT);
                hooks.onReasoning?.(delta);
              },
            }
          : {}),
        onToolDraft: (draft) => {
          alive();
          if (!draft.id || !draft.name) return;
          const tool = tools.get(draft.name);
          if (!tool || tool.quiet) return;
          beginWork(draft, tool);
          if (hooks.onVisualDraft) for (const part of drafts.read(draft)) hooks.onVisualDraft(part);
          if (!hooks.onToolDraft) return;
          if (drafted.has(draft.id) || draft.arguments.length > 4_000) return;
          const args = partialArguments(draft.arguments);
          const label = safeLabel(tool, args);
          // "Creating *undefined*": the title has not streamed yet.
          if (/\b(undefined|null)\b|\*\*/.test(label)) return;
          drafted.add(draft.id);
          hooks.onToolDraft({ id: draft.id, name: draft.name, tool, args, label });
        },
        onAlive: alive,
        ...(hooks.onComputerStep
          ? {
              onStep: (step: ComputerStep) => {
                alive();
                const line = step.state === "running" ? null : stepLine(step);
                if (line) stepsDone.push(line);
                hooks.onComputerStep?.(step);
              },
            }
          : {}),
        ...(deps.steerWaiting ? { steerWaiting: deps.steerWaiting } : {}),
        ...(deps.shouldYield ? { shouldYield: deps.shouldYield } : {}),
        onRetry: () => {
          alive();
          for (const id of drafts.withdraw()) hooks.onVisualDraft?.({ id, withdrawn: true });
          if (state.text !== textBeforeTurn) {
            state.text = textBeforeTurn;
            hooks.onTextReset?.(state.text);
          }
          separatorPending = wentOn !== "on" && Boolean(state.text) && !/\n\n$/.test(state.text);
        },
      });
    } catch (error) {
      if (state.text === textBeforeTurn) state.goesOn = wentOn;
      if (stalled && !deps.signal.aborted && !stallRestarted) {
        stallRestarted = true;
        for (const id of drafts.withdraw()) hooks.onVisualDraft?.({ id, withdrawn: true });
        if (state.text !== textBeforeTurn) {
          state.text = textBeforeTurn;
          hooks.onTextReset?.(state.text);
        }
        continue;
      }
      const leaves = deps.changeNow?.aborted && !deps.signal.aborted;
      if (leaves) state.did = [...(state.did ?? []), ...stepsDone].slice(-MAX_DID);
      if (leaves || state.text !== textBeforeTurn) breakOff(state.text.slice(textBeforeTurn.length));
      if (leaves) {
        for (const id of drafts.withdraw()) hooks.onVisualDraft?.({ id, withdrawn: true });
        return yielded();
      }
      if (stalled && !deps.signal.aborted) {
        await checkpoint();
        return { status: "failed", state, error: new RunStalledError(stallLimit) };
      }
      if (isAbort(error, deps.signal)) {
        await checkpoint();
        return { status: "stopped", state };
      }
      const failure =
        error instanceof ProviderUnavailableError
          ? error
          : new ProviderUnavailableError(
              error instanceof Error ? error.message : "The model could not be reached.",
              error,
            );
      await checkpoint();
      return { status: "failed", state, error: failure };
    } finally {
      clearTimeout(stallTimer);
      deps.signal.removeEventListener("abort", stopTurn);
      deps.changeNow?.removeEventListener("abort", stopTurn);
    }
    state.turns += 1;
    hooks.onModelTurn?.(turn);
    const calls = budgetSpent ? [] : turn.toolCalls;
    if (turn.did?.length) state.did = [...(state.did ?? []), ...turn.did].slice(-MAX_DID);
    if (turn.brokeOff) {
      for (const id of drafts.withdraw()) hooks.onVisualDraft?.({ id, withdrawn: true });
      if (!turn.text) state.goesOn = wentOn;
      breakOff(turn.text);
      appendSteers(await checkpoint());
      continue;
    }
    // The end of each call, and all of one whose words did not arrive as they were written.
    for (const call of calls) {
      const tool = tools.get(call.name);
      if (!tool || tool.quiet) continue;
      beginWork(call, tool);
      if (hooks.onVisualDraft) for (const part of drafts.read(call, true)) hooks.onVisualDraft(part);
    }
    const goesOn = turn.goesOn && !calls.length;
    if (!goesOn || turn.text) state.messages.push({
      role: "assistant",
      content: turn.text,
      ...(calls.length
        ? {
            tool_calls: calls.map((call) => ({
              id: call.id,
              type: "function" as const,
              function: { name: call.name, arguments: call.arguments || "{}" },
            })),
          }
        : {}),
    });
    if (goesOn) {
      state.goesOn = separatorPending ? "apart" : "on";
      appendSteers(await checkpoint());
      continue;
    }
    if (!calls.length) {
      const steers = await checkpoint(true);
      if (steers.length) {
        appendSteers(steers);
        // What the user sent during the last turn is answered, with a budget of its own.
        if (budgetSpent) {
          state.budgetFrom = { turns: state.turns, elapsedMs: elapsed() };
          state.budgetNoticeGiven = false;
        }
        continue;
      }
      return { status: "completed", state };
    }
    turnWorked = false;
    const pending = await runCalls(calls);
    if (pending) return pause(pending);
    if (handOn) return yielded();
    state.failedTurns = turnWorked ? 0 : (state.failedTurns ?? 0) + 1;
    if (deps.signal.aborted) {
      await checkpoint();
      return { status: "stopped", state };
    }
    appendSteers(await checkpoint());
  }
}
