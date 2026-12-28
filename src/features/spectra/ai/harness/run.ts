import { jsonSize, traceEvent, traceSpan } from "./run-trace";
import { SPECTRA_AGENT_ID } from "../../../../../shared/agents/builtin";
import {
  RUNTIME_NAMES,
  subscriptionModelCaller,
  subscriptionProviderFrom,
  runtimeOrderFor,
  withRuntimeChain,
  SUBSCRIPTION_STALL_MS,
  type RuntimeChainCaller,
  type RuntimeLink,
  type RuntimeName,
  type RuntimeTarget,
  type SubscriptionProvider,
  type UnreachableRuntime,
} from "./subscription-runtime";
import type { HarnessBackend } from "./backend";
import { modelThreadTitleWriter, type ThreadTitleWriter } from "./thread-title";
import { createCompactor } from "./compaction";
import {
  emptyLoopState,
  runHarnessLoop,
  type Compactor,
  type LoopBudgets,
  type LoopOutcome,
  type LoopState,
  type ModelCaller,
  ALREADY_READ_RESULT,
} from "./loop";
import { callSpectraModel, configuredContextWindow, createOpenRouterCaller, spectraModelContextWindow } from "./model";
import { permissionDecision, permissionSummary, type PermissionPrefs } from "./permissions";
import { environmentChange, environmentPrompt, sharedPrompt, type EnvironmentInput } from "./prompt";
import { SUMMARY_INSTRUCTIONS } from "./compaction";
import { handStep } from "./hand-step";
import type { HandStep } from "../../app-map/hand-places";
import { buildHarnessTools, createSession } from "./tools";
import { rememberTitle } from "./tools/shared";
import type { RunSource } from "./sources";
import type {
  AgentHandoff,
  AgentRef,
  AnyHarnessTool,
  ArtifactTouch,
  CarriedRead,
  HarnessContentPart,
  HarnessMessage,
  InputAnswer,
  PendingInput,
  Steer,
  TodoItem,
  ToolEffect,
  WidgetOutput,
} from "./types";

/*
 * One Spectra run: the system prompt and environment, this thread's history,
 * the loop, thread naming, compaction and durable bookkeeping, wired together.
 * Storage and transport arrive as a sink, so the same driver serves the app
 * (Convex) and the evals (in memory).
 */

export type HarnessEvent =
  | { type: "text"; delta: string }
  | { type: "text_reset"; text: string }
  | { type: "step_start"; id: string; label: string; effect: ToolEffect; work?: string; detail?: string; hand?: HandStep }
  | { type: "step_end"; id: string; ok: boolean; label: string; durationMs: number; detail?: string; change?: { added: number; removed: number } }
  | { type: "reasoning"; id: string; delta: string; done?: boolean }
  | { type: "artifact"; artifact: ArtifactTouch }
  /** Everything the run has read that its reply may cite, so far. */
  | { type: "sources"; sources: RunSource[] }
  | { type: "todos"; todos: TodoItem[] }
  | { type: "widget"; id: string; widget: WidgetOutput }
  /** Who the conversation is with: once at the start when it is an agent, and at every hand-off. */
  | { type: "agent"; agent: AgentRef; start?: true; handoff?: AgentHandoff }
  | { type: "visual_draft"; id: string; withdrawn?: true; kind?: "widget" | "code"; title?: string; workId?: string; path?: string; from?: number; text?: string }
  | { type: "ui_event"; key: string; payload?: Record<string, unknown> }
  | { type: "compacted"; summary: string }
  | { type: "input_required"; pending: PendingInput }
  | { type: "thread_title"; title: string; placeId?: string };

export type RunCheckpoint = {
  state: LoopState;
  status: "running" | "paused" | "completed" | "stopped" | "failed" | "yielded";
  /** The loop has nothing left to do unless the user sent something. */
  ending?: boolean;
};

