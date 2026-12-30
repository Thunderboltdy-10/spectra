import { jsonSize, traceEvent, traceSpan } from "./run-trace";
import { SPECTRA_AGENT_ID } from "../../../../../shared/agents/builtin";
import { answeringAi, firstOf, roomOf, type ChosenRuntime, type Standing } from "./answering";
import type { Answerer, Move } from "../../../../../shared/model-switch";
import type { SessionPorts } from "./session-runtime";
import type { TalkPort } from "./spectra-caller";
import { computerStepLabel } from "./tools/computer";
import type { HarnessBackend } from "./backend";
import { modelThreadTitleWriter, type ThreadTitleWriter } from "./thread-title";
import { createCompactor } from "./compaction";
import {
  emptyLoopState,
  messagesForModel,
  runHarnessLoop,
  type Compactor,
  type AnsweredBy,
  type LoopBudgets,
  type LoopOutcome,
  type LoopState,
  type ModelCaller,
  ALREADY_READ_RESULT,
} from "./loop";
import { callSpectraModel } from "./model";
import { closedAreas, permissionDecision, permissionSummary, type PermissionPrefs } from "./permissions";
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
import { commandRan } from "../../device-jobs/command-ran";
import type { Ran } from "../../../../../shared/ran";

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
  | { type: "step_end"; id: string; ok: boolean; label: string; durationMs: number; detail?: string; change?: { added: number; removed: number }; /** The end of what a command printed. */ output?: string; /** What ran by itself for it; `noted` when the tool already kept it (device-jobs/ask.ts). */ ran?: Ran; noted?: true }
  | { type: "reasoning"; id: string; delta: string; done?: boolean }
  | { type: "artifact"; artifact: ArtifactTouch }
  /** Everything the run has read that its reply may cite, so far. */
  | { type: "sources"; sources: RunSource[] }
  | { type: "todos"; todos: TodoItem[] }
  | { type: "widget"; id: string; widget: WidgetOutput }
  /** Who the conversation is with: once at the start when it is an agent, and at every hand-off. */
  | { type: "agent"; agent: AgentRef; start?: true; handoff?: AgentHandoff }
  /** Who writes the reply: once as the run begins, and wherever that changes. */
  | { type: "answering"; by: Answerer; move?: Move }
  | { type: "visual_draft"; id: string; withdrawn?: true; kind?: "widget" | "code" | "work"; workType?: string; title?: string; workId?: string; path?: string; from?: number; text?: string; whole?: true }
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
  /** A schedule's run: the few tools it has (tools/index.ts). */
  schedule?: { mail: boolean };
  /** The thread has no generated name yet. */
  wantTitle?: boolean;
  /** Resume a paused run with the user's answer. */
  resume?: { state: LoopState; answer?: InputAnswer };
  /** Continue after a crash or reload from the last checkpoint. */
  restore?: LoopState;
  callModel?: ModelCaller;
  /** The user's own choice of who runs the work. Unset is Spectra's model. */
  runtime?: ChosenRuntime;
  /**
   * The thread's own conversation with Codex or Claude, kept on the person's
   * computer. Unset: each message starts one from the transcript.
   */
  computer?: Omit<SessionPorts, "runId" | "link" | "coding">;
  /** The thread's own conversation with Spectra AI, kept by Spectra. Unset: each message starts one from the transcript. */
  talk?: TalkPort;
  /** What was heard of somebody's limit, for the next run to know. */
  onStanding?: (news: Standing) => void;
  /** The person sent a message that waits to join the run. */
  steerWaiting?: () => boolean;
  /** Whether a run that was cut off was stopped by the person, not taken over by another worker. */
  stoppedByPerson?: () => Promise<boolean>;
  titleWriter?: ThreadTitleWriter | null;
  /** The titles of the user's other conversations, read only when a title is written. */
  otherThreadTitles?: () => Promise<string[]>;
  compactor?: Compactor | null;
  budgets?: LoopBudgets;
  now?: () => number;
  textFlushMs?: number;
  /** Hand the run to a fresh worker at the next tool boundary. */
  shouldYield?: () => boolean;
  /** The person wants another model at once: the same, but where it is now. */
  changeNow?: AbortSignal;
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
  /** Who answered, whose place it took, and where that changed on the way. */
  answered: AnsweredBy;
};

