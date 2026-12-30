import { v } from "convex/values";
import { mutation, query } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { assertPlatformRunning } from "./platformControls";
import { assertRunAdmission } from "./spectraRuns";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { noteHere } from "./awayShared";
import { artifactWriteReceipt } from "./spectraArtifactWriteScope";
import { SPECTRA_RUN_LEASE_DURATION_MS } from "../src/features/spectra/ai/run-lease";

/*
 * Outside assistants (ChatGPT, Claude) acting for a person over MCP
 * (docs/MCP.md). A grant is the person's own row, made on the page where they
 * said yes. The app checks it on every call, as that person, so ending it
 * stops tokens and open views at the next check.
 *
 * An assistant's edit runs through the same admission as Spectra's own AI: it
 * gets a run of its own, with no conversation behind it, and a receipt that
 * answers a repeat of the same request without writing twice.
 */

/** A connection ends when the person ends it, or after this long without being used. */
const GRANT_MS = 90 * 24 * 60 * 60_000;
/** Room for a whole question with its choices, which is shown again from here. */
const MOST_RECEIPT = 100_000;
const RECEIPT_MS = 7 * 24 * 60 * 60_000;
/** A refresh whose answer was lost may be tried again with the token before it. */
const REFRESH_GRACE_MS = 60_000;

async function liveGrant(ctx: QueryCtx | MutationCtx, grantId: Id<"assistantGrants">, scope?: string) {
  const actor = await requireSpectraActor(ctx);
  const grant = await ctx.db.get(grantId);
  if (
    !grant ||
    grant.ownerAccountId !== actor.accountId ||
    grant.schoolId !== actor.schoolId ||
    grant.revokedAt ||
    grant.expiresAt <= Date.now()
  )
    throw new Error("ASSISTANT_GRANT_ENDED: This assistant no longer has access to Spectra.");
  if (scope && !grant.scopes.includes(scope))
    throw new Error("ASSISTANT_SCOPE_MISSING: This assistant can't make changes in Spectra.");
  return { actor, grant };
}

export const create = mutation({
  args: { clientName: v.string(), assistantName: v.string(), scopes: v.array(v.string()), codeId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const now = Date.now();
    const old = await ctx.db
      .query("assistantGrants")
      .withIndex("by_owner_created", (q) => q.eq("ownerAccountId", actor.accountId))
      .take(50);
    // Connecting again isn't a first time.
    const known = old.filter((grant) => grant.assistantName === args.assistantName.slice(0, 40));
    const setUpAt = known.find((grant) => grant.setUpAt)?.setUpAt;
    const setUpAsks = Math.max(0, ...known.map((grant) => grant.setUpAsks ?? 0));
    for (const grant of old) if (grant.revokedAt || grant.expiresAt <= now) await ctx.db.delete(grant._id);
    return await ctx.db.insert("assistantGrants", {
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      clientName: args.clientName.slice(0, 120),
      assistantName: args.assistantName.slice(0, 40),
      scopes: args.scopes.slice(0, 8),
      codeId: args.codeId,
      refreshGeneration: 0,
      ...(setUpAt ? { setUpAt } : {}),
      ...(setUpAsks ? { setUpAsks } : {}),
      expiresAt: now + GRANT_MS,
      createdAt: now,
    });
  },
});

/** Exchanges the sign-in code. A code used twice ends the grant, as OAuth asks. */
export const redeemCode = mutation({
  args: { grantId: v.id("assistantGrants"), codeId: v.string() },
  handler: async (ctx, args) => {
    const { grant } = await liveGrant(ctx, args.grantId);
    if (grant.codeId !== args.codeId) return { ok: false as const };
    if (grant.codeUsedAt) {
      await ctx.db.patch(grant._id, { revokedAt: Date.now() });
      return { ok: false as const };
    }
    await ctx.db.patch(grant._id, { codeUsedAt: Date.now() });
    return { ok: true as const, generation: grant.refreshGeneration, scopes: grant.scopes };
  },
});

