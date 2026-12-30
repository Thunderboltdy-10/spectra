import { mustBeLetIn, vGoAhead } from "./letIn";
import { onlyServer, vServerMark } from "./fromServer";
import type { QuestionPart } from "../shared/questions";
import { builtinAgent, isBuiltinAgentId } from "../shared/agents/builtin";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { commandCanBeReversed } from "../shared/run-undo";
import { normalizeMediaType, normalizeSha256 } from "../shared/intake-integrity";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_WORDS, MAX_RUN_ATTACHMENTS } from "../shared/intake-limits";
import type { Doc, Id } from "./_generated/dataModel";
import { getAuthenticatedActor } from "./identityShared";
import { blobReceiptUnder, blobUploadAddress, bytesReadUrl, forgetBlob, keepsBytes } from "./blobStore";
import { assertAiAllowance, recordRunCost } from "./aiCost";
import { applicationApprovalScope } from "./spectraApplicationWriteScope";
import { currentArtifactApprovalScope } from "./spectraArtifactWriteScope";
import { mergeUiObserverInterest, uiObservationSnapshot } from "./spectraUiObservation";
import { vUiObserverInterest } from "./spectraUiObservationSchema";
import {
  ensureThreadWorkspacePlacement,
  requireArtifactCapability,
} from "./spectraShared";
import {
  ACTIVE_RUN_STATUSES,
  canTransitionRunStatus,
  interruptionRecovery,
  isActiveRunStatus,
  isTerminalRunStatus,
  requireCurrentExecution,
} from "./spectraRunLifecycle";
import {
  findPrimaryNode,
  hideThreadTabs,
  syncSourceNodes,
} from "./orgTreeShared";
import { releaseClaimsForRun } from "./regionClaims";
import { thinkingHeading } from "../shared/thinking";
import { chatOf, helperKey, openHelpers, runSettled, stopAskedBy } from "./helpers";
import { touchWork } from "./workChats";
import { usagePart } from "../shared/code-usage";
import { runNativeSyncOutcome } from "./bridgeWriteOperations";
import { readContinuation, transferClarificationContinuation } from "./spectraRunContinuations";
import { backInLine, canGoOn } from "./runsGoOn";
import { incrementOperationalCounter } from "./operationalCounters";
import { recordAgentInvocation, recordAgentUserUse, settleAgentInvocation } from "./agents";
import { recordModelTokenUsage } from "./metering";
import {
  shouldRenewSpectraRunLease,
  SPECTRA_RUN_LEASE_DURATION_MS,
} from "../src/features/spectra/ai/run-lease";
import {
  compactResultCardForRead,
  compactStoredResultCardSummary,
  compactStoredRunTabSummary,
  projectRunTabSummary,
  withoutModels,
  RESULT_CARD_SUMMARY_READ_MODEL_VERSION,
  RUN_TAB_PROJECTION_VERSION,
  upsertResultCardSummary,
  lastRunEventSequence,
} from "./spectraRunProjection";
import { assertPlatformRunning, platformStopped } from "./platformControls";

function usageTokenCounts(usage: unknown) {
  const usageRecord =
    usage && typeof usage === "object" && !Array.isArray(usage)
      ? (usage as Record<string, unknown>)
      : {};
  const inputTokens =
    typeof usageRecord.promptTokens === "number"
      ? usageRecord.promptTokens
      : typeof usageRecord.input_tokens === "number"
        ? usageRecord.input_tokens
        : 0;
  const outputTokens =
    typeof usageRecord.completionTokens === "number"
      ? usageRecord.completionTokens
      : typeof usageRecord.output_tokens === "number"
        ? usageRecord.output_tokens
        : 0;
  return {
    inputTokens: Math.max(0, Math.round(inputTokens)),
    outputTokens: Math.max(0, Math.round(outputTokens)),
  };
}

/**
 * Meters a run's cumulative usage for its current execution. Usage is reported
 * several times per execution (the heartbeat snapshot, Stop, stale-lease
 * recovery, the worker's own final status), so only the growth over what was
 * already metered is recorded. Each worker's usage counts from zero, so a
 * replacement worker after a lease takeover is metered against its own total
 * (it used to be metered only once it passed the first worker's total). The
 * first worker keeps the execution-keyed idempotency prefix; later growth is
 * keyed by the total it starts from, so a retried mutation never meters the
 * same growth twice.
 */
async function recordRunModelMeters(
  ctx: MutationCtx,
  run: Doc<"spectraAiRuns">,
  usage: unknown,
  occurredAt: number,
  reporterWorkerId?: string,
) {
  if (!run.executionId) return;
  const { inputTokens, outputTokens } = usageTokenCounts(usage);
  const current =
    run.meteredUsage?.executionId === run.executionId ? run.meteredUsage : undefined;
  const lastWorkerId = current?.workers?.at(-1)?.workerId;
  const workerId = reporterWorkerId ?? run.workerId ?? lastWorkerId ?? "worker";
  // A total metered before per-worker tracking belongs to one worker.
  const workers = current?.workers ?? (current
    ? [{ workerId, inputTokens: current.inputTokens, outputTokens: current.outputTokens }]
    : []);
  const index = workers.findIndex((entry) => entry.workerId === workerId);
  const metered = index >= 0 ? workers[index]! : { workerId, inputTokens: 0, outputTokens: 0 };
  const inputGrowth = Math.max(0, inputTokens - metered.inputTokens);
  const outputGrowth = Math.max(0, outputTokens - metered.outputTokens);
  if (inputGrowth === 0 && outputGrowth === 0) return;
  const firstWorker = index === 0 || workers.length === 0;
  const executionPrefix = `spectra-run:${run._id}:${run.executionId}${firstWorker ? "" : `:worker:${workerId}`}`;
  await recordModelTokenUsage(ctx, {
    schoolId: run.schoolId,
    accountId: run.ownerAccountId,
    inputTokens: inputGrowth,
    outputTokens: outputGrowth,
    sourceType: "spectra_run",
    sourceId: String(run._id),
    idempotencyPrefix:
      metered.inputTokens === 0 && metered.outputTokens === 0
        ? executionPrefix
        : `${executionPrefix}:from:${metered.inputTokens}:${metered.outputTokens}`,
    dimensions: { surface: run.sourceSurface, status: run.status },
    occurredAt,
  });
  const thread = run.threadId ? await ctx.db.get(run.threadId) : null;
  const unit = thread?.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
  // Tokens by kind, priced, into the person's month (06, "AI").
  const cost = await recordRunCost(ctx, {
    accountId: run.ownerAccountId,
    schoolId: run.schoolId,
    usage,
    before: "cost" in metered ? metered.cost : undefined,
    newRun: !current,
    now: occurredAt,
    run: { runId: run._id, executionId: run.executionId, workerId },
    project: unit?.code?.artifactId,
    part: usagePart(thread, Boolean(unit?.code)),
  });
  const updated = {
    workerId,
    inputTokens: Math.max(inputTokens, metered.inputTokens),
    outputTokens: Math.max(outputTokens, metered.outputTokens),
    ...(cost ? { cost } : {}),
  };
  const nextWorkers = index >= 0
    ? workers.map((entry, position) => (position === index ? updated : entry))
    : [...workers, updated];
  await ctx.db.patch(run._id, {
    meteredUsage: {
      executionId: run.executionId,
      inputTokens: nextWorkers.reduce((sum, entry) => sum + entry.inputTokens, 0),
      outputTokens: nextWorkers.reduce((sum, entry) => sum + entry.outputTokens, 0),
      workers: nextWorkers,
    },
  });
}

const vSurface = v.union(
  v.literal("chat"),
  v.literal("workspace"),
  v.literal("artifact"),
);
const vAttachmentHandling = v.union(
  v.literal("pdf"),
  v.literal("text"),
  v.literal("docx"),
  v.literal("xlsx"),
  v.literal("pptx"),
  v.literal("image"),
);
const vRunStatus = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("awaiting_confirmation"),
  v.literal("awaiting_resolution"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("cancelled"),
);
const vResultVariant = v.union(
  v.literal("status"),
  v.literal("artifact"),
  v.literal("thread"),
  v.literal("operation"),
  v.literal("error"),
);
const vRunPhase = v.union(
  v.literal("created"),
  v.literal("preparing"),
  v.literal("planning"),
  v.literal("reading"),
  v.literal("retrieving"),
  v.literal("creating"),
  v.literal("updating"),
  v.literal("applying"),
  v.literal("streaming"),
  v.literal("checking"),
  v.literal("approval"),
  v.literal("conflict"),
  v.literal("completed"),
  v.literal("stopped"),
  v.literal("interrupted"),
  v.literal("partial"),
  v.literal("failed"),
);
const vResultAction = v.object({
  key: v.string(),
  label: v.string(),
  targetType: v.optional(
    v.union(
      v.literal("artifact"),
      v.literal("thread"),
      v.literal("run"),
      v.literal("workspace"),
    ),
  ),
  targetId: v.optional(v.string()),
});

function eventStep(type: string, payload: unknown) {
  if (!["progress", "checkpoint", "operation_result", "caption", "step", "reasoning_delta"].includes(type))
    return undefined;
  const record =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  if (type === "reasoning_delta") return typeof record.content === "string" ? thinkingHeading(record.content) : undefined;
  // What the AI harness is doing now is the Dock's step.
  if (type === "step")
    return record.status === "running" && typeof record.label === "string" && record.label.trim()
      ? record.label.replace(/\*/g, "").trim().slice(0, 240)
      : undefined;
  if (type === "caption")
    return typeof record.text === "string" && record.text.trim()
      ? record.text.trim().slice(0, 240)
      : undefined;
  const item =
    record.runItem && typeof record.runItem === "object"
      ? (record.runItem as Record<string, unknown>)
      : {};
  const itemPayload =
    item.payload && typeof item.payload === "object"
      ? (item.payload as Record<string, unknown>)
      : {};
  const checkpoint =
    itemPayload.checkpoint && typeof itemPayload.checkpoint === "object"
      ? (itemPayload.checkpoint as Record<string, unknown>)
      : {};
  const value =
    typeof checkpoint.summary === "string"
      ? checkpoint.summary
      : typeof record.detail === "string"
        ? record.detail
        : typeof record.title === "string"
          ? record.title
          : typeof record.message === "string"
            ? record.message
            : undefined;
  return value?.trim() || undefined;
}

function collapseDockSteps(values: readonly string[]) {
  return values.reduce<string[]>((steps, value) => {
    const previous = steps.at(-1);
    if (!previous) return [value];
    if (previous === value) return steps;
    const prior = previous.toLocaleLowerCase();
    const next = value.toLocaleLowerCase();
    if (prior.startsWith(next) || next.startsWith(prior))
      return [...steps.slice(0, -1), value.length >= previous.length ? value : previous];
    return [...steps, value];
  }, []).slice(-8);
}

function dockSummaryAfterEvents(
  run: Doc<"spectraAiRuns">,
  events: readonly { type: string; payload: unknown }[],
) {
  const steps = events.flatMap((event) => {
    const value = eventStep(event.type, event.payload);
    return value ? [value] : [];
  });
  if (!steps.length) return run.dockSummary;
  const recentSteps = collapseDockSteps([
    ...(run.dockSummary?.recentSteps ?? []),
    ...steps,
  ]);
  return {
    ...(run.dockSummary ?? {}),
    checkpointSummary: recentSteps.at(-1),
    recentSteps,
  };
}

function operationTargetIds(
  operations: readonly Doc<"spectraOperations">[],
) {
  const artifactIds = new Set<string>();
  const workspaceIds = new Set<string>();
  for (const operation of operations) {
    if (operation.pendingArtifactId)
      artifactIds.add(String(operation.pendingArtifactId));
    if (operation.pendingWorkspaceId)
      workspaceIds.add(String(operation.pendingWorkspaceId));
    if (operation.conflict?.artifactId)
      artifactIds.add(String(operation.conflict.artifactId));
    for (const affected of operation.affected) {
      if (affected.type === "artifact") artifactIds.add(affected.id);
      if (affected.type === "workspace") workspaceIds.add(affected.id);
    }
  }
  return { artifactIds, workspaceIds };
}

async function requireActor(ctx: Parameters<typeof getAuthenticatedActor>[0]) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor)
    throw new Error("AUTH_NO_SCHOOL: An active school membership is required.");
  return actor;
}

function legacyTabRunFallback(
  tab: Doc<"spectraRunTabs">,
  card:
    | Pick<Doc<"spectraResultCards">, "status" | "artifactId" | "updatedAt">
    | null,
) {
  return {
    _id: tab.runId,
    executionId: undefined,
    attemptId: undefined,
    outcome: undefined,
    status: card?.status ?? ("completed" as const),
    phase: undefined,
    sourceSurface: tab.surface,
    threadId: tab.threadId,
    workspaceId: tab.workspaceId,
    artifactId: tab.artifactId ?? card?.artifactId,
    userPrompt: "",
    decision: undefined,
    finalSummary: undefined,
    error: undefined,
    providerUsed: undefined,
    attemptCount: undefined,
    recoveryState: undefined,
    retryable: undefined,
    traceDegraded: undefined,
    selectedAgentId: undefined,
    selectedAgentVersionId: undefined,
    dockSummary: undefined,
    createdAt: tab.createdAt,
    updatedAt: Math.max(tab.updatedAt, card?.updatedAt ?? 0),
  };
}

/** Current tabs are summary-only; a legacy row gets one bounded repair read. */
async function readTabRunSummary(
  ctx: Parameters<typeof requireActor>[0],
  tab: Doc<"spectraRunTabs">,
  card:
    | Pick<Doc<"spectraResultCards">, "status" | "artifactId" | "updatedAt">
    | null,
) {
  if (
    tab.projectionVersion === RUN_TAB_PROJECTION_VERSION &&
    tab.runSummary?._id === tab.runId
  )
    return compactStoredRunTabSummary(tab.runSummary);
  const run = await ctx.db.get(tab.runId);
  return run ? projectRunTabSummary(run) : legacyTabRunFallback(tab, card);
}

async function readCardRunSummary(
  ctx: Parameters<typeof requireActor>[0],
  card: Doc<"spectraResultCards"> | Doc<"spectraResultCardSummaries">,
  actor: Awaited<ReturnType<typeof requireActor>>,
): Promise<ReturnType<typeof projectRunTabSummary> | null> {
  if ("cardId" in card) {
    if (
      card.ownerAccountId === actor._id &&
      card.schoolId === actor.schoolId &&
      card.readModelVersion === RESULT_CARD_SUMMARY_READ_MODEL_VERSION &&
      card.runSummary &&
      typeof card.runSummary === "object" &&
      !Array.isArray(card.runSummary) &&
      card.runSummary._id === card.runId
    )
      return compactStoredRunTabSummary(
        card.runSummary as NonNullable<Doc<"spectraRunTabs">["runSummary"]>,
      );
    const canonical = await ctx.db.get(card.cardId);
    return canonical ? readCardRunSummary(ctx, canonical, actor) : null;
  }
  // Canonical cards are a legacy fallback only. Their embedded runSummary can
  // be stale because run-only trigger writes intentionally no longer touch
  // the heavy card row, so resolve the current run instead of trusting it.
  const run = await ctx.db.get(card.runId);
  return run &&
    run.ownerAccountId === actor._id &&
    run.schoolId === actor.schoolId
    ? projectRunTabSummary(run)
    : null;
}

const RESULT_CARD_READ_MODEL_MIGRATION_KEY = "spectraResultCardSummaries";

async function resultCardReadModelIsComplete(
  ctx: Parameters<typeof requireActor>[0],
) {
  const migration = await ctx.db
    .query("spectraReadModelMigrations")
    .withIndex("by_key", (q) =>
      q.eq("key", RESULT_CARD_READ_MODEL_MIGRATION_KEY),
    )
    .unique();
  return (
    migration?.version === RESULT_CARD_SUMMARY_READ_MODEL_VERSION &&
    migration.state === "complete"
  );
}

async function requireOwnedRun(
  ctx: Parameters<typeof getAuthenticatedActor>[0],
  runId: Id<"spectraAiRuns">,
) {
  const actor = await requireActor(ctx);
  const run = await ctx.db.get(runId);
  if (
    !run ||
    run.ownerAccountId !== actor._id ||
    run.schoolId !== actor.schoolId
  ) {
    throw new Error("AI run not found");
  }
  return { actor, run };
}

const ATTACHMENT_RETRY_MESSAGE =
  "Attached files are not retained for retry. Reattach them and start a new run.";

function messageHasAttachmentInput(message: Doc<"spectraMessages">) {
  if (message.role !== "user" || !message.metadata) return false;
  const metadata =
    typeof message.metadata === "object" && !Array.isArray(message.metadata)
      ? (message.metadata as Record<string, unknown>)
      : undefined;
  return carriesFiles(metadata?.attachments);
}

/** Files that were read: one left out was never part of the request. */
function carriesFiles(attachments: unknown) {
  return Array.isArray(attachments) && attachments.some((file) => !recordValue(file).unread);
}

async function runHasAttachmentInput(
  ctx: Parameters<typeof getAuthenticatedActor>[0],
  runId: Id<"spectraAiRuns">,
) {
  const messages = await ctx.db
    .query("spectraMessages")
    .withIndex("by_run", (q) => q.eq("runId", runId))
    .collect();
  const serializedInput = messages.some(messageHasAttachmentInput);
  const retained = await ctx.db
    .query("spectraRunAttachments")
    .withIndex("by_run_execution", (q) => q.eq("runId", runId))
    .collect();
  const retainedCandidates = retained.filter(
    (attachment) =>
      !wasMade(attachment) &&
      attachment.status !== "quarantined" &&
      attachment.status !== "uploading" &&
      keepsBytes(attachment),
  );
  const hasRetainedBytes = (
    await Promise.all(
      retainedCandidates.map((attachment) => bytesReadUrl(ctx, attachment)),
    )
  ).some(Boolean);
  return serializedInput && !hasRetainedBytes;
}


