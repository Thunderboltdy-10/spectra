import { mustBeLetIn, stillGoes, vGoAhead } from "./letIn";
import { onlyServer, vServerMark } from "./fromServer";
import { answersLine, asksLeave, partsOf, plainNo, QuestionError, readAnswers, type PartAnswer, type QuestionChoice, type QuestionPart } from "../shared/questions";
import { vPartAnswer } from "./questionValidators";
import { MAX_RUN_ATTACHMENTS } from "../shared/intake-limits";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./functions";
import { mutation as projectedMutation } from "./orgNodeMutation";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthenticatedActor } from "./identityShared";
import { applicationApprovalScope } from "./spectraApplicationWriteScope";
import { currentArtifactApprovalScope, preparedArtifactScope, type AllowedArtifactIntent } from "./spectraArtifactWriteScope";
import { requireCurrentExecution } from "./spectraRunLifecycle";
import { SPECTRA_RUN_LEASE_DURATION_MS } from "../src/features/spectra/ai/run-lease";
import { mergeUiObserverInterest } from "./spectraUiObservation";
import { vUiObserverInterest } from "./spectraUiObservationSchema";
import { CATEGORY_PERMISSION, categoryDecision, categoryHeld, isPermissionCategory, type PermissionCategory } from "../src/features/spectra/settings/schema/ai-permissions";
import { forMode, readPermissions, type Permissions } from "../shared/permissions";
import { asksFirst } from "./threadPermissions";
import { applicationApprovalCategory } from "../shared/ai-application-approval";

/*
 * Durable state for the AI harness (src/features/spectra/ai/harness): the
 * loop checkpoint at each tool boundary, the operation behind each writing
 * tool call, the open question or approval, the user's answer, and messages
 * the user sends while a run works.
 *
 * Approvals are verified here, from the answer the user gave to the exact
 * operation recorded for that tool call. The AI cannot answer for the user,
 * and only the user's answer can allow more in a thread. What the user chose
 * in Settings is changed there and nowhere here.
 */

type Row = Record<string, unknown>;
const record = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};

const ACTIVE = new Set(["queued", "running", "awaiting_confirmation", "awaiting_resolution"]);

async function ownedRun(ctx: QueryCtx | MutationCtx, runId: Id<"spectraAiRuns">) {
  const actor = await getAuthenticatedActor(ctx);
  const run = await ctx.db.get(runId);
  if (!actor || !run || run.ownerAccountId !== actor._id || run.schoolId !== actor.schoolId)
    throw new Error("AI run not found");
  return { actor, run };
}

async function stateRow(ctx: QueryCtx | MutationCtx, runId: Id<"spectraAiRuns">) {
  return ctx.db
    .query("spectraHarnessStates")
    .withIndex("by_run", (q) => q.eq("runId", runId))
    .unique();
}

async function checkpointRow(ctx: QueryCtx | MutationCtx, runId: Id<"spectraAiRuns">) {
  return ctx.db
    .query("spectraHarnessCheckpoints")
    .withIndex("by_run", (q) => q.eq("runId", runId))
    .unique();
}

/** The operations recorded for one tool call. */
function operationIdsFor(row: Doc<"spectraHarnessStates"> | null, toolCallId: string) {
  const entry = record(row?.toolOperations)[toolCallId];
  return (Array.isArray(entry) ? entry : typeof entry === "string" ? [entry] : []).filter(
    (id): id is string => typeof id === "string",
  );
}

export const load = query({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, args) => {
    await ownedRun(ctx, args.runId);
    const row = await stateRow(ctx, args.runId);
    if (!row) return null;
    const checkpoint = await checkpointRow(ctx, args.runId);
    return {
      executionId: row.executionId,
      state: checkpoint?.executionId === row.executionId ? checkpoint.state : row.state,
      toolOperations: row.toolOperations ?? {},
      pending: row.pending ?? null,
      answer: row.answer ?? null,
      updatedAt: row.updatedAt,
    };
  },
});

