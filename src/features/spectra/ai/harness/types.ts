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
import type { AgentFileChange, AgentStepKind, AgentStepState } from "../../../../../shared/agent-session";
import type { ExportedFile } from "../../../../../shared/exported-file";
import type { Ran } from "../../../../../shared/ran";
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

export type WidgetOutput = { title: string; html: string; /** A file made for the user, shown as a card that saves it, in place of a drawing. */ file?: ExportedFile };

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
  /** Several at once, each in a place of its own (the graphs of one program). */
  widgets?: WidgetOutput[];
  /** The conversation moved to another agent (or back to Spectra) with this call. */
  handoff?: AgentRef & { reason?: string };
  /** Images and files the model sees for itself, shown to it after the turn's results. */
  parts?: HarnessContentPart[];
  /** Shown in the trace when the step completes ("Added 3 slides"). */
  doneLabel?: string;
  /** What a write changed, in lines: the trace shows it as +12 −3. */
  change?: { added: number; removed: number };
  /** What ran by itself for this step: its line in the trace opens and shows it. */
  ran?: Ran;
  /**
   * This worker's time is up while the step still waits (a job on the person's device).
   * It has no result yet: the next worker makes the same call again and goes on waiting.
   */
  later?: true;
};

export type ToolContext = {
  signal: AbortSignal;
  runId: string;
  toolCallId: string;
  /** How much of the reply is written, which is where what the call shows belongs. */
  textAt?: number;
  /** The user (or their stored choice) approved this call. */
  approved?: boolean;
  approvalScope?: string;
  /** This worker must hand the run on soon: a step that waits returns `later`. */
  shouldHandOn?: () => boolean;
  /** A better name for the step once the call knows it ("Editing *Photosynthesis*"). */
  relabel?: (label: string) => void;
  /** Whether a picture's address was given to the AI rather than made up by it (pictures/outside-pictures.ts). Unset where another assistant holds the conversation. */
  given?: (address: string) => boolean;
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
  /** The model isn't offered it: the run makes the call itself. */
  hidden?: boolean;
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
   * Makes the place this call's work will go as soon as the arguments written so
   * far name it, so the person can watch the work arrive there. Null while they
   * don't yet; else the artifact's id. `execute` fills it, and one never filled
   * goes with the run.
   */
  begin?: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string | null> | null;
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
  /** Part of the prompt the provider also kept for later requests. */
  promptCacheWriteTokens?: number;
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
  /** Codex or Claude is still working on its computer: it only stopped here so the run can take in a message or move to another worker. */
  goesOn?: true;
  /** What it did there meanwhile, a line for each. */
  did?: string[];
  /** It broke off here, and somebody goes on from this point: the same one, or the next in the person's order. */
  brokeOff?: true;
};

/** One of Codex's or Claude's own steps on the person's computer. */
export type ComputerStep = { id: string; kind: AgentStepKind; title: string; state: AgentStepState; /** The end of what it printed. */ tail?: string; files?: AgentFileChange[] };

/** What it did on the computer, in short, for a reply's note and for an AI that takes over. */
export function stepLine(step: ComputerStep): string | null {
  if (step.kind === "command") return `Ran ${step.title.slice(0, 200)}: ${step.state === "done" ? "worked" : step.state}`;
  if (step.kind !== "edit") return null;
  const files = step.files?.length ? step.files.map((file) => `${file.path} (${file.kind})`).join(", ") : step.title;
  return `Changed ${files.slice(0, 300)}${step.state === "done" ? "" : `: ${step.state}`}`;
}

/** The provider could not be reached after every retry and fallback. */
export class ProviderUnavailableError extends Error {
  /** What it did on the person's computer before it broke off, a line for each. */
  did?: string[];
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}

/** Its plan is used up. `until`: when it answers again, where it says so. */
export class LimitReachedError extends ProviderUnavailableError {
  constructor(
    message: string,
    readonly until?: number,
    cause?: unknown,
    /** Where it says so: the whole plan is used up, or only the model asked for. */
    readonly whole?: boolean,
  ) {
    super(message, cause);
    this.name = "LimitReachedError";
  }
}

/** The project is on a computer that can't be reached. Nothing else can do the work there, so the run says so and stops. */
export class ProjectAwayError extends ProviderUnavailableError {
  constructor(name: string, cause?: unknown) {
    super(`${name} is on a computer that's off or where Spectra for desktop isn't running. Turn it on and send this again.`, cause);
    this.name = "ProjectAwayError";
  }
}

/** What was said came from a device nobody let in on the computer the project is on. Nothing else can do the work there either. */
export class NotLetInError extends ProviderUnavailableError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "NotLetInError";
  }
}

/** What the next words begin after, when a reply broke off and it or another AI goes on. */
export const BROKE_OFF = "[Spectra] The reply broke off here. Go on from this point: what stands above is said and done already, so don't say or do it again.";
const STANDS_CHARS = 80;
/** How to go on where it broke off in the middle of a sentence: what is written next is put straight after the last words that stand. */
export const goOnInside = (stands: string) =>
  `It broke off in the middle of a sentence. What stands ends with ⟦${stands.slice(-STANDS_CHARS)}⟧, and your first characters are put straight after that: go on with the very next word.`;
/** Half a drawing or half a program is nothing to go on from: it was taken out of the reply. */
export const BLOCK_AGAIN = "It broke off inside a ``` block. That unfinished block was taken out of the reply, so the person doesn't have it: write the whole block again from its first line, then go on. What came before it stands.";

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