function durableArtifactWritesArmRunUndo(
  operations: ReadonlyArray<{
    type: string;
    status: string;
    input?: unknown;
    affected: Array<{ type: string; id: string }>;
    pendingArtifactId?: string;
  }>,
) {
  return operations.some(
    (operation) =>
      operation.status === "executed" &&
      (((operation.type === "artifact.create" ||
        operation.type === "artifact.update") &&
        operation.affected.some(
          (item) => item.type === "artifact" && Boolean(item.id),
        )) ||
        (operation.type === "app.command" &&
          commandCanBeReversed((operation.input as { command?: unknown } | undefined)?.command, (operation.input as { args?: unknown }).args))),
  );
}

/** Stop can land after finalizePendingLive and before markExecuted. */
async function durableArtifactWritesArmRunUndoIncludingPending(
  ctx: MutationCtx,
  operations: ReadonlyArray<{
    type: string;
    status: string;
    input?: unknown;
    affected: Array<{ type: string; id: string }>;
    pendingArtifactId?: string;
  }>,
) {
  if (durableArtifactWritesArmRunUndo(operations)) return true;
  for (const operation of operations) {
    if (
      operation.status !== "executing" &&
      operation.status !== "executed"
    )
      continue;
    if (
      operation.type !== "artifact.create" &&
      operation.type !== "artifact.update"
    )
      continue;
    const pendingId = operation.pendingArtifactId;
    if (!pendingId) continue;
    const artifactId = ctx.db.normalizeId("spectraArtifacts", pendingId);
    if (!artifactId) continue;
    const artifact = await ctx.db.get(artifactId);
    if (artifact?.currentVersionId) return true;
  }
  return false;
}

function recoveryForRun(
  operationStatuses: Parameters<typeof interruptionRecovery>[0],
  hasPartialResponse: boolean,
  attachmentsUnavailable: boolean,
) {
  const recovery = interruptionRecovery(
    operationStatuses,
    hasPartialResponse,
  );
  return attachmentsUnavailable ? { ...recovery, retryable: false } : recovery;
}

type ContinuationSelection = { questionId: string; choiceKey: string; choiceTitle: string };

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function assertContinuationSelection(
  message: Doc<"spectraMessages">,
  clarificationId: string,
  clarificationExecutionId: string,
  choiceKey: string,
  batchSelections: ContinuationSelection[] | undefined,
) {
  const metadata = recordValue(message.metadata);
  const clarification = recordValue(metadata.clarification);
  const selection = recordValue(metadata.choiceSelection);
  if (
    clarification.id !== clarificationId ||
    clarification.executionId !== clarificationExecutionId ||
    selection.clarificationId !== clarificationId ||
    selection.key !== choiceKey
  )
    throw new Error("This clarification belongs to an older run attempt. Start a new request.");
  const questions = Array.isArray(clarification.questions)
    ? clarification.questions.map(recordValue)
    : [];
  if (questions.length > 0) {
    if (choiceKey !== "batch" || !batchSelections || batchSelections.length !== questions.length)
      throw new Error("This batch clarification requires one exact answer per question.");
    const ids = questions.map((question) => String(question.id ?? ""));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length)
      throw new Error("This clarification has duplicate question ids. Start a new request.");
    if (
      new Set(batchSelections.map((row) => row.questionId)).size !== batchSelections.length ||
      batchSelections.some((row) => !ids.includes(row.questionId))
    )
      throw new Error("Each batch answer must belong to its original question.");
    const canonical = questions.map((question, index) => {
      const questionId = ids[index]!;
      const answer = batchSelections.find((row) => row.questionId === questionId);
      if (!answer) throw new Error("This batch clarification requires one exact answer per question.");
      if (answer.choiceKey === "skip") {
        if (answer.choiceTitle.trim() !== "Skipped")
          throw new Error("Skipped is the only valid skip value.");
        return { questionId, choiceKey: "skip", choiceTitle: "Skipped" };
      }
      const offered = (Array.isArray(question.options) ? question.options : [])
        .map(recordValue)
        .find((option) => option.key === answer.choiceKey);
      if (
        !offered ||
        typeof offered.title !== "string" ||
        offered.title.trim() !== answer.choiceTitle.trim()
      )
        throw new Error("That answer was not offered for its question.");
      return { questionId, choiceKey: answer.choiceKey, choiceTitle: answer.choiceTitle.trim() };
    });
    const stored = Array.isArray(selection.selections)
      ? selection.selections.map(recordValue)
      : [];
    if (
      stored.length !== canonical.length ||
      canonical.some((row) => {
        const saved = stored.find((item) => item.questionId === row.questionId);
        return saved?.choiceKey !== row.choiceKey || saved?.choiceTitle !== row.choiceTitle;
      })
    )
      throw new Error("That batch answer no longer matches the selected options. Start a new request.");
    return;
  }
  if (choiceKey === "skip" && selection.title === "Skipped") return;
  const offered = (Array.isArray(clarification.options) ? clarification.options : [])
    .map(recordValue)
    .find((option) => option.key === choiceKey);
  if (!offered || offered.title !== selection.title)
    throw new Error("That choice was not offered for this request. Start a new request.");
}

/** Per-account AI admission. One thread admits one live run, but threads are
 * free to create, so without an account-wide ceiling a single client can fan
 * out unbounded concurrent model work billed to its school. Only runs holding
 * a live lease count, so a crashed worker cannot lock the account out. A
 * helper's run is not one of them: how many of those work at once is kept
 * where they start (helpers.ts), and they wait rather than being refused. */
export const MAX_LIVE_RUNS_PER_ACCOUNT = 4;
export const MAX_RUNS_PER_ACCOUNT_PER_HOUR = 120;
const HOUR_MS = 60 * 60_000;

export async function assertRunAdmission(
  ctx: MutationCtx,
  ownerAccountId: Id<"accounts">,
  now: number,
) {
  await assertPlatformRunning(ctx, "ai");
  const byStatus = (status: "queued" | "running") =>
    ctx.db
      .query("spectraAiRuns")
      .withIndex("by_account_status", (q) =>
        q.eq("ownerAccountId", ownerAccountId).eq("status", status),
      )
      .take(64);
  const [queued, running, admission] = await Promise.all([
    byStatus("queued"),
    byStatus("running"),
    ctx.db
      .query("spectraRunAdmissions")
      .withIndex("by_account", (q) => q.eq("accountId", ownerAccountId))
      .unique(),
  ]);
  const live = [...queued, ...running].filter(
    (run) => !run.asHelper && (run.leaseExpiresAt ?? 0) > now,
  );
  if (live.length >= MAX_LIVE_RUNS_PER_ACCOUNT)
    throw new Error(
      "Several AI requests are already running. Wait for one to finish, or stop one, before starting another.",
    );
  // A rolling hour from two hourly counts: this hour's, plus the last hour's
  // weighted by how much of it still falls within the past sixty minutes.
  // Reading the hour's runs cost their whole rows, up to 120 of them (E3).
  const hourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const count = admission?.hourStart === hourStart ? admission.count : 0;
  const previous =
    admission?.hourStart === hourStart
      ? admission.previous
      : admission?.hourStart === hourStart - HOUR_MS
        ? admission.count
        : 0;
  const recent = count + previous * (1 - (now - hourStart) / HOUR_MS);
  if (recent >= MAX_RUNS_PER_ACCOUNT_PER_HOUR)
    throw new Error(
      "You have started many AI requests in the last hour. Wait a little before starting another.",
    );
  const next = { hourStart, count: count + 1, previous };
  if (admission) await ctx.db.patch(admission._id, next);
  else await ctx.db.insert("spectraRunAdmissions", { accountId: ownerAccountId, ...next });
}


/** An item named by id, type and title only: a label for the model, never content. */
const vRunPointer = v.object({ id: v.string(), type: v.string(), title: v.string() });
const vRunPointers = v.object({
  currentView: v.optional(v.string()),
  open: v.optional(v.array(vRunPointer)),
  selection: v.optional(v.object({ text: v.string(), in: v.optional(vRunPointer) })),
  references: v.optional(v.array(vRunPointer)),
  tray: v.optional(v.array(vRunPointer)),
  work: v.optional(vRunPointer),
});

/** What a user message records about its files: their names and kinds, never their contents. */
const vMessageMetadata = v.object({
  attachments: v.optional(v.array(v.object({
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
    handling: v.union(v.literal("pdf"), v.literal("text"), v.literal("docx"), v.literal("xlsx"), v.literal("pptx"), v.literal("image")),
    /** Why this file could not be read: it was left out. */
    unread: v.optional(v.string()),
  }))),
});