export type HarnessSink = {
  /** Live events for the open client. Must not throw. */
  emit: (event: HarnessEvent) => void;
  /**
   * The durable checkpoint at a tool boundary (about one write per tool
   * call). Returns user messages sent while the run worked.
   */
  checkpoint: (checkpoint: RunCheckpoint) => Promise<{ steers?: Steer[] } | void>;
  /** The streamed reply, flushed about every 250 ms. */
  flushText?: (text: string) => Promise<void>;
};

export type HarnessRunInput = {
  runId: string;
  backend: HarnessBackend;
  sink: HarnessSink;
  signal: AbortSignal;
  /** The user's message for this run. */
  prompt: string;
  /** Images and files attached to the message, already as content parts. */
  attachments?: HarnessContentPart[];
  /** This thread's earlier turns, oldest first. Never other threads. */
  history?: HarnessMessage[];
  /** Course guides the thread's last run read: their results start this run's history. */
  carriedReads?: CarriedRead[];
  environment: Omit<EnvironmentInput, "permissions" | "timeZone"> & { timeZone?: string };
  /** The parts of the environment that change during a run, read again between the model's turns. */
  refreshEnvironment?: () => Promise<Pick<EnvironmentInput, "bridge" | "app"> | null>;
  permissions: PermissionPrefs;
  workspaceId?: string;
  /** The thread has no generated name yet. */
  wantTitle?: boolean;
  /** Resume a paused run with the user's answer. */
  resume?: { state: LoopState; answer?: InputAnswer };
  /** Continue after a crash or reload from the last checkpoint. */
  restore?: LoopState;
  callModel?: ModelCaller;
  /** The user's own choice of who runs the work. Unset is Spectra's model. */
  runtime?: RuntimeTarget & {
    provider?: unknown;
    /** What to try, in order, when the chosen runtime can't answer. Unset is Spectra's model. */
    then?: RuntimeName[];
    /** Each subscription's chosen model, for when the run moves to it. */
    models?: Partial<Record<SubscriptionProvider, string>>;
    /** Runtimes the person's computer said it can't reach as they sent. */
    unreachable?: UnreachableRuntime[];
  };
  titleWriter?: ThreadTitleWriter | null;
  /** The titles of the user's other conversations, read only when a title is written. */
  otherThreadTitles?: () => Promise<string[]>;
  compactor?: Compactor | null;
  budgets?: LoopBudgets;
  now?: () => number;
  textFlushMs?: number;
  /** Hand the run to a fresh worker at the next tool boundary. */
  shouldYield?: () => boolean;
};

export type HarnessRunResult = LoopOutcome & {
  durationMs: number;
  /**
   * A run that paused or handed off still names a thread that needs it; the
   * title is written after the run has durably paused, so the question is not
   * held back. Await it before the worker ends.
   */
  titling: Promise<void>;
  /** The agent changed its notes itself during this run. */
  memoryWritten: boolean;
  /** Reads to carry into the thread's next message (saved with the reply). */
  carriedReads: CarriedRead[];
  /** What the run read, in short, so the thread's next message knows what is already known. */
  readDigest?: string;
  /** Who answered last: the person's runtime, or the one the run moved to. */
  finishedWith: RuntimeName;
  /** The run left the person's runtime for the next in their order. */
  moved: boolean;
};

const TITLE_CONTEXT_MS = 250;

function userMessage(prompt: string, attachments?: HarnessContentPart[]): HarnessMessage {
  if (!attachments?.length) return { role: "user", content: prompt };
  return { role: "user", content: [{ type: "text", text: prompt }, ...attachments] };
}

export const modelSummariser = async ({ transcript, signal, runtime, instructions = SUMMARY_INSTRUCTIONS }: { transcript: string; signal: AbortSignal; runtime?: HarnessRunInput["runtime"]; instructions?: string }) => {
  const turn = await callSpectraModel({
    runtime,
    messages: [
      { role: "system", content: instructions },
      { role: "user", content: transcript },
    ],
    signal,
    // A summary needs care, not the run's full thinking.
    reasoning: "low",
    title: "Spectra compaction",
  });
  return turn.text;
};

