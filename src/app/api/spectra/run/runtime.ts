import { MEMORY_AGENT_ID, builtinAgent, isBuiltinAgentId } from "../../../../../shared/agents/builtin";
import type { PassportKind } from "../../../../../shared/passport/prompts";

const PASSPORT_KINDS: readonly PassportKind[] = ["everything", "project", "export"];
/** A passport as the client sent it, or nothing. */
function passportOf(value: unknown): { kind: PassportKind; app: string; title?: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { kind, app, title } = value as { kind?: unknown; app?: unknown; title?: unknown };
  if (!PASSPORT_KINDS.includes(kind as PassportKind) || typeof app !== "string") return undefined;
  const named = typeof title === "string" ? title.trim().slice(0, 88) : "";
  return { kind: kind as PassportKind, app: app.trim().slice(0, 40) || "Other", ...(named ? { title: named } : {}) };
}
import { revertRun } from "./harness/revert-run";
import { withSpectraRequestLog } from "@/features/spectra/ai/run-log";
import { prepareAttachmentsKeepingFailures, type UnreadFile } from "@/features/spectra/compute/files/attachment-preprocessor";
import { createNdjsonResponse } from "@/features/spectra/runs/streaming/ndjson-response";
import { requireActor } from "@/lib/auth-server";
import { errorStatus } from "@/lib/route-handler";
import { NextRequest } from "next/server";
import { asOwner, verifyScheduledCallback } from "@/lib/scheduled-callback";
import { forgetDeletedThreads } from "./harness/agent-forgets";
import { runHarnessAttempt, stopLiveAttempt, tellMemory, type AttemptMode, type AttemptParams } from "./harness/attempt";
import { AGENT_UNAVAILABLE, AGENT_UNAVAILABLE_MESSAGE } from "./harness/agents";
import { chatsOwn, helperBegins, reportBack, startRun } from "./harness/helpers";
import { askComputer } from "@/features/spectra/code/github-server";
import { NOT_LET_IN, fingerprint, readGoAhead } from "@/features/spectra/code/go-ahead";
import { loadRunAttachments, persistRunAttachments } from "./harness/attachments";
import type {
  AttachmentInput,
  Body,
  Card,
  PreparedAttachment,
  RetryReset,
  RunDetail,
  RunState,
  Surface,
} from "./harness/contract";
import { normalizePointers, normalizeUnreachable } from "./harness/environment";
import { mutate, query } from "./harness/io";
import { finishStep } from "@/features/spectra/assistants/actions";
import { latestCard, publicError, streamCard } from "./harness/report";
import { handleUiObserverRequest, uiObserverSchema } from "./harness/ui-observer-request";

import { runRelayInvite } from "@/features/spectra/ai/harness/run-relay";
/*
 * The Spectra run route. One harness loop does the work (harness/attempt.ts);
 * this file admits requests, owns the run lifecycle actions (run, answer,
 * steer, stop, retry, undo) and dispatches attempts inline or to a scheduled
 * worker. See docs/ai/HARNESS.md.
 */

function ndjson(task: (emit: (event: unknown) => void) => Promise<void>) {
  return createNdjsonResponse(task, publicError);
}

const scheduledExecution = () =>
  process.env.SPECTRA_TEST_INLINE_RUNS !== "1" && Boolean(process.env.SPECTRA_APP_URL?.trim());

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function surfaceFromRun(run: RunState): Surface {
  if (run.sourceSurface === "artifact") return run.artifactId ? "artifact" : "artifacts";
  return run.sourceSurface;
}

type RunPayload = Omit<AttemptParams, "actorClerkId" | "runId" | "resultCardId" | "executionId" | "workerId" | "signal" | "scheduled">;

function payloadFrom(value: unknown): RunPayload {
  const payload = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const surface = payload.surface === "workspace" || payload.surface === "artifact" || payload.surface === "artifacts" ? payload.surface : "chat";
  const mode: AttemptMode = payload.mode === "resume" || payload.mode === "retry" ? payload.mode : "start";
  return {
    mode,
    prompt: typeof payload.prompt === "string" ? payload.prompt : "",
    surface,
    threadId: text(payload.threadId),
    workspaceId: text(payload.workspaceId),
    scopeNodeId: text(payload.scopeNodeId),
    artifactId: text(payload.artifactId),
    ...normalizePointers(payload),
    timeZone: text(payload.timeZone),
    agentId: text(payload.agentId),
    relayId: text(payload.relayId),
    unreachable: normalizeUnreachable(payload.unreachable),
  };
}