export const beginRun = mutation({
  args: {
    ...vServerMark,
    /** Page, open items, selection and @ references, kept for resumed attempts. */
    pointers: v.optional(vRunPointers),
    /** The user switched this thread back to Auto: forget its agent. */
    clearRetainedAgent: v.optional(v.boolean()),
    /** A new thread in which the Memory agent reads a passport the person brought. */
    passport: v.optional(
      v.object({
        kind: v.union(v.literal("everything"), v.literal("project"), v.literal("export")),
        app: v.string(),
        title: v.optional(v.string()),
      }),
    ),
    sourceSurface: vSurface,
    userPrompt: v.string(),
    submissionKey: v.string(),
    threadId: v.optional(v.id("spectraThreads")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    modelUsed: v.optional(v.string()),
    messageMetadata: v.optional(vMessageMetadata),
    /** Begun by Spectra itself on a work's chat: a helper is back and there is more to do. */
    fromSpectra: v.optional(v.boolean()),
    ...vGoAhead,
    clarificationId: v.optional(v.string()),
    clarificationMessageId: v.optional(v.id("spectraMessages")),
    clarificationExecutionId: v.optional(v.string()),
    choiceKey: v.optional(v.string()),
    batchSelections: v.optional(v.array(v.object({
      questionId: v.string(),
      choiceKey: v.string(),
      choiceTitle: v.string(),
    }))),
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraRuns:beginRun", args.server);
    const actor = await requireActor(ctx);
    // The thread keeps the whole message (as spectraThreads cleanContent does); the run's own row, read far more often, its start.
    const message = args.userPrompt
      .replace(/\u0000/g, "")
      .trim()
      .slice(0, 60_000);
    const cleanPrompt = message.slice(0, 12_000);
    if (!cleanPrompt) throw new Error("Write a message before starting a run.");
    if ((args.messageMetadata?.attachments?.length ?? 0) > MAX_RUN_ATTACHMENTS)
      throw new Error(`A message can carry at most ${MAX_RUN_ATTACHMENTS} files.`);
    // Only the names and kinds of its files are kept, whatever else is sent.
    if (args.messageMetadata && Object.keys(args.messageMetadata).some((key) => key !== "attachments"))
      throw new Error("MESSAGE_METADATA_INVALID");
    const existingRun = await ctx.db
      .query("spectraAiRuns")
      .withIndex("by_account_submission", (q) =>
        q
          .eq("ownerAccountId", actor._id)
          .eq("submissionKey", args.submissionKey),
      )
      .first();
    if (existingRun) {
      const existingCard = await ctx.db
        .query("spectraResultCards")
        .withIndex("by_run", (q) => q.eq("runId", existingRun._id))
        .first();
      if (!existingRun.threadId || !existingCard)
        throw new Error(
          "This request could not be restored safely. Start it again.",
        );
      return {
        runId: existingRun._id,
        resultCardId: existingCard._id,
        card: existingCard,
        workspaceId: existingRun.workspaceId,
        threadId: existingRun.threadId,
        executionId: existingRun.executionId ?? "legacy",
        created: false,
      };
    }
    let thread = args.threadId ? await ctx.db.get(args.threadId) : null;
    // A helper whose turn it is: started from here only, with the key its job was given.
    const asHelper = Boolean(thread?.helper?.startingAt && thread.ownerAccountId === actor._id && args.submissionKey === helperKey(thread));
    if (asHelper) await assertPlatformRunning(ctx, "ai");
    else await assertRunAdmission(ctx, actor._id, Date.now());
    await assertAiAllowance(ctx, actor._id, Date.now());

    if (
      args.threadId &&
      (!thread ||
        thread.ownerAccountId !== actor._id ||
        thread.schoolId !== actor.schoolId ||
        thread.status !== "active")
    )
      throw new Error("That conversation is no longer available.");
    await mustBeLetIn(ctx, thread, args);
    // Continuing a thread is an explicit request to keep working with its
    // primary artifact. The caller may have no open studio on the new surface
    // (for example after opening a Dock tab in quick chat), so recover that
    // target from the durable thread binding instead of dropping it.
    // A work's chat is about all of the work, never one thing in it.
    const inWork = thread?.workRole === "main" || thread?.workRole === "helper";
    let effectiveArtifactId = args.artifactId ?? (inWork ? undefined : thread?.artifactId);
    if (!effectiveArtifactId && thread && !inWork) {
      const derivedArtifact = (
        await ctx.db
          .query("spectraArtifacts")
          .withIndex("by_created_thread", (q) =>
            q.eq("createdFrom.threadId", thread!._id),
          )
          .order("desc")
          .take(12)
      ).find(
        (artifact) =>
          artifact.ownerAccountId === actor._id && artifact.status !== "deleted",
      );
      if (derivedArtifact) {
        effectiveArtifactId = derivedArtifact._id;
        // Opportunistically migrate older create threads so every later
        // continuation takes the direct, indexed path.
        await ctx.db.patch(thread._id, {
          artifactId: derivedArtifact._id,
          updatedAt: Date.now(),
          readSchemaVersion: 1,
        });
        thread = { ...thread, artifactId: derivedArtifact._id };
      }
    }
    let requestedWorkspaceId = args.workspaceId;
    if (!thread && !requestedWorkspaceId && effectiveArtifactId) {
      /* The work lives in exactly one place, so a conversation about it
         starts there rather than guessing between competing rows. */
      const node = await findPrimaryNode(
        ctx,
        actor._id,
        "work",
        effectiveArtifactId,
      );
      const context =
        node && node.deletedAt === undefined
          ? node.workspaceContextId
          : undefined;
      const workspace = context ? await ctx.db.get(context) : null;
      if (
        workspace &&
        workspace.ownerAccountId === actor._id &&
        workspace.schoolId === actor.schoolId &&
        workspace.status === "active"
      )
        requestedWorkspaceId = workspace._id;
    }
    if (requestedWorkspaceId) {
      const workspace = await ctx.db.get(requestedWorkspaceId);
      if (
        !workspace ||
        workspace.ownerAccountId !== actor._id ||
        workspace.schoolId !== actor.schoolId ||
        workspace.status !== "active"
      )
        throw new Error("That space is no longer available.");
    }
    if (effectiveArtifactId) {
      // A directly shared artifact is a legitimate AI context even when its
      // owner belongs to another school. Keep the run/thread private in the
      // actor's school, but authorize the artifact through the same audited
      // capability graph as the editor. Mutation execution independently
      // requires `modify`, so read-only collaborators can ask grounded
      // questions without gaining write authority.
      const { artifact } = await requireArtifactCapability(
        ctx,
        effectiveArtifactId,
        "read",
      );
      if (artifact.status === "deleted")
        throw new Error("That artifact is no longer available.");
    }
    let continuationRun: Doc<"spectraAiRuns"> | null = null;
    const hasClarificationReply = Boolean(
      args.clarificationId ||
        args.clarificationMessageId ||
        args.clarificationExecutionId ||
        args.choiceKey,
    );
    if (hasClarificationReply) {
      if (
        !args.clarificationId ||
        !args.clarificationMessageId ||
        !args.clarificationExecutionId ||
        !args.choiceKey ||
        !thread
      )
        throw new Error("This clarification reply is incomplete. Choose one of the current options again.");
      const message = await ctx.db.get(args.clarificationMessageId);
      if (!message || message.threadId !== thread._id || message.role !== "assistant" || !message.runId)
        throw new Error("This clarification is no longer available. Start a new request.");
      const askingRun = await ctx.db.get(message.runId);
      if (
        !askingRun ||
        askingRun.ownerAccountId !== actor._id ||
        askingRun.schoolId !== actor.schoolId ||
        askingRun.threadId !== thread._id ||
        askingRun.executionId !== args.clarificationExecutionId ||
        askingRun.status !== "awaiting_resolution"
      )
        throw new Error("This clarification is no longer active. Start a new request.");
      assertContinuationSelection(
        message,
        args.clarificationId,
        args.clarificationExecutionId,
        args.choiceKey,
        args.batchSelections,
      );
      continuationRun = askingRun;
    }
    if (thread) {
      // The account's active runs are few; the thread's history can be long,
      // and each run is a large row (E3).
      const activeRuns = (
        await Promise.all(
          ACTIVE_RUN_STATUSES.map((status) =>
            ctx.db
              .query("spectraAiRuns")
              .withIndex("by_account_status", (q) =>
                q.eq("ownerAccountId", actor._id).eq("status", status),
              )
              .take(64),
          ),
        )
      )
        .flat()
        .filter((run) => run.threadId === thread!._id)
        .sort((left, right) => right.updatedAt - left.updatedAt);
      const activeRun = activeRuns[0] ?? null;
      // A clarification can be answered in ordinary chat text. Resolve the
      // most recent waiting run in this same authenticated thread instead of
      // forcing the user to select a missing or hidden choice card. A normal
      // message cannot bypass a live worker or an approval request.
      if (
        !hasClarificationReply &&
        activeRun?.status === "awaiting_resolution"
      )
        continuationRun = activeRun;
      if (activeRun && activeRun._id !== continuationRun?._id)
        throw new Error(
          "This conversation is still responding. Start a new thread to work in parallel, or wait for it to finish.",
        );
      if (
        !inWork &&
        thread.workspaceId &&
        requestedWorkspaceId &&
        thread.workspaceId !== requestedWorkspaceId
      )
        throw new Error(
          "This conversation belongs to another space. Open it there, or start a new thread in this space.",
        );
    }

    // Keep attached source files available on the next message in the same
    // thread. A normal follow-up after a completed or interrupted run should
    // not lose file context merely because the browser did not upload the
    // same bytes again. Limit this to the thread's immediately preceding
    // terminal run and never inherit across accounts or active work.
    let attachmentSourceRun = continuationRun;
    const incomingAttachments = recordValue(args.messageMetadata).attachments;
    const hasIncomingAttachments = carriesFiles(incomingAttachments);
    if (
      !attachmentSourceRun &&
      thread &&
      !hasIncomingAttachments &&
      thread.lastRunId &&
      // Most runs carry no files: look for one before reading the whole run.
      (await ctx.db
        .query("spectraRunAttachments")
        .withIndex("by_run_execution", (q) => q.eq("runId", thread!.lastRunId!))
        .first())
    ) {
      const latestRun = await ctx.db.get(thread.lastRunId);
      if (
        latestRun &&
        latestRun.ownerAccountId === actor._id &&
        latestRun.schoolId === actor.schoolId &&
        latestRun.threadId === thread._id &&
        !isActiveRunStatus(latestRun.status)
      )
        attachmentSourceRun = latestRun;
    }

    const now = Date.now();
    if (continuationRun) {
      const threadMessages = thread
        ? await ctx.db
            .query("spectraMessages")
            .withIndex("by_thread_ordinal", (q) =>
              q.eq("threadId", thread!._id),
            )
            .order("desc")
            .collect()
        : [];
      const message = args.clarificationMessageId
        ? await ctx.db.get(args.clarificationMessageId)
        : threadMessages.find(
            (candidate) =>
              candidate.role === "assistant" &&
              candidate.runId === continuationRun!._id,
          );
      if (args.clarificationMessageId && !message)
        throw new Error("This clarification is no longer available. Start a new request.");
      if (message) {
        const metadata = recordValue(message.metadata);
        const clarification = recordValue(metadata.clarification);
        if (Object.keys(clarification).length > 0)
          await ctx.db.patch(message._id, {
            metadata: {
              ...metadata,
              clarification: {
                ...clarification,
                status: "consumed",
                consumedAt: now,
              },
            },
          });
      }
      await ctx.db.patch(continuationRun._id, {
        status: "completed",
        phase: "completed",
        outcome: "answer_only",
        finalSummary: "Clarification answered; continuing with the selected artifact.",
        completedAt: now,
        workerId: undefined,
        leaseExpiresAt: undefined,
        heartbeatAt: now,
        ...(continuationRun.clarification
          ? {
              clarification: {
                ...continuationRun.clarification,
                status: "consumed" as const,
                consumedAt: now,
              },
            }
          : {}),
        updatedAt: now,
      });
      const priorCards = await ctx.db
        .query("spectraResultCards")
        .withIndex("by_run", (q) => q.eq("runId", continuationRun!._id))
        .collect();
      await Promise.all(
        priorCards.map((card) =>
          ctx.db.patch(card._id, {
            status: "completed",
            title: "Continued",
            summary: "Your selection was accepted; the continuation is running.",
            actions: [],
            updatedAt: now,
          }),
        ),
      );
    }
    // A neutral status label is replaced by the first structured model title.
    // Never fabricate a prompt-truncation title before the model responds.
    const title = "New thread";
    const workspaceId = thread ? (thread.workspaceId ?? (inWork ? requestedWorkspaceId : undefined)) : requestedWorkspaceId;
    if (thread && args.clearRetainedAgent && (thread.retainedAgentId || thread.retainedBuiltinAgent)) {
      await ctx.db.patch(thread._id, { retainedAgentId: undefined, retainedAgentVersionId: undefined, retainedBuiltinAgent: undefined, readSchemaVersion: 1 });
      thread = { ...thread, retainedAgentId: undefined, retainedAgentVersionId: undefined, retainedBuiltinAgent: undefined };
    }
    let threadId = thread?._id;
    if (!threadId) {
      threadId = await ctx.db.insert("spectraThreads", {
        ownerAccountId: actor._id,
        schoolId: actor.schoolId,
        title,
        origin: args.sourceSurface,
        workspaceId,
        artifactId: effectiveArtifactId,
        status: "active",
        messageCount: 0,
        readSchemaVersion: 1,
        ...(args.passport
          ? {
              passport: {
                kind: args.passport.kind,
                app: args.passport.app.trim().slice(0, 40) || "Other",
                ...(args.passport.title?.trim() ? { title: args.passport.title.trim().slice(0, 88) } : {}),
                at: now,
              },
            }
          : {}),
        createdAt: now,
        updatedAt: now,
      });
      thread = await ctx.db.get(threadId);
    }
    // A passport is read out of sight: its thread is no conversation of the person's, so it gets no place in the Library.
    // Nor do a work's chat, which is in the work, a helper's job and a schedule's run.
    const hidden = Boolean(thread?.passport) || thread?.workRole === "helper" || Boolean(thread?.scheduleRunId);
    const nodeId = hidden || inWork ? undefined : await ensureThreadWorkspacePlacement(ctx, {
      threadId,
      ownerAccountId: actor._id,
      workspaceId,
      summary: "Conversation in progress",
      // A conversation belongs in its workspace immediately, but ordinary
      // creation must not silently promote it to the user's important shelf.
      // Pinning is an explicit organizational choice.
      pinned: false,
    });
    const executionId = `${now.toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const runId = await ctx.db.insert("spectraAiRuns", {
      ownerAccountId: actor._id,
      schoolId: actor.schoolId,
      sourceSurface: args.sourceSurface,
      threadId,
      workspaceId,
      artifactId: effectiveArtifactId,
      status: "queued",
      userPrompt: cleanPrompt,
      modelUsed: args.modelUsed,
      submissionKey: args.submissionKey,
      ...(asHelper ? { asHelper: true } : {}),
      ...(args.goAhead ? { goAhead: args.goAhead } : {}),
      executionId,
      ...(args.pointers ? { contextSnapshot: args.pointers } : {}),
      eventSequence: 1,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      phase: "created",
      heartbeatAt: now,
      attemptCount: 1,
      attemptId: executionId,
      outcome: "proposed",
      createdAt: now,
      updatedAt: now,
    });
    const createdRun = await ctx.db.get(runId);
    if (!createdRun) throw new Error("AI run could not be created");
    // The answered run was read before it was marked completed above.
    if (continuationRun)
      await transferClarificationContinuation(ctx, continuationRun, createdRun);
    let retainedAttachmentsCopied = false;
    const priorExecutionId = attachmentSourceRun?.executionId;
    if (attachmentSourceRun && priorExecutionId) {
      const sourceAttachments = await ctx.db
        .query("spectraRunAttachments")
        .withIndex("by_run_execution", (q) =>
          q
            .eq("runId", attachmentSourceRun!._id)
            .eq("executionId", priorExecutionId),
        )
        .collect();
      for (const attachment of sourceAttachments) {
        if (
          attachment.ownerAccountId !== actor._id ||
          attachment.status !== "active" ||
          !keepsBytes(attachment)
        )
          continue;
        const storageUrl = await bytesReadUrl(ctx, attachment);
        if (!storageUrl) continue;
        // The copy shares the same bytes; they go once no row holds them.
        await ctx.db.insert("spectraRunAttachments", {
          runId,
          executionId,
          ownerAccountId: actor._id,
          storageId: attachment.storageId,
          ...(attachment.blobKey ? { blobKey: attachment.blobKey } : {}),
          originalFileId: attachment.originalFileId,
          sha256: attachment.sha256,
          status: "active",
          name: attachment.name,
          mimeType: attachment.mimeType,
          size: attachment.size,
          handling: attachment.handling,
          extractedText: attachment.extractedText,
          pageCount: attachment.pageCount,
          sourceMap: attachment.sourceMap,
          provenance: attachment.provenance,
          createdAt: now,
          updatedAt: now,
        });
        retainedAttachmentsCopied = true;
      }
    }
    const runSummary = projectRunTabSummary(createdRun);
    const resultCardId = await ctx.db.insert("spectraResultCards", {
      runId,
      ownerAccountId: actor._id,
      schoolId: actor.schoolId,
      runSummaryVersion: RUN_TAB_PROJECTION_VERSION,
      runSummary,
      surface: args.sourceSurface,
      workspaceId,
      artifactId: effectiveArtifactId,
      status: "queued",
      variant: "status",
      title: "Queued",
      summary: "Spectra is getting started.",
      actions: [],
      provenance: {
        threadId,
        workspaceId,
        artifactIds: effectiveArtifactId ? [effectiveArtifactId] : [],
      },
      createdAt: now,
      updatedAt: now,
    });
    const currentMessageCount = thread?.messageCount;
    const lastOrdinal = await ctx.db
      .query("spectraMessages")
      .withIndex("by_thread_ordinal", (q) => q.eq("threadId", threadId))
      .order("desc")
      .first();
    const nextOrdinal = (lastOrdinal?.ordinal ?? 0) + 1;
    await ctx.db.insert("spectraMessages", {
      threadId,
      schoolId: actor.schoolId,
      role: "user",
      content: message,
      runId,
      clientMessageId: `user:${runId}`,
      // Spectra's own word to the chat, such as a helper being back: read by the model, not shown as the person's.
      // A helper's job is Spectra's too, and shown as that.
      metadata: args.fromSpectra
        ? { ...args.messageMetadata, fromSpectra: true }
        : asHelper && thread?.helper
          ? { ...args.messageMetadata, helperJob: thread.helper.about ? { about: thread.helper.about } : {} }
          : args.messageMetadata,
      createdAt: now,
      ordinal: nextOrdinal,
    });
    await ctx.db.patch(threadId, {
      ...(currentMessageCount === undefined
        ? {}
        : { messageCount: currentMessageCount + 1 }),
      ...(args.fromSpectra ? {} : { previewText: cleanPrompt.replace(/\s+/g, " ").trim().slice(0, 240) }),
      contextWorkspaceIds: workspaceId
        ? [...new Set([...(thread?.contextWorkspaceIds ?? []), workspaceId])].slice(-8)
        : thread?.contextWorkspaceIds,
      contextArtifactIds: effectiveArtifactId
        ? [...new Set([...(thread?.contextArtifactIds ?? []), effectiveArtifactId])].slice(-8)
        : thread?.contextArtifactIds,
      readSchemaVersion: 1,
      lastMessageAt: now,
      lastRunId: runId,
      ...(thread?.goneOn && !args.fromSpectra ? { goneOn: undefined } : {}),
      updatedAt: now,
    });
    if (workspaceId) {
      await ctx.db.patch(workspaceId, { updatedAt: now, lastActivityAt: now });
    }
    if (thread) await touchWork(ctx, thread, now);
    const [openTabs, conversationTabs] = await Promise.all([
      ctx.db.query("spectraRunTabs")
        .withIndex("by_account_selected", (q) => q.eq("ownerAccountId", actor._id).eq("selected", true))
        .collect(),
      ctx.db.query("spectraRunTabs")
        .withIndex("by_account_thread", (q) => q.eq("ownerAccountId", actor._id).eq("threadId", threadId))
        .collect(),
    ]);
    await Promise.all(
      openTabs
        .filter(
          (tab) =>
            !hidden && tab.schoolId === actor.schoolId && !tab.hiddenAt && tab.selected,
        )
        .map((tab) =>
          ctx.db.patch(tab._id, { selected: false, updatedAt: now }),
        ),
    );
    const threadTabs = conversationTabs
      .filter(
        (tab) => tab.schoolId === actor.schoolId && tab.threadId === threadId,
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const canonicalTab = threadTabs[0];
    if (canonicalTab) {
      await ctx.db.patch(canonicalTab._id, {
        runId,
        workspaceId,
        artifactId: effectiveArtifactId,
        surface: args.sourceSurface,
        selected: !hidden,
        hiddenAt: hidden ? now : undefined,
        workUnitId: thread?.workRole === "main" ? thread.workUnitId : undefined,
        projectionVersion: RUN_TAB_PROJECTION_VERSION,
        threadTitle: thread?.title ?? title,
        runSummary,
        updatedAt: now,
      });
      await Promise.all(
        threadTabs.slice(1).map((tab) =>
          ctx.db.patch(tab._id, {
            selected: false,
            hiddenAt: now,
            updatedAt: now,
          }),
        ),
      );
    } else {
      await ctx.db.insert("spectraRunTabs", {
        ownerAccountId: actor._id,
        schoolId: actor.schoolId,
        runId,
        threadId,
        workspaceId,
        artifactId: effectiveArtifactId,
        surface: args.sourceSurface,
        selected: !hidden,
        ...(thread?.workRole === "main" ? { workUnitId: thread.workUnitId } : {}),
        projectionVersion: RUN_TAB_PROJECTION_VERSION,
        threadTitle: thread?.title ?? title,
        runSummary,
        // Nor a tab on the rail: the passport page shows its progress.
        ...(hidden ? { hiddenAt: now } : {}),
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.db.insert("spectraRunEvents", {
      runId,
      executionId,
      sequence: 1,
      type: "run_created",
      payload: { threadId, resultCardId, nodeId, title },
      createdAt: now,
    });
    await incrementOperationalCounter(ctx, {
      schoolId: actor.schoolId,
      category: "ai_run_started",
      dimension: args.sourceSurface,
      occurredAt: now,
    });
    await incrementOperationalCounter(ctx, {
      schoolId: actor.schoolId,
      category: "thread_message",
      dimension: "user",
      occurredAt: now,
    });
    return {
      runId,
      resultCardId,
      // The stream opens with this card, so the route needs no second read.
      card: await ctx.db.get(resultCardId),
      threadId,
      executionId,
      continuationRunId: continuationRun?._id,
      retainedAttachments: retainedAttachmentsCopied,
      nodeId,
      workspaceId,
      created: true,
    };
  },
});

export const resolveBySubmissionKey = query({
  args: { submissionKey: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const submissionKey = args.submissionKey.trim();
    if (!submissionKey) return null;
    const run = await ctx.db
      .query("spectraAiRuns")
      .withIndex("by_account_submission", (q) =>
        q.eq("ownerAccountId", actor._id).eq("submissionKey", submissionKey),
      )
      .first();
    return run
      ? {
          runId: run._id,
          executionId: run.executionId,
          status: run.status,
        }
      : null;
  },
});

export const scheduleExecution = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    resultCardId: v.id("spectraResultCards"),
    executionId: v.string(),
    payload: v.any(),
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraRuns:scheduleExecution", args.server);
    const { actor, run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status !== "queued")
      return { scheduled: false, status: run.status };
    const card = await ctx.db.get(args.resultCardId);
    if (!card || card.runId !== args.runId)
      throw new Error("Result card not found");
    await ctx.scheduler.runAfter(
      0,
      internal.executionScheduler.dispatchSpectraRun,
      {
        actorClerkId: actor.clerkId,
        runId: args.runId,
        resultCardId: args.resultCardId,
        executionId: args.executionId,
        payload: args.payload,
      },
    );
    const now = Date.now();
    await ctx.db.patch(args.runId, {
      heartbeatAt: now,
      updatedAt: now,
    });
    return { scheduled: true, status: run.status };
  },
});

export const updateStatus = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    status: vRunStatus,
    finalSummary: v.optional(v.string()),
    error: v.optional(v.string()),
    resultTitle: v.optional(v.string()),
    resultSummary: v.optional(v.string()),
    resultVariant: v.optional(vResultVariant),
    resultActions: v.optional(v.array(vResultAction)),
    modelUsed: v.optional(v.string()),
    providerUsed: v.optional(v.string()),
    usage: v.optional(v.any()),
    decision: v.optional(
      v.union(
        v.literal("answer"),
        v.literal("operate"),
        v.literal("clarify"),
        v.literal("refuse"),
      ),
    ),
    planIntent: v.optional(v.any()),
    provenance: v.optional(v.any()),
    executionId: v.string(),
    phase: v.optional(vRunPhase),
    approvalReasons: v.optional(v.array(v.string())),
    recoveryState: v.optional(
      v.union(v.literal("interrupted"), v.literal("partial")),
    ),
    retryable: v.optional(v.boolean()),
    preservedPartial: v.optional(v.boolean()),
    outcome: v.optional(
      v.union(
        v.literal("proposed"),
        v.literal("awaiting_input"),
        v.literal("executing"),
        v.literal("answer_only"),
        v.literal("canonical_saved"),
        v.literal("native_pending"),
        v.literal("native_verified"),
        v.literal("native_superseded"),
        v.literal("cancelled"),
        v.literal("failed"),
      ),
    ),
    workerId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    // Tokens were spent whether or not this transition still applies. A
    // worker that finishes after Stop (which released its lease) is exactly
    // the one holding the final usage figure.
    const reportedUsage =
      args.usage ?? (isTerminalRunStatus(args.status) ? run.usage : undefined);
    if (reportedUsage)
      await recordRunModelMeters(ctx, run, reportedUsage, Date.now(), args.workerId);
    if (args.workerId && run.workerId !== args.workerId)
      return { ignored: true, status: run.status };
    // A confirmation event can reach the browser just before the durable
    // approval transition finishes. A stale heartbeat/status retry must not
    // put that run back into `running` (or `queued`) after approval has been
    // recorded, otherwise a valid Apply click is rejected and the worker can
    // sit until lease recovery marks the run partial.
    if (
      run.approval?.status === "pending" &&
      (args.status === "running" || args.status === "queued")
    )
      return { ignored: true, status: run.status };
    if (!canTransitionRunStatus(run.status, args.status))
      throw new Error("This run has already moved to a newer state.");
    if (
      args.status === "awaiting_confirmation" &&
      (!args.approvalReasons || args.approvalReasons.length === 0)
    ) {
      throw new Error("Confirmation requires a clear user-facing reason.");
    }
    const now = Date.now();
    const terminal = isTerminalRunStatus(args.status);
    if (args.status === "awaiting_confirmation" && run.approval?.status !== "pending") {
      const operations = await ctx.db.query("spectraOperations")
        .withIndex("by_run", q => q.eq("runId", run._id)).collect();
      for (const operation of operations) {
        if (operation.executionId !== args.executionId || operation.status !== "proposed" || !operation.requiresConfirmation) continue;
        if (operation.type === "artifact.create" || operation.type === "artifact.update" || operation.type === "artifact.archive") {
          const { digest } = await currentArtifactApprovalScope(ctx, operation, run);
          await ctx.db.patch(operation._id, {
            output: {
              ...(operation.output && typeof operation.output === "object" ? operation.output : {}),
              pendingArtifactScope: digest,
              approvedArtifactScope: undefined,
            },
          });
          continue;
        }
        if (operation.type !== "app.command") continue;
        await ctx.db.patch(operation._id, {
          output: {
            ...(operation.output && typeof operation.output === "object" ? operation.output : {}),
            pendingApplicationScope: await applicationApprovalScope(ctx, operation, run),
            approvedApplicationScope: undefined,
          },
        });
      }
    }
    if (
      terminal &&
      !run.agentUsageSettledAt &&
      run.selectedAgentId &&
      run.selectedAgentVersionId
    )
      await settleAgentInvocation(
        ctx,
        run,
        args.status as "completed" | "failed" | "cancelled",
        args.usage ?? run.usage,
        now,
      );
    const provenanceRecord = args.provenance && typeof args.provenance === "object" && !Array.isArray(args.provenance)
      ? (args.provenance as { artifactIds?: unknown })
      : undefined;
    let committedArtifactId: Id<"spectraArtifacts"> | undefined;
    if (
      !run.artifactId &&
      args.status === "completed" &&
      Array.isArray(provenanceRecord?.artifactIds) &&
      provenanceRecord.artifactIds.length === 1 &&
      typeof provenanceRecord.artifactIds[0] === "string"
    ) {
      const candidateId = ctx.db.normalizeId(
        "spectraArtifacts",
        provenanceRecord.artifactIds[0],
      );
      if (candidateId) {
        const candidate = await ctx.db.get(candidateId);
        const createdFrom =
          candidate?.createdFrom &&
          typeof candidate.createdFrom === "object" &&
          !Array.isArray(candidate.createdFrom)
            ? (candidate.createdFrom as { source?: unknown; runId?: unknown })
            : undefined;
        if (
          candidate &&
          candidate.ownerAccountId === run.ownerAccountId &&
          candidate.schoolId === run.schoolId &&
          candidate.status === "active" &&
          candidate.currentVersionId &&
          createdFrom?.source === "ai" &&
          String(createdFrom.runId ?? "") === String(run._id)
        )
          committedArtifactId = candidateId;
      }
    }
    if (args.status === "completed" && args.outcome === "canonical_saved" && !committedArtifactId) {
      const operations = await ctx.db
        .query("spectraOperations")
        .withIndex("by_run", (q) => q.eq("runId", args.runId))
        .collect();
      if (!operations.some((operation) => operation.status === "executed"))
        throw new Error("A run without a committed operation or artifact version cannot be marked as saved.");
    }
    // A saved run that queued local-file writes reports the Bridge's truth:
    // queued until read-back verifies them (settled later by completeWrite).
    const nativeOutcome = args.status === "completed" && (args.outcome ?? "canonical_saved") === "canonical_saved"
      ? await runNativeSyncOutcome(ctx, args.runId) : undefined;
    await ctx.db.patch(args.runId, {
      status: args.status,
      outcome:
        nativeOutcome ??
        args.outcome ??
        (args.status === "awaiting_confirmation" || args.status === "awaiting_resolution"
          ? "awaiting_input"
            : args.status === "running"
              ? "executing"
              : args.status === "queued"
                ? "proposed"
            : args.status === "cancelled"
              ? "cancelled"
                : args.status === "failed"
                  ? "failed"
                : args.status === "completed"
                  ? (committedArtifactId
                    ? "canonical_saved"
                    : run.outcome === "native_pending" || run.outcome === "native_verified" || run.outcome === "native_superseded"
                      ? run.outcome
                      : "answer_only")
                  : run.outcome),
      phase:
        args.phase ??
        (args.status === "completed"
          ? "completed"
          : args.status === "cancelled"
            ? "stopped"
            : args.status === "failed"
              ? "failed"
              : run.phase),
      finalSummary: args.finalSummary,
      error: args.error,
      updatedAt: now,
      heartbeatAt: now,
      startedAt:
        args.status === "running" ? (run.startedAt ?? now) : run.startedAt,
      completedAt: terminal ? now : run.completedAt,
      modelUsed: args.modelUsed ?? run.modelUsed,
      providerUsed: args.providerUsed ?? run.providerUsed,
      usage: args.usage ?? run.usage,
      decision: args.decision ?? run.decision,
      planIntent: args.planIntent ?? run.planIntent,
      ...(committedArtifactId ? { artifactId: committedArtifactId } : {}),
      approval:
        args.status === "awaiting_confirmation"
          ? {
              executionId: args.executionId,
              status: "pending",
              reasons: args
                .approvalReasons!.map((reason) =>
                  reason.replace(/\s+/g, " ").trim().slice(0, 240),
                )
                .filter(Boolean)
                .slice(0, 8),
              requestedAt: now,
            }
          : run.approval,
      recoveryState:
        args.status === "completed"
          ? undefined
          : (args.recoveryState ?? run.recoveryState),
      retryable:
        args.status === "completed"
          ? undefined
          : (args.retryable ?? run.retryable),
      preservedPartial:
        args.status === "completed"
          ? undefined
          : (args.preservedPartial ?? run.preservedPartial),
      workerId: terminal ? undefined : run.workerId,
      leaseExpiresAt: terminal ? undefined : run.leaseExpiresAt,
      agentUsageSettledAt:
        terminal && run.selectedAgentId
          ? (run.agentUsageSettledAt ?? now)
          : run.agentUsageSettledAt,
    });

    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          status: args.status,
          variant:
            args.resultVariant ??
            (args.status === "failed" ? "error" : card.variant),
          title: args.resultTitle ?? card.title,
          summary:
            args.resultSummary ??
            args.finalSummary ??
            args.error ??
            card.summary,
          actions: args.resultActions ?? card.actions,
          provenance: args.provenance ?? card.provenance,
          updatedAt: now,
        }),
      ),
    );

    if (terminal && run.threadId) {
      const thread = await ctx.db.get(run.threadId);
      if (thread) await syncSourceNodes(ctx, "thread", thread._id, thread.title);
    }
    if (args.status !== run.status && (terminal || args.status === "awaiting_confirmation" || args.status === "awaiting_resolution")) await runSettled(ctx, run, args.status);
    if (args.status === "failed" && run.status !== "failed")
      await incrementOperationalCounter(ctx, {
        schoolId: run.schoolId,
        category: "ai_run_failed",
        dimension: run.sourceSurface,
        occurredAt: now,
      });

    // The runner words its closing reply from this, so the chat never says a
    // local file changed when the Bridge has not confirmed it.
    return { runId: args.runId, ...(nativeOutcome ? { nativeOutcome } : {}) };
  },
});

export const appendEvent = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    type: v.string(),
    payload: v.any(),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (run.executionId !== args.executionId)
      return { ignored: true, sequence: run.eventSequence ?? 0 };
    const terminal = isTerminalRunStatus(run.status);
    const terminalEvent =
      args.type === "final" ||
      args.type === "error" ||
      args.type === "stopped" ||
      args.type === "interrupted" ||
      args.type === "approval_rejected" ||
      args.type === "approval_accepted" ||
      args.type === "choice_selected";
    if (terminal && !terminalEvent)
      return { ignored: true, sequence: run.eventSequence ?? 0 };
    if (terminalEvent) {
      const existing = (
        await ctx.db
          .query("spectraRunEvents")
          .withIndex("by_run_sequence", (q) => q.eq("runId", args.runId))
          .collect()
      ).find(
        (event) =>
          event.executionId === args.executionId && event.type === args.type,
      );
      if (existing) return { ignored: true, sequence: existing.sequence };
    }
    const sequence = (await lastRunEventSequence(ctx, run)) + 1;
    const now = Date.now();
    await ctx.db.insert("spectraRunEvents", {
      runId: args.runId,
      executionId: args.executionId,
      sequence,
      type: args.type.slice(0, 80),
      payload: args.payload,
      createdAt: now,
    });
    await ctx.db.patch(args.runId, {
      eventSequence: sequence,
      heartbeatAt: now,
      updatedAt: now,
      ...(dockSummaryAfterEvents(run, [{ type: args.type, payload: args.payload }])
        ? { dockSummary: dockSummaryAfterEvents(run, [{ type: args.type, payload: args.payload }]) }
        : {}),
    });
    return { ignored: false, sequence };
  },
});

export const appendEvents = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    events: v.array(v.object({ type: v.string(), payload: v.any() })),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    // The worker learns Stop and new messages from its event writes.
    const stopped = run.executionId !== args.executionId || isTerminalRunStatus(run.status);
    const signals = { stopped, steerWaiting: !stopped && Boolean(run.steerWaiting), ...(!stopped && run.changeNow ? { changeNow: true } : {}) };
    if (run.executionId !== args.executionId || args.events.length === 0)
      return { ignored: true, sequence: run.eventSequence ?? 0, count: 0, ...signals };
    const terminalTypes = new Set([
      "final",
      "error",
      "stopped",
      "interrupted",
      "approval_rejected",
      "approval_accepted",
      "choice_selected",
    ]);
    const batchHasTerminal = args.events.some((event) =>
      terminalTypes.has(event.type),
    );
    const allowed =
      isTerminalRunStatus(run.status) && !batchHasTerminal
        ? args.events.filter((event) => terminalTypes.has(event.type))
        : args.events;
    if (allowed.length === 0)
      return { ignored: true, sequence: run.eventSequence ?? 0, count: 0, ...signals };
    // Streaming writes many non-terminal batches; only a batch carrying a
    // terminal event needs the run's history to stay idempotent.
    const needsTerminalCheck = allowed.some((event) =>
      terminalTypes.has(event.type),
    );
    const existingTerminalTypes = new Set(
      (needsTerminalCheck
        ? // A repeat of a terminal event follows it closely, so the end of the log answers.
          await ctx.db
            .query("spectraRunEvents")
            .withIndex("by_run_sequence", (q) => q.eq("runId", args.runId))
            .order("desc")
            .take(25)
        : []
      )
        .filter(
          (event) =>
            event.executionId === args.executionId &&
            terminalTypes.has(event.type),
        )
        .map((event) => event.type),
    );
    const unique = allowed.filter(
      (event) =>
        !terminalTypes.has(event.type) ||
        !existingTerminalTypes.has(event.type),
    );
    if (unique.length === 0)
      return { ignored: true, sequence: run.eventSequence ?? 0, count: 0, ...signals };
    const now = Date.now();
    let sequence = await lastRunEventSequence(ctx, run);
    for (const event of unique) {
      sequence += 1;
      await ctx.db.insert("spectraRunEvents", {
        runId: args.runId,
        executionId: args.executionId,
        sequence,
        type: event.type.slice(0, 80),
        payload: event.payload,
        createdAt: now,
      });
    }
    // The worker's own heartbeat keeps the lease; only a change people see touches the run.
    const dockSummary = dockSummaryAfterEvents(run, unique);
    if (dockSummary) await ctx.db.patch(args.runId, { eventSequence: sequence, dockSummary, updatedAt: now });
    return { ignored: false, sequence, count: unique.length, ...signals };
  },
});

export const claimExecution = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    workerId: v.string(),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status !== "queued" && run.status !== "running")
      throw new Error("This run is no longer available for execution.");
    await assertPlatformRunning(ctx, "ai");
    const now = Date.now();
    if (
      run.workerId &&
      run.workerId !== args.workerId &&
      (run.leaseExpiresAt ?? 0) > now
    ) {
      throw new Error("This run is already owned by another active worker.");
    }
    const workerId = args.workerId
      .replace(/[^a-zA-Z0-9:_-]/g, "")
      .slice(0, 160);
    if (!workerId) throw new Error("Execution worker identity is required.");
    // A new worker (a takeover or a re-queued continuation): the stored
    // heartbeat usage belongs to the previous worker. Meter
    // it as theirs and clear it, so it is never counted against the new
    // worker's own usage, which starts from zero.
    const takeover = run.workerId !== workerId;
    if (takeover && run.usage)
      await recordRunModelMeters(ctx, run, run.usage, now, run.workerId);
    await ctx.db.patch(args.runId, {
      ...(takeover ? { usage: undefined } : {}),
      // Confirmation continuations are deliberately re-queued so they can
      // acquire a fresh worker lease. Claiming that lease is also the durable
      // hand-off back into the mutation path; leaving the run in `queued`
      // makes every staged-artifact mutation reject the continuation as not
      // currently running.
      status: "running",
      workerId,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      heartbeatAt: now,
      phase: run.phase === "created" ? "preparing" : run.phase,
      outcome: "executing",
      updatedAt: now,
    });
    return { claimed: true, leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS, goAhead: run.goAhead };
  },
});

export const heartbeat = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    workerId: v.string(),
    awaitedOperationId: v.optional(v.id("spectraOperations")),
    // The worker's cumulative usage so far. Stored with each lease renewal so
    // Stop and stale-lease recovery can meter a run whose worker never
    // reports a final status.
    usage: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (
      run.executionId !== args.executionId ||
      run.workerId !== args.workerId ||
      (run.status !== "queued" && run.status !== "running")
    )
      return { alive: false };
    // The emergency stop ends a running turn at its next heartbeat.
    if (await platformStopped(ctx, "ai")) return { alive: false };
    const now = Date.now();
    const operation = args.awaitedOperationId ? await ctx.db.get(args.awaitedOperationId) : null;
    const observation = operation?.runId === run._id && operation.executionId === args.executionId
      ? uiObservationSnapshot(run, operation) : undefined;
    if (!shouldRenewSpectraRunLease(run.leaseExpiresAt, now))
      return { alive: true, steerWaiting: Boolean(run.steerWaiting), ...(run.changeNow ? { changeNow: true } : {}), ...(observation ? { observation } : {}) };
    await ctx.db.patch(args.runId, {
      heartbeatAt: now,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      ...(args.usage ? { usage: args.usage } : {}),
    });
    // A program busy for minutes writes no events; a message for it is heard of here.
    return { alive: true, steerWaiting: Boolean(run.steerWaiting), ...(run.changeNow ? { changeNow: true } : {}), ...(observation ? { observation } : {}) };
  },
});

/**
 * What a worker spent that no status of its own carries: up to a hand-off or
 * Stop, and the small calls after the reply (the thread's name, the notes, the
 * thread's summary). Its total so far, so only the growth is added.
 */
export const reportUsage = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string(), workerId: v.string(), usage: v.any() },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (run.executionId !== args.executionId) return null;
    await recordRunModelMeters(ctx, run, args.usage, Date.now(), args.workerId.replace(/[^a-zA-Z0-9:_-]/g, "").slice(0, 160));
    return null;
  },
});

export const markTraceDegraded = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string() },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (run.executionId !== args.executionId) return { ignored: true };
    const now = Date.now();
    await ctx.db.patch(args.runId, { traceDegraded: true, updatedAt: now });
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          summary: `${card.summary ?? "Run finished."} Some live progress could not be saved.`,
          updatedAt: now,
        }),
      ),
    );
    return { ignored: false };
  },
});

export const listEvents = query({
  args: {
    runId: v.id("spectraAiRuns"),
    after: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireOwnedRun(ctx, args.runId);
    const rows = await ctx.db
      .query("spectraRunEvents")
      .withIndex("by_run_sequence", (q) =>
        q.eq("runId", args.runId).gt("sequence", args.after ?? 0),
      )
      .take(Math.min(args.limit ?? 300, 800));
    return rows.sort((a, b) => a.sequence - b.sequence);
  },
});

export const listTabs = query({
  args: {
    includeHidden: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    threadId: v.optional(v.id("spectraThreads")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    surface: v.optional(vSurface),
    /** Only tabs touched since then: the island lets a thread idle for a week go, without a job to remove it. */
    since: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const readLimit = Math.min(args.limit ?? 80, 200);
    const tabs = args.threadId
      ? await ctx.db
          .query("spectraRunTabs")
          .withIndex("by_account_thread", (q) =>
            q.eq("ownerAccountId", actor._id).eq("threadId", args.threadId!),
          )
          .order("desc")
          .take(readLimit)
      : args.workspaceId
        ? await ctx.db
            .query("spectraRunTabs")
            .withIndex("by_account_workspace", (q) =>
              q
                .eq("ownerAccountId", actor._id)
                .eq("workspaceId", args.workspaceId!),
            )
            .order("desc")
            .take(readLimit)
        : args.artifactId
          ? await ctx.db
              .query("spectraRunTabs")
              .withIndex("by_account_artifact", (q) =>
                q
                  .eq("ownerAccountId", actor._id)
                  .eq("artifactId", args.artifactId!),
              )
              .order("desc")
              .take(readLimit)
          : await ctx.db
              .query("spectraRunTabs")
              .withIndex("by_account_updated", (q) =>
                q.eq("ownerAccountId", actor._id).gte("updatedAt", args.since ?? 0),
              )
              .order("desc")
              .take(readLimit);
    const canonicalByThread = new Map<string, (typeof tabs)[number]>();
    for (const tab of tabs.filter(
      (row) =>
        row.schoolId === actor.schoolId &&
        (!args.surface || row.surface === args.surface) &&
        (args.includeHidden || !row.hiddenAt),
    )) {
      const existing = canonicalByThread.get(tab.threadId);
      if (!existing || tab.updatedAt > existing.updatedAt)
        canonicalByThread.set(tab.threadId, tab);
    }
    const canonicalTabs = [...canonicalByThread.values()];
    return Promise.all(
      canonicalTabs.map(async (tab) => {
        const cardSummaries = await ctx.db
          .query("spectraResultCardSummaries")
          .withIndex("by_run", (q) => q.eq("runId", tab.runId))
          .order("desc")
          .take(1);
        const cardSummary =
          cardSummaries.find(
            (row) =>
              row.readModelVersion === RESULT_CARD_SUMMARY_READ_MODEL_VERSION &&
              row.ownerAccountId === actor._id &&
              row.schoolId === actor.schoolId,
          ) ?? null;
        const cards = cardSummary
          ? []
          : await ctx.db
              .query("spectraResultCards")
              .withIndex("by_run", (q) => q.eq("runId", tab.runId))
              .order("desc")
              .take(1);
        const card = cardSummary ?? cards[0] ?? null;
        const runSummary = await readTabRunSummary(ctx, tab, card);
        const { dockSummary, ...run } = runSummary;
        const {
          runSummary: _storedRunSummary,
          threadTitle,
          projectionVersion: _projectionVersion,
          ...publicTab
        } = tab;
        return {
          ...publicTab,
          ...(tab.workUnitId || tab.hasHelpers ? { helpers: await openHelpers(ctx, tab.workUnitId ? { workUnitId: tab.workUnitId, accountId: tab.ownerAccountId } : { threadId: tab.threadId }) } : {}),
          run,
          thread: {
            _id: tab.threadId,
            title: threadTitle ?? "Conversation",
            origin: tab.surface,
            workspaceId: tab.workspaceId,
            artifactId: run.artifactId,
            status: "active" as const,
            createdAt: tab.createdAt,
            updatedAt: tab.updatedAt,
            lastRunId: tab.runId,
          },
          card: cardSummary
            ? compactStoredResultCardSummary(cardSummary)
            : cards[0]
              ? compactResultCardForRead(cards[0])
              : null,
          inputRequest: dockSummary?.inputRequest ?? null,
          harnessInput: await waitingHarnessInput(ctx, tab.runId, run),
          checkpointSummary: dockSummary?.checkpointSummary,
          recentSteps: dockSummary?.recentSteps ?? [],
        };
      }),
    );
  },
});

/**
 * The question or approval a harness run is paused on, with its options, so
 * it can be answered where it was asked after a reload, not only from the
 * live stream. Read only for runs that wait.
 */
async function waitingHarnessInput(
  ctx: QueryCtx,
  runId: Id<"spectraAiRuns">,
  run: { status?: string; outcome?: string; executionId?: string },
) {
  if (run.outcome !== "awaiting_input" || (run.status !== "awaiting_resolution" && run.status !== "awaiting_confirmation")) return null;
  const row = await ctx.db
    .query("spectraHarnessStates")
    .withIndex("by_run", (q) => q.eq("runId", runId))
    .unique();
  const pending = row?.pending as
    | { kind?: string; toolCallId?: string; question?: string; options?: Array<{ key?: string; label?: string; description?: string; item?: { type: string; id: string } }>; parts?: QuestionPart[]; allowText?: boolean }
    | undefined;
  if (!row || !pending?.toolCallId || !pending.question || (pending.kind !== "question" && pending.kind !== "approval")) return null;
  if (run.executionId && row.executionId !== run.executionId) return null;
  return {
    kind: pending.kind,
    toolCallId: pending.toolCallId,
    question: pending.question,
    options: (pending.options ?? [])
      .filter((option) => option.key && option.label)
      .slice(0, 6)
      .map((option) => ({ key: option.key!, label: option.label!, ...(option.description ? { description: option.description } : {}), ...(option.item ? { item: option.item } : {}) })),
    ...(pending.parts?.length ? { parts: pending.parts } : {}),
    allowText: pending.kind === "question" && (pending.allowText !== false || !pending.options?.length),
  };
}

export const backfillRunTabProjections = internalMutation({
  args: {
    limit: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(args.limit ?? 100, 100));
    const page = await ctx.db
      .query("spectraRunTabs")
      .withIndex("by_account_updated")
      .order("asc")
      .paginate({ cursor: args.cursor ?? null, numItems: limit });
    const tabs = page.page
      .filter(
        (tab) =>
          tab.projectionVersion !== RUN_TAB_PROJECTION_VERSION ||
          tab.runSummary?._id !== tab.runId,
      );
    let updated = 0;
    let removed = 0;
    for (const tab of tabs) {
      const [run, thread] = await Promise.all([
        ctx.db.get(tab.runId),
        ctx.db.get(tab.threadId),
      ]);
      if (!run || !thread) {
        await ctx.db.delete(tab._id);
        removed += 1;
        continue;
      }
      await ctx.db.patch(tab._id, {
        projectionVersion: RUN_TAB_PROJECTION_VERSION,
        threadTitle: thread.title.slice(0, 120),
        artifactId: run.artifactId,
        runSummary: projectRunTabSummary(run),
      });
      updated += 1;
    }
    return {
      scanned: page.page.length,
      updated,
      removed,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
    };
  },
});

/** Fill card ownership/run metadata without a collect-all migration. */
export const backfillResultCardReadModels = internalMutation({
  args: {
    limit: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(args.limit ?? 100, 100));
    const migration = await ctx.db
      .query("spectraReadModelMigrations")
      .withIndex("by_key", (q) =>
        q.eq("key", RESULT_CARD_READ_MODEL_MIGRATION_KEY),
      )
      .unique();
    const restarting = args.cursor === undefined || args.cursor === null;
    const baseScanned = restarting ? 0 : migration?.scanned ?? 0;
    const baseRepaired = restarting ? 0 : migration?.repaired ?? 0;
    const startedAt = Date.now();
    const page = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_updated")
      .order("asc")
      .paginate({ cursor: args.cursor ?? null, numItems: limit });
    let updated = 0;
    let skipped = 0;
    for (const card of page.page) {
      const needsRunProjection =
        card.runSummaryVersion === RUN_TAB_PROJECTION_VERSION &&
        Boolean(card.ownerAccountId && card.schoolId && card.runSummary);
      let source = card;
      let changed = false;
      if (!needsRunProjection) {
        const run = await ctx.db.get(card.runId);
        if (!run) {
          skipped += 1;
          continue;
        }
        const runSummary = projectRunTabSummary(run);
        await ctx.db.patch(card._id, {
          ownerAccountId: run.ownerAccountId,
          schoolId: run.schoolId,
          runSummaryVersion: RUN_TAB_PROJECTION_VERSION,
          runSummary,
        });
        source = {
          ...card,
          ownerAccountId: run.ownerAccountId,
          schoolId: run.schoolId,
          runSummaryVersion: RUN_TAB_PROJECTION_VERSION,
          runSummary,
        } as Doc<"spectraResultCards">;
        changed = true;
      }
      if (await upsertResultCardSummary(ctx, source)) changed = true;
      if (changed) updated += 1;
      else skipped += 1;
    }
    // Replaying the first page after a completed migration is an idempotent
    // check, not a reason to reopen the legacy fallback fence. If the replay
    // discovers an actually stale/missing row, `updated` becomes non-zero and
    // the fence correctly returns to running until the caller finishes pages.
    const fenceStillValid =
      migration?.version === RESULT_CARD_SUMMARY_READ_MODEL_VERSION &&
      migration.state === "complete" &&
      restarting &&
      updated === 0;
    const migrationComplete = page.isDone || fenceStillValid;
    const migrationValue = {
      key: RESULT_CARD_READ_MODEL_MIGRATION_KEY,
      version: RESULT_CARD_SUMMARY_READ_MODEL_VERSION,
      state: migrationComplete ? ("complete" as const) : ("running" as const),
      cursor: migrationComplete ? undefined : page.continueCursor,
      scanned: baseScanned + page.page.length,
      repaired: baseRepaired + updated,
      createdAt: migration?.createdAt ?? startedAt,
      updatedAt: Date.now(),
    };
    if (migration)
      await ctx.db.patch(migration._id, migrationValue);
    else await ctx.db.insert("spectraReadModelMigrations", migrationValue);
    return {
      scanned: page.page.length,
      updated,
      skipped,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
    };
  },
});

/** Whether reconcileStaleRuns has work (heartbeat.ts); never narrower than what it reads. */
export async function staleRunsDue(ctx: Pick<QueryCtx, "db">, now: number) {
  for (const status of ["queued", "running"] as const)
    if (await ctx.db.query("spectraAiRuns").withIndex("by_status_lease", (q) => q.eq("status", status).lt("leaseExpiresAt", now)).first())
      return true;
  return false;
}

export const reconcileStaleRuns = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const [queued, running] = await Promise.all([
      ctx.db
        .query("spectraAiRuns")
        .withIndex("by_status_lease", (q) =>
          q.eq("status", "queued").lt("leaseExpiresAt", now),
        )
        .take(100),
      ctx.db
        .query("spectraAiRuns")
        .withIndex("by_status_lease", (q) =>
          q.eq("status", "running").lt("leaseExpiresAt", now),
        )
        .take(100),
    ]);
    const active = [...queued, ...running];
    let interrupted = 0;
    for (const run of active) {
      const [operations, messages, recentEvents, attachmentsUnavailable] =
        await Promise.all([
        ctx.db
          .query("spectraOperations")
          .withIndex("by_run", (q) => q.eq("runId", run._id))
          .collect(),
        ctx.db
          .query("spectraMessages")
          .withIndex("by_run", (q) => q.eq("runId", run._id))
          .collect(),
        ctx.db
          .query("spectraRunEvents")
          .withIndex("by_run_sequence", (q) => q.eq("runId", run._id))
          .order("desc")
          .take(40),
        runHasAttachmentInput(ctx, run._id),
      ]);
      const currentOperations = operations.filter(
        (operation) => operation.executionId === run.executionId,
      );
      const hasPartialResponse = messages.some(
        (message) =>
          message.role === "assistant" && message.content.trim().length > 0,
      );
      const recovery = recoveryForRun(
        currentOperations.map((operation) => operation.status),
        hasPartialResponse,
        attachmentsUnavailable,
      );
      await Promise.all(
        currentOperations
          .filter((operation) => operation.status === "executing")
          .map((operation) =>
            ctx.db.patch(operation._id, {
              status: "failed",
              output: {
                error:
                  "Execution was interrupted after approval. Review affected objects before continuing.",
              },
              executedAt: now,
            }),
          ),
      );
      const persistedError = recentEvents.find((event) => {
        if (event.executionId !== run.executionId || event.type !== "error")
          return false;
        const payload = recordValue(event.payload);
        return typeof payload.message === "string" && payload.message.trim();
      });
      const persistedMessage = persistedError
        ? recordValue(persistedError.payload).message
        : undefined;
      const error =
        attachmentsUnavailable
          ? ATTACHMENT_RETRY_MESSAGE
          : typeof run.error === "string" && run.error.trim()
            ? run.error
            : typeof persistedMessage === "string"
              ? persistedMessage
              : recovery.recoveryState === "partial"
                ? "The run was interrupted after partial work was preserved. Review the affected objects before continuing."
                : "The run was interrupted before changes were applied and can be retried safely.";
      if (
        !run.agentUsageSettledAt &&
        run.selectedAgentId &&
        run.selectedAgentVersionId
      )
        await settleAgentInvocation(ctx, run, "failed", run.usage, now);
      await recordRunModelMeters(ctx, run, run.usage, now);
      await ctx.db.patch(run._id, {
        status: "failed",
        phase: recovery.recoveryState,
        error,
        recoveryState: recovery.recoveryState,
        retryable: recovery.retryable,
        preservedPartial: recovery.preservedPartial,
        workerId: undefined,
        leaseExpiresAt: undefined,
        completedAt: now,
        agentUsageSettledAt:
          run.selectedAgentId && run.selectedAgentVersionId
            ? now
            : run.agentUsageSettledAt,
        updatedAt: now,
      });
      const cards = await ctx.db
        .query("spectraResultCards")
        .withIndex("by_run", (q) => q.eq("runId", run._id))
        .collect();
      const interruptArmsUndo =
        await durableArtifactWritesArmRunUndoIncludingPending(
          ctx,
          currentOperations,
        );
      const interruptActions = [
        ...(recovery.retryable
          ? [
              {
                key: "retry" as const,
                label: "Retry",
                targetType: "run" as const,
                targetId: run._id,
              },
            ]
          : run.threadId
            ? [
                {
                  key: "continue" as const,
                  label: "Continue in thread",
                  targetType: "thread" as const,
                  targetId: run.threadId,
                },
              ]
            : []),
        ...(interruptArmsUndo
          ? [
              {
                key: "revert" as const,
                label: "Undo this run",
                targetType: "run" as const,
                targetId: run._id,
              },
            ]
          : []),
      ];
      await Promise.all(
        cards.map((card) =>
          ctx.db.patch(card._id, {
            status: "failed",
            variant: "error",
            title:
              recovery.recoveryState === "partial"
                ? "Partial work preserved"
                : "Run interrupted",
            summary: error,
            actions: interruptActions,
            updatedAt: now,
          }),
        ),
      );
      const sequence = (await lastRunEventSequence(ctx, run)) + 1;
      await ctx.db.insert("spectraRunEvents", {
        runId: run._id,
        executionId: run.executionId ?? "interrupted",
        sequence,
        type: "interrupted",
        payload: {
          type: "interrupted",
          runId: run._id,
          recoveryState: recovery.recoveryState,
          retryable: recovery.retryable,
          preservedPartial: recovery.preservedPartial,
        },
        createdAt: now,
      });
      await ctx.db.patch(run._id, { eventSequence: sequence });
      const operationTargets = operationTargetIds(currentOperations);
      if (run.artifactId)
        operationTargets.artifactIds.add(String(run.artifactId));
      if (run.workspaceId)
        operationTargets.workspaceIds.add(String(run.workspaceId));
      const indexedArtifacts = await ctx.db
        .query("spectraArtifacts")
        .withIndex("by_ai_run", (q) => q.eq("aiRunId", run._id))
        .collect();
      const operationArtifacts = await Promise.all(
        [...operationTargets.artifactIds].flatMap((rawId) => {
          const artifactId = ctx.db.normalizeId("spectraArtifacts", rawId);
          return artifactId ? [ctx.db.get(artifactId)] : [];
        }),
      );
      const artifacts = [
        ...new Map(
          [...indexedArtifacts, ...operationArtifacts]
            .filter(
              (artifact): artifact is Doc<"spectraArtifacts"> =>
                Boolean(artifact),
            )
            .map((artifact) => [artifact._id, artifact]),
        ).values(),
      ];
      await Promise.all(
        artifacts
          .filter(
            (artifact) =>
              artifact.aiRunId === run._id ||
              (artifact.aiEffects ?? []).some(
                (effect) => effect.runId === run._id,
              ),
          )
          .map(async (artifact) => {
            const remainingEffects = (artifact.aiEffects ?? []).filter(
              (effect) => effect.runId !== run._id,
            );
            const latestEffect = remainingEffects.at(-1);
            await ctx.db.patch(artifact._id, {
              aiState: remainingEffects.length ? "updating" : undefined,
              aiRunId: latestEffect?.runId,
              aiExecutionId: latestEffect?.executionId,
              aiStateExpiresAt: undefined,
              aiProgress: remainingEffects.length
                ? artifact.aiProgress
                : undefined,
              aiPreview:
                artifact.aiRunId === run._id ? undefined : artifact.aiPreview,
              aiEffects: remainingEffects.length ? remainingEffects : undefined,
              summary:
                artifact.aiState === "creating" && remainingEffects.length === 0
                  ? "Incomplete draft preserved from an interrupted Spectra run."
                  : artifact.summary,
              updatedAt: now,
            });
          }),
      );
      const indexedWorkspaces = await ctx.db
        .query("spectraWorkspaces")
        .withIndex("by_ai_run", (q) => q.eq("aiRunId", run._id))
        .collect();
      const operationWorkspaces = await Promise.all(
        [...operationTargets.workspaceIds].flatMap((rawId) => {
          const workspaceId = ctx.db.normalizeId("spectraWorkspaces", rawId);
          return workspaceId ? [ctx.db.get(workspaceId)] : [];
        }),
      );
      const workspaces = [
        ...new Map(
          [...indexedWorkspaces, ...operationWorkspaces]
            .filter(
              (workspace): workspace is Doc<"spectraWorkspaces"> =>
                Boolean(workspace),
            )
            .map((workspace) => [workspace._id, workspace]),
        ).values(),
      ];
      await Promise.all(
        workspaces
          .filter(
            (workspace) =>
              workspace.aiRunId === run._id &&
              (workspace.aiState === "creating" ||
                workspace.aiState === "updating"),
          )
          .map((workspace) =>
            ctx.db.patch(workspace._id, {
              aiState: undefined,
              aiRunId: undefined,
              aiExecutionId: undefined,
              aiPreview: undefined,
              updatedAt: now,
            }),
          ),
      );
      await runSettled(ctx, run, "failed", true);
      interrupted += 1;
    }
    return { interrupted };
  },
});

export const hideTab = mutation({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const tab = await ctx.db
      .query("spectraRunTabs")
      .withIndex("by_account_run", (q) =>
        q.eq("ownerAccountId", actor._id).eq("runId", args.runId),
      )
      .first();
    if (!tab || tab.schoolId !== actor.schoolId)
      return { runId: args.runId, hidden: false };
    // The whole thread leaves: hiding only this run's tab would bring an older run's tab back.
    await hideThreadTabs(ctx, tab.threadId, Date.now());
    return { runId: args.runId };
  },
});

/**
 * The user has seen these runs (on any device). Marks their tabs so every
 * device's island treats them as read. It leaves `updatedAt` alone: being
 * read is not activity, and must not reorder the island.
 */
export const markTabsSeen = mutation({
  args: { runIds: v.array(v.id("spectraAiRuns")) },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    let marked = 0;
    for (const runId of args.runIds.slice(0, 40)) {
      const tab = await ctx.db
        .query("spectraRunTabs")
        .withIndex("by_account_run", (q) => q.eq("ownerAccountId", actor._id).eq("runId", runId))
        .first();
      if (!tab || tab.schoolId !== actor.schoolId || tab.seenRunId === runId) continue;
      await ctx.db.patch(tab._id, { seenRunId: runId });
      marked += 1;
    }
    return { marked };
  },
});

/**
 * The composer re-selects the conversation it shows on every change; when that
 * tab is already the open one, up to date and alone, there is nothing to
 * write, and the run (a large row) need not be read (LAUNCH-REVIEW E3).
 */
async function alreadyOpenTab(
  ctx: MutationCtx,
  actor: Awaited<ReturnType<typeof requireActor>>,
  args: { runId?: Id<"spectraAiRuns">; threadId?: Id<"spectraThreads"> },
) {
  let runId = args.runId;
  if (args.threadId) {
    const thread = await ctx.db.get(args.threadId);
    if (!thread || thread.ownerAccountId !== actor._id || thread.schoolId !== actor.schoolId || !thread.lastRunId) return false;
    runId = thread.lastRunId;
  }
  if (!runId) return false;
  const tab = await ctx.db
    .query("spectraRunTabs")
    .withIndex("by_account_run", (q) => q.eq("ownerAccountId", actor._id).eq("runId", runId))
    .first();
  if (
    !tab ||
    !tab.selected ||
    tab.hiddenAt ||
    tab.schoolId !== actor.schoolId ||
    (args.threadId && tab.threadId !== args.threadId) ||
    tab.projectionVersion !== RUN_TAB_PROJECTION_VERSION ||
    tab.runSummary?._id !== runId
  )
    return false;
  const [selected, threadTabs] = await Promise.all([
    ctx.db.query("spectraRunTabs").withIndex("by_account_selected", (q) => q.eq("ownerAccountId", actor._id).eq("selected", true)).take(2),
    ctx.db.query("spectraRunTabs").withIndex("by_account_thread", (q) => q.eq("ownerAccountId", actor._id).eq("threadId", tab.threadId)).take(8),
  ]);
  if (selected.length !== 1 || selected[0]!._id !== tab._id) return false;
  return threadTabs.every((other) => other._id === tab._id || other.hiddenAt || other.updatedAt < tab.updatedAt);
}

export const selectTab = mutation({
  args: {
    runId: v.optional(v.id("spectraAiRuns")),
    threadId: v.optional(v.id("spectraThreads")),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    if (await alreadyOpenTab(ctx, actor, args)) return { selected: true };
    const selectedTabs = await ctx.db
      .query("spectraRunTabs")
      .withIndex("by_account_selected", (q) => q.eq("ownerAccountId", actor._id).eq("selected", true))
      .collect();
    const now = Date.now();
    let conversationTabs: Doc<"spectraRunTabs">[] = [];
    let targetRunId = args.runId;
    let targetThreadId = args.threadId;
    let targetRun: Doc<"spectraAiRuns"> | null = null;

    if (args.threadId) {
      const thread = await ctx.db.get(args.threadId);
      if (!thread || thread.ownerAccountId !== actor._id || thread.schoolId !== actor.schoolId)
        throw new Error("That conversation is not available.");
      targetThreadId = thread._id;
      conversationTabs = await ctx.db.query("spectraRunTabs")
        .withIndex("by_account_thread", q => q.eq("ownerAccountId", actor._id).eq("threadId", thread._id)).collect();
      const forThread = conversationTabs
        .filter((tab) => !tab.schoolId || tab.schoolId === actor.schoolId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      // Prefer the conversation's latest run. Selecting an older dock tab
      // updates that tab's timestamp, so tab order is not conversation order.
      targetRunId =
        thread.lastRunId ?? forThread[0]?.runId ?? args.runId ?? targetRunId;
    }

    if (targetRunId) {
      targetRun = await ctx.db.get(targetRunId);
      if (!targetRun || targetRun.ownerAccountId !== actor._id || targetRun.schoolId !== actor.schoolId)
        throw new Error("That run is not available.");
      if (!targetThreadId) targetThreadId = targetRun.threadId;
    }

    if (targetThreadId && !args.threadId)
      conversationTabs = await ctx.db.query("spectraRunTabs")
        .withIndex("by_account_thread", q => q.eq("ownerAccountId", actor._id).eq("threadId", targetThreadId!)).collect();
    const schoolTabs = [...new Map([...selectedTabs, ...conversationTabs]
      .filter(tab => !tab.schoolId || tab.schoolId === actor.schoolId)
      .map(tab => [tab._id, tab])).values()];

    // Explicit deselect: clear selected flags without requiring a target run.
    if (!args.runId && !args.threadId) {
      for (const tab of schoolTabs) {
        if (tab.selected)
          await ctx.db.patch(tab._id, {
            selected: false,
            updatedAt: now,
          });
      }
      return { selected: false };
    }

    if (!targetRunId || !targetThreadId || !targetRun)
      return { selected: false, reason: "no_run" as const };

    let selected = false;
    const threadTabs = conversationTabs
      .filter((tab) => !tab.schoolId || tab.schoolId === actor.schoolId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const canonical = threadTabs[0];
    for (const tab of schoolTabs) {
      if (canonical && tab._id === canonical._id) {
        await ctx.db.patch(tab._id, {
          runId: targetRunId,
          workspaceId: targetRun.workspaceId,
          artifactId: targetRun.artifactId,
          surface:
            targetRun.sourceSurface === "chat" ||
            targetRun.sourceSurface === "workspace" ||
            targetRun.sourceSurface === "artifact"
              ? targetRun.sourceSurface
              : tab.surface,
          selected: true,
          hiddenAt: undefined,
          projectionVersion: RUN_TAB_PROJECTION_VERSION,
          runSummary: projectRunTabSummary(targetRun),
          updatedAt: now,
        });
        selected = true;
        continue;
      }
      if (tab.threadId === targetThreadId) {
        await ctx.db.patch(tab._id, {
          selected: false,
          hiddenAt: now,
          updatedAt: now,
        });
        continue;
      }
      if (tab.selected)
        await ctx.db.patch(tab._id, {
          selected: false,
          updatedAt: now,
        });
    }

    if (!selected) {
      const surface =
        targetRun.sourceSurface === "chat" ||
        targetRun.sourceSurface === "workspace" ||
        targetRun.sourceSurface === "artifact"
          ? targetRun.sourceSurface
          : "workspace";
      await ctx.db.insert("spectraRunTabs", {
        ownerAccountId: actor._id,
        schoolId: actor.schoolId,
        runId: targetRunId,
        threadId: targetThreadId,
        workspaceId: targetRun.workspaceId,
        artifactId: targetRun.artifactId,
        surface,
        selected: true,
        projectionVersion: RUN_TAB_PROJECTION_VERSION,
        runSummary: projectRunTabSummary(targetRun),
        createdAt: now,
        updatedAt: now,
      });
      selected = true;
    }

    return { runId: targetRunId, threadId: targetThreadId, selected };
  },
});

export const claimConfirmation = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string(), uiObserver: v.optional(vUiObserverInterest) },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    const approvalPending =
      run.approval?.executionId === args.executionId &&
      run.approval.status === "pending";
    if (run.status !== "awaiting_confirmation" &&
      !(run.status === "running" && approvalPending))
      throw new Error("This approval was already handled in another view.");
    if (
      !run.approval ||
      run.approval.executionId !== args.executionId ||
      run.approval.status !== "pending"
    )
      throw new Error("This approval was already handled in another view.");
    const operations = await ctx.db
      .query("spectraOperations")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const currentOperations = operations.filter(
      (operation) => operation.executionId === args.executionId,
    );
    const proposed = currentOperations.filter(
      (operation) =>
        operation.status === "proposed" && operation.requiresConfirmation,
    );
    if (
      proposed.length === 0 ||
      currentOperations.some(
        (operation) =>
          operation.status === "executing" || operation.status === "executed",
      )
    ) {
      throw new Error("This approval was already handled in another view.");
    }
    const now = Date.now();
    // The scope was frozen when the approval was presented. Never approve a
    // newly expanded subtree or changed operation just because Apply was clicked.
    for (const operation of currentOperations) {
      if (operation.status !== "proposed" || !operation.requiresConfirmation) continue;
      const output = operation.output && typeof operation.output === "object" ? operation.output : {};
      if (operation.type === "artifact.create" || operation.type === "artifact.update" || operation.type === "artifact.archive") {
        const { digest } = await currentArtifactApprovalScope(ctx, operation, run);
        if (output.pendingArtifactScope !== digest)
          throw new Error("AI_ARTIFACT_APPROVAL_SCOPE_CHANGED: The proposed edit changed. Prepare a new approval.");
        await ctx.db.patch(operation._id, { output: { ...output, approvedArtifactScope: digest } });
        continue;
      }
      if (operation.type !== "app.command") continue;
      const scope = await applicationApprovalScope(ctx, operation, run);
      if (output.pendingApplicationScope !== scope)
        throw new Error("AI_APPLICATION_APPROVAL_SCOPE_CHANGED: The proposed targets changed. Ask Spectra to prepare a new approval.");
      await ctx.db.patch(operation._id, {
        output: {
          ...output,
          approvedApplicationScope: scope,
        },
      });
    }
    await ctx.db.patch(args.runId, {
      status: "queued",
      outcome: "proposed",
      phase: "applying",
      approval: {
        ...run.approval,
        status: "accepted",
        claimedAt: now,
        decidedAt: now,
      },
      ...(args.uiObserver ? { uiObserverInterests: mergeUiObserverInterest(run, args.executionId, args.uiObserver) } : {}),
      workerId: undefined,
      // A queued run without a lease reads as a stale one, and the next heartbeat would fail it.
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      heartbeatAt: now,
      updatedAt: now,
    });
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          status: "queued",
          title: "Applying confirmed changes",
          summary:
            "Your approval is saved. Spectra is applying each authorized operation.",
          actions: [],
          updatedAt: now,
        }),
      ),
    );
    return {
      operationIds: proposed.map((operation) => operation._id),
      resultCardId: cards[0]?._id,
      queued: true,
    };
  },
});

export const rejectConfirmation = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string() },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status === "cancelled" && run.approval?.status === "rejected")
      return { alreadyRejected: true };
    const approvalPending =
      run.approval?.executionId === args.executionId &&
      run.approval.status === "pending";
    if (
      run.status !== "awaiting_confirmation" &&
      !(run.status === "running" && approvalPending)
    )
      throw new Error("This approval was already handled in another view.");
    if (
      !run.approval ||
      run.approval.executionId !== args.executionId ||
      run.approval.status !== "pending"
    )
      throw new Error("This approval was already handled in another view.");
    const operations = await ctx.db
      .query("spectraOperations")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const currentOperations = operations.filter(
      (operation) => operation.executionId === args.executionId,
    );
    if (
      currentOperations.some(
        (operation) =>
          operation.status === "executing" || operation.status === "executed",
      )
    )
      throw new Error("These changes are already being applied.");
    const now = Date.now();
    if (
      !run.agentUsageSettledAt &&
      run.selectedAgentId &&
      run.selectedAgentVersionId
    )
      await settleAgentInvocation(ctx, run, "cancelled", run.usage, now);
    await recordRunModelMeters(ctx, run, run.usage, now);
    await Promise.all(
      currentOperations
        .filter((operation) => operation.status === "proposed")
        .map((operation) =>
          ctx.db.patch(operation._id, { status: "cancelled" }),
        ),
    );
    await ctx.db.patch(args.runId, {
      status: "cancelled",
      outcome: "cancelled",
      phase: "stopped",
      approval: { ...run.approval, status: "rejected", decidedAt: now },
      finalSummary: "No proposed changes were applied.",
      retryable: true,
      completedAt: now,
      agentUsageSettledAt:
        run.selectedAgentId && run.selectedAgentVersionId
          ? now
          : run.agentUsageSettledAt,
      heartbeatAt: now,
      workerId: undefined,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          status: "cancelled",
          title: "Cancelled",
          summary: "No proposed changes were applied.",
          actions: [],
          updatedAt: now,
        }),
      ),
    );
    return { alreadyRejected: false };
  },
});

export const reviseConfirmation = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    revision: v.string(),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (
      (run.status !== "awaiting_confirmation" &&
        !(run.status === "running" &&
          run.approval?.executionId === args.executionId &&
          run.approval.status === "pending")) ||
      !run.approval ||
      run.approval.status !== "pending" ||
      run.approval.executionId !== args.executionId
    ) {
      throw new Error("This approval was already handled in another view.");
    }
    const revision = args.revision
      .replace(/\u0000/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2_000);
    if (!revision) throw new Error("Describe what Spectra should revise.");
    const operations = await ctx.db
      .query("spectraOperations")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const current = operations.filter(
      (operation) => operation.executionId === args.executionId,
    );
    if (
      current.some(
        (operation) =>
          operation.status === "executing" || operation.status === "executed",
      )
    )
      throw new Error("These changes are already being applied.");
    const now = Date.now();
    if (
      !run.agentUsageSettledAt &&
      run.selectedAgentId &&
      run.selectedAgentVersionId
    )
      await settleAgentInvocation(ctx, run, "cancelled", run.usage, now);
    await recordRunModelMeters(ctx, run, run.usage, now);
    await Promise.all(
      current
        .filter((operation) => operation.status === "proposed")
        .map((operation) =>
          ctx.db.patch(operation._id, { status: "cancelled" }),
        ),
    );
    await ctx.db.patch(args.runId, {
      status: "cancelled",
      outcome: "cancelled",
      phase: "stopped",
      approval: {
        ...run.approval,
        status: "revised",
        revision,
        decidedAt: now,
      },
      finalSummary:
        "The proposal was returned for revision. Continue the thread with the requested changes.",
      retryable: false,
      completedAt: now,
      agentUsageSettledAt:
        run.selectedAgentId && run.selectedAgentVersionId
          ? now
          : run.agentUsageSettledAt,
      heartbeatAt: now,
      workerId: undefined,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          status: "cancelled",
          title: "Revision requested",
          summary: revision,
          actions: run.threadId
            ? [
                {
                  key: "continue",
                  label: "Continue with revision",
                  targetType: "thread",
                  targetId: run.threadId,
                },
              ]
            : [],
          updatedAt: now,
        }),
      ),
    );
    const sequence = (await lastRunEventSequence(ctx, run)) + 1;
    await ctx.db.insert("spectraRunEvents", {
      runId: args.runId,
      executionId: args.executionId,
      sequence,
      type: "approval_revised",
      payload: { type: "approval_revised", runId: args.runId, revision },
      createdAt: now,
    });
    await ctx.db.patch(args.runId, { eventSequence: sequence });
    return { revised: true, threadId: run.threadId, revision };
  },
});

export const stopRun = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string() },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status === "cancelled")
      return { alreadyStopped: true, executionId: run.executionId };
    if (
      run.status !== "queued" &&
      run.status !== "running" &&
      run.status !== "awaiting_confirmation" &&
      run.status !== "awaiting_resolution"
    )
      throw new Error("This run is no longer active.");
    const operations = await ctx.db
      .query("spectraOperations")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const currentOperations = operations.filter(
      (operation) => operation.executionId === args.executionId,
    );
    // Cancellation is a durable request even while an operation is in
    // progress. Marking the run terminal makes the worker heartbeat return
    // `alive: false`; it then aborts at the next safe boundary and performs
    // the same pending/staged cleanup. Rejecting here can otherwise make a
    // stalled executing operation literally impossible to stop.
    const hasAttachmentInput = await runHasAttachmentInput(ctx, args.runId);
    const recovery = recoveryForRun(
      currentOperations.map((operation) => operation.status),
      false,
      hasAttachmentInput,
    );
    const now = Date.now();
    if (
      !run.agentUsageSettledAt &&
      run.selectedAgentId &&
      run.selectedAgentVersionId
    )
      await settleAgentInvocation(ctx, run, "cancelled", run.usage, now);
    await recordRunModelMeters(ctx, run, run.usage, now);
    await Promise.all(
      currentOperations
        .filter(
          (operation) =>
            operation.status === "proposed" || operation.status === "waiting",
        )
        .map((operation) =>
          ctx.db.patch(operation._id, {
            status: "cancelled",
            conflict: undefined,
          }),
        ),
    );
    await releaseClaimsForRun(ctx, args.runId, now);
    const sequence = (await lastRunEventSequence(ctx, run)) + 1;
    await ctx.db.patch(args.runId, {
      status: "cancelled",
      outcome: "cancelled",
      phase: "stopped",
      recoveryState: recovery.recoveryState,
      retryable: recovery.retryable,
      preservedPartial: recovery.preservedPartial,
      completedAt: now,
      agentUsageSettledAt:
        run.selectedAgentId && run.selectedAgentVersionId
          ? now
          : run.agentUsageSettledAt,
      heartbeatAt: now,
      workerId: undefined,
      leaseExpiresAt: undefined,
      eventSequence: sequence,
      updatedAt: now,
    });
    await ctx.db.insert("spectraRunEvents", {
      runId: args.runId,
      executionId: args.executionId,
      sequence,
      type: "stopped",
      payload: {
        type: "stopped",
        runId: args.runId,
        partial: recovery.preservedPartial,
      },
      createdAt: now,
    });
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const durableArtifactWrite =
      await durableArtifactWritesArmRunUndoIncludingPending(
        ctx,
        currentOperations,
      );
    const stopActions = [
      ...(recovery.retryable
        ? [
            {
              key: "retry" as const,
              label: "Retry",
              targetType: "run" as const,
              targetId: args.runId,
            },
          ]
        : run.threadId
          ? [
              {
                key: "continue" as const,
                label: "Continue in thread",
                targetType: "thread" as const,
                targetId: run.threadId,
              },
            ]
          : []),
      ...(durableArtifactWrite
        ? [
            {
              key: "revert" as const,
              label: "Undo this run",
              targetType: "run" as const,
              targetId: args.runId,
            },
          ]
        : []),
    ];
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          status: "cancelled",
          title: "Stopped",
          summary: hasAttachmentInput
            ? `Stopped by you. ${ATTACHMENT_RETRY_MESSAGE}`
            : recovery.retryable
              ? "Stopped by you. Any partial response remains available in the thread."
              : "Stopped by you. Some changes may already be visible — review it before continuing.",
          actions: stopActions,
          updatedAt: now,
        }),
      ),
    );
    await runSettled(ctx, run, "cancelled");
    // Stop in a chat means everything it set going.
    return { alreadyStopped: false, executionId: run.executionId, helpers: await stopAskedBy(ctx, run) };
  },
});

export const setSuggestedThreadMetadata = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    title: v.optional(v.string()),
    summary: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (run.status !== "running" || run.executionId !== args.executionId)
      throw new Error("This title belongs to an older run attempt.");
    await ctx.db.patch(args.runId, {
      suggestedThreadTitle: args.title?.trim().slice(0, 88),
      suggestedThreadSummary: args.summary
        ?.replace(/\s+/g, " ")
        .trim()
        .slice(0, 320),
      updatedAt: Date.now(),
    });
    return { runId: args.runId };
  },
});

export const patchResultCard = mutation({
  args: {
    resultCardId: v.id("spectraResultCards"),
    executionId: v.string(),
    title: v.optional(v.string()),
    summary: v.optional(v.string()),
    variant: v.optional(vResultVariant),
    actions: v.optional(v.array(vResultAction)),
    provenance: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const card = await ctx.db.get(args.resultCardId);
    if (!card) throw new Error("Result card not found");
    const run = await ctx.db.get(card.runId);
    if (
      !run ||
      run.ownerAccountId !== actor._id ||
      run.schoolId !== actor.schoolId
    )
      throw new Error("Result card not found");
    requireCurrentExecution(run.executionId, args.executionId);
    await ctx.db.patch(args.resultCardId, {
      title: args.title ?? card.title,
      summary: args.summary ?? card.summary,
      variant: args.variant ?? card.variant,
      actions: args.actions ?? card.actions,
      provenance: args.provenance ?? card.provenance,
      updatedAt: Date.now(),
    });
    return { resultCardId: args.resultCardId };
  },
});

/** Only Undo needs this predecessor; ordinary runs do not load older run state. */
export const previousForUndo = query({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string() },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status !== "running") throw new Error("AI_APPLICATION_OPERATION_NOT_ACTIVE");
    if (!run.threadId) {
      // An assistant's steps have no thread: the one before is the last it had saved.
      const step = await ctx.db.query("assistantEdits").withIndex("by_run", (q) => q.eq("runId", run._id)).first();
      if (!step) return null;
      const steps = await ctx.db.query("assistantEdits")
        .withIndex("by_owner_created", (q) => q.eq("ownerAccountId", run.ownerAccountId).lt("createdAt", step.createdAt))
        .order("desc").take(20);
      const before = steps.find((each) => each.grantId === step.grantId && each.state === "saved" && !each.undone);
      const undone = before ? await ctx.db.get(before.runId) : null;
      return undone?.executionId && isTerminalRunStatus(undone.status) ? { runId: undone._id, executionId: undone.executionId } : null;
    }
    const previous = await ctx.db.query("spectraAiRuns")
      .withIndex("by_thread", (q) => q.eq("threadId", run.threadId).lt("_creationTime", run._creationTime))
      .order("desc").first();
    if (!previous || previous.ownerAccountId !== run.ownerAccountId || previous.schoolId !== run.schoolId ||
        !isTerminalRunStatus(previous.status) || !previous.executionId) return null;
    return { runId: previous._id, executionId: previous.executionId };
  },
});

export const get = query({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const operations = await ctx.db
      .query("spectraOperations")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    return { run: withoutModels(run), cards, operations };
  },
});

export const resetForRetry = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    retryKey: v.string(),
    ...vGoAhead,
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraRuns:resetForRetry", args.server);
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (
      run.status === "queued" &&
      run.lastRetryKey === args.retryKey &&
      run.executionId
    ) {
      const cards = await ctx.db
        .query("spectraResultCards")
        .withIndex("by_run", (q) => q.eq("runId", args.runId))
        .collect();
      return {
        runId: args.runId,
        resultCardId: cards[0]?._id,
        prompt: run.userPrompt,
        workspaceId: run.workspaceId,
        artifactId: run.artifactId,
        sourceSurface: run.sourceSurface,
        contextSnapshot: run.contextSnapshot,
        executionId: run.executionId,
        previousExecutionId: args.executionId,
        created: false,
      };
    }
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status !== "failed" && run.status !== "cancelled")
      throw new Error("Only failed or cancelled runs can be retried");
    await mustBeLetIn(ctx, run.threadId ? await ctx.db.get(run.threadId) : null, args);
    const hasFiles = await runHasAttachmentInput(ctx, args.runId);
    const saved = await canGoOn(ctx, run);
    if (hasFiles && !saved) throw new Error(ATTACHMENT_RETRY_MESSAGE);
    if (
      run.retryable === false ||
      (run.recoveryState === "partial" && run.retryable !== true)
    ) {
      throw new Error(
        "This run preserved partial work. Review the affected objects and continue in the thread instead of retrying.",
      );
    }
    const allOperations = await ctx.db
      .query("spectraOperations")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    const priorOperations = allOperations.filter(
      (operation) => operation.executionId === args.executionId,
    );
    const begun = priorOperations.some((operation) => operation.status === "executed" || operation.status === "failed");
    if ((begun && !saved) || priorOperations.some((operation) => operation.status === "executing")) {
      throw new Error(
        "Part of this run is already saved, so it can't start over. Send a message to carry on from there.",
      );
    }
    const now = Date.now();
    // Whoever presses it takes on what was said before: it is all there to read.
    await ctx.db.patch(run._id, { goAhead: args.goAhead });
    // A retry is new model work: the same admission as a new request.
    await assertRunAdmission(ctx, run.ownerAccountId, now);
    await assertAiAllowance(ctx, run.ownerAccountId, now);
    await Promise.all(
      priorOperations
        .filter((operation) => operation.status === "proposed")
        .map((operation) =>
          ctx.db.patch(operation._id, { status: "cancelled" }),
        ),
    );
    if (begun || hasFiles) {
      // What it did stays its own: it goes on from its transcript, in the same execution.
      const { resultCardId } = await backInLine(ctx, run, { title: "Going on", retryKey: args.retryKey });
      return {
        runId: args.runId,
        resultCardId,
        prompt: run.userPrompt,
        workspaceId: run.workspaceId,
        artifactId: run.artifactId,
        sourceSurface: run.sourceSurface,
        contextSnapshot: run.contextSnapshot,
        continuationRunId: readContinuation(run)?.sourceRunId,
        executionId: args.executionId,
        previousExecutionId: args.executionId,
        created: true,
      };
    }
    const previousExecutionId = run.executionId;
    const executionId = `${now.toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const retainedAttachments = await ctx.db
      .query("spectraRunAttachments")
      .withIndex("by_run_execution", (q) =>
        q.eq("runId", args.runId).eq("executionId", args.executionId),
      )
      .collect();
    await Promise.all(
      retainedAttachments
        .filter(
          (attachment) =>
            attachment.status !== "quarantined" &&
            attachment.status !== "uploading" &&
            keepsBytes(attachment),
        )
        .map((attachment) =>
          ctx.db.patch(attachment._id, { executionId }),
        ),
    );
    const sequence = (await lastRunEventSequence(ctx, run)) + 1;
    await ctx.db.patch(args.runId, {
      status: "queued",
      finalSummary: undefined,
      error: undefined,
      completedAt: undefined,
      attemptCount: (run.attemptCount ?? 1) + 1,
      executionId,
      attemptId: executionId,
      outcome: "proposed",
      lastRetryKey: args.retryKey,
      // The earlier attempt's usage is already metered under its own
      // execution; carrying it over would meter it again for this one.
      usage: undefined,
      phase: "created",
      heartbeatAt: now,
      workerId: undefined,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      approval: undefined,
      recoveryState: undefined,
      retryable: undefined,
      preservedPartial: undefined,
      agentUsageStartedAt: undefined,
      agentUsageSettledAt: undefined,
      eventSequence: sequence,
      updatedAt: now,
    });
    await ctx.db.insert("spectraRunEvents", {
      runId: args.runId,
      executionId,
      sequence,
      type: "attempt_started",
      payload: {
        type: "attempt_started",
        runId: args.runId,
        attempt: (run.attemptCount ?? 1) + 1,
      },
      createdAt: now,
    });
    const cards = await ctx.db
      .query("spectraResultCards")
      .withIndex("by_run", (q) => q.eq("runId", args.runId))
      .collect();
    await Promise.all(
      cards.map((card) =>
        ctx.db.patch(card._id, {
          status: "queued",
          variant: "status",
          title: "Retrying",
          summary: "Analysing request",
          actions: [],
          hiddenAt: undefined,
          updatedAt: now,
        }),
      ),
    );
    const priorAssistantMessages = (
      await ctx.db
        .query("spectraMessages")
        .withIndex("by_run", (q) => q.eq("runId", args.runId))
        .collect()
    ).filter((message) => message.role === "assistant");
    await Promise.all(
      priorAssistantMessages.map((message) => {
        const metadata =
          message.metadata && typeof message.metadata === "object"
            ? (message.metadata as Record<string, unknown>)
            : {};
        return ctx.db.patch(message._id, {
          metadata: {
            ...metadata,
            choices: null,
            retrying: true,
          },
        });
      }),
    );
    const tabs = await ctx.db
      .query("spectraRunTabs")
      .withIndex("by_account_run", (q) =>
        q.eq("ownerAccountId", run.ownerAccountId).eq("runId", args.runId),
      )
      .collect();
    await Promise.all(
      tabs.map((tab) =>
        ctx.db.patch(tab._id, {
          hiddenAt: undefined,
          selected: true,
          updatedAt: now,
        }),
      ),
    );
    return {
      runId: args.runId,
      resultCardId: cards[0]?._id,
      prompt: run.userPrompt,
      workspaceId: run.workspaceId,
      artifactId: run.artifactId,
      sourceSurface: run.sourceSurface,
      contextSnapshot: run.contextSnapshot,
      continuationRunId: readContinuation(run)?.sourceRunId,
      executionId,
      previousExecutionId,
      created: true,
    };
  },
});

export const listResultCards = query({
  args: {
    surface: v.optional(vSurface),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    includeHidden: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? 20, 100));
    const readLimit = limit * 8;
    const indexed = args.workspaceId
      ? await ctx.db
          .query("spectraResultCardSummaries")
          .withIndex("by_owner_workspace_updated", (q) =>
            q.eq("ownerAccountId", actor._id).eq("workspaceId", args.workspaceId!),
          )
          .order("desc")
          .take(readLimit)
      : args.artifactId
        ? await ctx.db
            .query("spectraResultCardSummaries")
            .withIndex("by_owner_artifact_updated", (q) =>
              q.eq("ownerAccountId", actor._id).eq("artifactId", args.artifactId!),
            )
            .order("desc")
            .take(readLimit)
        : args.surface
          ? await ctx.db
              .query("spectraResultCardSummaries")
              .withIndex("by_owner_surface_updated", (q) =>
                q.eq("ownerAccountId", actor._id).eq("surface", args.surface!),
              )
              .order("desc")
              .take(readLimit)
          : await ctx.db
              .query("spectraResultCardSummaries")
              .withIndex("by_owner_updated", (q) =>
                q.eq("ownerAccountId", actor._id),
              )
              .order("desc")
              .take(readLimit);
    // Old cards have no owner/index facts yet. Read a bounded tail only while
    // the versioned backfill is incomplete and the new authoritative range is
    // not enough to fill the requested page. Once the fence is complete, a
    // short result set must not trigger a canonical-card probe.
    const legacy =
      !(await resultCardReadModelIsComplete(ctx)) && indexed.length < limit
      ? await ctx.db
          .query("spectraResultCards")
          .withIndex("by_updated")
          .order("desc")
          .take(readLimit)
      : [];
    const rows = [
      ...new Map(
        [...indexed, ...legacy].map((card) => [
          String("cardId" in card ? card.cardId : card._id),
          card,
        ]),
      ).values(),
    ]
      .filter((card) =>
        card.ownerAccountId === undefined || card.ownerAccountId === actor._id,
      )
      .filter((card) => card.schoolId === undefined || card.schoolId === actor.schoolId)
      .filter((card) => !args.surface || card.surface === args.surface)
      .filter((card) => !args.workspaceId || card.workspaceId === args.workspaceId)
      .filter((card) => !args.artifactId || card.artifactId === args.artifactId)
      .filter((card) => args.includeHidden || !card.hiddenAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
    return Promise.all(
      rows.map(async (card) => {
        const runSummary = await readCardRunSummary(ctx, card, actor);
        if (!runSummary) return null;
        const { dockSummary: _dockSummary, ...run } = runSummary;
        return {
          ...("cardId" in card
            ? compactStoredResultCardSummary(card)
            : compactResultCardForRead(card)),
          run,
        };
      }),
    ).then((cards) => cards.filter(Boolean));
  },
});

export const listRecent = query({
  args: {
    surface: v.optional(vSurface),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? 20, 100));
    const indexed = await ctx.db
      .query("spectraResultCardSummaries")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor._id))
      .order("desc")
      .take(limit * 8);
    const legacy =
      !(await resultCardReadModelIsComplete(ctx)) && indexed.length < limit
      ? await ctx.db
          .query("spectraResultCards")
          .withIndex("by_updated")
          .order("desc")
          .take(limit * 4)
      : [];
    const cards = [
      ...new Map(
        [...indexed, ...legacy].map((card) => [
          String("cardId" in card ? card.cardId : card._id),
          card,
        ]),
      ).values(),
    ]
      .filter((card) =>
        card.ownerAccountId === undefined || card.ownerAccountId === actor._id,
      )
      .filter((card) => card.schoolId === undefined || card.schoolId === actor.schoolId)
      .filter((card) => !args.surface || card.surface === args.surface)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const seenRuns = new Set<string>();
    const runs = [];
    for (const card of cards) {
      if (seenRuns.has(String(card.runId))) continue;
      seenRuns.add(String(card.runId));
      const runSummary = await readCardRunSummary(ctx, card, actor);
      if (!runSummary) continue;
      const { dockSummary: _dockSummary, ...run } = runSummary;
      runs.push(run);
      if (runs.length >= limit) break;
    }
    return runs;
  },
});