export const refresh = mutation({
  args: { grantId: v.id("assistantGrants"), generation: v.number() },
  handler: async (ctx, args) => {
    const { grant } = await liveGrant(ctx, args.grantId);
    const now = Date.now();
    if (args.generation === grant.refreshGeneration) {
      await ctx.db.patch(grant._id, { refreshGeneration: grant.refreshGeneration + 1, refreshedAt: now, expiresAt: now + GRANT_MS });
      // Using Spectra from ChatGPT or Claude is being here too.
      const account = await ctx.db.get(grant.ownerAccountId);
      if (account) await noteHere(ctx, account, now);
      return { ok: true as const, generation: grant.refreshGeneration + 1, scopes: grant.scopes };
    }
    if (args.generation === grant.refreshGeneration - 1 && now - (grant.refreshedAt ?? 0) < REFRESH_GRACE_MS)
      return { ok: true as const, generation: grant.refreshGeneration, scopes: grant.scopes };
    // An old refresh token came back: someone else may hold it.
    await ctx.db.patch(grant._id, { revokedAt: now });
    return { ok: false as const };
  },
});

/** Offered on this many visits and not taken up, it is left to the person to ask. */
const SETUP_ASKS = 2;
const VISIT_MS = 30 * 60_000;

/**
 * Whether setting up from what the assistant knows is still to be offered: "due"
 * while it may offer, "open" once only the person can ask for it.
 */
function setUpDue({ setUpAt, setUpAsks = 0, setUpAskedAt = 0, scopes }: Doc<"assistantGrants">): "due" | "open" | "over" {
  if (setUpAt || !scopes.includes("work.write")) return "over";
  return setUpAsks < SETUP_ASKS || Date.now() - setUpAskedAt < VISIT_MS ? "due" : "open";
}

/** The assistant was told it may offer. One visit counts once, however many tools it calls. */
export const remindedToSetUp = mutation({
  args: { grantId: v.id("assistantGrants") },
  handler: async (ctx, { grantId }) => {
    const { grant } = await liveGrant(ctx, grantId);
    const now = Date.now();
    if (grant.setUpAt || now - (grant.setUpAskedAt ?? 0) < VISIT_MS) return null;
    await ctx.db.patch(grantId, { setUpAsks: (grant.setUpAsks ?? 0) + 1, setUpAskedAt: now });
    return null;
  },
});

/** The person put it away on Home. Asking the assistant for it still works. */
export const skipSetUp = mutation({
  args: { grantId: v.id("assistantGrants") },
  handler: async (ctx, { grantId }) => {
    const { grant } = await liveGrant(ctx, grantId);
    if (!grant.setUpAt) await ctx.db.patch(grantId, { setUpAt: Date.now() });
    return null;
  },
});

export const current = query({
  args: { grantId: v.id("assistantGrants") },
  handler: async (ctx, { grantId }) => {
    const { actor, grant } = await liveGrant(ctx, grantId);
    const schedule = await ctx.db
      .query("briefSchedules")
      .withIndex("by_account", (q) => q.eq("accountId", actor.accountId))
      .unique();
    // Without a wake time there is no zone of their own, and the school's is nearly always it.
    const timeZone = schedule?.timeZone ?? (await ctx.db.get(actor.schoolId))?.timezone;
    return {
      ...(timeZone ? { timeZone } : {}),
      grantId: grant._id,
      accountId: actor.accountId,
      displayName: actor.name,
      setUp: setUpDue(grant),
      assistantName: grant.assistantName,
      scopes: grant.scopes,
    };
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const grants = await ctx.db
      .query("assistantGrants")
      .withIndex("by_owner_created", (q) => q.eq("ownerAccountId", actor.accountId))
      .order("desc")
      .take(50);
    return grants
      .filter((grant) => !grant.revokedAt && grant.codeUsedAt && grant.expiresAt > Date.now())
      .map((grant) => ({
        grantId: grant._id,
        assistantName: grant.assistantName,
        clientName: grant.clientName,
        canEdit: grant.scopes.includes("work.write"),
        createdAt: grant.createdAt,
        expiresAt: grant.expiresAt,
      }));
  },
});

export const revoke = mutation({
  args: { grantId: v.id("assistantGrants") },
  handler: async (ctx, { grantId }) => {
    const actor = await requireSpectraActor(ctx);
    const grant = await ctx.db.get(grantId);
    if (!grant || grant.ownerAccountId !== actor.accountId) return false;
    if (!grant.revokedAt) await ctx.db.patch(grantId, { revokedAt: Date.now() });
    return true;
  },
});