/**
 * The checkpoint: the attempt saves one every few seconds of work, and whenever
 * it pauses, yields or fails. Returns (and clears) the messages the user sent
 * meanwhile; they join the next turn. The bookkeeping row is only written when
 * something in it changed.
 */
export const saveCheckpoint = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    state: v.any(),
    toolOperations: v.optional(v.any()),
    pending: v.optional(v.any()),
    clearPending: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraHarness:saveCheckpoint", args.server);
    const { actor, run } = await ownedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    const now = Date.now();
    const row = await stateRow(ctx, args.runId);
    const steers = row?.executionId === args.executionId ? (row.steers ?? []) : [];
    const checkpoint = await checkpointRow(ctx, args.runId);
    if (checkpoint) await ctx.db.patch(checkpoint._id, { executionId: args.executionId, state: args.state, updatedAt: now });
    else await ctx.db.insert("spectraHarnessCheckpoints", { runId: args.runId, executionId: args.executionId, state: args.state, updatedAt: now });
    const unchanged =
      row &&
      row.executionId === args.executionId &&
      !row.state &&
      !steers.length &&
      args.toolOperations === undefined &&
      args.pending === undefined &&
      !args.clearPending;
    if (unchanged) return { steers: [], active: ACTIVE.has(run.status), goAhead: run.goAhead };
    const patch = {
      executionId: args.executionId,
      state: null,
      ...(args.toolOperations !== undefined
        ? { toolOperations: args.toolOperations }
        : row && row.executionId !== args.executionId
          ? { toolOperations: {} }
          : {}),
      ...(args.pending !== undefined ? { pending: args.pending, answer: undefined } : {}),
      ...(args.clearPending ? { pending: undefined, answer: undefined } : {}),
      steers: [],
      updatedAt: now,
    };
    if (row) await ctx.db.patch(row._id, patch);
    else
      await ctx.db.insert("spectraHarnessStates", {
        runId: args.runId,
        ownerAccountId: actor._id,
        ...patch,
      });
    if (run.steerWaiting) await ctx.db.patch(run._id, { steerWaiting: false });
    return {
      steers: steers.map((steer) => ({ text: steer.text, ...(steer.attachmentIds?.length ? { attachmentIds: steer.attachmentIds } : {}) })),
      active: ACTIVE.has(run.status),
      goAhead: run.goAhead,
    };
  },
});

/** The messages the user sent meanwhile, without saving a checkpoint. */
export const takeSteers = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string() },
  handler: async (ctx, args) => {
    const { run } = await ownedRun(ctx, args.runId);
    const row = await stateRow(ctx, args.runId);
    const steers = row?.executionId === args.executionId ? (row.steers ?? []) : [];
    if (row && steers.length) await ctx.db.patch(row._id, { steers: [], updatedAt: Date.now() });
    if (run.steerWaiting) await ctx.db.patch(run._id, { steerWaiting: false });
    return {
      steers: steers.map((steer) => ({ text: steer.text, ...(steer.attachmentIds?.length ? { attachmentIds: steer.attachmentIds } : {}) })),
      active: ACTIVE.has(run.status),
      goAhead: run.goAhead,
    };
  },
});

/** A finished run's transcript is in its thread; the checkpoint has done its job. */
export const discardCheckpoint = mutation({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, args) => {
    await ownedRun(ctx, args.runId);
    const checkpoint = await checkpointRow(ctx, args.runId);
    if (checkpoint) await ctx.db.delete(checkpoint._id);
    return null;
  },
});

/** Record the operation(s) a tool call will perform, before it runs or asks. */
export const recordToolOperations = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    toolCallId: v.string(),
    operationIds: v.array(v.id("spectraOperations")),
  },
  handler: async (ctx, args) => {
    const { actor, run } = await ownedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    const row = await stateRow(ctx, args.runId);
    // A retry is a new attempt: operations of the previous one never carry over.
    const current = row?.executionId === args.executionId ? record(row?.toolOperations) : {};
    const toolOperations = { ...current, [args.toolCallId]: args.operationIds };
    if (row) await ctx.db.patch(row._id, { executionId: args.executionId, toolOperations, updatedAt: Date.now() });
    else
      await ctx.db.insert("spectraHarnessStates", {
        runId: args.runId,
        ownerAccountId: actor._id,
        executionId: args.executionId,
        state: null,
        toolOperations,
        updatedAt: Date.now(),
      });
    return null;
  },
});