export function defaultCompactor(runtime?: HarnessRunInput["runtime"]): Compactor {
  return createCompactor({
    contextWindow: configuredContextWindow() ?? (() => spectraModelContextWindow()),
    summarise: request => modelSummariser({ ...request, runtime }),
  });
}

/** Swallow bookkeeping failures: they never fail the run. */
async function quietly<T>(work: () => Promise<T> | T): Promise<T | undefined> {
  try {
    return await work();
  } catch {
    return undefined;
  }
}

export async function runHarness(input: HarnessRunInput): Promise<HarnessRunResult> {
  const now = input.now ?? Date.now;
  const started = now();
  const session = createSession({
    backend: input.backend,
    prompt: input.prompt,
    workspaceId: input.workspaceId,
    agents: input.environment.agents,
    places: input.environment.places,
    learner: input.environment.user?.role === "student",
    ...(input.permissions.suggestEdits ? { suggestEdits: true } : {}),
    ...(input.environment.app ? { app: input.environment.app } : {}),
    ...(input.environment.passport ? { passport: { app: input.environment.passport.app } } : {}),
    ...(input.environment.workChat?.role === "helper" ? { helper: true } : {}),
    // The environment's clock, moved on by the run's own: an eval's fixed day stays that day.
    now: () => (input.environment.now ?? started) + (now() - started),
  });
  const tools = buildHarnessTools(session);
  // Labels name what the user pointed at from the first step, without a read.
  const environment = input.environment;
  for (const item of [...(environment.recent ?? []), ...(environment.open ?? []), ...(environment.references ?? []), ...(environment.tray ?? []), ...(environment.work ? [environment.work] : []), ...(environment.selection?.in ? [environment.selection.in] : [])])
    rememberTitle(session, item.id, item.title, item.type);
  const environmentFor = (changed?: Pick<EnvironmentInput, "bridge" | "app">) =>
    environmentPrompt({
      ...input.environment,
      ...changed,
      timeZone: input.environment.timeZone ?? input.backend.timeZone,
      now: input.environment.now ?? started,
      permissions: permissionSummary(input.permissions),
    });
  const systemPrompt = sharedPrompt();
  let environmentText = environmentFor();
  const refreshEnvironment = input.refreshEnvironment;
  const changedEnvironment = refreshEnvironment
    ? async () => {
        const changed = await refreshEnvironment();
        if (!changed) return null;
        if (changed.app) session.app = changed.app;
        const before = environmentText;
        environmentText = environmentFor(changed);
        return environmentChange(before, environmentText);
      }
    : undefined;
  const emit = (event: HarnessEvent) => {
    try {
      input.sink.emit(event);
    } catch {
      // A dropped live event is recovered from the checkpoint.
    }
  };

  // A new thread is named beside the run; nothing waits for it. An unfiled one
  // is filed with its title, in the one place it is clearly about.
  const writeTitle = input.titleWriter === undefined ? modelThreadTitleWriter : input.titleWriter;
  const places = input.environment.here ? undefined : input.environment.places;
  const titling: Promise<void> =
    writeTitle && input.wantTitle
      ? Promise.race([
          input.otherThreadTitles?.().catch(() => []) ?? Promise.resolve([] as string[]),
          // The other names only help it differ; they never hold the name back.
          new Promise<string[]>((resolve) => setTimeout(() => resolve([]), TITLE_CONTEXT_MS)),
        ])
          .then((others) => {
            const focus = input.environment.open?.[0]?.title;
            return writeTitle(
              {
                prompt: input.prompt,
                ...(input.runtime ? { runtime: input.runtime } : {}),
                ...(places?.length ? { places } : {}),
                ...(focus ? { focus } : {}),
                ...(others.length ? { others } : {}),
              },
              AbortSignal.timeout(45_000),
            );
          })
          .then((named) => {
            if (!named?.title) return;
            const placeId = places?.some((place) => place.id === named.placeId) ? named.placeId : undefined;
            if (placeId && !session.workspaceId) session.workspaceId = placeId;
            emit({ type: "thread_title", title: named.title, ...(placeId ? { placeId } : {}) });
          })
          .catch(() => undefined)
      : Promise.resolve();

  // One stretch of reasoning is one part of the trace; anything else ends it.
  let thinkingCount = 0;
  let thinkingPart: string | null = null;
  const endThinking = () => {
    if (!thinkingPart) return;
    emit({ type: "reasoning", id: thinkingPart, delta: "", done: true });
    thinkingPart = null;
  };

  // Text flushes at most every ~250 ms; the client also gets every delta live.
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let latestText = "";
  const flushText = () => {
    flushTimer = null;
    if (input.sink.flushText) void quietly(() => input.sink.flushText!(latestText));
  };
  const scheduleFlush = () => {
    if (!input.sink.flushText || flushTimer) return;
    flushTimer = setTimeout(flushText, input.textFlushMs ?? 250);
  };

  let state: LoopState;
  if (input.resume) state = input.resume.state;
  else if (input.restore) state = input.restore;
  else {
    // The guides go in after the first message rather than last, so the thread's next run
    // finds them in the same place and the provider still has everything up to its new part.
    const [first, ...later] = input.history ?? [];
    const before = [...(first ? [first] : []), ...(await replayCarriedReads(tools, input.carriedReads, input.runId, input.signal)), ...later];
    state = emptyLoopState([...before, userMessage(input.prompt, input.attachments)]);
    state.environmentAt = before.length;
  }
  // The agent the run began with is kept on its state, so a resumed run builds the same prompt.
  if (!input.resume && !input.restore && input.environment.agent?.id)
    state.agentStart = { id: input.environment.agent.id, title: input.environment.agent.title };
  const latest = state.handoffs?.at(-1);
  session.agent = latest ? { id: latest.id, title: latest.title } : state.agentStart ?? { id: SPECTRA_AGENT_ID, title: "Spectra" };
  session.handoffs = state.handoffs?.length ?? 0;
  if (state.agentStart && !input.resume) emit({ type: "agent", agent: state.agentStart, start: true });
  latestText = state.text;
  let artifactsSeen = state.artifacts.length;
  let sourcesSeen = state.sources?.length ?? 0;
  const emitSources = (current: LoopState) => {
    const sources = current.sources ?? [];
    if (sources.length === sourcesSeen) return;
    sourcesSeen = sources.length;
    emit({ type: "sources", sources });
  };

  const provider = input.callModel ? null : subscriptionProviderFrom(input.runtime?.provider);
  const chain: RuntimeChainCaller | null = provider ? runtimeChain(provider, input, (from, to, reason) => {
    // One quiet line where the run moved; the reason is on hover.
    const id = `runtime-move:${from}:${to}`;
    const label = `Continued with ${RUNTIME_NAMES[to]}`;
    emit({ type: "step_start", id, label, effect: "read", detail: reason });
    emit({ type: "step_end", id, ok: true, label, durationMs: 0, detail: reason });
  }) : null;
  const baseCaller = input.callModel ?? chain ?? createOpenRouterCaller(input.runtime?.reasoning);
  traceEvent("run.harness_start", {
    runtime: provider ?? "openrouter",
    preference: input.runtime?.provider,
    systemChars: systemPrompt.length + environmentText.length,
    toolCount: tools.length,
    priorMessages: state.messages.length,
    resumed: Boolean(input.resume || input.restore),
    promptChars: input.prompt.length,
  });
  let modelCallIndex = 0;
  const tracedCaller: ModelCaller = async (call) => {
    const index = ++modelCallIndex;
    const started = Date.now();
    let firstText: number | undefined;
    let firstReasoning: number | undefined;
    let firstDraft: number | undefined;
    let reasoningChars = 0;
    traceEvent("model.send", {
      index,
      messages: call.messages.length,
      promptChars: jsonSize(call.messages),
      toolSchemaChars: jsonSize(call.tools),
      toolChoice: call.toolChoice,
    });
    try {
      const turn = await baseCaller({
        ...call,
        onText: (delta) => {
          firstText ??= Date.now() - started;
          call.onText(delta);
        },
        onReasoning: (delta) => {
          firstReasoning ??= Date.now() - started;
          reasoningChars += delta.length;
          call.onReasoning?.(delta);
        },
        onToolDraft: (draft) => {
          firstDraft ??= Date.now() - started;
          call.onToolDraft?.(draft);
        },
        onAlive: () => call.onAlive?.(),
      });
      traceEvent("model.end", {
        index,
        ms: Date.now() - started,
        firstText,
        firstReasoning,
        firstDraft,
        reasoningChars,
        textChars: turn.text.length,
        toolCalls: turn.toolCalls.map((tool) => ({ name: tool.name, argChars: tool.arguments.length })),
        finishReason: turn.finishReason,
        model: turn.model,
        provider: turn.provider,
        usage: turn.usage,
      });
      return turn;
    } catch (error) {
      traceEvent("model.error", {
        index,
        ms: Date.now() - started,
        error: error instanceof Error ? error.message.slice(0, 300) : "unknown",
      });
      throw error;
    }
  };

  const baseCompactor = input.compactor === undefined ? defaultCompactor(input.runtime) : (input.compactor ?? undefined);
  const outcome = await runHarnessLoop(
    state,
    {
      systemPrompt,
      environment: () => environmentText,
      ...(changedEnvironment ? { environmentChange: changedEnvironment } : {}),
      tools,
      callModel: tracedCaller,
      policy: (effect, category, area) => permissionDecision(effect, category, input.permissions, area),
      runId: input.runId,
      signal: input.signal,
      budgets: input.budgets,
      // A CLI thinking at high effort can be quiet for minutes; its own idle limit decides when it has gone.
      ...(provider ? { stallLimitMs: SUBSCRIPTION_STALL_MS } : {}),
      compact: baseCompactor
        ? (request) => traceSpan("compact.check", { messages: request.messages.length }, () => baseCompactor(request))
        : undefined,
      now,
      shouldYield: input.shouldYield,
      hooks: {
        onText: (delta) => {
          latestText += delta;
          endThinking();
          emit({ type: "text", delta });
          scheduleFlush();
        },
        onTextReset: (text) => {
          latestText = text;
          emit({ type: "text_reset", text });
          scheduleFlush();
        },
        onToolStart: (step) => {
          traceEvent("tool.start", { id: step.call.id, name: step.call.name, argChars: step.call.arguments.length, effect: step.effect });
          if (step.tool?.quiet) return;
          endThinking();
          const work = step.args ? step.tool?.shows?.(step.args) : undefined;
          const hand = step.refused ? undefined : handStep(step.call.name, step.args);
          emit({ type: "step_start", id: step.call.id, label: step.label, effect: step.effect, ...(work ? { work } : {}), ...(hand ? { hand } : {}) });
        },
        onToolLabel: (step) => {
          if (!step.tool?.quiet) emit({ type: "step_start", id: step.call.id, label: step.label, effect: step.effect });
        },
        onReasoning: (delta: string) => {
          if (!delta) return;
          if (!thinkingPart) {
            thinkingCount += 1;
            thinkingPart = `thinking:${started}:${thinkingCount}`;
          }
          emit({ type: "reasoning", id: thinkingPart, delta });
        },
        onToolDraft: (draft) => {
          endThinking();
          emit({ type: "step_start", id: draft.id, label: draft.label, effect: "write" });
        },
        onVisualDraft: (draft) => emit({ type: "visual_draft", ...draft }),
        onToolEnd: (step) => {
          traceEvent("tool.end", {
            id: step.call.id,
            name: step.call.name,
            ok: step.outcome.ok,
            ms: step.durationMs,
            code: (step.outcome as { code?: unknown }).code,
            ...(step.outcome.ok ? {} : { error: String((step.outcome as { content?: unknown }).content ?? "").slice(0, 600) }),
            resultChars: jsonSize(step.outcome),
          });
          if (step.tool?.quiet) return;
          const label = step.outcome.doneLabel ?? step.label;
          emit({
            type: "step_end",
            id: step.call.id,
            ok: step.outcome.ok,
            label,
            durationMs: step.durationMs,
            ...(step.outcome.ok && step.outcome.change ? { change: step.outcome.change } : {}),
          });
        },
        onTodos: (todos) => emit({ type: "todos", todos }),
        onWidget: (widget, step) => emit({ type: "widget", id: step.call.id, widget }),
        onHandoff: (handoff) => emit({ type: "agent", agent: { id: handoff.id, title: handoff.title }, handoff }),
        onUiEvents: (events) => {
          for (const event of events) emit({ type: "ui_event", key: event.key, payload: event.payload });
        },
        onCompacted: (summary) => {
          traceEvent("compact.done", { summaryChars: summary.length });
          emit({ type: "compacted", summary });
        },
        onPause: (pending) => emit({ type: "input_required", pending }),
        checkpoint: async (current, info) => {
          for (const touch of current.artifacts.slice(artifactsSeen)) emit({ type: "artifact", artifact: touch });
          // Later touches of a known artifact update its card in place.
          artifactsSeen = current.artifacts.length;
          emitSources(current);
          const result = await traceSpan("checkpoint", { stateChars: jsonSize(current) }, () =>
            quietly(() => input.sink.checkpoint({ state: current, status: "running", ...(info?.ending ? { ending: true } : {}) })),
          );
          return result ?? undefined;
        },
      },
    },
    input.resume?.answer,
  );

  chain?.dispose?.();
  traceEvent("run.loop_end", { status: outcome.status, turns: outcome.state.turns, modelCalls: modelCallIndex });
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  latestText = outcome.state.text;
  if (input.sink.flushText) await quietly(() => input.sink.flushText!(latestText));
  for (const touch of outcome.state.artifacts.slice(artifactsSeen)) emit({ type: "artifact", artifact: touch });
  emitSources(outcome.state);

  const status: RunCheckpoint["status"] =
    outcome.status === "paused" ? "paused" : outcome.status;
  endThinking();
  await traceSpan("checkpoint.final", { stateChars: jsonSize(outcome.state) }, () =>
    quietly(() => input.sink.checkpoint({ state: outcome.state, status })),
  );
  traceEvent("run.harness_end", { status: outcome.status, ms: now() - started });
  return {
    ...outcome,
    durationMs: now() - started,
    titling,
    memoryWritten: session.memoryWritten === true,
    carriedReads: carriedReadsOf(tools, outcome.state.messages, outcome.state.artifacts),
    readDigest: readDigestOf(tools, outcome.state.messages),
    finishedWith: chain?.finishedWith() ?? (provider ?? "spectra"),
    moved: Boolean(chain && chain.finishedWith() !== provider),
  };
}

