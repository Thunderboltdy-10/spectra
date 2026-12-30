/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import schema from "./schema";
import { api } from "./_generated/api";
import { answer } from "./spectraHarness";
import { observeDatabase } from "../scripts/perf-read-ledger";
import type { MutationCtx } from "./_generated/server";

const modules = import.meta.glob("./**/*.ts");
const execute = makeFunctionReference<"mutation">("spectraApplicationWrites:execute");
const EXECUTION = "harness-attempt-1";

async function fixture(patch: Record<string, unknown> = { appearance: { theme: "dark" } }) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Harness fixture", slug: "harness", verifiedDomains: [], status: "active",
      timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accounts = [];
    for (const name of ["harness-owner", "harness-other"]) {
      const accountId = await ctx.db.insert("accounts", {
        clerkId: name, email: name + "@example.test", emailVerified: true, name, status: "active", createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("schoolMemberships", {
        schoolId, accountId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now,
      });
      accounts.push(accountId);
    }
    const runId = await ctx.db.insert("spectraAiRuns", {
      ownerAccountId: accounts[0], schoolId, sourceSurface: "workspace", userPrompt: "Switch to dark mode",
      status: "running", phase: "planning", executionId: EXECUTION, createdAt: now, updatedAt: now,
    });
    const operationId = await ctx.db.insert("spectraOperations", {
      runId, executionId: EXECUTION, actorType: "ai", type: "app.command", status: "proposed",
      input: { command: "change_spectra_settings", args: { patch } }, affected: [], requiresConfirmation: true, createdAt: now,
    });
    return { runId, operationId, accountId: accounts[0] };
  });
  const actor = t.withIdentity({ subject: "harness-owner", email: "harness-owner@example.test", emailVerified: true });
  const other = t.withIdentity({ subject: "harness-other", email: "harness-other@example.test", emailVerified: true });
  await actor.mutation(api.spectraHarness.recordToolOperations, {
    runId: ids.runId, executionId: EXECUTION, toolCallId: "call-1", operationIds: [ids.operationId],
  });
  const runExecute = async () => {
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.runId, { status: "running" });
      await ctx.db.patch(ids.operationId, { status: "executing" });
    });
    return actor.mutation(execute, {
      runId: ids.runId, executionId: EXECUTION, operationId: ids.operationId,
      expectedCommand: "change_spectra_settings", expectedArgs: { patch },
    });
  };
  const pauseForApproval = async (category = "settings") => {
    await actor.mutation(api.spectraHarness.saveCheckpoint, {
      runId: ids.runId, executionId: EXECUTION, state: { turns: 1 },
      pending: { kind: "approval", toolCallId: "call-1", toolName: "change_settings", question: "Switch to dark mode?", category },
    });
    await actor.mutation(api.spectraRuns.updateStatus, {
      runId: ids.runId, executionId: EXECUTION, status: "awaiting_confirmation", approvalReasons: ["Switch to dark mode?"],
    });
  };
  const inThread = () => t.run(async (ctx) => {
    const run = (await ctx.db.get(ids.runId))!;
    const threadId = await ctx.db.insert("spectraThreads", { ownerAccountId: ids.accountId!, schoolId: run.schoolId, title: "Chat", origin: "chat", status: "active", messageCount: 0, createdAt: 1, updatedAt: 1 });
    await ctx.db.patch(ids.runId, { threadId });
    return threadId;
  });
  return { t, actor, other, ids, runExecute, pauseForApproval, inThread };
}

