/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/*
 * The application commands that closed the AI reach gaps: each runs through
 * spectraApplicationWrites:execute into the same mutation the user's own
 * control calls, and replays its receipt instead of writing twice.
 */

const modules = import.meta.glob("./**/*.ts");
const execute = makeFunctionReference<"mutation">("spectraApplicationWrites:execute");

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "AI reach", slug: "ai-reach", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "ai-reach", email: "reach@example.test", emailVerified: true, name: "Reach student", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { schoolId, accountId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const runId = await ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", userPrompt: "Tidy up", status: "running", phase: "applying", executionId: "attempt", createdAt: now, updatedAt: now });
    return { schoolId, accountId, runId };
  });
  const actor = t.withIdentity({ subject: "ai-reach", email: "reach@example.test", emailVerified: true });
  const operation = async (command: string, args: Record<string, unknown>) => {
    const operationId = await t.run((ctx) => ctx.db.insert("spectraOperations", { runId: ids.runId, executionId: "attempt", actorType: "ai", type: "app.command", status: "executing", requiresConfirmation: false, input: { command, args }, affected: [], createdAt: Date.now() }));
    return { runId: ids.runId, executionId: "attempt", operationId, expectedCommand: command, expectedArgs: args };
  };
  return { t, ids, actor, operation };
}