/**
 * A message the user sent while the run works or waits, with any files they
 * attached (already stored as this attempt's run attachments). It joins the
 * next turn.
 */
export const queueSteer = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    text: v.string(),
    attachmentIds: v.optional(v.array(v.id("spectraRunAttachments"))),
    ...vGoAhead,
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraHarness:queueSteer", args.server);
    const { actor, run } = await ownedRun(ctx, args.runId);
    await mustBeLetIn(ctx, run.threadId ? await ctx.db.get(run.threadId) : null, args);
    // As much as the thread keeps of a message, and the server's note when it was longer still.
    const text = args.text.trim().slice(0, 64_000);
    const attachmentIds = [...new Set(args.attachmentIds ?? [])].slice(0, MAX_RUN_ATTACHMENTS);
    if (!text && !attachmentIds.length) throw new Error("HARNESS_STEER_EMPTY: Write a message first.");
    for (const id of attachmentIds) {
      const attachment = await ctx.db.get(id);
      if (!attachment || attachment.runId !== run._id || attachment.executionId !== args.executionId || attachment.ownerAccountId !== actor._id)
        throw new Error("HARNESS_STEER_ATTACHMENT_INVALID: That file belongs to another request. Attach it again.");
    }
    if (run.executionId !== args.executionId || (run.status !== "running" && run.status !== "queued"))
      throw new Error("HARNESS_RUN_NOT_ACTIVE: This response has already finished. Send it as a new message.");
    const row = await stateRow(ctx, args.runId);
    if (!row || row.executionId !== args.executionId)
      throw new Error("HARNESS_RUN_NOT_ACTIVE: This response has already finished. Send it as a new message.");
    await ctx.db.patch(row._id, {
      steers: [...(row.steers ?? []), { text, ...(attachmentIds.length ? { attachmentIds } : {}), createdAt: Date.now() }].slice(-10),
      updatedAt: Date.now(),
    });
    await ctx.db.patch(run._id, { steerWaiting: true, goAhead: stillGoes(run, args.goAhead) });
    return { queued: true, threadId: run.threadId ?? null };
  },
});

/**
 * The run a new message joins instead of starting another: the named run, or
 * the thread's most recent active run. A paused run reports its open
 * question or approval, so the message can answer it. One read, so joining
 * costs no more than the check it replaces.
 */
export const joinableRun = query({
  args: { runId: v.optional(v.id("spectraAiRuns")), threadId: v.optional(v.id("spectraThreads")) },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    let run: Doc<"spectraAiRuns"> | null = null;
    if (args.runId) {
      run = await ctx.db.get(args.runId);
    } else if (args.threadId) {
      const threadId = args.threadId;
      run =
        (
          await ctx.db
            .query("spectraAiRuns")
            .withIndex("by_thread", (q) => q.eq("threadId", threadId))
            .order("desc")
            .take(20)
        )
          .filter((candidate) => ACTIVE.has(candidate.status))
          .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null;
    }
    if (!run || run.ownerAccountId !== actor._id || run.schoolId !== actor.schoolId) return null;
    if (!ACTIVE.has(run.status) || !run.executionId) return null;
    // A worker that stopped renewing its lease is gone: a message joining its
    // run would wait on nobody, and its files would never be read. It starts
    // a run of its own instead, and the dead one is settled as usual.
    if ((run.status === "queued" || run.status === "running") && run.leaseExpiresAt !== undefined && run.leaseExpiresAt < Date.now())
      return null;
    const row = await stateRow(ctx, run._id);
    const pending = row && row.executionId === run.executionId && !row.answer ? record(row.pending) : {};
    const waiting = run.status === "awaiting_resolution" || run.status === "awaiting_confirmation";
    // A waiting run without its open question cannot take an answer here.
    if (waiting && typeof pending.toolCallId !== "string") return null;
    return {
      runId: run._id,
      executionId: run.executionId,
      threadId: run.threadId ?? null,
      status: run.status,
      pending: waiting
        ? { toolCallId: String(pending.toolCallId), kind: pending.kind === "approval" ? ("approval" as const) : ("question" as const), ...(asksLeave(pending) ? { leave: true } : {}) }
        : null,
    };
  },
});

