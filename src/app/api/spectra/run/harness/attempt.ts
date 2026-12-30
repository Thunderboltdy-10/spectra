import { openRunRelay } from "@/features/spectra/ai/harness/run-relay";
import { splitNextSteps } from "@/features/spectra/ai/next-steps";
import { modelMemoryReflector, worthReflecting, type ReflectionRequest } from "@/features/spectra/ai/harness/memory-reflection";
import type { MemoryChangeResult } from "../../../../../../shared/memory-files";
import { traceEvent, withRunTrace } from "@/features/spectra/ai/harness/run-trace";
import { createRunItem } from "@/features/spectra/actions/protocol";
import { FITS_ANY_WINDOW, MAIN_CHAT, WORK_NOTES_INSTRUCTIONS, estimateTokens, notesMessage, summaryWithFiles, threadFold, threadFoldTranscript, threadRoom } from "@/features/spectra/ai/harness/compaction";
import { modelSummariser, runHarness, type HarnessEvent, type RunCheckpoint } from "@/features/spectra/ai/harness/run";
import { subscriptionProviderFrom } from "@/features/spectra/ai/harness/subscription-runtime";
import { whenAgain } from "../../../../../../shared/model-switch";
import { orderOf, RuntimeOrderExhaustedError, type UnreachableRuntime } from "@/features/spectra/ai/harness/who-answers";
import { aiOf, firstOf, roomOf, type ChosenRuntime, type Standing } from "@/features/spectra/ai/harness/answering";
import { beginsAfresh } from "@/features/spectra/ai/harness/session-runtime";
import { answeredLabel, type AnsweredBy, type LoopState } from "@/features/spectra/ai/harness/loop";
import { NotLetInError, ProjectAwayError, RunStalledError } from "@/features/spectra/ai/harness/types";
import { forThread, threadAllowLabel, withThreadAllows } from "@/features/spectra/ai/harness/permissions";
import { isPermissionCategory } from "@/features/spectra/settings/schema/ai-permissions";
import { citedSources, mergeSources, withoutCitations } from "@/features/spectra/ai/harness/sources";
import { partsOf, pickedKey } from "../../../../../../shared/questions";
import { forCode, modeFor, type Permissions } from "../../../../../../shared/permissions";
import type { HarnessRunInput } from "@/features/spectra/ai/harness/run";
import { CODE_AVAILABLE } from "@/features/spectra/code/projects/available";
import type { EnvironmentProject } from "@/features/spectra/ai/harness/prompt";
import type { ArtifactTouch, HarnessMessage, InputAnswer, PendingInput, Steer } from "@/features/spectra/ai/harness/types";
import { SPECTRA_RUN_HEARTBEAT_INTERVAL_MS, SPECTRA_RUN_QUIET_HEARTBEAT_MS } from "@/features/spectra/ai/run-lease";
import { runLog, withSpectraRunLog } from "@/features/spectra/ai/run-log";
import { mainRunModel, runUsageSnapshot, withRunUsageLedger } from "@/features/spectra/ai/run-usage";
import { countedSideWork, mayUseAi } from "@/features/spectra/ai/side-usage";
import { plainEmphasis } from "@/features/spectra/ai/inline-emphasis";
import type { PreparedAttachment, ResultAction, RunPointers, Surface } from "./contract";
import { isMaker, MAKER_NAME, onPlan, usualOf, writeChoice, type Maker } from "../../../../../../shared/models";
import { changedFiles, undoOf } from "./folder-undo";
import { AGENT_UNAVAILABLE, AgentUnavailableError, loadAgent, readAgentCandidates, readAgentInstructions, readThreadSummary, routeRequest, type LoadedAgent, type ThreadSummary } from "./agents";
import type { MarkerClass } from "../../../../../../shared/agents/builtin";
import { loadRunAttachments, prepareStoredAttachments, type StoredAttachment } from "./attachments";
import { ConvexHarnessBackend } from "./convex-backend";
import {
  EMPTY_HISTORY,
  attachmentParts,
  buildEnvironment,
  environmentRefresher,
  readRunPreferences,
  preferencesForOrigin,
  preferencesForThread,
  type RunOrigin,
  readThreadHistory,
  handoffImages,
  forAnswerer,
  saidSince,
  validTimeZone,
  type ThreadHistory,
  readMemoryHead,
  readPlaces,
} from "./environment";
import { forgetDeletedThreads } from "./agent-forgets";
import { helperAsks, readWorkChat, reportBack, type WorkChat } from "./helpers";
import { talkPort } from "./talk";
import { workRecord } from "./works";
import { mutate, query } from "./io";
import { ranKey, ranNotes } from "@/features/spectra/device-jobs/ran-notes";
import {
  coalesceTextDeltas,
  latestCard,
  legacyEventForRunItem,
  protocolItemForLegacyEvent,
  publicError,
  saveAssistantMessage,
  streamCard,
} from "./report";
import { awaitedUiOperation, cancelUiObservation, notifyUiObservation } from "./ui-observation";

/*
 * One attempt of a Spectra run on the server: claim the lease, build the
 * environment, run the harness loop, and keep Convex in step. Live events go
 * to the open client and, batched, to the run's durable event log, so every
 * view (chat, side panel, Live Dock) shows the same progress after a reload.
 *
 * Bookkeeping never fails a run: event writes, titles and memory signals are
 * best effort. The only terminal failure is the model being unreachable.
 */

/** A serverless route stops at 300 s; hand the run on well before that. */
const YIELD_AFTER_MS = 230_000;
/** Who the saved reply was with: the agent it began with and each hand-off, where among its words. */
function agentRecord(state: LoopState) {
  return {
    ...(state.agentStart ? { agentStart: state.agentStart } : {}),
    ...(state.handoffs?.length ? { handoffs: state.handoffs } : {}),
  };
}

