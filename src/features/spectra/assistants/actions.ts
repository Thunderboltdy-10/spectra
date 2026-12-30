import "server-only";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { ConvexHarnessBackend } from "@/app/api/spectra/run/harness/convex-backend";
import { readPlaces, readRunPreferences } from "@/app/api/spectra/run/harness/environment";
import { permissionAreaForTool } from "../commands/ai-reach";
import { emptyLoopState, runHarnessLoop, type LoopState } from "../ai/harness/loop";
import { closedAreas, deniedResult, permissionDecision, permissionOf, type PermissionPrefs } from "../ai/harness/permissions";
import { buildHarnessTools, createSession } from "../ai/harness/tools";
import { runOnlyTools } from "../ai/harness/tools/commands";
import { rememberTitle } from "../ai/harness/tools/shared";
import { ToolInputError, toolEffect, type AnyHarnessTool, type ArtifactTouch, type InputAnswer, type PendingInput, type ToolOutcome } from "../ai/harness/types";
import { NOT_CHECKED } from "../../../../shared/permissions";
import type { PermissionArea } from "../settings/schema/ai-permissions";
import type { AskedInput } from "./contract";
import { sha256 } from "./tokens";
import type { StepClass } from "./reach";
import { takesAway } from "./tools";
import { readRecord } from "./work";

/*
 * Spectra's own tools, run for an outside assistant. A read runs at once. A
 * change gets a run of its own and goes through the same loop as Spectra's
 * AI, holding just that one call: the person's permissions, what is prepared
 * before asking, the approval bound to it and the undo are the ones there.
 *
 * When the person has to answer or allow something, the run waits with its
 * state saved. Nothing the assistant sends can answer for them: only their
 * press, through a signed-in Spectra, takes it up again (finishStep).
 */

export type StepCaller = { clerkId: string; assistantName: string; timeZone: string };

export type StepOutcome =
  | { state: "done"; ok: boolean; text: string; replayed?: boolean; artifacts: ArtifactTouch[]; /** What the assistant sees beside the words, as data addresses. */ pictures?: string[] }
  | { state: "waiting"; ask: AskedInput; repeated?: boolean }
  | { state: "wrong_class"; class: StepClass }
  | { state: "in_progress" | "uncertain" };

type Receipt = { text: string; ok: boolean; artifacts: ArtifactTouch[]; at: number } | { ask: AskedInput };
type Began =
  | { state: "new"; editId: string; runId: string; executionId: string }
  | { state: "saved"; receipt?: string }
  | { state: "waiting"; runId: string; executionId: string; receipt?: string }
  | { state: "running" | "uncertain" };

/** A host may send a call again when its answer was lost. Later than this, the same words are a new request. */
const REPEAT_MS = 3 * 60_000;
/** Hosts stop waiting at about a minute. */
const STEP_LIMIT_MS = 50_000;
const MOST_TEXT = 40_000;