export const hideResultCard = mutation({
  args: {
    resultCardId: v.id("spectraResultCards"),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const card = await ctx.db.get(args.resultCardId);
    if (!card) throw new Error("Result card not found");
    const run = await ctx.db.get(card.runId);
    if (
      !run ||
      run.ownerAccountId !== actor._id ||
      run.schoolId !== actor.schoolId
    ) {
      throw new Error("Result card not found");
    }
    await ctx.db.patch(args.resultCardId, {
      hiddenAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { resultCardId: args.resultCardId };
  },
});

export const keepResultCard = mutation({
  args: { resultCardId: v.id("spectraResultCards") },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const card = await ctx.db.get(args.resultCardId);
    if (!card) throw new Error("Result card not found");
    const run = await ctx.db.get(card.runId);
    if (
      !run ||
      run.ownerAccountId !== actor._id ||
      run.schoolId !== actor.schoolId
    )
      throw new Error("Result card not found");
    const now = Date.now();
    await ctx.db.patch(args.resultCardId, {
      keptAt: now,
      hiddenAt: undefined,
      updatedAt: now,
    });
    return { resultCardId: args.resultCardId };
  },
});

export const setAgentRouting = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    agentId: v.id("spectraArtifacts"),
    confidence: v.number(),
    reason: v.string(),
    source: v.union(
      v.literal("automatic"),
      v.literal("continued"),
      v.literal("explicit"),
    ),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (
      (run.status !== "queued" && run.status !== "running") ||
      run.executionId !== args.executionId
    )
      throw new Error("This routing decision belongs to an older run attempt.");
    const { actor, artifact } = await requireArtifactCapability(
      ctx,
      args.agentId,
      "use",
    );
    if (artifact.blueprintKey !== "agent" || artifact.status !== "active")
      throw new Error("Agent not found");
    const release = (
      await ctx.db
        .query("agentReleases")
        .withIndex("by_agent_status", (q) =>
          q.eq("agentId", artifact._id).eq("status", "published"),
        )
        .collect()
    )
      .filter((candidate) => {
        const rollout = candidate.rollout ?? "published";
        return artifact.ownerAccountId === actor.accountId
          ? rollout === "internal_test" ||
              rollout === "limited" ||
              rollout === "published"
          : rollout === "limited" || rollout === "published";
      })
      .sort((left, right) => right.releaseNumber - left.releaseNumber)[0];
    if (!release)
      throw new Error("This agent has no active published release.");
    const confidence = Math.max(0, Math.min(1, args.confidence));
    const reason = args.reason.replace(/\s+/g, " ").trim().slice(0, 500);
    const routing = {
      confidence,
      reason,
      source: args.source,
      reversible: true,
    } as const;
    const now = Date.now();
    await ctx.db.patch(run._id, {
      selectedAgentId: artifact._id,
      selectedAgentVersionId: release.versionId,
      agentUsageStartedAt: run.agentUsageStartedAt ?? now,
      agentUsageSettledAt: undefined,
      agentRouting: routing,
      updatedAt: now,
    });
    if (!run.agentUsageStartedAt) {
      await recordAgentInvocation(
        ctx,
        run,
        artifact._id,
        release.versionId,
        now,
      );
      await recordAgentUserUse(ctx, run.ownerAccountId, artifact._id, now);
    }
    // Only an agent the person chose stays with the thread; one Spectra picked is picked again
    // for the next message, so the conversation goes back to Auto.
    if (run.threadId && args.source !== "automatic")
      await ctx.db.patch(run.threadId, {
        retainedAgentId: artifact._id,
        retainedAgentVersionId: release.versionId,
        retainedBuiltinAgent: undefined,
        updatedAt: now,
        readSchemaVersion: 1,
      });
    return {
      agentId: artifact._id,
      versionId: release.versionId,
      title: artifact.title,
      routing,
    };
  },
});