/** Spends the ticket that opens a view; false when it was already spent. */
export const spendTicket = mutation({
  args: { grantId: v.id("assistantGrants"), ticketId: v.string(), expiresAt: v.number() },
  handler: async (ctx, args) => {
    const { grant } = await liveGrant(ctx, args.grantId);
    const now = Date.now();
    if (args.expiresAt <= now) return false;
    const used = (grant.usedTickets ?? []).filter((ticket) => ticket.expiresAt > now);
    if (used.some((ticket) => ticket.id === args.ticketId)) return false;
    if (used.length >= 100) throw new Error("ASSISTANT_VIEW_LIMIT: Too many Spectra views opened at once. Wait a minute.");
    await ctx.db.patch(grant._id, { usedTickets: [...used, { id: args.ticketId, expiresAt: args.expiresAt }] });
    return true;
  },
});

export const beginEdit = mutation({
  args: {
    grantId: v.id("assistantGrants"),
    /** The one artifact it edits. Without it the step checks what it touches itself. */
    artifactId: v.optional(v.id("spectraArtifacts")),
    key: v.string(),
    digest: v.string(),
    instruction: v.string(),
    /** It only asks the person something, so an assistant that may not change anything can too. */
    asks: v.optional(v.boolean()),
    /** How long the same request again counts as a repeat. Always, when left out. */
    repeatMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { actor, grant } = await liveGrant(ctx, args.grantId, args.asks ? undefined : "work.write");
    if (args.artifactId) await requireArtifactAuthority(ctx, args.artifactId, "modify");
    const now = Date.now();
    const before = await ctx.db
      .query("assistantEdits")
      .withIndex("by_owner_key", (q) => q.eq("ownerAccountId", actor.accountId).eq("key", args.key))
      .unique();
    if (before) {
      if (before.digest !== args.digest)
        throw new Error("ASSISTANT_KEY_REUSED: That request key was already used for a different edit.");
      const repeat = args.repeatMs === undefined || (now - (before.settledAt ?? before.createdAt) < args.repeatMs && !(await changedSince(ctx, before)));
      if (before.state === "saved" && repeat) return { state: "saved" as const, receipt: before.receipt };
      const run = before.state === "running" || before.state === "waiting" ? await ctx.db.get(before.runId) : null;
      if (run && before.state === "waiting" && ["awaiting_confirmation", "awaiting_resolution", "queued", "running"].includes(run.status))
        return { state: "waiting" as const, runId: run._id, executionId: run.executionId ?? "", receipt: before.receipt };
      if (before.state === "running") {
        const live = run?.status === "running" && (run.leaseExpiresAt ?? 0) > now;
        if (live) return { state: "running" as const };
        // Its server stopped before it could answer. What the save itself left behind says what happened.
        const landed = run ? await editLanded(ctx, run) : false;
        if (landed === null) return { state: "uncertain" as const };
        if (run) await endRun(ctx, run, landed, now);
        if (landed) {
          const artifact = before.artifactId ? await ctx.db.get(before.artifactId) : null;
          const receipt = JSON.stringify(
            before.artifactId
              ? { change: "Changed a passage", title: artifact?.title ?? "", regions: [], at: before.createdAt }
              : { text: "This was done the first time it was asked. Read what it changed before you say more about it.", at: before.createdAt },
          );
          await ctx.db.patch(before._id, { state: "saved", receipt, settledAt: now });
          return { state: "saved" as const, receipt };
        }
      }
      // Nothing was saved, so asking again is a fresh try.
      await ctx.db.delete(before._id);
    }
    await assertPlatformRunning(ctx, "ai");
    await assertRunAdmission(ctx, actor.accountId, now);
    const old = await ctx.db
      .query("assistantEdits")
      .withIndex("by_owner_created", (q) => q.eq("ownerAccountId", actor.accountId).lt("createdAt", now - RECEIPT_MS))
      .take(20);
    for (const row of old) await ctx.db.delete(row._id);
    const executionId = crypto.randomUUID();
    const runId = await ctx.db.insert("spectraAiRuns", {
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      sourceSurface: args.artifactId ? "artifact" : "chat",
      ...(args.artifactId ? { artifactId: args.artifactId } : {}),
      status: "running",
      phase: "updating",
      userPrompt: args.instruction.slice(0, 2_000),
      decision: "operate",
      providerUsed: grant.assistantName,
      submissionKey: `assistant:${executionId}`,
      executionId,
      heartbeatAt: now,
      leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
      createdAt: now,
      updatedAt: now,
    } satisfies Omit<Doc<"spectraAiRuns">, "_id" | "_creationTime">);
    const editId = await ctx.db.insert("assistantEdits", {
      ownerAccountId: actor.accountId,
      grantId: grant._id,
      key: args.key,
      digest: args.digest,
      ...(args.artifactId ? { artifactId: args.artifactId } : {}),
      runId,
      state: "running",
      createdAt: now,
    });
    return { state: "new" as const, editId, runId, executionId };
  },
});