const bounded = (text: string) => (text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}\n\n(Cut here. Ask for a smaller part.)` : text);

/** What a call would do, decided from the call itself and never from which tool it came through. */
export function classOf(tool: AnyHarnessTool, args: Record<string, unknown>): StepClass {
  const kind = permissionOf(toolEffect(tool, args), tool.category?.(args), permissionAreaForTool(tool.name, args)).class;
  if (kind === "read") return "read";
  const inner = tool.name === "run_command" ? { name: (args.tool as AnyHarnessTool).name, args: args.args as Record<string, unknown> } : { name: tool.name, args };
  return kind === "change" && !takesAway(inner.name, inner.args) ? "change" : "risky";
}

/** What a call would do, before its arguments are known. */
export function classHint(tool: AnyHarnessTool, args: Record<string, unknown>): StepClass {
  // What isn't given yet reads as nothing chosen.
  const sofar = new Proxy(args, { get: (given, key) => (key in given ? given[key as string] : []) });
  for (const read of [() => (tool.parse ? (tool.parse(args) as Record<string, unknown>) : args), () => sofar]) {
    try {
      return classOf(tool, read());
    } catch {
      // The other way of reading it, or the plain answer below.
    }
  }
  return "change";
}

/** The person's own switches in Settings hold for an outside assistant too: the sentence to say when they turned reading off. */
export async function readingOff(clerkId: string, area: PermissionArea) {
  const { permissions } = await readRunPreferences(clerkId);
  return permissionDecision("read", undefined, permissions, area) === "deny" ? (permissions.unread ? NOT_CHECKED : deniedResult(undefined, area)) : null;
}

/** For a change the server writes itself, with no card of its own: whether it has to wait for the person, and how. */
export async function changesWait(clerkId: string, area: PermissionArea): Promise<"ask" | "suggest" | null> {
  const { permissions } = await readRunPreferences(clerkId);
  if (permissionDecision("write", undefined, permissions, area) !== "allow") return "ask";
  return permissions.suggestEdits ? "suggest" : null;
}

/** What a step gives to look at. */
function picturesOf(parts: ToolOutcome["parts"] = []): { pictures?: string[] } {
  const pictures = parts.flatMap((part) => (part.type === "image_url" ? [part.image_url.url] : []));
  return pictures.length ? { pictures } : {};
}

type Named = { id: string; title: string; type: string };

/** What a call names by id, by its title as the person knows it, so a card says exactly what it is about. */
async function namedIn(args: Record<string, unknown>): Promise<Named[]> {
  const given = (args.args && typeof args.args === "object" ? args.args : args) as Record<string, unknown>;
  const ids = ["id", "artifactId", "resourceId", "targetId", "targetIds"].flatMap((key) => given[key] ?? []).filter((id): id is string => typeof id === "string");
  const found = await Promise.all([...new Set(ids)].slice(0, 3).map((id) => readRecord(id).then((record) => (record ? { id, title: record.title, type: record.blueprintKey } : null), () => null)));
  return found.filter((each) => each !== null);
}

export function toolsFor(input: StepCaller & { runId?: string; executionId?: string; toolOperations?: Record<string, string[]>; permissions?: PermissionPrefs; places?: Array<{ id: string }>; named?: Named[] }) {
  const backend = new ConvexHarnessBackend({
    actorClerkId: input.clerkId,
    runId: input.runId ?? "",
    executionId: input.executionId ?? "",
    prompt: `Asked for in ${input.assistantName}`,
    timeZone: input.timeZone,
    assistantName: input.assistantName,
    ...(input.permissions ? { permissions: input.permissions } : {}),
    ...(input.toolOperations ? { toolOperations: input.toolOperations } : {}),
  });
  const session = createSession({ backend, prompt: "", ...(input.permissions?.suggestEdits ? { suggestEdits: true } : {}), ...(input.permissions ? { closed: closedAreas(input.permissions) } : {}), ...(input.places ? { places: input.places } : {}) });
  for (const { id, title, type } of input.named ?? []) rememberTitle(session, id, title, type);
  // Those with no tool of their own come along so that look can say how each is run.
  return new Map([...runOnlyTools(session), ...buildHarnessTools(session)].map((tool) => [tool.name, tool]));
}

/** The call with its arguments read, or the sentence that says what is wrong with them. */
export function readCall(tools: Map<string, AnyHarnessTool>, name: string, raw: Record<string, unknown>) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`ASSISTANT_NOT_AVAILABLE: Spectra can't do "${name}" here.`);
  try {
    return { tool, args: tool.parse ? (tool.parse(raw) as Record<string, unknown>) : raw };
  } catch (error) {
    throw new Error(`ASSISTANT_INPUT: ${error instanceof ToolInputError || error instanceof Error ? error.message : "Those arguments aren't valid."}`);
  }
}