/** The payload that continues an existing run from its durable state. */
function payloadForRun(run: RunState, mode: AttemptMode, timeZone?: string): RunPayload {
  return {
    mode,
    prompt: run.userPrompt,
    surface: surfaceFromRun(run),
    threadId: run.threadId,
    workspaceId: run.workspaceId,
    scopeNodeId: run.scopeNodeId ?? run.contextSnapshot?.scopeNodeId,
    artifactId: run.artifactId,
    ...normalizePointers(run.contextSnapshot),
    timeZone,
    // Only an agent the user chose is carried: one handed to or kept is in the run's own state.
    ...(run.agentRouting?.source === "explicit" && (run.builtinAgent ?? run.selectedAgentId) ? { agentId: run.builtinAgent ?? run.selectedAgentId } : {}),
  };
}

async function executeScheduledRun(body: Body) {
  const required = (value: string | undefined, name: string) => {
    const normalized = value?.trim();
    if (!normalized) throw new Error(`Scheduled run ${name} is required.`);
    return normalized;
  };
  const actorClerkId = required(body.actorClerkId, "actorClerkId");
  const runId = required(body.runId, "runId");
  const executionId = required(body.executionId, "executionId");
  const resultCardId = required(body.resultCardId, "resultCardId");
  const payload = payloadFrom(body.payload);
  // Only a signed Convex dispatch can say a schedule began the run.
  const bySchedule = (body.payload as Record<string, unknown> | undefined)?.origin === "schedule";
  await asOwner(actorClerkId, async () => {
    try {
      // A start that came without files skips the read.
      const withoutFiles = payload.mode === "resume" || (body.payload as Record<string, unknown> | undefined)?.withAttachments === false;
      const attachments = withoutFiles ? [] : await loadRunAttachments(runId, executionId);
      await runHarnessAttempt(
        {
          ...payload,
          actorClerkId,
          runId,
          resultCardId,
          executionId,
          workerId: `scheduled:${crypto.randomUUID()}`,
          attachments,
          scheduled: true,
          ...(bySchedule ? { origin: "schedule" as const } : {}),
        },
        () => undefined,
      );
    } catch (error) {
      // Claiming the lease or reading attachments failed before the attempt's
      // own failure boundary: leave a retryable result, not a queued run.
      const current = await query<{ actorClerkId: string; runId: string }, RunDetail>("spectraRuns:get", { actorClerkId, runId }).catch(() => null);
      if (!current || (current.run.status !== "queued" && current.run.status !== "running")) return;
      const message = publicError(error);
      await mutate("spectraRuns:updateStatus", {
        actorClerkId,
        runId,
        executionId,
        status: "failed",
        error: message,
        finalSummary: message,
        resultTitle: "Paused",
        resultSummary: `${message} You can retry when ready.`,
        resultVariant: "status",
        resultActions: [{ key: "retry", label: "Retry", targetType: "run", targetId: runId }],
        recoveryState: "interrupted",
        retryable: true,
        preservedPartial: false,
      }).catch(() => null);
      if (bySchedule) await mutate("schedules:report", { actorClerkId, threadId: payload.threadId }).catch(() => null);
      // A helper that never got going is told to its chat; refused for any other run.
      else await reportBack({ actorClerkId, runId, executionId }, message, true).catch(() => null);
    }
    // A schedule runs whether or not they are signed in anywhere.
  }, { signIn: bySchedule });
}

/** Drop provisional work of an attempt that will not finish. */
async function settleForRun(actorClerkId: string, runId: string, executionId: string | undefined, outcome: "failed" | "clear") {
  await mutate("spectraArtifacts:discardPendingForRun", { actorClerkId, runId, executionId }).catch(() => null);
  await mutate("spectraArtifacts:settleStagedForRun", { actorClerkId, runId, executionId, outcome }).catch(() => null);
  await mutate("spectraWorkspaces:settleForRun", { actorClerkId, runId, executionId, outcome }).catch(() => null);
}