/** One small model call against the notes as they are now, after the reply went out. */
async function reflectOnRun(actorClerkId: string, runId: string, request: Omit<ReflectionRequest, "head">) {
  try {
    const head = await readMemoryHead(actorClerkId, request.place?.id);
    if (!head.enabled) return;
    const changes = await modelMemoryReflector({ ...request, head }, AbortSignal.timeout(45_000));
    for (const change of changes)
      await mutate<unknown & object, MemoryChangeResult>("spectraMemory:update", { actorClerkId, runId, ...change });
  } catch (error) {
    runLog().warn("spectra.harness.memory_reflection", { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Something the person typed into their notes on Profile: filed by the same
 * small call, with their own runtime (their AI subscription when they chose
 * one), and written as theirs. No thread, no run: it only changes the notes.
 */
export async function tellMemory(actorClerkId: string, said: string): Promise<{ ok: boolean; saved: number; message: string }> {
  const [preferences, head] = await Promise.all([readRunPreferences(actorClerkId), readMemoryHead(actorClerkId)]);
  if (!head.enabled) return { ok: false, saved: 0, message: "Memory is turned off in Settings." };
  const runtime = await runtimeFor(actorClerkId, preferences.runtime);
  const changes = aiOf(firstOf(runtime)).theirPlan || (await mayUseAi())
    ? await countedSideWork(() => modelMemoryReflector({ prompt: said, reply: "", told: true, runtime, head }, AbortSignal.timeout(90_000))).catch(() => [])
    : [];
  // The model kept nothing, or the month's AI is used: their words still go in, as they wrote them.
  const kept = changes.length ? changes : [{ file: "about" as const, add: said.replace(/\s+/g, " ").slice(0, 400) }];
  const runId = `told:${Date.now().toString(36)}`;
  let saved = 0;
  for (const change of kept) {
    const result = await mutate<unknown & object, MemoryChangeResult>("spectraMemory:update", {
      actorClerkId,
      runId,
      ...change,
      ...(change.file === "topic" ? { source: "you" as const } : {}),
    }).catch(() => null);
    if (result?.ok) saved += 1;
  }
  return saved ? { ok: true, saved, message: "Saved to your notes." } : { ok: false, saved: 0, message: "That couldn't be saved. Try again." };
}

/*
 * The open client reads the stream. The durable log is for reloads, other
 * devices and the saved trace, so it takes a few batched writes, not one per step.
 */
const STEP_FLUSH_MS = 1_500;
const TEXT_FLUSH_MS = 4_000;
/** With the live relay open the page already has it all, so the log can wait longer. */
const RELAYED_FLUSH_MS = 10_000;
/** Reasoning kept in the durable log; the live stream always has all of it. */
const STORED_REASONING_PER_PART = 6_000;
const STORED_REASONING_PER_RUN = 40_000;
/** The transcript is saved this often; a crash loses at most these seconds of work. */
const CHECKPOINT_EVERY_MS = 12_000;
/** The store keeps 1 MiB in a row, counted in bytes: accents take two, Chinese three. */
const STATE_LIMIT_BYTES = 900_000;

export type AttemptMode = "start" | "resume" | "retry";

export type AttemptParams = RunPointers & {
  actorClerkId: string;
  runId: string;
  resultCardId: string;
  executionId: string;
  workerId: string;
  prompt: string;
  surface: Surface;
  threadId?: string;
  workspaceId?: string;
  scopeNodeId?: string;
  artifactId?: string;
  timeZone?: string;
  /** A custom agent the user chose. */
  agentId?: string;
  attachments?: PreparedAttachment[];
  /**
   * start: a new request. resume: continue this attempt from its checkpoint
   * (an answer, or a hand-off from a worker that ran out of time). retry: a
   * new attempt that carries on from the previous attempt's checkpoint.
   */
  mode: AttemptMode;
  /** Scheduled workers may hand off long runs; inline streams finish in place. */
  scheduled?: boolean;
  /** Who began the run. A schedule's run has no one at a computer, so it starts on Spectra's model (07). */
  origin?: RunOrigin;
  /** One live request; automatic handoffs stay on the same relay. */
  relayId?: string;
  /** Runtimes the person's computer said it can't reach as they sent; only the first attempt uses it. */
  unreachable?: UnreachableRuntime[];
  signal?: AbortSignal;
};

/** A passport run reads a long file and writes many notes: more turns, more time. */
const PASSPORT_BUDGETS = { wallClockMs: 45 * 60_000, maxTurns: 400 };

/** The scheduled payload that resumes this run in a fresh worker. */
export function resumePayload(params: AttemptParams) {
  return {
    mode: "resume" as const,
    prompt: params.prompt,
    surface: params.surface,
    threadId: params.threadId,
    workspaceId: params.workspaceId,
    scopeNodeId: params.scopeNodeId,
    artifactId: params.artifactId,
    currentView: params.currentView,
    open: params.open,
    selection: params.selection,
    references: params.references,
    tray: params.tray,
    work: params.work,
    timeZone: params.timeZone,
    agentId: params.agentId,
    relayId: params.relayId,
    origin: params.origin,
  };
}

/** Convex stores at most 1 MB per value. Trim old tool output and images. */
/** What the user is looking at and pointed to, most important first: a search ranking hint. */
export function openItemIds(params: Pick<AttemptParams, "artifactId" | "open" | "references" | "threadId">) {
  const ids = [
    params.artifactId,
    ...(params.references ?? []).map((pointer) => pointer.id),
    ...(params.open ?? []).map((pointer) => pointer.id),
    params.threadId,
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  return [...new Set(ids)].slice(0, 12);
}

/** What each pass keeps when a transcript is too large to save: results first, then what was written, the newest last. */
const STATE_PASSES = [
  { newest: 6, result: 1_500, words: 20_000, call: Infinity },
  { newest: 2, result: 600, words: 8_000, call: 2_000 },
  { newest: 0, result: 200, words: 1_000, call: 200 },
];

/**
 * The state as it is saved. It always fits: a run that can't save its progress
 * would hand on from an older one, and do the same work again and again.
 */
export function storableState(state: LoopState): LoopState {
  const plain = JSON.parse(JSON.stringify(state)) as LoopState;
  const cut = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)}\n… (trimmed)` : text);
  for (const pass of STATE_PASSES) {
    if (Buffer.byteLength(JSON.stringify(plain)) <= STATE_LIMIT_BYTES) break;
    const keepFrom = plain.messages.length - pass.newest;
    plain.messages = plain.messages.map((message, index): HarnessMessage => {
      if (message.role === "user" && Array.isArray(message.content))
        return {
          role: "user",
          content: message.content.map((part) =>
            part.type === "text" ? { ...part, text: cut(part.text, pass.words) } : { type: "text" as const, text: "[An attachment the user sent earlier.]" },
          ),
        };
      if (index >= keepFrom) return message;
      if (message.role === "tool") return { ...message, content: cut(message.content, pass.result) };
      if (typeof message.content !== "string") return message;
      const words = { ...message, content: cut(message.content, pass.words) };
      if (words.role !== "assistant" || !words.tool_calls) return words;
      return {
        ...words,
        // Still JSON: some providers refuse a call whose arguments are not.
        tool_calls: words.tool_calls.map((call) =>
          call.function.arguments.length > pass.call
            ? { ...call, function: { ...call.function, arguments: JSON.stringify({ trimmed: call.function.arguments.slice(0, pass.call) }) } }
            : call,
        ),
      };
    });
  }
  return plain;
}

/** A retry has its own budget, and what failed before may work now. */
const FRESH_COUNTS = { turns: 0, elapsedMs: 0, budgetNoticeGiven: false, budgetFrom: undefined, repeats: {}, failedTurns: 0 };

/** A retry continues the transcript; calls left open by the last attempt are closed. */
function retriedState(state: LoopState): LoopState {
  const messages = [...state.messages];
  for (const call of state.pendingCalls)
    messages.push({ role: "tool", tool_call_id: call.id, content: "Not run: the request was retried. Do it again if it is still needed." });
  return { ...state, messages, pendingCalls: [], pending: undefined, ...FRESH_COUNTS };
}

function dedupeTouches(touches: ArtifactTouch[]) {
  const byId = new Map<string, ArtifactTouch>();
  for (const touch of touches) {
    const previous = byId.get(touch.id);
    // A creation stays a creation however often it is edited afterwards.
    // So does where the first edit landed.
    byId.set(touch.id, previous ? { ...touch, action: previous.action === "created" ? "created" : touch.action, change: touch.change ?? previous.change, region: previous.region ?? touch.region } : touch);
  }
  return [...byId.values()];
}

/**
 * Who the run is with, and who it can hand the conversation to.
 * - A continued run (an answer, a hand-off between workers, a retry) keeps the
 *   agent it began with, read without recording, so its prompt is the same as
 *   before and the hand-offs it made stay in its own transcript.
 * - Otherwise the one the user chose in the island, or the one the thread was
 *   last with (one of Spectra's own, or a custom agent still shared with them).
 * - Otherwise Spectra, which hands off itself when a request is squarely an agent's.
 * Every agent but the current one is listed, Spectra's own always among them.
 */
async function readAgents(params: AttemptParams, thread: Promise<ThreadSummary | null>, saved: Promise<SavedHarnessState | null>) {
  // A schedule is asked for in its own words, once: it isn't handed to anybody.
  if (params.origin === "schedule") return { agent: null, agents: [] };
  const routing = { actorClerkId: params.actorClerkId, runId: params.runId, executionId: params.executionId };
  const classes = readPlaces(params.actorClerkId).then(({ places }) =>
    places.filter((place) => place.isClass).map((place): MarkerClass => ({ id: place.id, title: place.title, ...(place.syllabus ? { syllabus: place.syllabus } : {}) })),
  );
  // The router reads the request by meaning; the same request always ranks the same, so a resumed run lists them as before.
  const route = readAgentCandidates(params.actorClerkId, classes).then((candidates) => routeRequest(candidates, params.prompt, { workspaceId: params.workspaceId }));
  const others = async (agent: LoadedAgent | null) => (await route).agents.filter((entry) => entry.id !== agent?.id);
  if (params.mode !== "start") {
    const state = (await saved.catch(() => null))?.state;
    // Without saved state (it failed before its first checkpoint) the agent the user chose still stands.
    const startId = state ? state.agentStart?.id : params.agentId;
    const agent = startId ? await readAgentInstructions(params.actorClerkId, startId, await classes) : null;
    return { agent, agents: await others(agent) };
  }
  if (params.agentId) {
    const chosen = await loadAgent(routing, params.agentId, "explicit", "Selected by you", await classes);
    if (!chosen) throw new AgentUnavailableError();
    return { agent: chosen, agents: await others(chosen) };
  }
  const summary = await thread;
  const retainedId = summary?.retainedBuiltinAgent ?? summary?.retainedAgentId;
  const retained = retainedId ? await loadAgent(routing, retainedId, "continued", "Used earlier in this conversation", await classes) : null;
  if (retained) return { agent: retained, agents: await others(retained) };
  // A clear match by meaning takes the conversation at once; a close call is left to the model.
  const { pick } = await route;
  const picked = pick ? await loadAgent(routing, pick.id, "automatic", `Matched what ${pick.title} is for`, await classes) : null;
  return { agent: picked, agents: await others(picked) };
}

/** What a thread's notes may hold (convex/spectraThreads.ts). */
const THREAD_NOTES_CHARS = 16_000;

/** How long folding a thread's notes may take after the reply is out. */
const FOLD_TIMEOUT_MS = 90_000;

/**
 * Fold the oldest of a long thread's messages into its running notes, so the
 * next run, however much later and whichever AI answers it, still knows the
 * whole conversation.
 */
async function foldThreadHistory(params: AttemptParams, history: ThreadHistory, runtime: ChosenRuntime, mainChat: boolean) {
  if (!params.threadId) return;
  const room = mainChat ? MAIN_CHAT : estimateTokens(history.unfolded) > FITS_ANY_WINDOW ? threadRoom(await roomOf(firstOf(runtime))) : null;
  const fold = room && threadFold(history.unfolded, room);
  if (!fold) {
    if (history.long) await mutate("threadHistory:writeDown", { actorClerkId: params.actorClerkId, threadId: params.threadId });
    return;
  }
  const notes = (
    await modelSummariser({
      runtime,
      transcript: threadFoldTranscript(history.notes, fold.older),
      ...(mainChat ? { instructions: WORK_NOTES_INSTRUCTIONS } : {}),
      signal: AbortSignal.timeout(FOLD_TIMEOUT_MS),
    })
  ).trim();
  if (!notes) return;
  await mutate("threadHistory:fold", {
    actorClerkId: params.actorClerkId,
    threadId: params.threadId,
    runId: params.runId,
    executionId: params.executionId,
    // Files attached in the folded messages stay listed, whatever the notes keep.
    notes: summaryWithFiles(notes, [...(history.notes ? [notesMessage(history.notes)] : []), ...fold.older], THREAD_NOTES_CHARS),
    through: fold.through,
  });
}

/** Attempts working in this process, so Stop reaches one at once instead of at its next heartbeat (F09). */
const liveAttempts = new Map<string, () => void>();

/** Stop an attempt running here now. False when it runs elsewhere; its heartbeat then ends it. */
export function stopLiveAttempt(runId: string, executionId: string | undefined) {
  const stop = executionId ? liveAttempts.get(`${runId}:${executionId}`) : undefined;
  stop?.();
  return Boolean(stop);
}

export function runHarnessAttempt(params: AttemptParams, emit: (event: unknown) => void) {
  return withRunUsageLedger(() =>
    withSpectraRunLog({ runId: params.runId, executionId: params.executionId }, () =>
      withRunTrace(params.runId, async () => {
        traceEvent("attempt.start", { mode: params.mode, executionId: params.executionId, worker: params.workerId?.split(":")[0] });
        try {
          return await attempt(params, emit);
        } finally {
          traceEvent("attempt.end", {});
        }
      }),
    ),
  );
}

type SavedHarnessState = {
  executionId: string;
  state: LoopState | null;
  toolOperations: Record<string, string[]>;
  pending: PendingInput | null;
  answer: InputAnswer | null;
};

/** What the saved reply says about the run itself: how long it worked, who answered, and where that changed. */
function runAccount({ state, answered: { by, instead, moves } }: { state: LoopState; answered: AnsweredBy }) {
  return { workedMs: state.elapsedMs, answeredWith: by.maker, answeredBy: by, ...(instead ? { insteadOf: instead } : {}), ...(moves.length ? { moves } : {}) };
}

/** Of one that is used up and doesn't say until when, this long nothing is asked. */
const LIMIT_UNKNOWN_MS = 20 * 60_000;

/** What a run hears of a plan's limit is there for the next one, so none starts on a model that is used up. */
const noteStanding =
  (actorClerkId: string, runtime: ChosenRuntime) =>
  ({ who, spent }: Standing) => {
    if (!onPlan(who.maker)) return;
    if (!spent && !runtime.uncertain) return;
    void mutate("aiModels:note", {
      actorClerkId,
      maker: who.maker,
      ...(spent ? { spent: { ...(spent.whole || !who.family ? {} : { family: who.family }), until: spent.until ?? Date.now() + LIMIT_UNKNOWN_MS } } : who.family ? { answered: who.family } : {}),
    }).catch(() => null);
  };

/**
 * Everything the first model turn needs, read in parallel. These are reads
 * (an explicit agent also records its routing, which checks the attempt), so
 * they start before the claim instead of after it: the claim, the saved
 * state and the environment together cost one round trip, not four.
 */
/**
 * A continued run without its saved state would start its request over as if
 * nothing had been said, so the read is tried again and then fails the attempt,
 * which the person can retry, rather than answering out of context.
 */
async function loadSavedState(params: AttemptParams) {
  const read = () => query<unknown & object, SavedHarnessState | null>("spectraHarness:load", { actorClerkId: params.actorClerkId, runId: params.runId });
  if (params.mode === "start") return read().catch(() => null);
  return read().catch(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return read();
  });
}

/** The work the conversation belongs to, as its chat or its helper is told it. */
function workChatEnvironment(chat: WorkChat) {
  const about = chat.work ? { workId: String(chat.work.workUnitId), title: chat.work.title, record: workRecord(chat.work), ...(chat.work.code ? { project: true } : {}) } : undefined;
  if (chat.role === "helper") return { role: "helper" as const, name: chat.helper.name, edits: chat.helper.edits, ...(about ? { work: about } : {}) };
  // Back since the last thing said here: the chat has not told it yet.
  const heard = chat.lastMessageAt ?? 0;
  const helpers = chat.helpers.map((helper) => ({ ...helper, fresh: (helper.reportedAt ?? 0) > heard }));
  if (chat.role === "chat") return { role: "chat" as const, helpers };
  if (chat.role === "earlier") return { role: "earlier" as const, work: about! };
  // Until the record holds something, what was said before it was a work's chat is only in the conversation.
  const { next, decisions, openQuestions } = chat.work;
  const unwritten = chat.older === true && !next && !decisions.length && !openQuestions.length;
  return { role: "main" as const, work: about!, ...(unwritten ? { unwritten } : {}), earlier: chat.earlier, helpers };
}

/** What the run needs to go on with the thread's own conversation on the person's computer, and what of it is written down. */
function computerPorts(params: AttemptParams, thread: ThreadSummary | null, workChat: WorkChat | null, history: ThreadHistory, permissions: Permissions): HarnessRunInput["computer"] {
  const { threadId, actorClerkId, runId } = params;
  if (!threadId || !thread || thread.passport || params.origin === "schedule") return undefined;
  const code = CODE_AVAILABLE ? workChat?.work?.code : undefined;
  const copyId = (workChat?.role === "helper" ? workChat.helper.copyId : undefined) ?? code?.copyId;
  // Another project opened in the thread since stands before the one the thread is about.
  const own = code?.place ? { projectId: code.place.projectId, ...(code.place.computerId ? { computerId: code.place.computerId } : {}), name: workChat!.work!.title, ...(copyId ? { copyId } : {}) } : undefined;
  const at = CODE_AVAILABLE ? (thread.agentProject ?? own) : undefined;
  const lastSaidAt = history.unfolded.at(-1)?.createdAt ?? Date.now();
  const kept = thread.agentSessions.filter((session) => !(params.mode === "start" && thread.workRole === "main" && beginsAfresh(session, lastSaidAt)));
  const quietly = (name: string, args: Record<string, unknown>) => void mutate(name, { actorClerkId, ...args }).catch(() => null);
  return {
    threadId,
    kept: kept.map((record) => ({ record, since: saidSince(history, record) })),
    ...(at ? { project: { place: { projectId: at.projectId, ...(at.copyId ? { copyId: at.copyId } : {}) }, name: at.name, ...(at.computerId ? { computerId: at.computerId } : {}) } } : {}),
    mode: modeFor(permissions, code?.mode ?? thread.agentMode),
    permissions: forCode(permissions),
    onWindows: (maker, windows) => quietly("aiModels:note", { maker, windows }),
    onRecord: (session) => quietly("agentSessions:record", { threadId, runId, session }),
    onProject: ({ place, name, computerId }) => {
      if (place.projectId === own?.projectId && !thread.agentProject) return;
      quietly("agentSessions:setAgentProject", { threadId, project: { projectId: place.projectId, computerId, name, ...(place.copyId ? { copyId: place.copyId } : {}) } });
    },
    onMode: (mode) => (code ? quietly("codeProjects:set", { artifactId: code.artifactId, mode }) : quietly("agentSessions:setAgentMode", { threadId, mode })),
  };
}

/** The code project of the conversation, as the model is told it. */
async function projectEnvironment(actorClerkId: string, computer: NonNullable<HarnessRunInput["computer"]>, workChat: WorkChat | null, ownTools: boolean): Promise<{ project?: EnvironmentProject }> {
  const code = CODE_AVAILABLE ? workChat?.work?.code : undefined;
  const at = computer.project;
  if (!at && !code) return {};
  const own = !at || at.place.projectId === code?.place?.projectId ? code : undefined;
  const named = await query<unknown & object, { everywhere: boolean; here: boolean }>("github:attribution", { actorClerkId, ...(own ? { artifactId: own.artifactId } : {}) }).catch(() => null);
  return {
    project: {
      name: at?.name ?? workChat!.work!.title,
      ...(own ? { artifactId: String(own.artifactId) } : {}),
      open: Boolean(at) && ownTools,
      ...(at?.place.copyId ? { copy: true } : {}),
      ...(own?.repository ? { repository: own.repository } : {}),
      ...(own?.start ? { start: own.start } : {}),
      coauthor: named ? named.everywhere && named.here : true,
      mode: computer.mode ?? "ask",
    },
  };
}

/** The thread's past, as the one that answers first is told it. */
async function toldTo({ actorClerkId, threadId }: AttemptParams, history: ThreadHistory, runtime: ChosenRuntime) {
  if (!history.unfolded.length) return history;
  const maker = firstOf(runtime);
  return forAnswerer(history, { actorClerkId, threadId, maker, room: await roomOf(maker) });
}

async function readBeforeFirstTurn(params: AttemptParams) {
  const { actorClerkId, runId } = params;
  const thread = readThreadSummary(actorClerkId, params.threadId);
  const saved = loadSavedState(params);
  // The conversation's own runtime wins over the account default.
  const chosen = Promise.all([readRunPreferences(actorClerkId), thread]).then(([preferences, summary]) =>
    preferencesForThread(preferencesForOrigin(preferences, params.origin), summary?.models.main, params.origin, summary?.simple),
  );
  // A continued run has its own transcript. Should that be gone, the thread's own words stand in for it.
  const said =
    params.mode === "start"
      ? Promise.all([readThreadHistory(actorClerkId, params.threadId, runId), chosen]).then(([history, { runtime }]) => toldTo(params, history, runtime))
      : Promise.resolve(EMPTY_HISTORY);
  const [loaded, agents, preferences, environment, history, threadSummary, workChat, schedule, talk] = await Promise.all([
    saved,
    readAgents(params, thread, saved),
    chosen,
    buildEnvironment({
      actorClerkId,
      currentView: params.currentView,
      open: params.open,
      selection: params.selection,
      references: params.references,
      tray: params.tray,
      work: params.work,
      surface: params.surface,
      workspaceId: params.workspaceId,
      attachments: params.attachments,
    }),
    said,
    thread,
    thread.then((summary) => (summary?.workRole || summary?.hasHelpers ? readWorkChat(actorClerkId, params.threadId) : null)),
    params.origin === "schedule"
      ? query<unknown & object, { mail: boolean; made: string[] } | null>("schedules:forRun", { actorClerkId, threadId: params.threadId ?? "" }).then((found) => found ?? { mail: false, made: [] })
      : undefined,
    // A schedule's run is a conversation of one message, and one with Codex or Claude is kept on the person's computer.
    params.origin === "schedule" ? undefined : chosen.then(async ({ runtime }) => {
      const at = orderOf(runtime).findIndex((who) => who.maker === "spectra" && !who.simple);
      // One that may only take over has a talk of its own to go on with when it has spoken here before.
      if (at < 0 || (at > 0 && !(await said).unfolded.some((message) => message.by === "spectra"))) return undefined;
      return talkPort(params, said);
    }),
  ]);
  return { loaded, agents, preferences, environment, history, threadSummary, workChat, schedule, talk };
}

/**
 * A runtime taking a conversation over sees its earlier pictures again, the
 * newest that fit (07, "Switching runtime"). Every runtime has the rest by
 * name and id in the history, and read_attachment opens them.
 */
async function handoffPictures(params: AttemptParams, history: ThreadHistory, maker: Maker, computer: HarnessRunInput["computer"]) {
  if (params.mode !== "start" || !params.threadId || !history.lastRuntime || history.lastRuntime === maker || !history.images?.length) return [];
  // One that was here before has seen those of its time.
  const own = computer?.kept?.find((each) => each.record.provider === maker && each.since !== null)?.record;
  const heardAt = own ? (history.unfolded.findLast((message) => message.runId === own.throughMessageId)?.createdAt ?? 0) : 0;
  const found = await Promise.all(
    handoffImages(history.images.filter((image) => (image.at ?? Infinity) > heardAt)).map((image) =>
      query<unknown & object, { file: StoredAttachment | null }>("spectraRuns:threadAttachment", {
        actorClerkId: params.actorClerkId,
        runId: params.runId,
        threadId: params.threadId,
        file: image.id,
      })
        .then((answer) => answer.file)
        .catch(() => null),
    ),
  );
  const files = found.filter((file): file is StoredAttachment => Boolean(file));
  if (!files.length) return [];
  const parts = attachmentParts(await prepareStoredAttachments(files).catch(() => []));
  return parts.length ? [{ type: "text" as const, text: "Pictures from earlier in this conversation, newest first:" }, ...parts] : [];
}

/** Who wrote the chat's last reply. Of older ones only the maker is known: that tells a change of maker, and no other. */
function lastOf(history: ThreadHistory, runtime: ChosenRuntime): Pick<ChosenRuntime, "before"> {
  if (history.lastAnswered) return { before: history.lastAnswered };
  const maker = history.lastRuntime;
  return isMaker(maker) && maker !== firstOf(runtime) ? { before: { who: { maker, name: MAKER_NAME[maker] } } } : {};
}

/** Bind the attempt's owner once for its main and auxiliary CLI calls. */
async function runtimeFor(actorClerkId: string, runtime: ChosenRuntime) {
  if (!orderOf(runtime).some((who) => onPlan(who.maker))) return runtime;
  const me = await query<unknown & object, { accountId?: unknown } | null>("identity:me", { actorClerkId }).catch(() => null);
  return me?.accountId ? { ...runtime, accountId: String(me.accountId) } : runtime;
}

async function attempt(params: AttemptParams, emit: (event: unknown) => void) {
  const started = Date.now();
  const { actorClerkId, runId, executionId } = params;
  const reads = readBeforeFirstTurn(params);
  // A lost claim ends the attempt before anything is written; the reads'
  // own failures surface below, inside the run's error handling.
  reads.catch(() => undefined);
  const claimed = await mutate<unknown & object, { goAhead?: string } | null>("spectraRuns:claimExecution", { actorClerkId, runId, executionId, workerId: params.workerId });
  /** What the person's computer knows their words by, while everything said into the run came with one (convex/letIn.ts). */
  let goAhead = claimed?.goAhead;
  traceEvent("attempt.claimed", {});

  // Live and durable events.
  let sequence = 0;
  let queued: Array<{ type: string; payload: Record<string, unknown> }> = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushDueAt = 0;
  let eventWrite: Promise<unknown> = Promise.resolve();
  let persistenceFailed = false;
  let wroteText = false;
  // Title writes finish before the worker ends, never before the reply.
  const titleWrites: Array<Promise<unknown>> = [];
  const ran = ranNotes(runId, params.threadId);
  let steerWaiting = false;
  /** They chose another model for the answer being written: this worker stops where it is, and the next goes on with it. */
  const changeNow = new AbortController();
  let lostRun: (() => void) | null = null;
  /** This run is a helper's job: how it ends, and what it lacks, is told to the chat that gave it. */
  let helping = false;
  /** A schedule's run was started by the clock: nothing of it waits on the person, and how it ends is kept with the schedule. */
  const scheduled = params.origin === "schedule";
  const tellChat = (said: string, failed = false) =>
    helping
      ? reportBack({ actorClerkId, runId, executionId }, said, failed).catch((error) =>
          runLog().warn("spectra.harness.helper_report", { error: error instanceof Error ? error.message : String(error) }),
        )
      : scheduled
        ? mutate("schedules:report", { actorClerkId, threadId: params.threadId }).catch((error) =>
            runLog().warn("spectra.harness.schedule_report", { error: error instanceof Error ? error.message : String(error) }),
          )
        : Promise.resolve();
  const storedReasoning = new Map<string, number>();
  let storedReasoningTotal = 0;
  const persist = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const events = coalesceTextDeltas(queued);
    queued = [];
    if (!events.length) return eventWrite;
    eventWrite = eventWrite
      .then(() =>
        mutate<unknown & object, { stopped?: boolean; steerWaiting?: boolean; changeNow?: boolean }>("spectraRuns:appendEvents", { actorClerkId, runId, executionId, events }),
      )
      .then((result) => {
        if (result?.steerWaiting) steerWaiting = true;
        if (result?.changeNow) changeNow.abort();
        if (result?.stopped) lostRun?.();
        return result;
      })
      .catch(() => {
        persistenceFailed = true;
        return null;
      });
    return eventWrite;
  };
  const IMMEDIATE = new Set(["final", "error", "stopped", "input_required", "artifact_touched", "compacted", "thread_title", "agent"]);
  // A scheduled worker has no stream to the page. The relay is that stream.
  const relay = params.scheduled ? openRunRelay(runId, executionId, params.relayId) : null;
  const publish = (event: Record<string, unknown>) => {
    const runItem = createRunItem(runId, sequence++, protocolItemForLegacyEvent(event));
    const wire = legacyEventForRunItem(runItem, event);
    try {
      emit(wire);
    } catch {
      // The client went away; the durable log still has everything.
    }
    relay?.send(wire);
    const type = String(event.type);
    // What is being written is only for the page that watches: the finished work is what is kept.
    if (type === "visual_draft") return;
    if (type === "reasoning_delta") {
      const id = String(event.id);
      const length = String(event.content ?? "").length;
      const part = storedReasoning.get(id) ?? 0;
      if (!event.done && (part + length > STORED_REASONING_PER_PART || storedReasoningTotal + length > STORED_REASONING_PER_RUN)) return;
      storedReasoning.set(id, part + length);
      storedReasoningTotal += length;
    }
    queued.push({ type, payload: wire });
    // The first words reach a client that reads the durable log (a scheduled
    // run) at once; later text is batched.
    const firstText = type === "text_delta" && !wroteText;
    if (firstText) wroteText = true;
    const relayed = Boolean(relay?.connected());
    if ((firstText && !relayed) || IMMEDIATE.has(type)) {
      void persist();
      return;
    }
    // A step brings a waiting batch of words forward; words never delay a step.
    const delay = relayed ? RELAYED_FLUSH_MS : type === "text_delta" || type === "reasoning_delta" ? TEXT_FLUSH_MS : STEP_FLUSH_MS;
    const dueAt = Date.now() + delay;
    if (flushTimer && flushDueAt <= dueAt) return;
    if (flushTimer) clearTimeout(flushTimer);
    flushDueAt = dueAt;
    flushTimer = setTimeout(() => void persist(), delay);
  };
  const flushEvents = async () => {
    await persist();
    await eventWrite;
    if (persistenceFailed)
      await mutate("spectraRuns:markTraceDegraded", { actorClerkId, runId, executionId }).catch(() => null);
  };
  /** A paused or handed-off run names its thread after the pause is durable. */
  const settleTitle = async (titling: Promise<void>) => {
    await titling;
    await Promise.all(titleWrites);
    await flushEvents();
  };

  // The lease: renewed by a heartbeat; losing it (Stop, takeover) aborts.
  const lease = new AbortController();
  const signal = params.signal ? AbortSignal.any([params.signal, lease.signal]) : lease.signal;
  lostRun = () => {
    lease.abort();
    cancelUiObservation(runId, executionId);
  };
  liveAttempts.set(`${runId}:${executionId}`, lostRun);
  let lastHeartbeat = Date.now();
  const heartbeat = setInterval(() => {
    const awaitedOperationId = awaitedUiOperation(runId, executionId);
    if (!awaitedOperationId && Date.now() - lastHeartbeat < SPECTRA_RUN_QUIET_HEARTBEAT_MS) return;
    lastHeartbeat = Date.now();
    const usage = runUsageSnapshot();
    void mutate<unknown & object, { alive: boolean; steerWaiting?: boolean; changeNow?: boolean; observation?: unknown }>("spectraRuns:heartbeat", {
      actorClerkId,
      runId,
      executionId,
      workerId: params.workerId,
      ...(awaitedOperationId ? { awaitedOperationId } : {}),
      ...(usage ? { usage } : {}),
    })
      .then((result) => {
        if (!result.alive) {
          lease.abort();
          cancelUiObservation(runId, executionId);
        }
        if (result.steerWaiting) steerWaiting = true;
        if (result.changeNow) changeNow.abort();
        if (awaitedOperationId && result.observation)
          notifyUiObservation({ runId, executionId, operationId: awaitedOperationId }, result.observation as never);
      })
      .catch(() => null);
  }, SPECTRA_RUN_HEARTBEAT_INTERVAL_MS);

  // A status carries what the run spent so far. What comes without one (a
  // hand-off, Stop, the small calls after the reply) is reported by itself.
  let callsReported = 0;
  const reportUsage = async () => {
    const usage = runUsageSnapshot<{ providerCalls?: number }>();
    if (!usage?.providerCalls || usage.providerCalls === callsReported) return;
    callsReported = usage.providerCalls;
    await mutate("spectraRuns:reportUsage", { actorClerkId, runId, executionId, workerId: params.workerId, usage }).catch(() => null);
  };

  // Whatever this attempt touched stops saying it is being written. An artifact
  // left marked would show Spectra's writing band until somebody refreshed.
  const settleArtifacts = (outcome: "clear" | "failed") =>
    mutate("spectraArtifacts:settleStagedForRun", { actorClerkId, runId, executionId, outcome }).catch(() => null);

  try {
    const { loaded, agents, preferences, environment, history: startHistory, threadSummary, workChat, schedule, talk } = await reads;
    // Convex holds each step to the same (runPermissions in spectraHarness.ts).
    // What the person allowed in the chat a helper works for holds for the helper too.
    const allowedThere = workChat?.role === "helper" ? (workChat.helper.chat?.allowed.filter(isPermissionCategory) ?? []) : [];
    const permissions = withThreadAllows(forThread(preferences.permissions, threadSummary), allowedThere);
    helping = workChat?.role === "helper";
    let history = startHistory;
    const sameAttempt = loaded?.executionId === executionId;
    const timeZone = validTimeZone(params.timeZone) ?? "UTC";
    const backend = new ConvexHarnessBackend({
      actorClerkId,
      runId,
      executionId,
      threadId: params.threadId,
      workspaceId: params.workspaceId,
      scopeNodeId: params.scopeNodeId,
      prompt: params.prompt,
      timeZone,
      permissions,
      toolOperations: sameAttempt ? loaded?.toolOperations : {},
      openItemIds: openItemIds(params),
      workChat,
      ...(schedule ? { schedule } : {}),
      goAhead: () => goAhead,
      onUiEvent: (event) => publish({ type: "ui_event", runId, key: event.key, ...(event.payload ? { payload: event.payload } : {}) }),
    });

    let resume: { state: LoopState; answer?: InputAnswer } | undefined;
    let restore: LoopState | undefined;
    const saved = loaded?.state && Array.isArray(loaded.state.messages) ? loaded.state : null;
    if (saved && params.mode === "resume" && sameAttempt) {
      if (loaded?.pending && loaded.answer) {
        resume = { state: saved, answer: loaded.answer };
        publish({ type: "input_answered", runId, toolCallId: loaded.pending.toolCallId, label: answeredLabel(loaded.pending, loaded.answer), asked: { kind: loaded.pending.kind, question: loaded.pending.question, ...(loaded.pending.kind === "question" ? { parts: partsOf(loaded.pending) } : {}) }, ...(loaded.answer.kind === "question" && loaded.answer.parts ? { said: loaded.answer.parts } : {}) });
      } else restore = saved;
    } else if (saved && params.mode === "retry") {
      // An answer given before the run was interrupted is not asked for again.
      if (loaded?.pending?.kind === "question" && loaded.answer?.kind === "question" && saved.pending)
        resume = { state: { ...saved, ...FRESH_COUNTS }, answer: loaded.answer };
      else restore = retriedState(saved);
      // The page began again with an empty reply; what was written stands.
      if (saved.text) publish({ type: "text_replace", runId, content: saved.text });
    }
    let prompt = params.prompt;
    if (!resume && !restore && params.mode !== "start") {
      history = await toldTo(params, await readThreadHistory(actorClerkId, params.threadId, runId), preferences.runtime);
      // The transcript is gone: the request, its question and the answer carry on in its place.
      if (loaded?.pending?.kind === "question" && loaded.answer?.kind === "question")
        prompt = `${params.prompt}\n\n(You already asked me: "${loaded.pending.question}" My answer: "${answeredLabel(loaded.pending, loaded.answer)}". Carry on with the request above.)`;
    }
    if (resume?.state.pending && resume.answer?.kind === "approval" && !resume.answer.allowed)
      backend.toolOperations.delete(resume.state.pending.toolCallId);

    // Files sent with a message that joined the run, read back for the model.
    const withFiles = async (steer: { text: string; attachmentIds?: string[] }): Promise<Steer> => {
      if (!steer.attachmentIds?.length) return { text: steer.text };
      const files = await loadRunAttachments(runId, executionId, steer.attachmentIds).catch(() => null);
      if (!files) return { text: `${steer.text}\n\n(The files I attached could not be read.)`.trim() };
      return { text: steer.text, parts: attachmentParts(files) };
    };
    let firstCheckpoint = true;
    const resumed = Boolean(resume);
    let lastSaved = 0;
    const takeSteers = async () => {
      steerWaiting = false;
      const result = await mutate<unknown & object, { steers: Array<{ text: string; attachmentIds?: string[] }>; active: boolean; goAhead?: string }>(
        "spectraHarness:takeSteers",
        { actorClerkId, runId, executionId },
      );
      goAhead = result.goAhead;
      if (!result.active) lease.abort();
      return { steers: await Promise.all(result.steers.map((steer) => withFiles(steer))) };
    };
    let progressSaved = true;
    const checkpoint = async ({ state, status, ending }: RunCheckpoint) => {
      // A finished run's words are in its thread.
      if (status === "completed") {
        await mutate("spectraHarness:discardCheckpoint", { actorClerkId, runId }).catch(() => null);
        return { steers: [] };
      }
      // Between saves, the only thing a boundary needs is a message the user sent.
      const due = status !== "running" || firstCheckpoint || Date.now() - lastSaved >= CHECKPOINT_EVERY_MS;
      if (!due) return steerWaiting || ending ? takeSteers() : { steers: [] };
      lastSaved = Date.now();
      steerWaiting = false;
      const save = () =>
        mutate<unknown & object, { steers: Array<{ text: string; attachmentIds?: string[] }>; active: boolean; goAhead?: string }>("spectraHarness:saveCheckpoint", {
          actorClerkId,
          runId,
          executionId,
          state: storableState(state),
          ...(status === "paused" && state.pending ? { pending: state.pending } : firstCheckpoint && resumed ? { clearPending: true } : {}),
        });
      progressSaved = false;
      // The next worker starts from this one, so it gets a second try.
      const result = await save().catch(async (error) => {
        if (status !== "yielded") throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        return save();
      });
      progressSaved = true;
      firstCheckpoint = false;
      goAhead = result.goAhead;
      if (!result.active) lease.abort();
      return { steers: await Promise.all(result.steers.map((steer) => withFiles(steer))) };
    };

    const onEvent = (event: HarnessEvent) => {
      switch (event.type) {
        case "text":
          publish({ type: "text_delta", runId, content: event.delta });
          return;
        case "text_reset":
          publish({ type: "text_replace", runId, content: event.text });
          return;
        case "step_start":
          publish({ type: "step", runId, id: event.id, label: event.label, status: "running", ...(event.work ? { work: event.work } : {}), ...(event.hand ? { hand: event.hand } : {}), ...(event.detail ? { detail: event.detail } : {}) });
          return;
        case "step_end":
          publish({ type: "step", runId, id: event.id, label: event.label, status: event.ok ? "done" : "error", durationMs: event.durationMs, ...(event.detail ? { detail: event.detail } : {}), ...(event.change ? { added: event.change.added, removed: event.change.removed } : {}), ...(event.ran ? { ran: ranKey(runId, event.id) } : {}) });
          if (event.ran && !event.noted) ran.add(event.id, event.ran);
          if (event.output) publish({ type: "step_output", runId, id: event.id, output: event.output });
          return;
        case "reasoning":
          publish({ type: "reasoning_delta", runId, id: event.id, content: event.delta, ...(event.done ? { done: true } : {}) });
          return;
        case "artifact":
          publish({ type: "artifact_touched", runId, artifact: event.artifact });
          return;
        case "todos":
          publish({ type: "todos", runId, todos: event.todos });
          return;
        case "sources":
          publish({ type: "sources", runId, sources: event.sources });
          return;
        case "widget":
          publish({ type: "widget", runId, id: event.id, title: event.widget.title, html: event.widget.html, ...(event.widget.file ? { file: event.widget.file } : {}) });
          return;
        case "agent":
          publish({
            type: "agent",
            runId,
            agentId: event.agent.id,
            title: event.agent.title,
            ...(event.start ? { start: true } : {}),
            ...(event.handoff ? { callId: event.handoff.callId, ...(event.handoff.reason ? { reason: event.handoff.reason } : {}) } : {}),
          });
          return;
        case "answering":
          publish({ type: "answering", runId, by: event.by, ...(event.move ? { move: event.move } : {}) });
          return;
        case "visual_draft":
          publish({ ...event, type: "visual_draft", runId });
          return;
        case "ui_event":
          publish({ type: "ui_event", runId, key: event.key, ...(event.payload ? { payload: event.payload } : {}) });
          return;
        case "compacted":
          publish({ type: "compacted", runId });
          return;
        case "thread_title":
          // Saved first: a page that reads its threads again on this event finds the name.
          titleWrites.push(
            (params.threadId
              ? mutate("spectraThreads:applyGeneratedMetadata", {
                  actorClerkId,
                  threadId: params.threadId,
                  runId,
                  executionId,
                  title: event.title,
                  ...(event.placeId ? { workspaceId: event.placeId } : {}),
                }).catch(() => null)
              : Promise.resolve(null)
            ).then(() => publish({ type: "thread_title", runId, title: event.title, ...(params.threadId ? { threadId: params.threadId } : {}) })),
          );
          return;
        case "input_required":
          // Published with its card once the run has durably paused.
          return;
      }
    };

    // Asked to go on with Codex or Claude for work on their computer: from this step on the conversation is with that one.
    const goOnWith = loaded?.pending?.toolName === "open_code" && resume?.answer?.kind === "question" ? subscriptionProviderFrom(pickedKey(resume.answer)) : null;
    if (goOnWith) {
      const choice = usualOf(goOnWith, preferences.models);
      preferences.runtime = preferencesForThread(preferences, choice, params.origin).runtime;
      if (params.threadId) await mutate("spectraThreads:setModels", { actorClerkId, threadId: params.threadId, main: writeChoice(choice) }).catch(() => null);
    }
    const computer = computerPorts(params, threadSummary, workChat, history, permissions);
    let inProject = Boolean(computer?.project);
    if (computer) {
      computer.goAhead = () => goAhead;
      const { onProject } = computer;
      computer.onProject = (project) => {
        inProject = true;
        onProject?.(project);
      };
    }
    /** The thread, when this run left files of a project other than it found them: its Undo takes those back too. */
    const folderLeftChanged = async () => (inProject && params.threadId && (await changedFiles(actorClerkId, params.threadId, runId)) ? params.threadId : undefined);
    const runtime: ChosenRuntime = {
      ...(await runtimeFor(actorClerkId, preferences.runtime)),
      ...(params.mode === "start" && params.unreachable?.length ? { unreachable: params.unreachable } : {}),
      ...lastOf(history, preferences.runtime),
      // Pressed again with everybody used up as far as is known: they are asked all the same.
      ...(params.mode === "retry" && !preferences.runtime.order?.length ? { order: preferences.runtime.skipped?.map(({ who }) => who), skipped: undefined, uncertain: true } : {}),
    };
    // A conversation's first run keeps the account default for it, so a later
    // change of default leaves this conversation where it is.
    if (params.mode === "start" && params.threadId && !threadSummary?.models.main && params.origin !== "schedule")
      titleWrites.push(mutate("spectraThreads:setModels", { actorClerkId, threadId: params.threadId, main: writeChoice(preferences.models.main), onlyIfUnset: true }).catch(() => null));
    const result = await runHarness({
      runId,
      backend,
      signal,
      prompt,
      attachments: [...attachmentParts(params.attachments), ...(await handoffPictures(params, history, firstOf(runtime), computer))],
      history: history.messages,
      ...(history.carriedReads?.length ? { carriedReads: history.carriedReads } : {}),
      environment: {
        ...environment,
        timeZone,
        ...(agents.agent ? { agent: { id: agents.agent.id, title: agents.agent.title, instructions: agents.agent.instructions, ...(agents.agent.builtin ? { builtin: true } : {}) } } : {}),
        ...(agents.agents.length ? { agents: agents.agents } : {}),
        ...(threadSummary?.passport ? { passport: threadSummary.passport } : {}),
        ...(workChat ? { workChat: workChatEnvironment(workChat) } : {}),
        ...(computer ? await projectEnvironment(actorClerkId, computer, workChat, orderOf(runtime).some((who) => aiOf(who.maker).ownTools)) : {}),
      },
      refreshEnvironment: environmentRefresher(actorClerkId, { bridge: environment.bridge, app: environment.app }),
      // Reading a passport is long, careful work done in the background.
      ...(threadSummary?.passport ? { budgets: PASSPORT_BUDGETS } : {}),
      permissions,
      runtime,
      workspaceId: params.workspaceId,
      ...(schedule ? { schedule: { mail: schedule.mail } } : {}),
      // Any attempt names a thread that still needs it, resumed ones too.
      wantTitle: Boolean(threadSummary?.needsTitle),
      otherThreadTitles: async () => {
        const listed = await query<unknown & object, { threads?: Array<{ _id?: string; title?: string }> } | null>(
          "spectraThreads:list",
          { limit: 13, brief: true },
        );
        return (listed?.threads ?? [])
          .filter((thread) => thread._id !== params.threadId && typeof thread.title === "string" && thread.title.trim())
          .map((thread) => String(thread.title).trim())
          .slice(0, 12);
      },
      ...(resume ? { resume } : restore ? { restore } : {}),
      ...(computer ? { computer } : {}),
      ...(talk ? { talk } : {}),
      onStanding: noteStanding(actorClerkId, runtime),
      steerWaiting: () => steerWaiting,
      stoppedByPerson: async () => {
        const now = await query<unknown & object, { run: { status: string; executionId?: string } }>("spectraRuns:get", { actorClerkId, runId });
        return now.run.status !== "running" && now.run.status !== "queued";
      },
      textFlushMs: TEXT_FLUSH_MS,
      shouldYield: params.scheduled ? () => Date.now() - started > YIELD_AFTER_MS : undefined,
      ...(params.scheduled ? { changeNow: changeNow.signal } : {}),
      sink: {
        emit: onEvent,
        checkpoint,
        flushText: async () => {
          await persist();
        },
      },
    });
    clearInterval(heartbeat);
    const usage = runUsageSnapshot<{ providerCalls?: number }>();
    // What could come next leaves the reply and goes under it as buttons (next-steps.ts).
    const offered = splitNextSteps(result.state.text.trim());
    const reply = offered.content;
    // What the run closed with: the words after its last tool call. A tab's summary and the reply peek open on
    // these, not on what it said before it started working.
    const lastMessage = result.state.messages.at(-1);
    const closing =
      lastMessage?.role === "assistant" && !("tool_calls" in lastMessage && lastMessage.tool_calls?.length) && typeof lastMessage.content === "string"
        ? splitNextSteps(lastMessage.content.trim()).content
        : "";
    const touches = dedupeTouches(result.state.artifacts);

    if (result.status === "yielded") {
      await flushEvents();
      // Handing on from an older save would repeat the work since then, without end if no save works.
      if (!progressSaved) throw new Error("Spectra couldn't save how far this answer got.");
      // Before the hand-off: it lets go of this worker, and the next one counts from zero.
      await reportUsage();
      await mutate("spectraHarness:handoff", {
        actorClerkId,
        runId,
        executionId,
        resultCardId: params.resultCardId,
        payload: resumePayload(params),
      });
      await settleTitle(result.titling);
      return;
    }

    // Nobody is there to ask: what it would need the person for goes in its answer.
    if (result.status === "paused" && scheduled) await mutate("spectraOperations:cancelPending", { actorClerkId, runId, executionId }).catch(() => null);
    if (result.status === "paused" && !scheduled) {
      const pending = result.pending;
      await flushEvents();
      await settleArtifacts("clear");
      await mutate("spectraRuns:updateStatus", {
        actorClerkId,
        runId,
        executionId,
        status: pending.kind === "approval" ? "awaiting_confirmation" : "awaiting_resolution",
        outcome: "awaiting_input",
        // "clarify" lets the Dock take a typed answer; the route sends it to this run.
        ...(pending.kind === "approval" ? { approvalReasons: [plainEmphasis(pending.question).slice(0, 400)] } : { decision: "clarify" as const }),
        resultTitle: pending.kind === "approval" ? "Needs your OK" : "Needs your answer",
        resultSummary: plainEmphasis(pending.question).slice(0, 600),
        resultVariant: "status",
        // The Dock answers an approval in place; a question is answered in the thread.
        resultActions:
          pending.kind === "approval"
            ? [
                { key: "confirm", label: pending.options?.find((option) => option.key === "allow")?.label ?? "Allow", targetType: "run", targetId: runId },
                { key: "cancel", label: pending.options?.find((option) => option.key === "deny")?.label ?? "Don't allow", targetType: "run", targetId: runId },
              ]
            : params.threadId
              ? [{ key: "continue", label: "Answer in the conversation", targetType: "thread", targetId: params.threadId }]
              : [],
        ...(usage ? { usage } : {}),
      });
      callsReported = usage?.providerCalls ?? 0;
      if (helping) await mutate("helpers:asks", { actorClerkId, runId, executionId, ...helperAsks(pending) });
      const card = await latestCard(actorClerkId, runId);
      const allowLabel = pending.kind === "approval" ? threadAllowLabel(pending.category) : undefined;
      publish({
        type: "input_required",
        runId,
        input: {
          kind: pending.kind,
          toolCallId: pending.toolCallId,
          executionId,
          question: pending.question,
          ...(pending.options?.length ? { options: pending.options } : {}),
          ...(pending.parts?.length ? { parts: pending.parts } : {}),
          ...(pending.allowText ? { allowText: true } : {}),
          ...(allowLabel ? { alwaysAllowLabel: allowLabel } : {}),
        },
        card: streamCard(card),
      });
      await flushEvents();
      await settleTitle(result.titling);
      return;
    }

    if (result.status === "stopped") {
      // A stopped run always leaves its reply in the thread, however little it said: the words so far, the work it
      // touched and its trace stay with the conversation instead of vanishing with the live view.
      const content = reply || (touches.some((touch) => touch.action !== "referenced") ? "Stopped. What was done before stopping is kept." : "Stopped before replying.");
      await saveAssistantMessage({
        actorClerkId,
        threadId: params.threadId,
        runId,
        executionId,
        content,
        affected: backend.affected,
        artifacts: touches,
        widgets: result.state.widgets,
        ...agentRecord(result.state),
        sources: citedSources(content, mergeSources(history.earlierSources, result.state.sources)),
        carriedReads: result.carriedReads,
        readDigest: result.readDigest,
        answers: result.state.answers,
        ...runAccount(result),
      }).catch(() => null);
      const folder = await folderLeftChanged();
      const stopped = folder ? await latestCard(actorClerkId, runId).catch(() => null) : null;
      if (stopped)
        await mutate("spectraRuns:patchResultCard", { resultCardId: stopped._id, executionId, actions: [...stopped.actions.filter((action) => action.key !== "revert"), undoOf(runId, folder)] }).catch(() => null);
      publish({ type: "stopped", runId, partial: Boolean(reply || touches.length) });
      await flushEvents();
      return;
    }

    if (result.status === "failed") {
      const stalled = result.error instanceof RunStalledError;
      runLog().error(stalled ? "spectra.harness.stalled" : "spectra.harness.provider_unreachable", result.error);
      // An order the person emptied ends in their own words; anything else is Spectra's model failing.
      const waits = result.error instanceof RuntimeOrderExhaustedError ? result.error.waits : undefined;
      const message = waits
        ? `${waits.who.name} is used up until ${whenAgain(waits.until, Date.now(), timeZone)}, and nobody else you've chosen can go on now. What was done so far is kept.`
        : stalled
        ? "Spectra stopped because it wasn't making progress. Your artifact so far is kept."
        : result.error instanceof RuntimeOrderExhaustedError || result.error instanceof ProjectAwayError || result.error instanceof NotLetInError
          ? result.error.message
          : "Spectra could not reach the AI model just now. Your artifact so far is kept; try again in a moment.";
      await flushEvents();
      await settleArtifacts("clear");
      const folder = await folderLeftChanged();
      await mutate("spectraRuns:updateStatus", {
        actorClerkId,
        runId,
        executionId,
        status: "failed",
        error: message,
        finalSummary: message,
        resultTitle: stalled ? "Stopped: no progress" : waits ? "Used up for now" : result.error instanceof NotLetInError ? "This device isn’t let in" : "Could not reach the AI",
        resultSummary: message,
        resultVariant: "status",
        resultActions: [{ key: "retry", label: stalled ? "Retry" : "Try again", targetType: "run", targetId: runId }, ...(folder ? [undoOf(runId, folder)] : [])],
        recoveryState: "interrupted",
        retryable: true,
        preservedPartial: Boolean(reply || touches.length),
        ...(usage ? { usage } : {}),
      });
      callsReported = usage?.providerCalls ?? 0;
      // It waits for hours perhaps: what it wrote stays in the chat, and "Go on at 20:00" can stand under it.
      if (waits && params.threadId && !scheduled && !helping) {
        await saveAssistantMessage({
          actorClerkId,
          threadId: params.threadId,
          runId,
          executionId,
          content: [reply, message].filter(Boolean).join("\n\n"),
          affected: backend.affected,
          artifacts: touches,
          widgets: result.state.widgets,
          ...agentRecord(result.state),
          sources: citedSources(reply, mergeSources(history.earlierSources, result.state.sources)),
          carriedReads: result.carriedReads,
          readDigest: result.readDigest,
          answers: result.state.answers,
          ...runAccount(result),
        }).catch(() => null);
        await mutate("limitWaits:begin", { actorClerkId, runId, executionId, resultCardId: params.resultCardId, until: waits.until, maker: waits.who.maker, name: waits.who.name, payload: { ...resumePayload(params), mode: "retry", relayId: undefined, withAttachments: false } }).catch(() => null);
      }
      await tellChat(`${reply ? `${reply}\n\n` : ""}${message}`, true);
      const card = await latestCard(actorClerkId, runId);
      publish({ type: "error", runId, message, card: streamCard(card) });
      await flushEvents();
      return;
    }

    // Completed.
    const folder = await folderLeftChanged();
    const artifactIds = [...new Set(touches.map((touch) => touch.id))].slice(0, 24);
    const changed = backend.changedWorkspace || touches.some((touch) => touch.action !== "referenced") || Boolean(folder);
    const actions: ResultAction[] = [
      ...artifactIds.map((targetId) => ({ key: "open", label: "Open", targetType: "artifact" as const, targetId })),
      ...(changed ? [undoOf(runId, folder)] : []),
    ];
    const needed = result.status === "paused" ? `Not done, because it needs the person: ${plainEmphasis(result.pending.question)}` : "";
    // A schedule's answer is read by itself: what was said on the way to it isn't part of it.
    const only = scheduled && closing && reply.endsWith(closing) ? closing : reply;
    const widgets = result.state.widgets?.map((widget) => (only === reply ? widget : { ...widget, textAt: Math.max(0, (widget.textAt ?? 0) - (reply.length - only.length)) }));
    const content = [only || (touches.length ? "Done." : needed ? "" : "I could not put an answer together. Please try again."), needed].filter(Boolean).join("\n\n");
    if (needed) await mutate("spectraHarness:discardCheckpoint", { actorClerkId, runId }).catch(() => null);
    await flushEvents();
    await settleArtifacts("clear");
    await mutate("spectraRuns:updateStatus", {
      actorClerkId,
      runId,
      executionId,
      status: "completed",
      decision: backend.executedAny ? "operate" : "answer",
      finalSummary: withoutCitations(closing || content),
      resultTitle: "Done",
      resultSummary: withoutCitations(closing || content).slice(0, 2_000),
      resultVariant: artifactIds.length ? "artifact" : "status",
      resultActions: actions,
      provenance: {
        artifactIds,
        artifactTitles: touches.map((touch) => touch.title).slice(0, 24),
        artifactTypes: touches.map((touch) => touch.type).slice(0, 24),
        // What the reply peek and the artifact card need: which works are new, and where each edit landed.
        createdIds: touches.filter((touch) => touch.action === "created").map((touch) => touch.id).slice(0, 24),
        regions: touches.flatMap((touch) => (touch.action === "edited" && touch.region ? [{ artifactId: touch.id, regionId: touch.region }] : [])).slice(0, 24),
        ...(params.threadId ? { threadId: params.threadId } : {}),
        ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
        workedMs: Math.round(result.state.elapsedMs),
      },
      providerUsed: result.answered.by.maker,
      outcome: backend.executedAny ? "canonical_saved" : "answer_only",
      modelUsed: mainRunModel(),
      ...(usage ? { usage } : {}),
    });
    callsReported = usage?.providerCalls ?? 0;
    await saveAssistantMessage({
      actorClerkId,
      threadId: params.threadId,
      runId,
      executionId,
      content,
      decision: backend.executedAny ? "operate" : "answer",
      affected: backend.affected,
      artifacts: touches,
      widgets,
      ...agentRecord(result.state),
      sources: citedSources(content, mergeSources(history.earlierSources, result.state.sources)),
      carriedReads: result.carriedReads,
      readDigest: result.readDigest,
        answers: result.state.answers,
      nextSteps: offered.steps,
      ...runAccount(result),
    }).catch(() => null);
    await tellChat([closing || content, closing && needed ? needed : ""].filter(Boolean).join("\n\n"));
    // The reply is out; the notes catch up behind it. Nobody said anything new in a run a schedule started.
    if (params.mode === "start" && params.origin !== "schedule" && !helping && !params.prompt.startsWith("[Spectra]") && !result.memoryWritten && worthReflecting(params.prompt))
      titleWrites.push(
        reflectOnRun(actorClerkId, runId, {
          runtime,
          prompt: params.prompt,
          reply: content,
          context: [environment.page, ...touches.slice(0, 2).map((touch) => touch.title)].filter(Boolean).join(", "),
          ...(environment.here ? { place: { id: environment.here.id, title: environment.here.title } } : {}),
        }),
      );
    const card = await latestCard(actorClerkId, runId);
    publish({ type: "text_replace", runId, content });
    publish({ type: "final", runId, summary: content, card: streamCard(card) });
    await flushEvents();
    // A short run can end before its thread is named; the reply is already out.
    await settleTitle(result.titling);
    titleWrites.push(
      foldThreadHistory(params, history, runtime, threadSummary?.workRole === "main").catch((error) =>
        runLog().warn("spectra.harness.thread_fold", { error: error instanceof Error ? error.message : String(error) }),
      ),
    );
    // Their computer has just answered: what was deleted while it was off can go now.
    if (onPlan(result.answered.by.maker)) titleWrites.push(forgetDeletedThreads(actorClerkId, runtime.accountId).catch(() => null));
    runLog().info("spectra.harness.completed", { durationMs: Date.now() - started, turns: result.state.turns });
  } catch (error) {
    clearInterval(heartbeat);
    // A bug or an unavailable store, not the model: report it plainly and
    // keep the run retryable. Stop already settled a cancelled run.
    runLog().error("spectra.harness.attempt", error instanceof Error ? error : new Error(String(error)));
    const current = await query<unknown & object, { run: { status: string } }>("spectraRuns:get", { actorClerkId, runId }).catch(() => null);
    if (current && current.run.status !== "running" && current.run.status !== "queued") return;
    // The chosen agent went away: retrying cannot help, choosing again can.
    const agentGone = error instanceof AgentUnavailableError;
    const message = agentGone ? error.message : publicError(error);
    await flushEvents().catch(() => null);
    await settleArtifacts("clear");
    await mutate("spectraRuns:updateStatus", {
      actorClerkId,
      runId,
      executionId,
      status: "failed",
      error: agentGone ? `${AGENT_UNAVAILABLE}: ${message}` : message,
      finalSummary: message,
      resultTitle: agentGone ? "Agent unavailable" : "Something went wrong",
      resultSummary: message,
      resultVariant: "status",
      resultActions: agentGone ? [] : [{ key: "retry", label: "Try again", targetType: "run", targetId: runId }],
      recoveryState: "interrupted",
      retryable: !agentGone,
      preservedPartial: false,
    }).catch(() => null);
    await tellChat(message, true);
    const card = await latestCard(actorClerkId, runId).catch(() => null);
    publish({ type: "error", runId, message, ...(agentGone ? { code: AGENT_UNAVAILABLE } : {}), ...(card ? { card: streamCard(card) } : {}) });
    await flushEvents().catch(() => null);
  } finally {
    clearInterval(heartbeat);
    liveAttempts.delete(`${runId}:${executionId}`);
    await Promise.all(titleWrites);
    await ran.flush();
    await reportUsage();
    if (flushTimer) clearTimeout(flushTimer);
    relay?.close();
  }
}