export const clearRetainedAgent = mutation({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (!run.threadId) return { cleared: false };
    const thread = await ctx.db.get(run.threadId);
    if (
      !thread ||
      thread.ownerAccountId !== run.ownerAccountId ||
      thread.schoolId !== run.schoolId
    )
      throw new Error("Thread not found");
    await ctx.db.patch(thread._id, {
      retainedAgentId: undefined,
      retainedAgentVersionId: undefined,
      retainedBuiltinAgent: undefined,
      updatedAt: Date.now(),
      readSchemaVersion: 1,
    });
    return { cleared: true, threadId: thread._id };
  },
});

/**
 * The conversation is with one of Spectra's own agents now, or back with
 * Spectra (agentId null): chosen in the island, kept from earlier in the
 * thread, or handed over part way through a run. The thread keeps it for its
 * next message. Spectra's own agents have no release or usage to record.
 */
export const setBuiltinAgent = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    agentId: v.union(v.string(), v.null()),
    source: v.union(v.literal("automatic"), v.literal("continued"), v.literal("explicit")),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if ((run.status !== "queued" && run.status !== "running") || run.executionId !== args.executionId)
      throw new Error("This routing decision belongs to an older run attempt.");
    if (args.agentId !== null && !isBuiltinAgentId(args.agentId)) throw new Error("Agent not found");
    if (args.agentId !== null && !builtinAgent(args.agentId)) throw new Error("Agent not found");
    const now = Date.now();
    await ctx.db.patch(run._id, {
      builtinAgent: args.agentId ?? undefined,
      agentRouting: { confidence: 1, reason: args.source === "explicit" ? "Selected by you" : args.source === "continued" ? "Used earlier in this conversation" : "Handed over", source: args.source, reversible: true },
      updatedAt: now,
    });
    if (run.threadId && args.source !== "automatic") {
      const thread = await ctx.db.get(run.threadId);
      if (thread && thread.ownerAccountId === run.ownerAccountId)
        await ctx.db.patch(thread._id, {
          retainedBuiltinAgent: args.agentId ?? undefined,
          retainedAgentId: undefined,
          retainedAgentVersionId: undefined,
          updatedAt: now,
          readSchemaVersion: 1,
        });
    }
    return { agentId: args.agentId };
  },
});