/** Something else was changed after it, an undo perhaps, so the same words again mean it is wanted again. */
async function changedSince(ctx: MutationCtx, edit: Doc<"assistantEdits">) {
  const later = await ctx.db
    .query("assistantEdits")
    .withIndex("by_owner_created", (q) => q.eq("ownerAccountId", edit.ownerAccountId).gt("createdAt", edit.settledAt ?? edit.createdAt))
    .take(20);
  return later.some((other) => other.state === "saved" && other.grantId === edit.grantId);
}

/** Whether a run's edit reached the document. Null when only the person's computer knows. */
async function editLanded(ctx: MutationCtx, run: Doc<"spectraAiRuns">): Promise<boolean | null> {
  const operations = await ctx.db.query("spectraOperations").withIndex("by_run", (q) => q.eq("runId", run._id)).take(20);
  if (operations.some((operation) => operation.status === "executed" || artifactWriteReceipt(operation.output))) return true;
  const artifact = run.artifactId ? await ctx.db.get(run.artifactId) : null;
  return artifact?.storageHome === "device" && operations.length ? null : false;
}

/** After this nothing more can be saved by the run: a save is only let in while it is running. */
async function endRun(ctx: MutationCtx, run: Doc<"spectraAiRuns">, saved: boolean, now: number, answered = false) {
  if (run.status !== "running") return;
  await ctx.db.patch(run._id, {
    status: saved ? "completed" : "failed",
    phase: saved ? "completed" : "failed",
    outcome: saved ? (answered ? "answer_only" : "canonical_saved") : "failed",
    leaseExpiresAt: undefined,
    completedAt: now,
    updatedAt: now,
  });
}

/** Records how an edit ended, and answers whether it is in the document, whatever the caller believed. */
export const settleEdit = mutation({
  args: {
    editId: v.id("assistantEdits"),
    executionId: v.string(),
    saved: v.boolean(),
    receipt: v.string(),
    /** It stopped to ask the person; their answer takes it up again. */
    waiting: v.optional(v.boolean()),
    /** It ended with something said and nothing changed. */
    answered: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const edit = await ctx.db.get(args.editId);
    if (!edit || edit.ownerAccountId !== actor.accountId) throw new Error("ASSISTANT_EDIT_NOT_FOUND");
    if (edit.state !== "running" && edit.state !== "waiting") return { landed: edit.state === "saved" };
    const run = await ctx.db.get(edit.runId);
    if (!run || run.executionId !== args.executionId) throw new Error("This run attempt is no longer active.");
    const now = Date.now();
    if (args.waiting) {
      await ctx.db.patch(edit._id, { state: "waiting", receipt: args.receipt.slice(0, MOST_RECEIPT) });
      return { landed: false };
    }
    if (!args.saved) {
      const landed = await editLanded(ctx, run);
      // It is in after all: the caller still has to say what it wrote.
      if (landed !== false) return { landed };
    }
    await ctx.db.patch(edit._id, { state: args.saved ? "saved" : "failed", receipt: args.receipt.slice(0, MOST_RECEIPT), settledAt: now });
    await endRun(ctx, run, args.saved, now, args.answered);
    return { landed: args.saved };
  },
});

/** What an assistant's waiting run was asked to do, for the person's answer to take up. Null for any other run. */
export const requestOf = query({
  args: { runId: v.id("spectraAiRuns") },
  handler: async (ctx, { runId }) => {
    const actor = await requireSpectraActor(ctx);
    const edit = await ctx.db
      .query("assistantEdits")
      .withIndex("by_run", (q) => q.eq("runId", runId))
      .first();
    if (!edit || edit.ownerAccountId !== actor.accountId) return null;
    const grant = await ctx.db.get(edit.grantId);
    return { editId: edit._id, grantId: edit.grantId, state: edit.state, receipt: edit.receipt, assistantName: grant?.assistantName ?? "Assistant" };
  },
});