const DIGEST_READS = 10;
const DIGEST_RESULT_CHARS = 360;
const DIGEST_WEB_CHARS = 1_000;
export const DIGEST_CHARS = 3_200;

const squash = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/**
 * What this run read, in short: each read's call and the start of what it found
 * (titles, ids). It goes with the reply, so a follow-up in the thread knows what
 * is already known and reads again only what it needs to.
 */
/**
 * A web search in short: every source it found (id, title, address), which is
 * what a follow-up needs to cite them or read one again, instead of a cut
 * after the first snippet that left it searching the same thing again.
 */
function webDigest(content: string) {
  const sources = [...content.matchAll(/^\[source ([^\]]+)\] (.+)$/gm)].map((match) => `[source ${match[1]}] ${squash(match[2] ?? "", 150)}`);
  if (!sources.length) return squash(content, DIGEST_RESULT_CHARS);
  return squash(sources.slice(0, 8).join("; "), DIGEST_WEB_CHARS);
}

export function readDigestOf(tools: readonly AnyHarnessTool[], messages: readonly HarnessMessage[]): string | undefined {
  const reads = new Map<string, AnyHarnessTool>();
  for (const tool of tools) {
    if (tool.quiet || tool.carry) continue;
    reads.set(tool.name, tool);
  }
  const calls = new Map<string, { name: string; args: string }>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.tool_calls ?? []) {
      const tool = reads.get(call.function.name);
      if (!tool) continue;
      let effect: string;
      try {
        effect = typeof tool.effect === "function" ? tool.effect(JSON.parse(call.function.arguments || "{}")) : tool.effect;
      } catch {
        continue;
      }
      if (effect === "read") calls.set(call.id, { name: call.function.name, args: call.function.arguments });
    }
  }
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (message.role !== "tool") continue;
    const call = calls.get(message.tool_call_id);
    const content = typeof message.content === "string" ? message.content : "";
    if (!call || !content || content === ALREADY_READ_RESULT || content.startsWith(`${call.name} failed`) || content.startsWith(`${call.name} did not finish`)) continue;
    const key = `${call.name}:${call.args}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${call.name} ${squash(call.args, 160)}: ${call.name === "web_search" ? webDigest(content) : squash(content, DIGEST_RESULT_CHARS)}`);
  }
  if (!lines.length) return undefined;
  const kept = lines.slice(-DIGEST_READS);
  let digest = kept.join("\n");
  while (digest.length > DIGEST_CHARS && kept.length > 1) digest = (kept.shift(), kept.join("\n"));
  return digest.slice(0, DIGEST_CHARS);
}