describe("AI reach through application commands", () => {
  it("restores trashed items and pins one, as the library's own controls do", async () => {
    const f = await fixture();
    const folder = await f.actor.mutation(api.orgTree.createFolder, { name: "Sources" }) as { nodeId: Id<"orgNodes"> };
    await f.actor.mutation(api.orgTree.trash, { nodeIds: [folder.nodeId] });
    expect((await f.t.run((ctx) => ctx.db.get(folder.nodeId)))?.deletedAt).toBeDefined();

    const restore = await f.operation("restore_library_items", { targetIds: [folder.nodeId] });
    const restored = await f.actor.mutation(execute, restore);
    expect(await f.actor.mutation(execute, restore)).toEqual(restored);
    expect((await f.t.run((ctx) => ctx.db.get(folder.nodeId)))?.deletedAt).toBeUndefined();

    await f.actor.mutation(execute, await f.operation("pin_library_item", { targetId: folder.nodeId, pinned: true }));
    expect((await f.t.run((ctx) => ctx.db.get(folder.nodeId)))?.pinned).toBe(true);
  });

  it("creates a space", async () => {
    const f = await fixture();
    const workspaceId = await f.actor.mutation(execute, await f.operation("organize_library", { action: "create_workspace", name: "Physics" })) as Id<"spectraWorkspaces">;
    expect((await f.t.run((ctx) => ctx.db.get(workspaceId)))?.title).toBe("Physics");
  });

  it("renames, pins and archives a conversation", async () => {
    const f = await fixture();
    const threadId = await f.actor.mutation(api.spectraThreads.create, { origin: "chat" }) as Id<"spectraThreads">;
    await f.actor.mutation(execute, await f.operation("manage_conversation", { threadId, title: "Biology revision", pinned: true, archived: true }));
    expect(await f.t.run((ctx) => ctx.db.get(threadId))).toMatchObject({ title: "Biology revision", pinned: true, status: "archived" });
  });

  it("completes a work block and removes an event", async () => {
    const f = await fixture();
    const base = { ownerAccountId: f.ids.accountId, schoolId: f.ids.schoolId, allDay: false, timezone: "Europe/Madrid", timePrecision: "exact" as const, status: "active" as const, sourceLocked: false, linkedArtifactIds: [], revision: 3, createdBy: "human" as const, createdAt: Date.now(), updatedAt: Date.now(), startAt: 1_000, endAt: 2_000 };
    const blockId = await f.t.run((ctx) => ctx.db.insert("calendarItems", { ...base, kind: "scheduled_work_block", title: "Revise" }));
    const eventId = await f.t.run((ctx) => ctx.db.insert("calendarItems", { ...base, kind: "personal_event", title: "Football" }));

    await f.actor.mutation(execute, await f.operation("complete_calendar_block", { itemId: blockId, done: true }));
    await f.actor.mutation(execute, await f.operation("remove_calendar_event", { itemId: eventId }));
    const items = await f.t.run(async (ctx) => [await ctx.db.get(blockId), await ctx.db.get(eventId)]);
    expect(items.map((item) => item?.status)).toEqual(["completed", "removed"]);
  });

  it("ticks off a task wherever it lives, never one of somebody else's, and says how it was", async () => {
    const f = await fixture();
    const now = Date.now();
    const base = { schoolId: f.ids.schoolId, allDay: false, timezone: "Europe/Madrid", timePrecision: "exact" as const, status: "active" as const, sourceLocked: false, linkedArtifactIds: [], revision: 1, createdBy: "human" as const, createdAt: now, updatedAt: now };
    const { taskId, listed, readOnly, theirs, eventId, dayId } = await f.t.run(async (ctx) => {
      const other = await ctx.db.insert("accounts", { clerkId: "other", email: "other@example.test", emailVerified: true, name: "Other", status: "active", createdAt: now, updatedAt: now });
      const list = async (accountId: Id<"accounts">, writable: boolean) => {
        const connectionId = await ctx.db.insert("cloudConnections", { accountId, provider: "google", externalId: String(accountId), label: "Google", token: { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 }, lastUsedAt: now, state: "active", createdAt: now, updatedAt: now } as never);
        const layerId = await ctx.db.insert("calendarLayers", { accountId, connectionId, source: "google", kind: "tasks", providerId: "list", name: "My tasks", colour: "blue", shown: true, writable, state: "ready", itemCount: 1, createdAt: now, updatedAt: now } as never);
        return ctx.db.insert("outsideItems", { layerId, kind: "task", providerId: "t1", title: "Buy paint", allDay: true, repeats: false, keepUntil: now, updatedAt: now } as never);
      };
      return {
        taskId: await ctx.db.insert("calendarItems", { ...base, ownerAccountId: f.ids.accountId, kind: "task", title: "Lab report" }),
        eventId: await ctx.db.insert("calendarItems", { ...base, ownerAccountId: f.ids.accountId, kind: "personal_event", title: "Football", startAt: 1_000, endAt: 2_000 }),
        dayId: await ctx.db.insert("calendarItems", { ...base, allDay: true, ownerAccountId: f.ids.accountId, kind: "personal_event", title: "Water the plants", startAt: 0, endAt: 86_400_000 }),
        listed: await list(f.ids.accountId, true), readOnly: await list(f.ids.accountId, false), theirs: await list(other, true),
      };
    });
    const tick = async (itemId: string, done = true) => f.actor.mutation(execute, await f.operation("complete_calendar_block", { itemId, done }));
    expect(await tick(taskId)).toMatchObject({ title: "Lab report", done: true, before: { done: false } });
    expect(await tick(taskId, false)).toMatchObject({ done: false, before: { done: true } });
    expect((await f.t.run((ctx) => ctx.db.get(taskId)))?.status).toBe("active");
    expect(await tick(listed)).toMatchObject({ title: "Buy paint", before: { done: false } });
    expect((await f.t.run((ctx) => ctx.db.get(listed)))?.doneAt).toBeTypeOf("number");
    await expect(tick(readOnly)).rejects.toThrow("CALENDAR_TASK_READ_ONLY");
    await expect(tick(theirs)).rejects.toThrow("CALENDAR_ITEM_NOT_FOUND");
    await expect(tick(eventId)).rejects.toThrow("CALENDAR_NOT_A_TASK");
    // Something for one day with no hours is a thing to do: ticking it makes it the task it is.
    expect(await tick(dayId)).toMatchObject({ done: true, before: { done: false } });
    expect(await f.t.run((ctx) => ctx.db.get(dayId))).toMatchObject({ kind: "task", status: "completed", endAt: 86_340_000 });
  });

  it("changes a task's words and makes its plan once, and undoing the run puts both back", async () => {
    const f = await fixture();
    const now = Date.now();
    const taskId = await f.t.run((ctx) => ctx.db.insert("calendarItems", { ownerAccountId: f.ids.accountId, schoolId: f.ids.schoolId, allDay: false, timezone: "Europe/Madrid", timePrecision: "exact", status: "active", sourceLocked: false, linkedArtifactIds: [], revision: 1, createdBy: "human", createdAt: now, updatedAt: now, kind: "task", title: "Lab report", notes: "Ask Ana" }));
    const run = async (command: string, args: Record<string, unknown>) => {
      const operation = await f.operation(command, args);
      const result = await f.actor.mutation(execute, operation) as Record<string, unknown>;
      await f.t.run((ctx) => ctx.db.patch(operation.operationId, { status: "executed" }));
      return result;
    };
    await run("edit_calendar_item", { itemId: taskId, title: "Titration report", notes: "" });
    const plan = await run("plan_calendar_item", { itemId: taskId });
    expect(await run("plan_calendar_item", { itemId: taskId })).toEqual({ artifactId: plan.artifactId, made: false });
    expect(plan.made).toBe(true);
    expect(await f.t.run((ctx) => ctx.db.get(taskId))).toMatchObject({ title: "Titration report", linkedArtifactIds: [plan.artifactId] });
    await f.t.run((ctx) => ctx.db.patch(f.ids.runId, { status: "completed" }));
    const undone = await f.actor.mutation(api.spectraRunUndo.reverseWrites, { runId: f.ids.runId, executionId: "attempt" });
    expect(undone).toMatchObject({ counts: { events: 1, works: 1 }, left: [] });
    expect(await f.t.run((ctx) => ctx.db.get(taskId))).toMatchObject({ title: "Lab report", notes: "Ask Ana" });
  });

  it("shows and hides a calendar by its name, and names the ones there are when it isn't one", async () => {
    const f = await fixture();
    const now = Date.now();
    const layer = (name: string) => f.t.run((ctx) => ctx.db.insert("calendarLayers", { accountId: f.ids.accountId, source: "link", kind: "calendar", providerId: name, name, colour: "blue", shown: true, writable: false, state: "ready", itemCount: 0, checkedAt: now, createdAt: now, updatedAt: now } as never));
    await layer("Family"); await layer("Football team");
    const show = async (args: Record<string, unknown>) => f.actor.mutation(execute, await f.operation("show_calendars", args)) as Promise<{ calendars: unknown[] }>;
    expect((await show({ calendar: "family", show: "no", colour: "green" })).calendars).toEqual([{ name: "Family", shown: false, colour: "green" }, { name: "Football team", shown: true, colour: "blue" }]);
    await expect(show({ calendar: "Work", show: "no" })).rejects.toThrow('"Family" (hidden), "Football team"');
  });

  it("asks before changing what syncs from school or the class spaces", async () => {
    const f = await fixture();
    await expect(f.actor.mutation(execute, await f.operation("set_school_sync_mode", { kind: "grades", mode: "manual" }))).rejects.toThrow("AI_APPLICATION_APPROVAL_SCOPE_REQUIRED");
    await expect(f.actor.mutation(execute, await f.operation("manage_class_workspaces", { action: "create", recordIds: ["record"] }))).rejects.toThrow("AI_APPLICATION_APPROVAL_SCOPE_REQUIRED");
  });
});
