/*
 * The Spectra AI harness: one model <-> tools loop, the way Claude Code works.
 * These types are shared by the loop, the tools, the permission policy, the
 * caption writer, compaction and the run runtime. Nothing here talks to
 * Convex or a provider directly; those arrive as injected ports.
 */

/** What a tool does to the world. The permission policy reads only this. */
export type ToolEffect = "read" | "write" | "irreversible" | "settings";

/**
 * Categories the user can "Always allow". Only effects that ask (irreversible
 * and settings) carry a category.
 */
export {
  PERMISSION_CATEGORIES,
  type PermissionCategory,
} from "@/features/spectra/settings/schema/ai-permissions";
import type { PartAnswer, QuestionChoice, QuestionPart } from "../../../../../shared/questions";
import type { PermissionCategory } from "@/features/spectra/settings/schema/ai-permissions";
import type { RunSource } from "./sources";

export type JsonSchema = Record<string, unknown>;

export type HarnessToolCall = { id: string; name: string; arguments: string };

export type HarnessContentPart =
  | { type: "text"; text: string }
  /** `page`: a page of a PDF that is also here as a file. */
  | { type: "image_url"; image_url: { url: string }; page?: true }
  /** `also`: a file whose words or pages are here too, for an AI that reads the file itself. */
  | { type: "file"; file: { filename: string; file_data: string }; also?: true };

export type HarnessMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | HarnessContentPart[] }
  | {
      role: "assistant";
      content: string;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    }
  | { role: "tool"; tool_call_id: string; content: string };

/** A message the user sent while the run worked or waited, with any files. */
export type Steer = { text: string; parts?: HarnessContentPart[] };

/** An artifact a tool created, edited or explicitly pointed the user to. */
export type ArtifactTouch = {
  id: string;
  type: string;
  title: string;
  action: "created" | "edited" | "referenced";
  /** "Added 3 slides". Never an id. */
  change?: string;
  /** The first region an edit changed, so opening the work later lands there (LAUNCH-REVIEW F5). */
  region?: string;
};

/** A choice that is a thing in Spectra: a work of some type, a thread or a folder. It shows as that thing. */
export type InputOptionItem = { type: string; id: string };
export type InputOption = QuestionChoice;

/** A durable pause: a question for the user or an approval. */
export type PendingInput = {
  kind: "question" | "approval";
  toolCallId: string;
  toolName: string;
  /** Plain words, no ids: "Delete *Old notes* permanently?" */
  question: string;
  options?: InputOption[];
  /** What is asked and how, when it is more than rows to pick or a box to write in. */
  parts?: QuestionPart[];
  /** A short free-text answer is accepted. */
  allowText?: boolean;
  category?: PermissionCategory;
  /** Server-selected change an approval covers, retained across a resume. */
  approvalScope?: string;
  /** When it was asked: an answer can come days later. */
  askedAt?: number;
};

/** A question or approval the user answered, where in the reply it was asked. */
export type AnsweredInputRecord = { toolCallId: string; kind: PendingInput["kind"]; question: string; label: string; textAt: number; /** What was asked and said, so the answer can be changed. */ parts?: QuestionPart[]; said?: PartAnswer[] };

export type InputAnswer =
  | { kind: "question"; choiceKey?: string; choiceLabel?: string; text?: string; parts?: PartAnswer[] }
  | { kind: "approval"; allowed: boolean; alwaysAllow?: boolean };

export type TodoItem = {
  content: string;
  status: "pending" | "in_progress" | "completed";
};

export type WidgetOutput = { title: string; html: string };

/** Who a conversation is with: Spectra (id "spectra") or one of the agents. */
export type AgentRef = { id: string; title: string };

/** The conversation changed hands here: who took over, why, and where among the reply's words. */
export type AgentHandoff = AgentRef & { callId: string; reason?: string; textAt?: number };

/** A widget the run showed, kept so the saved reply can show it again. */
export type ShownWidget = WidgetOutput & {
  id: string;
  /** How much of the reply was written when it was drawn: where it sits among the words. */
  textAt?: number;
};