const MAX_CARRIED_READS = 4;
const CARRIED = "carried-";
const CARRIED_RESULT_CHARS = 24_000;
/** A carried artifact is read as the message starts; one that takes longer is left for the model to read. */
const CARRIED_READ_MS = 2_500;
const AS_IT_IS_NOW = "(Read just before this message, so this is how it stands now.)\n";

/** The carried reads this run's transcript holds, newest last, each once. */
export function carriedReadsOf(tools: readonly AnyHarnessTool[], messages: readonly HarnessMessage[], touched: readonly ArtifactTouch[] = []): CarriedRead[] {
  const latest = new Map(tools.flatMap((tool) => (tool.carryLatest ? [[tool.name, tool.carryLatest] as const] : [])));
  const carried = new Set([...tools.filter((tool) => tool.carry).map((tool) => tool.name), ...latest.keys()]);
  // What the thread was given to begin with stays with it; the same read made by a run does not.
  const given = new Set(tools.filter((tool) => tool.carryGiven).map((tool) => tool.name));
  if (!carried.size && !given.size) return [];
  const calls = new Map<string, CarriedRead>();
  const answered = new Set<string>();
  for (const message of messages) {
    if (message.role === "tool") answered.add(message.tool_call_id);
  }
  const reads: CarriedRead[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.tool_calls ?? []) {
      const kept = carried.has(call.function.name) || (given.has(call.function.name) && call.id.startsWith(CARRIED));
      if (!kept || !answered.has(call.id)) continue;
      calls.set(call.id, { name: call.function.name, arguments: call.function.arguments });
    }
  }
  for (const message of messages) {
    if (message.role !== "tool") continue;
    const read = calls.get(message.tool_call_id);
    if (!read || message.content === ALREADY_READ_RESULT || message.content.startsWith(`${read.name} failed`)) continue;
    const at = reads.findIndex((row) => row.name === read.name && row.arguments === read.arguments);
    if (at >= 0) reads.splice(at, 1);
    reads.push(read);
  }
  // What it made or changed is what the next message is most likely about, whether or not it read it back.
  if (latest.has("read_artifact"))
    for (const artifact of touched) {
      if (artifact.action === "referenced") continue;
      const whole = JSON.stringify({ id: artifact.id });
      const at = reads.findIndex((read) => read.name === "read_artifact" && read.arguments === whole);
      if (at >= 0) reads.splice(at, 1);
      reads.push({ name: "read_artifact", arguments: whole });
    }
  const left = new Map(latest);
  const kept = reads.toReversed().filter((read) => {
    const room = left.get(read.name);
    if (room === undefined) return true;
    left.set(read.name, room - 1);
    return room > 0;
  });
  return kept.slice(0, MAX_CARRIED_READS).toReversed();
}