/** The category a recorded operation asks under, decided by the server. */
function operationCategories(operation: Doc<"spectraOperations">): PermissionCategory[] {
  if (operation.type !== "app.command") return preparedArtifactScope(operation)?.approvalCategories ?? ["permanent_delete"];
  const input = record(operation.input);
  const category = applicationApprovalCategory(String(input.command), record(input.args));
  return category ? [category] : [];
}

/** The person's own choice, narrowed by the thread's and by that of whoever asked this helper. */
async function runPermissions(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, run: Doc<"spectraAiRuns">): Promise<Permissions> {
  const layer = await ctx.db
    .query("accountPreferences")
    .withIndex("by_account_scope_key", (q) =>
      q.eq("accountId", accountId).eq("scope", "account").eq("scopeKey", "account"),
    )
    .unique();
  const careful = await asksFirst(ctx, run.threadId ? await ctx.db.get(run.threadId) : null);
  return forMode(readPermissions(record(record(layer?.values).ai)), careful ? "ask" : undefined);
}

/** The engine's answer for a category (shared/permissions.ts), or yes once the person allowed that kind of change in this thread. */
async function storedPermissionDecision(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, run: Doc<"spectraAiRuns">, category: PermissionCategory) {
  const decision = categoryDecision(category, await runPermissions(ctx, accountId, run));
  if (decision !== "ask" || CATEGORY_PERMISSION[category].class !== "change") return decision;
  return await threadAllows(ctx, run, category) ? "allow" : "ask";
}

/** "Allow in this thread" covers the same kind of change for the rest of that thread. */
async function threadAllows(ctx: QueryCtx | MutationCtx, run: Doc<"spectraAiRuns">, category: PermissionCategory) {
  if (!run.threadId) return false;
  const thread = await ctx.db.get(run.threadId);
  return thread?.allowedPermissionCategories?.includes(category) === true;
}

async function addThreadAllow(ctx: MutationCtx, run: Doc<"spectraAiRuns">, category: string) {
  if (!run.threadId || !isPermissionCategory(category) || CATEGORY_PERMISSION[category].class !== "change") return;
  const thread = await ctx.db.get(run.threadId);
  if (!thread || thread.allowedPermissionCategories?.includes(category)) return;
  await ctx.db.patch(thread._id, { allowedPermissionCategories: [...(thread.allowedPermissionCategories ?? []), category] });
}

/** What was said, held to what was asked. */
function answersFor(asked: readonly QuestionPart[], given: readonly PartAnswer[]) {
  try {
    return readAnswers(asked, given);
  } catch (error) {
    if (error instanceof QuestionError) throw new Error(`HARNESS_INPUT_CHANGED: ${error.message} Refresh and answer again.`);
    throw error;
  }
}

/**
 * The user's answer to the open question or approval. An approval is bound
 * to the exact operations recorded for that tool call; their presented scope
 * must still match, exactly as for a confirmation. The run is re-queued so a
 * worker can resume it from the checkpoint.
 */