/** What a tool returns. `content` is the only part the model sees. */
export type ToolOutcome = {
  ok: boolean;
  content: string;
  artifacts?: ArtifactTouch[];
  /** What this step read that the reply may cite. */
  sources?: RunSource[];
  /** Pause the run for the user (ask_user). */
  pause?: Omit<PendingInput, "toolCallId" | "toolName">;
  /** Client UI events (navigation, follow mode). */
  uiEvents?: Array<{ key: string; payload?: Record<string, unknown> }>;
  todos?: TodoItem[];
  widget?: WidgetOutput;
  /** The conversation moved to another agent (or back to Spectra) with this call. */
  handoff?: AgentRef & { reason?: string };
  /** Images and files the model sees for itself, shown to it after the turn's results. */
  parts?: HarnessContentPart[];
  /** Shown in the trace when the step completes ("Added 3 slides"). */
  doneLabel?: string;
  /** What a write changed, in lines: the trace shows it as +12 −3. */
  change?: { added: number; removed: number };
};

export type ToolContext = {
  signal: AbortSignal;
  runId: string;
  toolCallId: string;
  /** The user (or their stored choice) approved this call. */
  approved?: boolean;
  approvalScope?: string;
  /** A better name for the step once the call knows it ("Editing *Photosynthesis*"). */
  relabel?: (label: string) => void;
};

export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

export type HarnessTool<A = Record<string, unknown>> = {
  name: string;
  /** Prose guidance for the model. */
  description: string;
  /** A small JSON schema. */
  parameters: JsonSchema;
  effect: ToolEffect | ((args: A) => ToolEffect);
  /** Required when the effect can be irreversible or settings. */
  category?: (args: A) => PermissionCategory | undefined;
  /** A short human phrase, present tense, no ids: "Creating *Photosynthesis*". */
  label: (args: A) => string;
  /**
   * Harness plumbing with nothing true to tell the user (loading a skill): no
   * step in the trace and nothing for the captions to describe.
   */
  quiet?: boolean;
  /** The approval question, in plain words, when the effect asks. */
  question?: (args: A) => string;
  /**
   * Artifact ids this call writes. Calls that share a target run in order;
   * every other call runs in parallel.
   */
  targets?: (args: A) => string[];
  /** Wait for preceding calls and finish before following calls start. */
  exclusive?: boolean | ((args: A) => boolean);
  /** The artifact the step works in, which a view following the run opens while it does. */
  shows?: (args: A) => string | undefined;
  /** Validate and normalise raw JSON arguments. Throw ToolInputError. */
  parse?: (raw: Record<string, unknown>) => A;
  execute: (args: A, ctx: ToolContext) => Promise<ToolOutcome>;
  /**
   * Record what the call will do before the run pauses to ask, so the
   * approval binds to that exact change. Throwing turns the call into an
   * error for the model instead of a question.
   */
  stage?: (args: A, ctx: ToolContext) => Promise<void>;
  /** Turns a user's answer into the tool result (ask_user). */
  answer?: (args: A, answer: InputAnswer) => ToolOutcome;
  /**
   * Reference reads whose answer doesn't change during a run (a course guide, a
   * web search). A call repeating one whose result is still in the transcript is
   * answered by pointing at it instead of reading again.
   */
  stable?: boolean;
  /**
   * A stable read worth carrying into the thread's next message (a course guide):
   * the next run starts with its result in history instead of reading it again.
   */
  carry?: boolean;
  /**
   * How many of these reads go into the thread's next message, latest first (the
   * artifacts being worked on). They are read again as that message starts, so
   * what is carried is how the thing stands now, never an old copy.
   */
  carryLatest?: number;
  /** Carried only where the thread was given it to begin with (setup's guide), never because a run made the read. */
  carryGiven?: boolean;
};

/** A carried read: the call to replay into the next run's history. */
export type CarriedRead = { name: string; arguments: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyHarnessTool = HarnessTool<any>;

export type ModelUsage = {
  promptTokens?: number;
  /** Part of the prompt read from the provider's cache. */
  cachedTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
};

export type ModelTurn = {
  text: string;
  toolCalls: HarnessToolCall[];
  finishReason?: string;
  model?: string;
  provider?: string;
  usage?: ModelUsage;
};

/** The provider could not be reached after every retry and fallback. */
export class ProviderUnavailableError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}

/** The model went quiet: no text, reasoning or tool call for the stall limit. */
export class RunStalledError extends ProviderUnavailableError {
  constructor(limitMs: number) {
    super(`The model sent nothing for ${Math.round(limitMs / 1000)} seconds.`);
    this.name = "RunStalledError";
  }
}

export type ProviderToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: JsonSchema };
};

export function toolEffect<A>(tool: HarnessTool<A>, args: A): ToolEffect {
  return typeof tool.effect === "function" ? tool.effect(args) : tool.effect;
}

export function providerToolSpec(tool: AnyHarnessTool): ProviderToolSpec {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}