/**
 * The thread's carried reads, run again and placed as earlier calls, so the model
 * has the guide it read for the last message and doesn't read it once more.
 */
async function replayCarriedReads(
  tools: readonly AnyHarnessTool[],
  reads: readonly CarriedRead[] | undefined,
  runId: string,
  signal: AbortSignal,
): Promise<HarnessMessage[]> {
  const replays = (reads ?? []).slice(-MAX_CARRIED_READS).map(async (read, index): Promise<HarnessMessage[]> => {
    const tool = tools.find((candidate) => candidate.name === read.name && (candidate.carry || candidate.carryLatest || candidate.carryGiven));
    if (!tool) return [];
    const now = Boolean(tool.carryLatest);
    try {
      const raw = JSON.parse(read.arguments) as Record<string, unknown>;
      const args = tool.parse ? tool.parse(raw) : raw;
      const id = `${CARRIED}${index}`;
      const outcome = await tool.execute(args, { signal: now ? AbortSignal.any([signal, AbortSignal.timeout(CARRIED_READ_MS)]) : signal, runId, toolCallId: id });
      if (!outcome.ok || !outcome.content) return [];
      // A long artifact is read part by part, as the question needs it.
      if (now && outcome.content.length > CARRIED_RESULT_CHARS) return [];
      const content = now ? `${AS_IT_IS_NOW}${outcome.content}` : outcome.content.length > CARRIED_RESULT_CHARS ? `${outcome.content.slice(0, CARRIED_RESULT_CHARS)}
… (cut short)` : outcome.content;
      return [
        { role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name: read.name, arguments: read.arguments } }] },
        { role: "tool", tool_call_id: id, content },
      ];
    } catch {
      // A read that no longer parses or runs is simply not carried.
      return [];
    }
  });
  return (await Promise.all(replays)).flat();
}

/**
 * The person's runtime, then the order they set for when it can't answer.
 * A forced runtime (SPECTRA_AI_RUNTIME) runs alone.
 */
function runtimeChain(
  provider: SubscriptionProvider,
  input: HarnessRunInput,
  onMove: (from: RuntimeName, to: RuntimeName, reason: string) => void,
): RuntimeChainCaller {
  const { order, skipped } = runtimeOrderFor(provider, input.runtime?.then ?? ["spectra"], input.runtime?.unreachable ?? []);
  if (skipped) onMove(skipped.from, skipped.to, skipped.reason);
  const links: RuntimeLink[] = order.map((runtime) => ({
    runtime,
    make: () =>
      runtime === "spectra"
        ? createOpenRouterCaller(input.runtime?.reasoning)
        : subscriptionModelCaller(runtime, {
            ...input.runtime,
            model: runtime === provider ? input.runtime?.model : input.runtime?.models?.[runtime],
          }),
  }));
  return withRuntimeChain(links, { onMove });
}