/** Start or continue an attempt: on a scheduled worker, or inline in this stream. */
async function dispatch(input: {
  actorClerkId: string;
  runId: string;
  resultCardId: string;
  executionId: string;
  threadId?: string;
  payload: RunPayload;
  attachments?: PreparedAttachment[];
  prelude: (emit: (event: unknown) => void) => void;
}) {
  if (scheduledExecution()) {
    const relayId = crypto.randomUUID();
    await mutate("spectraRuns:scheduleExecution", {
      runId: input.runId,
      resultCardId: input.resultCardId,
      executionId: input.executionId,
      payload: { ...input.payload, relayId, ...(input.attachments ? { withAttachments: input.attachments.length > 0 } : {}) },
    });
    return ndjson(async (emit) => {
      input.prelude(emit);
      // The worker's events go past this response: the page listens for them.
      const invite = runRelayInvite(input.runId, input.executionId, relayId);
      if (invite) emit(invite);
    });
  }
  return ndjson(async (emit) => {
    input.prelude(emit);
    await runHarnessAttempt(
      {
        ...input.payload,
        actorClerkId: input.actorClerkId,
        runId: input.runId,
        resultCardId: input.resultCardId,
        executionId: input.executionId,
        workerId: `inline:${crypto.randomUUID()}`,
        attachments: input.attachments,
      },
      emit,
    );
  });
}

type HarnessAnswer = NonNullable<Body["answer"]>;

/** What comes with somebody's words for their computer (convex/letIn.ts). */
type GoAhead = { goAhead?: string; letIn?: string };

/**
 * What the page told the person's computer about the words it sends here. For
 * a project's chat the computer is asked first, so a message it wouldn't work
 * on is never written down; the page keeps it in its field.
 */
async function goAheadOf(body: Body, accountId: string): Promise<GoAhead> {
  const said = readGoAhead(body.goAhead);
  if (!said) return {};
  const goAhead = await fingerprint(said.word);
  if (said.computer === undefined) return { goAhead };
  await askComputer({ accountId, goAhead }, { do: "may-work" }, 12_000, said.computer || null);
  return { goAhead, letIn: said.computer || "here" };
}