export const setContextSnapshot = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    contextSnapshot: v.any(),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (
      (run.status !== "queued" && run.status !== "running") ||
      run.executionId !== args.executionId
    )
      throw new Error("This context belongs to an older run attempt.");
    const previous =
      run.contextSnapshot &&
      typeof run.contextSnapshot === "object" &&
      !Array.isArray(run.contextSnapshot)
        ? (run.contextSnapshot as Record<string, unknown>)
        : {};
    const next =
      args.contextSnapshot &&
      typeof args.contextSnapshot === "object" &&
      !Array.isArray(args.contextSnapshot)
        ? (args.contextSnapshot as Record<string, unknown>)
        : {};
    await ctx.db.patch(args.runId, {
      // Later planning snapshots add target resolution and verification data.
      // Keep earlier server-owned evidence and quality constraints intact so
      // artifact persistence and retry recovery can still use them.
      contextSnapshot: { ...previous, ...next },
      updatedAt: Date.now(),
    });
    return { runId: args.runId };
  },
});

export const setResearchEvidence = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    researchEvidence: v.any(),
  },
  handler: async (ctx, args) => {
    const { run } = await requireOwnedRun(ctx, args.runId);
    if (
      (run.status !== "queued" && run.status !== "running") ||
      run.executionId !== args.executionId
    )
      throw new Error("This evidence belongs to an older run attempt.");
    const previous =
      run.contextSnapshot &&
      typeof run.contextSnapshot === "object" &&
      !Array.isArray(run.contextSnapshot)
        ? run.contextSnapshot
        : {};
    await ctx.db.patch(args.runId, {
      contextSnapshot: { ...previous, researchEvidence: args.researchEvidence },
      updatedAt: Date.now(),
    });
    return { runId: args.runId, saved: true };
  },
});