export const answer = projectedMutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    toolCallId: v.string(),
    answer: v.union(
      v.object({
        kind: v.literal("question"),
        choiceKey: v.optional(v.string()),
        text: v.optional(v.string()),
        parts: v.optional(v.array(vPartAnswer)),
      }),
      v.object({
        kind: v.literal("approval"),
        allowed: v.boolean(),
        alwaysAllow: v.optional(v.boolean()),
      }),
    ),
    /** The open client watches a settings change land in its own UI. */
    uiObserver: v.optional(vUiObserverInterest),
    /** Words go into the run beside this answer. */
    withWords: v.optional(v.boolean()),
    ...vGoAhead,
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraHarness:answer", args.server);
    const { run } = await ownedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    // A plain no says nothing to the run and starts nothing, so any device may give it.
    const row = await stateRow(ctx, args.runId);
    const pending = record(row?.pending);
    const refuses = plainNo(args.answer, asksLeave(pending)) && !args.withWords;
    if (!refuses) await mustBeLetIn(ctx, run.threadId ? await ctx.db.get(run.threadId) : null, args);
    if (!row || row.executionId !== args.executionId || pending.toolCallId !== args.toolCallId)
      throw new Error("HARNESS_INPUT_CHANGED: This question was already answered in another view.");
    if (row.answer) return { alreadyAnswered: true };
    if (pending.kind !== args.answer.kind)
      throw new Error("HARNESS_INPUT_CHANGED: This question changed. Refresh and answer again.");
    const now = Date.now();
    const resumeCards = async () => {
      const cards = await ctx.db.query("spectraResultCards")
        .withIndex("by_run", q => q.eq("runId", args.runId)).collect();
      for (const card of cards)
        await ctx.db.patch(card._id, { status: "queued", actions: [], updatedAt: now });
    };
    if (args.answer.kind === "question") {
      if (run.status !== "awaiting_resolution")
        throw new Error("HARNESS_INPUT_CHANGED: This question was already answered in another view.");
      const given = args.answer;
      const options = Array.isArray(pending.options) ? pending.options.map(record) : [];
      const chosen = given.choiceKey ? options.find((option) => option.key === given.choiceKey) : undefined;
      if (given.choiceKey && !chosen)
        throw new Error("HARNESS_INPUT_CHANGED: That option is no longer offered. Refresh and answer again.");
      const text = given.text?.trim().slice(0, 64_000);
      const asked = partsOf({ question: String(pending.question ?? ""), ...(pending as { options?: QuestionChoice[]; parts?: QuestionPart[] }) });
      const parts = given.parts?.length ? answersFor(asked, given.parts) : [];
      if (!chosen && !text && !parts.length) throw new Error("HARNESS_ANSWER_EMPTY: Choose an option or write an answer.");
      await ctx.db.patch(row._id, {
        answer: {
          kind: "question",
          ...(chosen ? { choiceKey: String(chosen.key), choiceLabel: String(chosen.label ?? "") } : {}),
          ...(text ? { text } : {}),
          ...(parts.length ? { parts } : {}),
        },
        updatedAt: now,
      });
      await ctx.db.patch(run._id, {
        status: "queued",
        outcome: "proposed",
        goAhead: refuses ? run.goAhead : stillGoes(run, args.goAhead),
        phase: "applying",
        workerId: undefined,
        leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
        heartbeatAt: now,
        updatedAt: now,
      });
      await resumeCards();
      return { alreadyAnswered: false, label: parts.length ? answersLine(asked, parts) : text || String(chosen?.label ?? "") };
    }
    const approvalOpen =
      run.status === "awaiting_confirmation" ||
      (run.status === "running" && run.approval?.status === "pending" && run.approval.executionId === args.executionId);
    if (!approvalOpen) throw new Error("HARNESS_INPUT_CHANGED: This approval was already handled in another view.");
    const operations = (
      await Promise.all(
        operationIdsFor(row, args.toolCallId).map(async (id) => {
          const normalized = ctx.db.normalizeId("spectraOperations", id);
          return normalized ? await ctx.db.get(normalized) : null;
        }),
      )
    ).filter((operation): operation is Doc<"spectraOperations"> => Boolean(operation));
    for (const operation of operations) {
      if (operation.runId !== run._id || operation.executionId !== args.executionId || operation.status !== "proposed")
        throw new Error("HARNESS_INPUT_CHANGED: This approval was already handled in another view.");
      const output = record(operation.output);
      if (!args.answer.allowed) {
        await ctx.db.patch(operation._id, { status: "cancelled" });
        continue;
      }
      if (operation.type === "app.command") {
        const scope = await applicationApprovalScope(ctx, operation, run);
        if (output.pendingApplicationScope !== scope)
          throw new Error("AI_APPLICATION_APPROVAL_SCOPE_CHANGED: The proposed targets changed. Ask Spectra to prepare a new approval.");
        await ctx.db.patch(operation._id, { output: { ...output, approvedApplicationScope: scope } });
      } else if (operation.type === "artifact.update" || operation.type === "artifact.create" || operation.type === "artifact.archive") {
        const { digest, scope, sourceDrift } = await currentArtifactApprovalScope(ctx, operation, run, "presentation", { tolerateSourceDrift: true });
        if (output.pendingArtifactScope !== digest)
          throw new Error("AI_ARTIFACT_APPROVAL_SCOPE_CHANGED: The proposed edit changed. Ask Spectra to prepare a new approval.");
        if (sourceDrift) {
          // F08: the work was re-saved under the approval (a Bridge sync, a
          // version snapshot). Keep what the person allowed; the run prepares
          // the edit again and applies it only if it still means the same.
          if (!scope.semanticBaseDigest || !scope.semanticResultDigest)
            throw new Error("AI_ARTIFACT_APPROVAL_SCOPE_CHANGED: The proposed edit changed. Ask Spectra to prepare a new approval.");
          const intent: AllowedArtifactIntent = { scope: digest, base: scope.semanticBaseDigest, result: scope.semanticResultDigest };
          await ctx.db.patch(operation._id, { output: { ...output, allowedArtifactIntent: intent } });
          continue;
        }
        await ctx.db.patch(operation._id, { output: { ...output, approvedArtifactScope: digest } });
      }
    }
    // A plain Allow is for this step alone.
    if (args.answer.allowed && args.answer.alwaysAllow && typeof pending.category === "string") await addThreadAllow(ctx, run, pending.category);
    await ctx.db.patch(row._id, {
      answer: { kind: "approval", allowed: args.answer.allowed, ...(args.answer.alwaysAllow ? { alwaysAllow: true } : {}) },
      updatedAt: now,
    });
    await ctx.db.patch(run._id, {
      status: "queued",
      outcome: "proposed",
      goAhead: refuses ? run.goAhead : stillGoes(run, args.goAhead),
      phase: "applying",
      approval: run.approval
        ? { ...run.approval, status: args.answer.allowed ? "accepted" : "rejected", claimedAt: now, decidedAt: now }
        : undefined,
      ...(args.uiObserver && args.answer.allowed
        ? { uiObserverInterests: mergeUiObserverInterest(run, args.executionId, args.uiObserver) }
        : {}),
      workerId: undefined,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      heartbeatAt: now,
      updatedAt: now,
    });
    await resumeCards();
    return { alreadyAnswered: false, label: args.answer.allowed ? "Allowed" : "Not allowed" };
  },
});