/** Refused, with a word for the page when it is about this device. */
const refusal = (error: unknown) => {
  const notLetIn = NOT_LET_IN.test(error instanceof Error ? error.message : "");
  return new Response(publicError(error), { status: notLetIn ? 403 : 409, ...(notLetIn ? { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Spectra-Error": "NOT_LET_IN" } } : {}) });
};

/** A message (and files) that joins a run instead of starting one. */
type JoiningMessage = {
  text: string;
  attachments?: { input: AttachmentInput[] | undefined; prepared: PreparedAttachment[] };
};

/** What the AI is told about files that could not be read. */
function leftOutNote(files: Array<{ name: string; reason: string }>) {
  if (!files.length) return "";
  const one = files.length === 1;
  return `

[Spectra could not read ${one ? "this attached file" : "these attached files"}, so ${one ? "it was" : "they were"} left out: ${files.map((file) => `${file.name} (${file.reason})`).join("; ")}. Say so briefly and carry on with the rest.]`;
}

/** What the thread keeps of one message, about 10,000 words. */
const MESSAGE_CHARS = 60_000;
/** Read in full on the first turn up to here, about 33,000 words: more than anyone writes, and a paste past it is a file. */
const LONGEST_MESSAGE_CHARS = 200_000;

/** A message past the limit loses its end, and the model is told, so the reply can say so. */
export function readableMessage(text: string, limit = LONGEST_MESSAGE_CHARS) {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n[The message was longer than Spectra reads at once, so its end was left out. Say so briefly, and that attaching the text as a file works.]`;
}

/** What a message keeps of its files: their names and kinds, and why one could not be read. */
function messageFiles(prepared: PreparedAttachment[], unread: UnreadFile[] = []) {
  return [
    ...prepared.filter((file) => !file.pageOf).map(({ name, mimeType, size, handling }) => ({ name, mimeType, size, handling })),
    ...unread.map(({ name, size, handling, reason }) => ({ name, mimeType: "application/octet-stream", size, handling, unread: reason })),
  ];
}

/**
 * Queues a message for the run's next turn. Files are stored first as this
 * attempt's run attachments, so whichever worker runs the turn can read them.
 */
async function queueSteer(actorClerkId: string, runId: string, executionId: string, message: JoiningMessage, goAhead: GoAhead) {
  const stored = message.attachments?.prepared.length
    ? await persistRunAttachments(runId, executionId, message.attachments.input, message.attachments.prepared, { steer: true })
    : null;
  const attachmentIds = stored?.ids ?? [];
  const text = `${readableMessage(message.text.trim(), MESSAGE_CHARS)}${leftOutNote(stored?.failed ?? [])}`.trim();
  if (!text && !attachmentIds.length) return null;
  return mutate<unknown & object, { queued: boolean; threadId: string | null }>("spectraHarness:queueSteer", {
    actorClerkId,
    runId,
    executionId,
    text,
    ...(attachmentIds.length ? { attachmentIds } : {}),
    ...goAhead,
  });
}

/** Keeps a joining message in its thread, so it is there after a reload. */
async function keepJoiningMessage(input: {
  actorClerkId: string;
  threadId?: string | null;
  runId: string;
  executionId: string;
  text: string;
  submissionKey?: string;
  prepared: PreparedAttachment[];
  unread?: UnreadFile[];
  metadata: Record<string, unknown>;
}) {
  if (!input.threadId) return;
  const files = messageFiles(input.prepared, input.unread);
  await mutate("spectraThreads:appendMessage", {
    actorClerkId: input.actorClerkId,
    threadId: input.threadId,
    role: "user",
    content: input.text,
    runId: input.runId,
    executionId: input.executionId,
    ...(input.submissionKey?.trim() ? { clientMessageId: input.submissionKey.trim() } : {}),
    metadata: {
      ...input.metadata,
      ...(files.length ? { attachments: files } : {}),
    },
  }).catch(() => null);
}

/**
 * Records the answer to a paused run's open question or approval and resumes
 * it. A message given with the answer ("not like that: ...") and any files
 * join the next turn.
 */
async function answerAndResume(input: {
  actorClerkId: string;
  runId: string;
  executionId: string;
  toolCallId: string;
  answer: HarnessAnswer;
  message?: JoiningMessage;
  uiObserver?: unknown;
  timeZone?: string;
  /** The reply was typed in the composer: the stream opens like a new run, and the thread keeps it once it is taken. */
  asNewTurn?: boolean;
  keep?: () => Promise<void>;
  goAhead: GoAhead;
}) {
  const { actorClerkId, runId, executionId } = input;
  let answered: { alreadyAnswered: boolean; label?: string };
  try {
    answered = await mutate<unknown & object, typeof answered>("spectraHarness:answer", {
      actorClerkId,
      runId,
      executionId,
      toolCallId: input.toolCallId,
      answer: input.answer,
      ...(input.uiObserver ? { uiObserver: uiObserverSchema.parse(input.uiObserver) } : {}),
      ...(input.message ? { withWords: true } : {}),
      ...input.goAhead,
    });
  } catch (error) {
    return refusal(error);
  }
  if (answered.alreadyAnswered) return new Response("This was already answered in another view.", { status: 409 });
  await input.keep?.();
  // A step ChatGPT or Claude asked for has no thread and no reply to go on with: it is finished here, and its result goes back to their chat.
  const step = await finishStep({ clerkId: actorClerkId, runId, executionId, timeZone: input.timeZone }).catch((error: unknown) => new Response(publicError(error), { status: 409 }));
  if (step) return step instanceof Response ? step : Response.json(step);
  // The answer re-queued the run, so the message and its files can join it.
  const [, detail] = await Promise.all([
    input.message
      ? queueSteer(actorClerkId, runId, executionId, input.message, input.goAhead).catch(() => null)
      : Promise.resolve(null),
    query<unknown & object, RunDetail>("spectraRuns:get", { actorClerkId, runId }),
  ]);
  const card = detail.cards[0];
  if (!card) return new Response("Result card not found", { status: 409 });
  return dispatch({
    actorClerkId,
    runId,
    resultCardId: card._id,
    executionId,
    payload: payloadForRun(detail.run, "resume", input.timeZone),
    prelude: (emit) => {
      if (input.asNewTurn) {
        emit({ type: "run_created", runId, card: streamCard(card) });
        if (detail.run.threadId) emit({ type: "thread_ready", runId, threadId: detail.run.threadId });
      } else emit({ type: "result_card", runId, card: streamCard(card) });
    },
  });
}

type JoinableRun = {
  runId: string;
  executionId: string;
  threadId: string | null;
  status: string;
  /** `leave`: a program on the computer waits for a yes or no, so words can't be its answer. */
  pending: { toolCallId: string; kind: "question" | "approval"; leave?: boolean } | null;
};

/**
 * The run a new message joins, as in Claude Code: the run it names, or the
 * thread's active run. A waiting run takes the message as its answer; a
 * working run reads it at its next turn. Files go with the message either way.
 */
async function joinableRun(actorClerkId: string, threadId: string | undefined, steerRunId: string | undefined) {
  if (!threadId && !steerRunId) return null;
  const find = (target: { runId?: string; threadId?: string }) => {
    const read = () => query<unknown & object, JoinableRun | null>("spectraHarness:joinableRun", { actorClerkId, ...target });
    // Missing a run that waits would answer its question out of context, so the read is tried twice.
    return read().catch(() => read().catch(() => null));
  };
  const named = steerRunId ? await find({ runId: steerRunId }) : null;
  // The named run may have ended since: another in the thread can still be waiting.
  return named ?? (threadId ? find({ threadId }) : null);
}

async function joinRun(input: {
  actorClerkId: string;
  run: JoinableRun;
  prompt: string;
  submissionKey?: string;
  timeZone?: string;
  goAhead: GoAhead;
  attachments: { input: AttachmentInput[] | undefined; prepared: PreparedAttachment[]; failed: UnreadFile[] };
}) {
  const { actorClerkId, run, prompt } = input;
  const promptForModel = `${prompt}${leftOutNote(input.attachments.failed)}`;
  const files = input.attachments.prepared.length ? input.attachments : undefined;
  if (run.pending) {
    const { toolCallId } = run.pending;
    // The text answers a question; where a yes or no is waited for, it says what to do instead.
    const approval = run.pending.kind === "approval";
    const instead = approval || run.pending.leave;
    return answerAndResume({
      actorClerkId,
      runId: run.runId,
      executionId: run.executionId,
      toolCallId: run.pending.toolCallId,
      answer: approval ? { kind: "approval", allowed: false } : instead ? { kind: "question", choiceKey: "deny" } : { kind: "question", text: promptForModel },
      ...(instead || files ? { message: { text: instead ? promptForModel : "", ...(files ? { attachments: files } : {}) } } : {}),
      timeZone: input.timeZone,
      asNewTurn: true,
      keep: () => keepJoiningMessage({
        actorClerkId,
        threadId: run.threadId,
        runId: run.runId,
        executionId: run.executionId,
        text: prompt,
        submissionKey: input.submissionKey,
        prepared: input.attachments.prepared,
        unread: input.attachments.failed,
        metadata: { answersInput: toolCallId },
      }),
      goAhead: input.goAhead,
    });
  }
  try {
    await queueSteer(actorClerkId, run.runId, run.executionId, { text: promptForModel, ...(files ? { attachments: files } : {}) }, input.goAhead);
  } catch (error) {
    return refusal(error);
  }
  await keepJoiningMessage({
    actorClerkId,
    threadId: run.threadId,
    runId: run.runId,
    executionId: run.executionId,
    text: prompt,
    submissionKey: input.submissionKey,
    prepared: input.attachments.prepared,
    unread: input.attachments.failed,
    metadata: { steer: true },
  });
  return ndjson(async (emit) => {
    emit({ type: "steer_queued", runId: run.runId, ...(run.threadId ? { threadId: run.threadId } : {}) });
  });
}

/** Whether the user may still use this agent (it exists, is shared with them and has a published release). */
async function agentIsAvailable(actorClerkId: string, agentId: string) {
  if (isBuiltinAgentId(agentId)) return Boolean(builtinAgent(agentId));
  const runtime = await query<unknown & object, { agentId?: unknown } | null>("spectraArtifacts:getAgentRuntime", {
    actorClerkId,
    agentId,
  }).catch(() => null);
  return typeof runtime?.agentId === "string";
}

/** A chosen agent that cannot run: a clear typed error, never a silent fallback to Auto. */
function agentUnavailable() {
  return new Response(AGENT_UNAVAILABLE_MESSAGE, {
    status: 409,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Spectra-Error": AGENT_UNAVAILABLE },
  });
}

export function handleSpectraRunRequest(request: NextRequest) {
  return withSpectraRequestLog({ method: request.method, path: request.nextUrl.pathname }, () => handleSpectraRunRequestInLog(request));
}

async function handleSpectraRunRequestInLog(request: NextRequest) {
  const rawBody = await request.text();
  let body: Body;
  try {
    body = JSON.parse(rawBody) as Body;
  } catch {
    return new Response("Invalid request body", { status: 400 });
  }
  const action = body.action ?? "run";

  if (action === "scheduled_run" || action === "scheduled_resume") {
    if (!verifyScheduledCallback(request, rawBody)) return new Response("Forbidden", { status: 403 });
    try {
      await executeScheduledRun(action === "scheduled_resume" ? { ...body, payload: { ...(body.payload ?? {}), mode: "resume" } } : body);
      return Response.json({ completed: true });
    } catch (error) {
      return Response.json({ completed: false, error: publicError(error) }, { status: 500 });
    }
  }

  // A helper has its place, or a chat goes on because one is back or asks (convex/helpers.ts). A failure is tried again there.
  if (action === "helper_begins" || action === "chat_goes_on") {
    if (!verifyScheduledCallback(request, rawBody)) return new Response("Forbidden", { status: 403 });
    const { actorClerkId, threadId, prompt, key, timeZone = "UTC" } = body;
    const goAhead = typeof body.goAhead === "string" ? body.goAhead : undefined;
    if (!actorClerkId || !threadId) return new Response("actorClerkId and threadId are required", { status: 400 });
    try {
      await asOwner(actorClerkId, async () => {
        if (action === "chat_goes_on") return await startRun({ actorClerkId, threadId, prompt: prompt ?? "", key: key ?? "", timeZone, fromSpectra: true, goAhead });
        await helperBegins(actorClerkId, threadId, ({ text, go: _go, goAhead: its, ...run }) => answerAndResume({ actorClerkId, ...run, answer: { kind: "question", text }, goAhead: chatsOwn(its) }));
      });
      return Response.json({ started: true });
    } catch (error) {
      return Response.json({ started: false, error: publicError(error) }, { status: 500 });
    }
  }

  if (action === "agent_forgets") {
    if (!verifyScheduledCallback(request, rawBody)) return new Response("Forbidden", { status: 403 });
    const owner = body.actorClerkId?.trim();
    if (!owner) return new Response("actorClerkId is required", { status: 400 });
    return Response.json({ done: await asOwner(owner, () => forgetDeletedThreads(owner)).catch(() => 0) });
  }

  let actor: Awaited<ReturnType<typeof requireActor>>;
  try {
    actor = await requireActor();
  } catch (error) {
    return new Response(publicError(error), { status: errorStatus(error) });
  }

  if (action === "ui_observer" || action === "ui_observer_ack") return handleUiObserverRequest(action, body.payload);

  if (action === "clear_agent") {
    const runId = body.runId?.trim();
    if (!runId) return new Response("runId is required", { status: 400 });
    try {
      return Response.json(await mutate("spectraRuns:clearRetainedAgent", { runId }));
    } catch (error) {
      return new Response(publicError(error), { status: 409 });
    }
  }

  // Typed into the notes on Profile: filed in the background, never a conversation.
  if (action === "tell_memory") {
    const said = body.prompt?.trim();
    if (!said) return new Response("Write what to remember first.", { status: 400 });
    try {
      return Response.json(await tellMemory(actor.clerkId, said.slice(0, 4_000)));
    } catch (error) {
      return new Response(publicError(error), { status: 502 });
    }
  }

  if (action === "run") {
    const prompt = body.prompt?.trim();
    const surface = body.surface;
    if (!prompt) return new Response("Invalid prompt", { status: 400 });
    if (!surface || !["chat", "workspace", "artifacts", "artifact"].includes(surface)) return new Response("Invalid surface", { status: 400 });
    const threadId = body.threadId?.trim() || undefined;
    const pointers = normalizePointers(body);
    // A string chooses an agent; null switches the thread back to Auto.
    const chosenAgentId = typeof body.agentId === "string" && body.agentId.trim() ? body.agentId.trim() : undefined;
    // A passport is read by the Memory agent, in a thread of its own.
    const passport = passportOf(body.passport);
    if (passport && chosenAgentId !== MEMORY_AGENT_ID) return new Response("A passport is read by the Memory agent.", { status: 400 });
    // Independent checks run together: they sit before the first token.
    const [goAhead, prepared, joinable, agentAvailable] = await Promise.all([
      goAheadOf(body, actor.accountId).catch(refusal),
      // A file that cannot be read is set aside, never the message: the words
      // still start the thread and the reply says which file it could not open.
      prepareAttachmentsKeepingFailures(body.attachments),
      joinableRun(actor.clerkId, threadId, body.steerRunId?.trim() || undefined),
      chosenAgentId ? agentIsAvailable(actor.clerkId, chosenAgentId) : Promise.resolve(true),
    ]);
    if (goAhead instanceof Response) return goAhead;
    let attachments = prepared.prepared;
    const unreadFiles: Array<{ name: string; reason: string }> = [...prepared.failed];
    if (joinable)
      return joinRun({
        actorClerkId: actor.clerkId,
        run: joinable,
        prompt,
        submissionKey: body.submissionKey,
        timeZone: body.timeZone,
        goAhead,
        attachments: { input: prepared.kept, prepared: attachments, failed: prepared.failed },
      });
    if (!agentAvailable) return agentUnavailable();
    let created: {
      runId: string;
      resultCardId: string;
      card: Card | null;
      threadId: string;
      executionId: string;
      workspaceId?: string;
      created: boolean;
    };
    try {
      created = await mutate<unknown & object, typeof created>("spectraRuns:beginRun", {
        actorClerkId: actor.clerkId,
        sourceSurface: surface === "artifacts" ? "artifact" : surface,
        userPrompt: prompt,
        submissionKey: body.submissionKey?.trim() || crypto.randomUUID(),
        threadId,
        workspaceId: body.workspaceId,
        artifactId: body.artifactId,
        ...(Object.keys(pointers).length ? { pointers } : {}),
        ...(body.agentId === null ? { clearRetainedAgent: true } : {}),
        ...(passport && !threadId ? { passport } : {}),
        messageMetadata: {
          attachments: messageFiles(attachments, prepared.failed),
        },
        ...goAhead,
      });
    } catch (error) {
      return refusal(error);
    }
    if (created.created && attachments.length > 0) {
      // The thread and the message already exist: the run goes on without a
      // file that could not be stored rather than never answering.
      const kept = await persistRunAttachments(created.runId, created.executionId, prepared.kept, attachments);
      unreadFiles.push(...kept.failed.map(({ name, reason }) => ({ name, reason: publicError(new Error(reason)) })));
      attachments = kept.stored;
    }
    const initialCard = created.card ?? (await latestCard(actor.clerkId, created.runId));
    const prelude = (emit: (event: unknown) => void) => {
      emit({ type: "run_created", runId: created.runId, card: streamCard(initialCard) });
      emit({ type: "thread_ready", runId: created.runId, threadId: created.threadId });
    };
    // A repeated submission joins the run it already started.
    if (!created.created) return ndjson(async (emit) => prelude(emit));
    return dispatch({
      actorClerkId: actor.clerkId,
      runId: created.runId,
      resultCardId: created.resultCardId,
      executionId: created.executionId,
      payload: {
        mode: "start",
        prompt: `${readableMessage(prompt)}${leftOutNote(unreadFiles)}`,
        surface,
        threadId: created.threadId,
        workspaceId: created.workspaceId ?? body.workspaceId,
        scopeNodeId: body.scopeNodeId,
        artifactId: body.artifactId,
        ...pointers,
        timeZone: body.timeZone,
        ...(chosenAgentId ? { agentId: chosenAgentId } : {}),
        unreachable: normalizeUnreachable(body.unreachable),
      },
      attachments,
      prelude,
    });
  }

  let runId = body.runId?.trim();
  const resolvedPendingSubmission = action === "stop" && !runId && Boolean(body.submissionKey?.trim());
  if (resolvedPendingSubmission) {
    const resolved = await query<{ submissionKey: string }, { runId: string } | null>("spectraRuns:resolveBySubmissionKey", {
      submissionKey: body.submissionKey!.trim(),
    }).catch(() => null);
    runId = resolved?.runId;
  }
  if (!runId) return new Response("runId is required", { status: 400 });
  // Controls carry the attempt they showed, so a stale view can never act on
  // a newer attempt. Only Stop before the first acknowledgement resolves it.
  let expectedExecutionId = body.executionId?.trim();
  if (!expectedExecutionId && resolvedPendingSubmission) {
    const detail = await query<unknown & object, RunDetail>("spectraRuns:get", { actorClerkId: actor.clerkId, runId }).catch(() => null);
    expectedExecutionId = detail?.run.executionId;
  }
  if (!expectedExecutionId)
    return new Response("This run control is missing the displayed attempt. Refresh it and try again.", { status: 409 });

  if (action === "stop") {
    let stopped: { alreadyStopped: boolean; executionId?: string; helpers?: Array<{ runId: string; executionId: string }> };
    try {
      stopped = await mutate<unknown & object, typeof stopped>("spectraRuns:stopRun", {
        actorClerkId: actor.clerkId,
        runId,
        executionId: expectedExecutionId,
      });
    } catch (error) {
      return new Response(publicError(error), { status: 409 });
    }
    stopLiveAttempt(runId, stopped.executionId ?? expectedExecutionId);
    await settleForRun(actor.clerkId, runId, stopped.executionId, "failed");
    // What a work's chat had set going beside itself stops with it.
    for (const helper of stopped.helpers ?? []) {
      await mutate("spectraRuns:stopRun", { actorClerkId: actor.clerkId, ...helper }).catch(() => null);
      stopLiveAttempt(helper.runId, helper.executionId);
      await settleForRun(actor.clerkId, helper.runId, helper.executionId, "failed");
    }
    return new Response(null, { status: 204 });
  }

  // Everything from here on says something into the run, or takes back what it did.
  const goAhead = await goAheadOf(body, actor.accountId).catch(refusal);
  if (goAhead instanceof Response) return goAhead;

  if (action === "steer") {
    const steer = body.text?.trim() ?? "";
    const files = await prepareAttachmentsKeepingFailures(body.attachments);
    const prepared: PreparedAttachment[] = files.prepared;
    if (!steer && !prepared.length)
      return new Response(files.failed.length ? `Spectra could not read ${files.failed.map((file) => file.name).join(", ")}.` : "Write a message first.", { status: 400 });
    const steerText = `${steer}${leftOutNote(files.failed)}`.trim();
    let queued: { threadId: string | null } | null;
    try {
      queued = await queueSteer(actor.clerkId, runId, expectedExecutionId, {
        text: steerText,
        ...(prepared.length ? { attachments: { input: files.kept, prepared } } : {}),
      }, goAhead);
    } catch (error) {
      // The run is waiting or finished: the client sends the message as a new
      // turn, which answers a waiting run or starts the next one.
      return refusal(error);
    }
    await keepJoiningMessage({
      actorClerkId: actor.clerkId,
      threadId: queued?.threadId,
      runId,
      executionId: expectedExecutionId,
      text: steer,
      submissionKey: body.submissionKey,
      prepared,
      unread: files.failed,
      metadata: { steer: true },
    });
    return Response.json({ queued: true });
  }

  if (action === "answer" || action === "confirm" || action === "cancel") {
    let toolCallId = body.toolCallId?.trim();
    const answer = action === "answer" ? body.answer : { kind: "approval" as const, allowed: action === "confirm" };
    // Controls that show only the run (a Dock card) answer its open question.
    if (!toolCallId) {
      const loaded = await query<unknown & object, { pending?: { toolCallId?: string } | null } | null>("spectraHarness:load", {
        actorClerkId: actor.clerkId,
        runId,
      }).catch(() => null);
      toolCallId = loaded?.pending?.toolCallId;
    }
    if (!toolCallId || !answer) return new Response("This question is no longer open.", { status: 409 });
    return answerAndResume({
      actorClerkId: actor.clerkId,
      runId,
      executionId: expectedExecutionId,
      toolCallId,
      answer,
      ...(body.text?.trim() ? { message: { text: body.text } } : {}),
      uiObserver: body.uiObserver,
      timeZone: body.timeZone,
      goAhead,
    });
  }

  if (action === "retry") {
    const current = await query<{ actorClerkId: string; runId: string }, RunDetail>("spectraRuns:get", { actorClerkId: actor.clerkId, runId });
    if (current.run.executionId !== expectedExecutionId)
      return new Response("This run attempt is no longer current. Refresh it and try again.", { status: 409 });
    await mutate("spectraOperations:cancelPending", { actorClerkId: actor.clerkId, runId, executionId: expectedExecutionId }).catch(() => null);
    await settleForRun(actor.clerkId, runId, expectedExecutionId, "clear");
    let reset: RetryReset;
    try {
      reset = await mutate<unknown & object, RetryReset>("spectraRuns:resetForRetry", {
        actorClerkId: actor.clerkId,
        runId,
        executionId: expectedExecutionId,
        retryKey: body.submissionKey?.trim() || crypto.randomUUID(),
        ...goAhead,
      });
    } catch (error) {
      return refusal(error);
    }
    if (!reset.resultCardId) return new Response("Result card not found", { status: 409 });
    const card = await latestCard(actor.clerkId, runId);
    const prelude = (emit: (event: unknown) => void) => {
      emit({ type: "run_created", runId: runId!, card: streamCard(card) });
      if (current.run.threadId) emit({ type: "thread_ready", runId: runId!, threadId: current.run.threadId });
    };
    if (!reset.created) return ndjson(async (emit) => prelude(emit));
    return dispatch({
      actorClerkId: actor.clerkId,
      runId,
      resultCardId: reset.resultCardId,
      executionId: reset.executionId,
      payload: payloadForRun({ ...current.run, userPrompt: reset.prompt }, "retry", body.timeZone),
      attachments: scheduledExecution() ? undefined : await loadRunAttachments(runId, reset.executionId).catch(() => []),
      prelude,
    });
  }

  if (action === "revert") return revertRun(actor.clerkId, runId, expectedExecutionId, undefined, undefined, goAhead.goAhead);

  return new Response("Unknown action", { status: 400 });
}