export const beginRunAttachmentUpload = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    originalFileId: v.string(),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
    handling: vAttachmentHandling,
    sha256: v.string(),
    /** Its words, read on the device it came from. */
    extractedText: v.optional(v.string()),
    pageCount: v.optional(v.number()),
    sourceMap: v.optional(v.any()),
    provenance: v.optional(v.any()),
    /** The server reads the blob Worker's receipt, so bytes may go to R2. */
    blobs: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { actor, run } = await requireOwnedRun(ctx, args.runId);
    if (
      run.executionId !== args.executionId ||
      (run.status !== "queued" && run.status !== "running")
    )
      throw new Error("This run is no longer accepting attachments.");
    const size = Math.floor(args.size);
    const sha256 = normalizeSha256(args.sha256);
    const mimeType = normalizeMediaType(args.mimeType);
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_ATTACHMENT_BYTES)
      throw new Error("ATTACHMENT_SIZE_INVALID");
    if (!sha256) throw new Error("ATTACHMENT_DIGEST_INVALID");
    const originalFileId = args.originalFileId.trim().slice(0, 500);
    const name = args.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 180) || "attachment";
    const existing = await ctx.db
      .query("spectraRunAttachments")
      .withIndex("by_run_execution", (q) =>
        q.eq("runId", args.runId).eq("executionId", args.executionId),
      )
      .collect();
    const match = existing.find(
      (row) =>
        row.originalFileId === originalFileId &&
        row.sha256 === sha256 &&
        row.size === size &&
        row.mimeType === mimeType &&
        row.status === "active" &&
        keepsBytes(row),
    );
    if (match) return { runAttachmentId: match._id, reused: true as const };
    const now = Date.now();
    const uploadReceipt = crypto.randomUUID();
    const runAttachmentId = await ctx.db.insert("spectraRunAttachments", {
      runId: args.runId,
      executionId: args.executionId,
      ownerAccountId: actor._id,
      originalFileId,
      sha256,
      status: "uploading",
      uploadReceipt,
      name,
      mimeType,
      size,
      handling: args.handling,
      ...(args.extractedText !== undefined ? { extractedText: args.extractedText.slice(0, MAX_ATTACHMENT_WORDS) } : {}),
      ...(args.pageCount !== undefined ? { pageCount: args.pageCount } : {}),
      ...(args.sourceMap !== undefined ? { sourceMap: args.sourceMap } : {}),
      ...(args.provenance !== undefined ? { provenance: args.provenance } : {}),
      updatedAt: now,
      createdAt: now,
    });
    return {
      runAttachmentId,
      reused: false as const,
      uploadReceipt,
      uploadUrl: (args.blobs ? await blobUploadAddress("r", runAttachmentId) : null) ?? await ctx.storage.generateUploadUrl(),
    };
  },
});