export async function runStep(
  input: StepCaller & {
    grantId: string;
    name: string;
    args: Record<string, unknown>;
    /** What makes it the same request, when that isn't its arguments: a file's address is new each time. */
    sameAs?: unknown;
    /** Which time the person wants exactly this, when it isn't the first. */
    again?: number;
    /** The classes this door lets through. */
    allows: readonly StepClass[];
    signal: AbortSignal;
  },
): Promise<StepOutcome> {
  const { permissions } = await readRunPreferences(input.clerkId);
  const { tool, args } = readCall(toolsFor({ ...input, permissions }), input.name, input.args);
  const asks = tool.name === "ask_user";
  const kind = classOf(tool, args);
  if (!input.allows.includes(kind)) return { state: "wrong_class", class: kind };

  if (kind === "read" && !asks) {
    const area = permissionAreaForTool(tool.name, args);
    if (permissionDecision("read", undefined, permissions, area) === "deny") return { state: "done", ok: false, text: permissions.unread ? NOT_CHECKED : deniedResult(undefined, area), artifacts: [] };
    const outcome = await tool.execute(args, { signal: AbortSignal.any([input.signal, AbortSignal.timeout(STEP_LIMIT_MS)]), runId: "", toolCallId: `assistant:${crypto.randomUUID()}` });
    return { state: "done", ok: outcome.ok, text: bounded(outcome.content), artifacts: outcome.artifacts ?? [], ...picturesOf(outcome.parts) };
  }

  const named = asks ? [] : await namedIn(input.args);
  const digest = sha256(JSON.stringify([input.name, input.sameAs ?? input.args, ...(input.again ? [input.again] : [])]));
  const label = tool.label(args).replace(/\*/g, "");
  const began = await convexMutation<object, Began>("assistantGrants:beginEdit", {
    grantId: input.grantId,
    key: digest,
    digest,
    instruction: `${label} from ${input.assistantName}`,
    repeatMs: REPEAT_MS,
    ...(asks ? { asks: true } : {}),
  });
  if (began.state === "saved") {
    const receipt = JSON.parse(began.receipt ?? "{}") as Partial<Extract<Receipt, { text: string }>>;
    return { state: "done", ok: receipt.ok !== false, text: receipt.text ?? "This was already done.", replayed: true, artifacts: receipt.artifacts ?? [] };
  }
  if (began.state === "waiting") {
    const receipt = JSON.parse(began.receipt ?? "{}") as { ask?: AskedInput };
    return receipt.ask ? { state: "waiting", ask: receipt.ask, repeated: true } : { state: "uncertain" };
  }
  if (began.state !== "new") return { state: began.state === "running" ? "in_progress" : "uncertain" };

  const places = tool.name === "create_artifact" || input.name === "run_command" ? (await readPlaces(input.clerkId)).places : undefined;
  return takeStep({
    ...input,
    permissions,
    places,
    named,
    editId: began.editId,
    runId: began.runId,
    executionId: began.executionId,
    state: emptyLoopState([{ role: "user", content: `Asked for in ${input.assistantName}` }]),
    call: { id: `assistant:${began.editId}`, name: input.name, arguments: JSON.stringify(input.args) },
  });
}

type Step = StepCaller & {
  permissions: PermissionPrefs;
  places?: Array<{ id: string }>;
  named?: Named[];
  editId: string;
  runId: string;
  executionId: string;
  state: LoopState;
  /** The call to make, unless it is already waiting in the state. */
  call?: { id: string; name: string; arguments: string };
  answer?: InputAnswer;
  toolOperations?: Record<string, string[]>;
  signal: AbortSignal;
};