const TITLE_CONTEXT_MS = 250;
/** Moves kept with one reply. A run that changes hands more often than this is told by its last one. */
const MOVES_KEPT = 12;

/** What is kept of a command's output with its step; all of it stays on the computer. */
const OUTPUT_CHARS = 4_000;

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
    contextWindow: () => roomOf(firstOf(runtime)),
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
    closed: closedAreas(input.permissions),
    ...(input.environment.app ? { app: input.environment.app } : {}),
    ...(input.environment.passport ? { passport: { app: input.environment.passport.app } } : {}),
    ...(input.environment.workChat?.role === "helper" ? { helper: true } : {}),
    ...(input.schedule ? { schedule: input.schedule } : {}),
    // The environment's clock, moved on by the run's own: an eval's fixed day stays that day.
    now: () => (input.environment.now ?? started) + (now() - started),
  });
  const emit = (event: HarnessEvent) => {
    try {
      input.sink.emit(event);
    } catch {
      // A dropped live event is recovered from the checkpoint.
    }
  };
  let latestText = "";
  const moves: Move[] = [...((input.resume?.state ?? input.restore)?.answered?.moves ?? [])];
  const ai = answeringAi(input, (move) => answersNow({ ...move, at: latestText.length }));
  const answered = (): AnsweredBy => {
    const instead = ai.instead();
    return { by: ai.who(), ...(instead ? { instead } : {}), ...(input.runtime?.choice ? { choice: input.runtime.choice } : {}), moves };
  };
  /** The page draws one quiet line where the one who answers changed. */
  const answersNow = (move?: Move) => {
    if (move && moves.length < MOVES_KEPT) moves.push(move);
    emit({ type: "answering", by: move?.to ?? ai.who(), ...(move ? { move } : {}) });
  };
  // Its own tools for the person's computer, for as long as the one that answers has them.
  if (ai.computer) {
    session.coding = ai.computer.guide;
    Object.defineProperty(session, "computer", { get: ai.computer.now });
  }
  const tools = buildHarnessTools(session);
  // Labels name what the user pointed at from the first step, without a read.
  const environment = input.environment;
  for (const item of [...(environment.recent ?? []), ...(environment.open ?? []), ...(environment.references ?? []), ...(environment.tray ?? []), ...(environment.work ? [environment.work] : []), ...(environment.selection?.in ? [environment.selection.in] : [])])
    rememberTitle(session, item.id, item.title, item.type);
  const environmentFor = (changed?: Pick<EnvironmentInput, "bridge" | "app">) =>
    environmentPrompt({
      ...input.environment,
      ...changed,
      ...(input.permissions.rows.library === "off" ? { recent: undefined, proposals: undefined } : {}),
      timeZone: input.environment.timeZone ?? input.backend.timeZone,
      now: input.environment.now ?? started,
      permissions: permissionSummary(input.permissions),
    });
  const systemPrompt = ai.computer?.guide.known ? `${sharedPrompt()}\n\n${ai.computer.guide.text()}` : sharedPrompt();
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
    const before = [...(first ? [first] : []), ...(ai.remembers ? [] : await replayCarriedReads(tools, input.carriedReads, input.runId, input.signal)), ...later];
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
  answersNow(ai.opening ? { ...ai.opening, at: latestText.length } : undefined);
  let artifactsSeen = state.artifacts.length;
  let sourcesSeen = state.sources?.length ?? 0;
  const emitSources = (current: LoopState) => {
    const sources = current.sources ?? [];
    if (sources.length === sourcesSeen) return;
    sourcesSeen = sources.length;
    emit({ type: "sources", sources });
  };

  traceEvent("run.harness_start", {
    runtime: ai.who().maker,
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
      const turn = await ai.call({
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

  const stepsBegan = new Map<string, number>();
  const baseCompactor = input.compactor === undefined ? defaultCompactor(input.runtime) : (input.compactor ?? undefined);
  const outcome = await runHarnessLoop(
    state,
    {
      systemPrompt,
      environment: () => environmentText,
      ...(changedEnvironment ? { environmentChange: changedEnvironment } : {}),
      tools,
      callModel: tracedCaller,
      decide: (call) => permissionDecision(call.effect, call.category, input.permissions, call.area),
      runId: input.runId,
      signal: input.signal,
      budgets: input.budgets ?? ai.budgets,
      // Read anew for every turn: who answers may have changed.
      get stallLimitMs() {
        return ai.stallLimitMs();
      },
      compact: baseCompactor
        ? // A conversation kept on their computer is summed up there, at the same length.
          (request) => (ai.keeps() ? Promise.resolve(null) : traceSpan("compact.check", { messages: request.messages.length }, () => baseCompactor(request)))
        : undefined,
      now,
      shouldYield: input.shouldYield,
      ...(input.changeNow ? { changeNow: input.changeNow } : {}),
      ...(input.schedule ? { nobodyThere: true } : {}),
      ...(input.permissions.unread ? { permissionsUnread: true } : {}),
      ...(input.steerWaiting ? { steerWaiting: input.steerWaiting } : {}),
      hooks: {
        onText: (delta) => {
          latestText += delta;
          endThinking();
          emit({ type: "text", delta });
          scheduleFlush();
        },
        onTextReset: (text) => {
          latestText = text;
          // What was taken out took the place of a change within it along.
          moves.forEach((move, index) => void (move.at > text.length && (moves[index] = { ...move, at: text.length })));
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
          // What it makes and what it is called are known already: the cursor can set off while the words are written.
          const hand = handStep(draft.name, draft.args);
          emit({ type: "step_start", id: draft.id, label: draft.label, effect: "write", ...(hand?.kind ? { hand } : {}) });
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
            ...(step.outcome.ran ? { ran: step.outcome.ran, /* What it looked at came after the device's own note, so it is noted again with it. */ ...(step.outcome.ran.pictures ? {} : { noted: true as const }) } : {}),
          });
        },
        onComputerStep: (step) => {
          endThinking();
          const id = `computer:${step.id}`;
          const label = computerStepLabel(step);
          if (step.state === "running") {
            stepsBegan.set(id, now());
            emit({ type: "step_start", id, label, effect: step.kind === "edit" || step.kind === "command" ? "write" : "read" });
            return;
          }
          const change = step.files?.reduce((sum, file) => ({ added: sum.added + (file.added ?? 0), removed: sum.removed + (file.removed ?? 0) }), { added: 0, removed: 0 });
          const durationMs = now() - (stepsBegan.get(id) ?? now());
          const output = step.tail?.trim() ? step.tail.slice(-OUTPUT_CHARS) : undefined;
          emit({
            type: "step_end",
            id,
            ok: step.state === "done" || step.state === "denied",
            label,
            durationMs,
            ...(change && (change.added || change.removed) ? { change } : {}),
            ...(output ? { output } : {}),
            ...(step.kind === "command" && step.state !== "denied" ? { ran: commandRan(step, durationMs, output) } : {}),
          });
          stepsBegan.delete(id);
        },
        onTodos: (todos) => emit({ type: "todos", todos }),
        onWidget: ({ id, ...widget }) => emit({ type: "widget", id, widget }),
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
          if (ai.computer) current.agentLink = ai.computer.link();
          current.answered = answered();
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

  // Stop ends what is running there too. A run another worker took over goes on, and so does its program.
  if (outcome.status === "stopped" && ((await quietly(() => input.stoppedByPerson?.() ?? true)) ?? false)) await ai.stop();
  if (outcome.status === "yielded" && input.changeNow?.aborted) await ai.stop();
  if (ai.computer && outcome.status !== "completed") outcome.state.agentLink = ai.computer.link();
  outcome.state.answered = answered();
  await quietly(() => ai.settle(messagesForModel({ role: "system", content: systemPrompt }, environmentText, outcome.state)));
  ai.dispose();
  await Promise.allSettled([...session.begun.values()].flat().map(({ made }) => made));
  await quietly(() => input.backend.dropBegun?.() ?? Promise.resolve());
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
    readDigest: withComputerWork(readDigestOf(tools, outcome.state.messages), outcome.state.did),
    answered: outcome.state.answered,
  };
}

/** What was done on the computer goes with the reply too, for an AI that takes the conversation over. */
const DID_CHARS = 1_200;
function withComputerWork(digest: string | undefined, did: readonly string[] | undefined) {
  if (!did?.length) return digest;
  let kept = [...did];
  while (kept.length > 1 && kept.join("\n").length > DID_CHARS) kept = kept.slice(1);
  return [digest, `Done on the person's computer:\n${kept.join("\n").slice(0, DID_CHARS)}`].filter(Boolean).join("\n");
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
