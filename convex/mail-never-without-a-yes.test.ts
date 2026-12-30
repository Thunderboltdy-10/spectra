/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import schema from "./schema";
import { MAIL_CHANGES } from "../shared/mail-changes";
import { SCHEDULE_COMMANDS } from "../shared/ai-application-approval";

/*
 * Sending and deleting email never happen without the person's own press
 * (docs/workspace/05-mail.md, "What Spectra may do"): not by a setting, not by
 * an agent, not by a schedule, and not because an email asked. This is the
 * last door, where the AI's commands become writes.
 */

const modules = import.meta.glob("./**/*.ts");
const execute = makeFunctionReference<"mutation">("spectraApplicationWrites:execute");
const LETTER = { to: [{ address: "teacher@example.test" }], subject: "Hello", bodyHtml: "<p>Hello</p>" };

async function fixture({ schedule = false, approval }: { schedule?: boolean; approval?: Record<string, unknown> } = {}) {
  const t = convexTest(schema, modules);
  const runId = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { schoolId, accountId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    await ctx.db.insert("cloudConnections", { accountId, provider: "microsoft", externalId: "x", label: "Ana", token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 }, state: "active", abilities: { mail: "on" }, lastUsedAt: now, createdAt: now, updatedAt: now });
    // Everything a person can loosen, loosened.
    await ctx.db.insert("accountPreferences", { accountId, scope: "account", scopeKey: "account", values: { ai: { permissionAskFirst: [], permissionReadOff: [], permissionFullControl: true, permissionAllow: ["external_send", "permanent_delete"] } }, schemaVersion: 1, updatedAt: now });
    const scheduleId = schedule ? await ctx.db.insert("schedules", { accountId, name: "Mail", words: "Sort my email and send the answers", when: { every: "day", time: "08:00" }, timeZone: "UTC", key: "k", state: "on", unopened: 0, createdAt: now, updatedAt: now }) : null;
    const scheduleRunId = scheduleId ? await ctx.db.insert("scheduleRuns", { scheduleId, accountId, state: "running", startedAt: now, attempts: 1 }) : undefined;
    const threadId = await ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title: "T", origin: "chat", status: "active", ...(scheduleRunId ? { scheduleRunId } : {}), createdAt: now, updatedAt: now });
    return ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, threadId, sourceSurface: "chat", userPrompt: "x", status: "running", phase: "applying", executionId: "attempt", ...(approval ? { approval } : {}), createdAt: now, updatedAt: now } as never);
  });
  const run = async (command: string, args: Record<string, unknown>) => {
    const operationId = await t.run((ctx) => ctx.db.insert("spectraOperations", { runId, executionId: "attempt", actorType: "ai", type: "app.command", status: "executing", requiresConfirmation: false, input: { command, args }, affected: [], createdAt: Date.now() }));
    return t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true }).mutation(execute, { runId, executionId: "attempt", operationId, expectedCommand: command, expectedArgs: args });
  };
  const letters = () => t.run((ctx) => ctx.db.query("emailEnvelopes").collect());
  return { run, letters };
}

describe("sending email", () => {
  it("is refused without the person's yes, whatever their settings say and however it was staged", async () => {
    const { run, letters } = await fixture();
    await expect(run("send_email", LETTER)).rejects.toThrow("AI_APPLICATION_APPROVAL_SCOPE_REQUIRED");
    expect(await letters()).toEqual([]);
  });

  it("is refused with a yes that was for something else", async () => {
    const { run, letters } = await fixture({ approval: { status: "accepted", executionId: "attempt", reasons: [], requestedAt: 1, decidedAt: 1 } });
    await expect(run("send_email", LETTER)).rejects.toThrow("AI_APPLICATION_APPROVAL_SCOPE_REQUIRED");
    expect(await letters()).toEqual([]);
  });

  it("is refused in a schedule even with a yes, and so is everything that shares or deletes", async () => {
    const { run, letters } = await fixture({ schedule: true, approval: { status: "accepted", executionId: "attempt", reasons: [], requestedAt: 1, decidedAt: 1 } });
    for (const [command, args] of [
      ["send_email", LETTER],
      ["change_sharing", { action: "create_public_link", resourceType: "artifact", resourceId: "x" }],
      ["delete_library_items", { targetIds: ["x"] }],
      ["remove_outside_event", { layerId: "x", providerId: "y" }],
      ["remove_calendar_event", { itemId: "x" }],
      ["change_spectra_settings", { patch: { appearance: { theme: "dark" } } }],
      ["control_device", { action: "pause_folder", grantId: "g" }],
    ] as const) await expect(run(command, args), command).rejects.toThrow("AI_SCHEDULE_FORBIDDEN");
    expect(await letters()).toEqual([]);
    // What it may do is a draft, which stays a draft.
    await run("draft_email", LETTER);
    expect(await letters()).toMatchObject([{ state: "draft" }]);
  });
});

describe("deleting email", () => {
  it("isn't something the AI can ask for at all", async () => {
    expect([...MAIL_CHANGES, ...SCHEDULE_COMMANDS].filter((each) => /delete|trash|bin|junk|send/i.test(each))).toEqual([]);
    const { run } = await fixture();
    for (const command of ["delete_email", "trash_email", "empty_trash"]) await expect(run(command, { ids: ["x"] })).rejects.toThrow("AI_APPLICATION_WRITE_NOT_REGISTERED");
  });
});