async function takeStep(step: Step): Promise<StepOutcome> {
  const { runId, executionId, editId } = step;
  const settle = (saved: boolean, receipt: Receipt, more: { waiting?: boolean; answered?: boolean } = {}) =>
    convexMutation<object, { landed: boolean | null }>("assistantGrants:settleEdit", { editId, executionId, saved, receipt: receiptText(receipt), ...more });
  const ended: Array<{ ok: boolean; content: string; read: boolean; parts?: ToolOutcome["parts"] }> = [];
  let call = step.call;
  try {
    const outcome = await runHarnessLoop(
      step.state,
      {
        systemPrompt: "",
        tools: [...toolsFor(step).values()],
        // The assistant already chose the one call. There is nothing to think about after it.
        callModel: async () => {
          const next = call;
          call = undefined;
          return { text: "", toolCalls: next ? [next] : [] };
        },
        decide: (call) => permissionDecision(call.effect, call.category, step.permissions, call.area),
        ...(step.permissions.unread ? { permissionsUnread: true } : {}),
        runId,
        signal: step.signal,
        toolLimitMs: STEP_LIMIT_MS,
        heldElsewhere: true,
        hooks: { onToolEnd: ({ outcome: result, effect }) => ended.push({ ok: result.ok, content: result.content, read: effect === "read", parts: result.parts }) },
      },
      step.answer,
    );
    if (outcome.status === "paused") {
      const ask = askedOf(outcome.pending, runId, executionId);
      await convexMutation("spectraHarness:saveCheckpoint", { runId, executionId, state: JSON.parse(JSON.stringify(outcome.state)), pending: outcome.pending });
      await convexMutation("spectraRuns:updateStatus", {
        runId,
        executionId,
        status: outcome.pending.kind === "approval" ? "awaiting_confirmation" : "awaiting_resolution",
        outcome: "awaiting_input",
        ...(outcome.pending.kind === "approval" ? { approvalReasons: [ask.question.slice(0, 400)] } : { decision: "clarify" }),
      });
      await settle(false, { ask }, { waiting: true });
      return { state: "waiting", ask };
    }
    const last = ended.at(-1);
    if (!last) throw outcome.status === "failed" ? outcome.error : new Error("The step ended without a result.");
    // Work in a project on their computer waits for a go-ahead only a page there can give. The sentence says so without its code.
    const text = bounded(last.content.replace(/\bNOT_LET_IN: /g, ""));
    const artifacts = outcome.state.artifacts;
    const { landed } = await settle(last.ok, { ok: last.ok, text, artifacts, at: Date.now() }, last.read ? { answered: true } : {});
    // It said no, yet something was written: the assistant is told to look rather than to try again.
    if (!last.ok && landed) await settle(true, { ok: true, text, artifacts, at: Date.now() });
    return { state: "done", ok: last.ok, text, artifacts, ...picturesOf(last.parts) };
  } catch (error) {
    const { landed } = await settle(false, { ok: false, text: "This didn't go through.", artifacts: [], at: Date.now() }).catch(() => ({ landed: null }));
    if (landed === false) throw error;
    console.error("[assistants] a step ended without an answer", String(error).slice(0, 300));
    return { state: "uncertain" };
  }
}

/** The receipt has room for the start of a long answer. What was made and changed is always whole. */
const receiptText = (receipt: Receipt) => JSON.stringify("text" in receipt ? { ...receipt, text: receipt.text.slice(0, 4_000), artifacts: receipt.artifacts.slice(0, 8) } : receipt);

function askedOf(pending: PendingInput, runId: string, executionId: string): AskedInput {
  return {
    runId,
    executionId,
    toolCallId: pending.toolCallId,
    kind: pending.kind,
    question: pending.question,
    ...(pending.options?.length ? { options: pending.options } : {}),
    ...(pending.parts?.length ? { parts: pending.parts } : {}),
    ...(pending.allowText ? { allowText: true } : {}),
  };
}

type SavedStep = { executionId: string; state: LoopState | null; toolOperations: Record<string, string[]>; answer: InputAnswer | null };

/**
 * Takes a waiting step up again once the person's answer is recorded
 * (spectraHarness:answer). Null when the run isn't an assistant's.
 */
export async function finishStep(input: { clerkId: string; runId: string; executionId: string; timeZone?: string; signal?: AbortSignal }): Promise<StepOutcome | null> {
  const { runId, executionId } = input;
  const request = await convexQuery<object, { editId: string; state: string; assistantName: string } | null>("assistantGrants:requestOf", { runId });
  if (!request) return null;
  const [saved, { permissions }, { places }] = await Promise.all([
    convexQuery<object, SavedStep | null>("spectraHarness:load", { runId }),
    readRunPreferences(input.clerkId),
    readPlaces(input.clerkId),
  ]);
  if (!saved?.state || !saved.answer || saved.executionId !== executionId) throw new Error("HARNESS_INPUT_CHANGED: This was already answered.");
  await convexMutation("spectraRuns:claimExecution", { runId, executionId, workerId: `assistant:${crypto.randomUUID()}` });
  return takeStep({
    clerkId: input.clerkId,
    assistantName: request.assistantName,
    timeZone: input.timeZone ?? "UTC",
    permissions,
    places,
    editId: request.editId,
    runId,
    executionId,
    state: saved.state,
    answer: saved.answer,
    toolOperations: saved.toolOperations,
    signal: input.signal ?? AbortSignal.timeout(STEP_LIMIT_MS + 5_000),
  });
}