describe("AI harness durable state", () => {
  it.each([true, false, "question"] as const)("clears answered %s controls before another worker starts, without reading unrelated cards", async (choice) => {
    const measurements = [];
    for (const unrelated of [1, 100]) {
      const f = await fixture();
      if (choice === "question") {
        await f.actor.mutation(api.spectraHarness.saveCheckpoint, { runId: f.ids.runId, executionId: EXECUTION, state: { turns: 1 },
          pending: { kind: "question", toolCallId: "call-1", question: "Which subject?" } });
        await f.actor.mutation(api.spectraRuns.updateStatus, { runId: f.ids.runId, executionId: EXECUTION, status: "awaiting_resolution" });
      } else await f.pauseForApproval();
      const cardId = await f.t.run(async ctx => {
        const run = (await ctx.db.get(f.ids.runId))!;
        const card = { ownerAccountId: f.ids.accountId, schoolId: run.schoolId, surface: "workspace" as const,
          status: choice === "question" ? "awaiting_resolution" as const : "awaiting_confirmation" as const,
          title: "Needs your input", variant: "status" as const, actions: choice === "question" ? [{ key: "continue", label: "Answer" }] : [{ key: "confirm", label: "Allow" }, { key: "cancel", label: "Don't allow" }],
          createdAt: 1, updatedAt: 1 };
        for (let i = 0; i < unrelated; i++) {
          const { _id: _runId, _creationTime: _created, ...other } = run;
          const otherRun = await ctx.db.insert("spectraAiRuns", other);
          await ctx.db.insert("spectraResultCards", { ...card, runId: otherRun });
        }
        return ctx.db.insert("spectraResultCards", { ...card, runId: f.ids.runId });
      });
      await f.actor.mutation(api.spectraRuns.patchResultCard, { resultCardId: cardId, executionId: EXECUTION, title: "Needs your OK" });
      const args = { runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1",
        answer: choice === "question" ? { kind: "question" as const, text: "Physics" } : { kind: "approval" as const, allowed: choice } };
      const handler = Reflect.get(answer, "_handler") as (ctx: MutationCtx, input: typeof args) => Promise<unknown>;
      const measure = () => f.actor.run(async ctx => { const observed = observeDatabase(ctx.db);
        const result = await handler({ ...ctx, db: observed.db }, args);return { result, ...observed.snapshot() }; });
      const measured = await measure();measurements.push(measured);
      const state = await f.t.run(async ctx => ({ card: await ctx.db.get(cardId),
        summary: await ctx.db.query("spectraResultCardSummaries").withIndex("by_card", q => q.eq("cardId", cardId)).unique(),
        others: (await ctx.db.query("spectraResultCards").collect()).filter(c => c._id !== cardId) }));
      expect.soft(state.card).toMatchObject({ status: "queued", actions: [] });
      expect.soft(state.summary).toMatchObject({ status: "queued", actions: [], runSummary: { status: "queued" } });
      expect(state.others).toHaveLength(unrelated);
      expect(state.others.every(c => c.status.startsWith("awaiting_") && c.actions.length === (choice === "question" ? 1 : 2))).toBe(true);
      const replay = await measure();expect(replay.result).toEqual({ alreadyAnswered: true });expect(replay.writes).toBe(0);
    }
    expect(measurements[0].calls).toBe(measurements[1].calls);
    expect(measurements[0].writes).toBe(measurements[1].writes);
    const cardReads = measurements.map(m => m.reads.filter(r => r.table === "spectraResultCards" && r.operation === "collect"));
    expect.soft(cardReads).toEqual([[expect.objectContaining({ index: "by_run", documentsReturned: 1, postIndexFilter: false })], [expect.objectContaining({ index: "by_run", documentsReturned: 1, postIndexFilter: false })]]);
  });

  it("hands messages sent during a run to the next checkpoint once", async () => {
    const f = await fixture();
    await f.actor.mutation(api.spectraHarness.saveCheckpoint, { runId: f.ids.runId, executionId: EXECUTION, state: { turns: 1 } });
    await f.actor.mutation(api.spectraHarness.queueSteer, { runId: f.ids.runId, executionId: EXECUTION, text: "Make it shorter" });
    const first = await f.actor.mutation(api.spectraHarness.saveCheckpoint, { runId: f.ids.runId, executionId: EXECUTION, state: { turns: 2 } });
    expect(first.steers).toEqual([{ text: "Make it shorter" }]);
    const second = await f.actor.mutation(api.spectraHarness.saveCheckpoint, { runId: f.ids.runId, executionId: EXECUTION, state: { turns: 3 } });
    expect(second.steers).toEqual([]);
    await expect(
      f.other.mutation(api.spectraHarness.queueSteer, { runId: f.ids.runId, executionId: EXECUTION, text: "hi" }),
    ).rejects.toThrow("AI run not found");
  });

  it("joins files sent mid-run to their message, and reads them only on request", async () => {
    const f = await fixture();
    await f.actor.mutation(api.spectraHarness.saveCheckpoint, { runId: f.ids.runId, executionId: EXECUTION, state: { turns: 1 } });
    const [own, steer, foreign] = await f.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["notes"]));
      const base = { runId: f.ids.runId, executionId: EXECUTION, ownerAccountId: f.ids.accountId, storageId, status: "active" as const,
        mimeType: "text/plain", size: 5, handling: "text" as const, createdAt: Date.now() };
      return [
        await ctx.db.insert("spectraRunAttachments", { ...base, name: "brief.txt" }),
        await ctx.db.insert("spectraRunAttachments", { ...base, name: "later.txt", provenance: { steer: true } }),
        await ctx.db.insert("spectraRunAttachments", { ...base, executionId: "older-attempt", name: "old.txt" }),
      ];
    });
    await expect(
      f.actor.mutation(api.spectraHarness.queueSteer, { runId: f.ids.runId, executionId: EXECUTION, text: "", attachmentIds: [foreign] }),
    ).rejects.toThrow("HARNESS_STEER_ATTACHMENT_INVALID");
    await expect(
      f.actor.mutation(api.spectraHarness.queueSteer, { runId: f.ids.runId, executionId: EXECUTION, text: "  " }),
    ).rejects.toThrow("HARNESS_STEER_EMPTY");
    await f.actor.mutation(api.spectraHarness.queueSteer, { runId: f.ids.runId, executionId: EXECUTION, text: "", attachmentIds: [steer, steer] });
    const checkpoint = await f.actor.mutation(api.spectraHarness.saveCheckpoint, { runId: f.ids.runId, executionId: EXECUTION, state: { turns: 2 } });
    expect(checkpoint.steers).toEqual([{ text: "", attachmentIds: [steer] }]);
    const request = await f.actor.query(api.spectraRuns.listRunAttachments, { runId: f.ids.runId, executionId: EXECUTION });
    expect(request.map((row) => row.runAttachmentId)).toEqual([own]);
    const joined = await f.actor.query(api.spectraRuns.listRunAttachments, { runId: f.ids.runId, executionId: EXECUTION, runAttachmentIds: [steer] });
    expect(joined.map((row) => row.name)).toEqual(["later.txt"]);
  });

  it("finds the run a new message joins, with the open question when it waits", async () => {
    const f = await fixture();
    const working = await f.actor.query(api.spectraHarness.joinableRun, { runId: f.ids.runId });
    expect(working).toMatchObject({ runId: f.ids.runId, executionId: EXECUTION, status: "running", pending: null });
    expect(await f.other.query(api.spectraHarness.joinableRun, { runId: f.ids.runId })).toBeNull();
    await f.pauseForApproval();
    const waiting = await f.actor.query(api.spectraHarness.joinableRun, { runId: f.ids.runId });
    expect(waiting?.pending).toEqual({ toolCallId: "call-1", kind: "approval" });
    await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1", answer: { kind: "approval", allowed: false },
    });
    await f.t.run((ctx) => ctx.db.patch(f.ids.runId, { status: "completed" }));
    expect(await f.actor.query(api.spectraHarness.joinableRun, { runId: f.ids.runId })).toBeNull();
  });

  it("finds a thread's active run without a run id", async () => {
    const f = await fixture();
    const threadId = await f.t.run(async (ctx) => {
      const run = await ctx.db.get(f.ids.runId);
      const id = await ctx.db.insert("spectraThreads", {
        ownerAccountId: f.ids.accountId, schoolId: run!.schoolId, title: "Thread", origin: "chat", status: "active",
        createdAt: Date.now(), updatedAt: Date.now(),
      });
      await ctx.db.patch(f.ids.runId, { threadId: id });
      return id;
    });
    const joined = await f.actor.query(api.spectraHarness.joinableRun, { threadId });
    expect(joined).toMatchObject({ runId: f.ids.runId, threadId });
  });

  it("applies an approved settings change, and stores nothing of a wider yes", async () => {
    const f = await fixture();
    await f.pauseForApproval();
    await expect(
      f.other.mutation(api.spectraHarness.answer, {
        runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1", answer: { kind: "approval", allowed: true },
      }),
    ).rejects.toThrow("AI run not found");
    await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1",
      answer: { kind: "approval", allowed: true, alwaysAllow: true },
    });
    await f.t.run((ctx) => ctx.db.patch(f.ids.runId, { status: "running" }));
    await f.actor.mutation(api.spectraHarness.ensureApproved, { runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1" });
    await f.t.run((ctx) => ctx.db.patch(f.ids.runId, { status: "queued" }));
    const run = await f.t.run((ctx) => ctx.db.get(f.ids.runId));
    expect(run?.status).toBe("queued");
    expect(run?.approval?.status).toBe("accepted");
    const loaded = await f.actor.query(api.spectraHarness.load, { runId: f.ids.runId });
    expect(loaded?.answer).toEqual({ kind: "approval", allowed: true, alwaysAllow: true });
    await f.runExecute();
    const prefs = await f.t.run((ctx) => ctx.db.query("accountPreferences").collect());
    const values = prefs[0]?.values as { ai?: Record<string, unknown>; appearance?: { theme?: string } };
    expect(values.ai).toBeUndefined();
    expect(values.appearance?.theme).toBe("dark");
  });

  it("allows a settings change without asking: it is a Change", async () => {
    const f = await fixture();
    await f.actor.mutation(api.spectraHarness.ensureApproved, { runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1" });
    expect((await f.t.run((ctx) => ctx.db.get(f.ids.runId)))?.approval?.reasons).toEqual(["Allowed by your Spectra permission settings"]);
    await f.runExecute();
  });

  it("ignores the older full-control and Never choices", async () => {
    const f = await fixture();
    await f.t.run((ctx) => ctx.db.insert("accountPreferences", {
      accountId: f.ids.accountId, scope: "account", scopeKey: "account", schemaVersion: 1,
      values: { ai: { permissionFullControl: true, permissionDeny: ["settings"] } }, updatedAt: Date.now(),
    }));
    await f.actor.mutation(api.spectraHarness.ensureApproved, { runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1" });
  });

  it("allows a kind of change for the rest of its thread, and never in the person's settings", async () => {
    const f = await fixture();
    const threadId = await f.inThread();
    await f.actor.mutation(api.accountPreferences.writeLayer, {
      scope: "account", scopeKey: "account", values: { ai: { permissionAskFirst: ["library", "calendar"] } },
    });
    await f.pauseForApproval("library_changes");
    await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1",
      answer: { kind: "approval", allowed: true, alwaysAllow: true },
    });
    const { prefs, thread } = await f.t.run(async (ctx) => ({ prefs: await ctx.db.query("accountPreferences").collect(), thread: await ctx.db.get(threadId) }));
    expect((prefs[0]?.values as { ai?: { permissionAskFirst?: string[] } }).ai?.permissionAskFirst).toEqual(["library", "calendar"]);
    expect(thread?.allowedPermissionCategories).toEqual(["library_changes"]);
  });

  it.each(["sharing", "publishing", "external_send", "permanent_delete"])("allows %s only this once, also when told for the thread", async (category) => {
    const f = await fixture();
    const threadId = await f.inThread();
    await f.pauseForApproval(category);
    await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1",
      answer: { kind: "approval", allowed: true, alwaysAllow: true },
    });
    expect((await f.t.run((ctx) => ctx.db.get(threadId)))?.allowedPermissionCategories ?? []).toEqual([]);
  });

  describe("whatever a worker says, the stored choice holds", () => {
    const SEND = { command: "send_email", args: { to: ["ana@example.test"], subject: "Hi", body: "Hello" } };
    const INVITE = { command: "change_sharing", args: { action: "invite", resourceType: "artifact", resourceId: "x", subjectId: "y", level: "read" } };
    const LINK = { command: "change_sharing", args: { action: "create_public_link", resourceType: "artifact", resourceId: "x" } };
    const SETTINGS = { command: "change_spectra_settings", args: { patch: { appearance: { theme: "dark" } } } };
    const goes = async (ai: Record<string, unknown> | null, input: Record<string, unknown>, more: { asksFirst?: boolean; helps?: boolean } = {}) => {
      const f = await fixture();
      const threadId = await f.inThread();
      if (ai) await f.actor.mutation(api.accountPreferences.writeLayer, { scope: "account", scopeKey: "account", values: { ai } });
      await f.t.run(async (ctx) => {
        await ctx.db.patch(f.ids.operationId, { input });
        if (more.asksFirst) await ctx.db.patch(threadId, { agentMode: "ask" });
        if (more.helps) {
          // Asked by a run of a chat that keeps to Careful; the helper's own thread says nothing.
          const { _id, _creationTime, ...run } = (await ctx.db.get(f.ids.runId))!;
          const { _id: _threadId, _creationTime: _made, ...thread } = (await ctx.db.get(threadId))!;
          const chat = await ctx.db.insert("spectraThreads", { ...thread, agentMode: "ask" });
          const askedByRunId = await ctx.db.insert("spectraAiRuns", { ...run, threadId: chat });
          await ctx.db.patch(threadId, { helper: { name: "Mia", task: "Look", edits: [], askedByRunId, askedAt: 1 } as never });
        }
      });
      return f.actor.mutation(api.spectraHarness.ensureApproved, { runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1" }).then(() => "goes", (error: Error) => (error.message.includes("AI_PERMISSION_REQUIRED") ? "stops" : Promise.reject(error)));
    };
    const full = { permissionProfile: "full" };

    it("holds an email and an invitation, with Full access too", async () => {
      for (const input of [SEND, INVITE]) for (const ai of [null, full, { ...full, permissionRows: [{ row: "publish", answer: "allow" }] }]) expect(await goes(ai, input)).toBe("stops");
    });

    it("lets a public link go only with Full access or that row allowed", async () => {
      expect(await goes(null, LINK)).toBe("stops");
      expect(await goes({ permissionProfile: "careful" }, LINK)).toBe("stops");
      expect(await goes(full, LINK)).toBe("goes");
      expect(await goes({ permissionRows: [{ row: "publish", answer: "allow" }] }, LINK)).toBe("goes");
    });

    it("keeps a thread, and whoever helps it, to Careful", async () => {
      expect(await goes(full, SETTINGS)).toBe("goes");
      expect(await goes(full, SETTINGS, { asksFirst: true })).toBe("stops");
      expect(await goes(full, SETTINGS, { helps: true })).toBe("stops");
    });

    it("refuses what was turned off", async () => {
      expect(await goes({ ...full, permissionRows: [{ row: "settings", answer: "off" }] }, SETTINGS)).toBe("stops");
    });
  });

  it.each([{ ai: { permissionProfile: "full" } }, { ai: { permissionRows: [{ row: "delete", answer: "allow" }] } }, { ai: { suggestEdits: false } }])("writes no permission for an AI with Full access: %o", async (patch) => {
    const f = await fixture(patch);
    await f.actor.mutation(api.accountPreferences.writeLayer, { scope: "account", scopeKey: "account", values: { ai: { permissionProfile: "full" } } });
    await f.actor.mutation(api.spectraHarness.ensureApproved, { runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1" });
    await expect(f.runExecute()).rejects.toThrow("AI_PERMISSION_SELF_GRANT");
  });

  it("never lets the AI change its own permissions, even when approved", async () => {
    const f = await fixture({ ai: { permissionAskFirst: [] } });
    await f.pauseForApproval();
    await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1", answer: { kind: "approval", allowed: true },
    });
    await expect(f.runExecute()).rejects.toThrow("AI_PERMISSION_SELF_GRANT");
  });

  it("cancels the operation when the user says no", async () => {
    const f = await fixture();
    await f.pauseForApproval();
    await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1", answer: { kind: "approval", allowed: false },
    });
    const operation = await f.t.run((ctx) => ctx.db.get(f.ids.operationId));
    expect(operation?.status).toBe("cancelled");
    const again = await f.actor.mutation(api.spectraHarness.answer, {
      runId: f.ids.runId, executionId: EXECUTION, toolCallId: "call-1", answer: { kind: "approval", allowed: true },
    });
    expect(again).toEqual({ alreadyAnswered: true });
  });
});