export const getRunAttachmentUploadIntent = query({
  args: {
    runAttachmentId: v.id("spectraRunAttachments"),
    uploadReceipt: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireActor(ctx);
    const row = await ctx.db.get(args.runAttachmentId);
    if (
      !row ||
      row.ownerAccountId !== actor._id ||
      row.status !== "uploading" ||
      row.uploadReceipt !== args.uploadReceipt
    )
      throw new Error("ATTACHMENT_UPLOAD_RECEIPT_INVALID");
    return {
      runAttachmentId: row._id,
      bytes: row.size,
      sha256: row.sha256,
      mimeType: row.mimeType,
      uploadReceipt: row.uploadReceipt,
    };
  },
});

export const listRunAttachments = query({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    /**
     * Only these attachments: files sent with a message that joined the run.
     * Without it, the files sent with the run's own request (never those that
     * arrived later with a steer).
     */
    runAttachmentIds: v.optional(v.array(v.id("spectraRunAttachments"))),
  },
  handler: async (ctx, args) => {
    const { actor, run } = await requireOwnedRun(ctx, args.runId);
    if (run.executionId !== args.executionId)
      throw new Error("This attachment set belongs to an older run attempt.");
    const rows = await ctx.db
      .query("spectraRunAttachments")
      .withIndex("by_run_execution", (q) =>
        q.eq("runId", args.runId).eq("executionId", args.executionId),
      )
      .collect();
    return await Promise.all(
      rows
        .filter(
          (row) =>
            row.ownerAccountId === actor._id &&
            row.status !== "quarantined" &&
            row.status !== "uploading" &&
            keepsBytes(row) &&
            (args.runAttachmentIds
              ? args.runAttachmentIds.includes(row._id)
              : recordValue(row.provenance).steer !== true && !wasMade(row)),
        )
        .map(async (row) => ({
          runAttachmentId: row._id,
          originalFileId: row.originalFileId,
          name: row.name,
          mimeType: row.mimeType,
          size: row.size,
          handling: row.handling,
          extractedText: row.extractedText,
          pageCount: row.pageCount,
          sourceMap: row.sourceMap,
          provenance: row.provenance,
          url: await bytesReadUrl(ctx, row),
        })),
    );
  },
});

/** A picture of one page of a PDF belongs to it and is never a file of its own. */
const pageOf = (row: Doc<"spectraRunAttachments">) => recordValue(row.provenance).pageOf;
/** A step of the run made it (a graph, a table): the person didn't send it. */
const wasMade = (row: Doc<"spectraRunAttachments">) => recordValue(row.provenance).made === true;

/** The files that came with a message, to show in its conversation. */
export const messageFiles = query({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, args) => {
    await requireOwnedRun(ctx, args.runId);
    const rows = await ctx.db.query("spectraRunAttachments").withIndex("by_run_execution", (q) => q.eq("runId", args.runId)).take(60);
    const files = rows.filter((row) => !pageOf(row) && !wasMade(row) && row.status !== "quarantined" && row.status !== "uploading" && keepsBytes(row));
    return await Promise.all(
      [...new Map(files.map((row) => [`${row.name}:${row.sha256}`, row])).values()].slice(0, 24).map(async (row) => ({
        name: row.name,
        handling: row.handling,
        url: await bytesReadUrl(ctx, row),
      })),
    );
  },
});

/**
 * One file attached earlier in a conversation, by its id or name: the newest of
 * that name in this run or its thread. The stored file is read again, never copied.
 */
export const threadAttachment = query({
  args: { runId: v.id("spectraAiRuns"), threadId: v.optional(v.id("spectraThreads")), file: v.string() },
  handler: async (ctx, args) => {
    const { actor, run } = await requireOwnedRun(ctx, args.runId);
    if (args.threadId && run.threadId !== args.threadId) throw new Error("This file belongs to another conversation.");
    const readable = (row: Doc<"spectraRunAttachments"> | null) =>
      Boolean(row && row.ownerAccountId === actor._id && row.status !== "quarantined" && row.status !== "uploading" && keepsBytes(row));
    const stored = async (row: Doc<"spectraRunAttachments">) => ({
      runAttachmentId: row._id,
      originalFileId: row.originalFileId,
      name: row.name,
      mimeType: row.mimeType,
      size: row.size,
      handling: row.handling,
      extractedText: row.extractedText,
      pageCount: row.pageCount,
      sourceMap: row.sourceMap,
      provenance: row.provenance,
      url: await bytesReadUrl(ctx, row),
    });
    const answer = async (row: Doc<"spectraRunAttachments">) => {
      // A PDF is opened with the pictures of its pages, a drawing (SVG) with how it looks.
      const beside = row.handling === "pdf" || row.handling === "text"
        ? await ctx.db.query("spectraRunAttachments").withIndex("by_run_execution", (q) => q.eq("runId", row.runId).eq("executionId", row.executionId)).take(60)
        : [];
      const pages = beside.filter((page) => readable(page) && row.originalFileId && pageOf(page) === row.originalFileId).slice(0, 12);
      return { file: await stored(row), pages: await Promise.all(pages.map(stored)), names: [] as string[] };
    };
    // A helper opens what was attached in the chat it works for, too.
    const thread = run.threadId ? await ctx.db.get(run.threadId) : null;
    const chat = thread?.helper ? (await chatOf(ctx, thread))?.thread._id : undefined;
    const id = ctx.db.normalizeId("spectraRunAttachments", args.file);
    const byId = id ? await ctx.db.get(id) : null;
    if (byId && readable(byId)) {
      const source = byId.runId === run._id ? run : await ctx.db.get(byId.runId);
      if (source && (source.threadId === run.threadId || (chat && source.threadId === chat)) && (run.threadId || source._id === run._id)) return answer(byId);
    }
    const filesOf = async (runId: Id<"spectraAiRuns">) =>
      (await ctx.db.query("spectraRunAttachments").withIndex("by_run_execution", (q) => q.eq("runId", runId)).order("desc").take(60)).filter((row) => readable(row) && !pageOf(row));
    const names = new Set<string>();
    const wanted = args.file.trim().toLowerCase();
    const match = (rows: Doc<"spectraRunAttachments">[]) => {
      for (const row of rows) names.add(row.name);
      return rows.find((row) => row.name.toLowerCase() === wanted) ?? rows.find((row) => wanted.length > 2 && row.name.toLowerCase().includes(wanted));
    };
    const here = match(await filesOf(run._id));
    if (here) return answer(here);
    for (const threadId of [run.threadId, chat]) {
      if (!threadId) continue;
      const messages = await ctx.db
        .query("spectraMessages")
        .withIndex("by_thread_created", (q) => q.eq("threadId", threadId))
        .order("desc")
        .take(200);
      const sources = [...new Set(messages.flatMap((message) => (message.role === "user" && message.runId && message.runId !== run._id && Array.isArray(recordValue(message.metadata).attachments) ? [message.runId] : [])))];
      for (const runId of sources.slice(0, 20)) {
        const found = match(await filesOf(runId));
        if (found) return answer(found);
      }
    }
    return { file: null, names: [...names].slice(0, 24) };
  },
});

export const finalizeRunAttachmentUpload = internalMutation({
  args: {
    runAttachmentId: v.id("spectraRunAttachments"),
    storageId: v.optional(v.id("_storage")),
    /** Bytes in R2: the blob Worker's receipt, for a key under this row's prefix. */
    receipt: v.optional(v.string()),
    uploadReceipt: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runAttachmentId);
    if (
      !row ||
      row.status !== "uploading" ||
      row.uploadReceipt !== args.uploadReceipt
    )
      throw new Error("ATTACHMENT_UPLOAD_RECEIPT_INVALID");
    const blob = args.receipt ? await blobReceiptUnder(args.receipt, "r", String(row._id)) : null;
    if (blob && (blob.bytes !== row.size || blob.sha256 !== row.sha256)) throw new Error("ATTACHMENT_UPLOAD_INTEGRITY_FAILED");
    if (!blob && !args.storageId) throw new Error("ATTACHMENT_UPLOAD_STORAGE_MISSING");
    const now = Date.now();
    await ctx.db.patch(row._id, {
      ...(blob ? { blobKey: blob.key } : { storageId: args.storageId }),
      status: "active",
      updatedAt: now,
    });
    return {
      runAttachmentId: row._id,
      status: "active" as const,
      committed: true as const,
      storageId: args.storageId,
    };
  },
});

export const quarantineRunAttachmentUpload = internalMutation({
  args: {
    runAttachmentId: v.id("spectraRunAttachments"),
    uploadReceipt: v.string(),
    reason: v.string(),
    /** Refused bytes in R2 go at once; nothing reads them. */
    blobKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runAttachmentId);
    if (!row || row.status !== "uploading" || row.uploadReceipt !== args.uploadReceipt)
      return { quarantined: false };
    if (args.blobKey?.startsWith(`r/${row._id}/`)) await forgetBlob(ctx, args.blobKey);
    await ctx.db.patch(row._id, {
      status: "quarantined",
      quarantineReason: args.reason.slice(0, 1_000),
      updatedAt: Date.now(),
    });
    return { quarantined: true };
  },
});