/**
 * Make sure the operations of one tool call are approved: by the user's
 * answer to this call, or else by what they chose, read here rather than
 * trusted from the worker. Something held for their own press goes only with
 * that press. Throws AI_PERMISSION_REQUIRED when the user must be asked.
 */
export const ensureApproved = mutation({
  args: {
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    toolCallId: v.string(),
  },
  handler: async (ctx, args) => {
    const { actor, run } = await ownedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status !== "running") throw new Error("AI_APPLICATION_OPERATION_NOT_ACTIVE");
    const row = await stateRow(ctx, args.runId);
    const ids = operationIdsFor(row, args.toolCallId);
    if (!ids.length) throw new Error("AI_PERMISSION_REQUIRED: Nothing was recorded for this step.");
    const now = Date.now();
    let grantedByPreference = false;
    for (const id of ids) {
      const operationId = ctx.db.normalizeId("spectraOperations", id);
      const operation = operationId ? await ctx.db.get(operationId) : null;
      if (!operation || operation.runId !== run._id || operation.executionId !== args.executionId || operation.status !== "proposed")
        throw new Error("AI_PERMISSION_REQUIRED: This step changed.");
      // Ordinary writes need no approval; only asking effects are checked.
      if (!operation.requiresConfirmation) continue;
      const output = record(operation.output);
      const artifactScope = operation.type === "app.command" ? null : await currentArtifactApprovalScope(ctx, operation, run);
      const scope = artifactScope ? artifactScope.digest : await applicationApprovalScope(ctx, operation, run);
      const accepted = run.approval?.status === "accepted" && run.approval.executionId === args.executionId;
      let approvedByUser = accepted && (output.approvedApplicationScope ?? output.approvedArtifactScope) === scope;
      const intent = record(output.allowedArtifactIntent);
      if (!approvedByUser && accepted && artifactScope && typeof intent.base === "string") {
        // Prepared again on the re-saved work: the Allow carries over only to the same edit.
        if (intent.base !== artifactScope.scope.semanticBaseDigest || intent.result !== artifactScope.scope.semanticResultDigest)
          throw new Error("AI_APPROVAL_WORK_CHANGED: The artifact changed while the person was deciding, so this edit was not made.");
        await ctx.db.patch(operation._id, { output: { ...output, allowedArtifactIntent: undefined, pendingArtifactScope: scope, approvedArtifactScope: scope } });
        approvedByUser = true;
      }
      const categories = operationCategories(operation);
      if (!categories.length && !approvedByUser) throw new Error("AI_PERMISSION_REQUIRED: Ask the user first.");
      // A routine desktop save is a Change (bridge_files): bound to the prepared
      // edit without asking unless the person set desktop files to Ask first.
      // Edits that remove pages or wipe content also carry a Remove category.
      for (const category of categories) {
        const decision = await storedPermissionDecision(ctx, actor._id, run, category);
        if (decision === "refuse") throw new Error("AI_PERMISSION_REQUIRED: The person turned this off in Settings.");
        if (!approvedByUser && (decision !== "allow" || categoryHeld(category))) throw new Error("AI_PERMISSION_REQUIRED: Ask the user first.");
      }
      if (approvedByUser) continue;
      if (operation.type === "app.command") {
        await ctx.db.patch(operation._id, { output: { ...output, pendingApplicationScope: scope, approvedApplicationScope: scope } });
      } else {
        await ctx.db.patch(operation._id, { output: { ...output, pendingArtifactScope: scope, approvedArtifactScope: scope } });
      }
      grantedByPreference = true;
    }
    if (!grantedByPreference) return null;
    await ctx.db.patch(run._id, {
      approval: {
        executionId: args.executionId,
        status: "accepted",
        reasons: ["Allowed by your Spectra permission settings"],
        requestedAt: now,
        claimedAt: now,
        decidedAt: now,
      },
      updatedAt: now,
    });
    return null;
  },
});

/**
 * Hand a long run to a fresh worker. A serverless route has a time limit; the
 * loop stops at a tool boundary after its checkpoint, and the next worker
 * resumes from that checkpoint in the same attempt.
 */
export const handoff = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    resultCardId: v.id("spectraResultCards"),
    payload: v.any(),
  },
  handler: async (ctx, args) => {
    await onlyServer("spectraHarness:handoff", args.server);
    const { actor, run } = await ownedRun(ctx, args.runId);
    requireCurrentExecution(run.executionId, args.executionId);
    if (run.status !== "running") return { handedOff: false };
    const card = await ctx.db.get(args.resultCardId);
    if (!card || card.runId !== args.runId) throw new Error("Result card not found");
    const now = Date.now();
    await ctx.db.patch(run._id, {
      status: "queued",
      workerId: undefined,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      heartbeatAt: now,
      ...(run.changeNow ? { changeNow: undefined } : {}),
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.executionScheduler.dispatchSpectraRun, {
      actorClerkId: actor.clerkId,
      runId: args.runId,
      resultCardId: args.resultCardId,
      executionId: args.executionId,
      payload: args.payload,
    });
    return { handedOff: true };
  },
});
