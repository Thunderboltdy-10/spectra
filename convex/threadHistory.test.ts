/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "thread-notes-owner", email: "thread-notes-owner@example.test", emailVerified: true };

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

async function seedThread(t: ReturnType<typeof setupTest>, messages: number) {
  return t.run(async (ctx) => {
    const now = 1_000_000;
    const schoolId = await ctx.db.insert("schools", {
      name: "Notes School", slug: `notes-${crypto.randomUUID()}`, verifiedDomains: [],
      status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Owner",
      status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now,
    });
    const threadId = await ctx.db.insert("spectraThreads", {
      ownerAccountId: accountId, schoolId, title: "Essay planning", origin: "chat",
      status: "active", messageCount: messages, createdAt: now, updatedAt: now,
    });
    const runId = await ctx.db.insert("spectraAiRuns", {
      ownerAccountId: accountId, schoolId, sourceSurface: "chat", userPrompt: "Plan it",
      status: "running", executionId: "attempt-1", threadId, createdAt: now, updatedAt: now,
    });
    for (let index = 0; index < messages; index += 1)
      await ctx.db.insert("spectraMessages", {
        threadId, schoolId, role: index % 2 ? "assistant" : "user", content: `message ${index}`, createdAt: now + index,
      });
    return { threadId, runId, now };
  });
}

describe("a thread's running notes", () => {
  it("replay only what came after them, and only ever move forward", async () => {
    const t = setupTest();
    const { threadId, runId, now } = await seedThread(t, 30);
    const owner = t.withIdentity(identity);
    const before = await owner.query(api.threadHistory.read, { threadId });
    expect(before.notes).toBeUndefined();
    expect(before.messages).toHaveLength(30);
    expect(before.messages[0]?.content).toBe("message 0");

    await owner.mutation(api.threadHistory.fold, {
      threadId, runId, executionId: "attempt-1", notes: "## What the user wants\nAn essay plan.", through: now + 19,
    });
    const after = await owner.query(api.threadHistory.read, { threadId });
    expect(after.notes).toMatch(/essay plan/);
    expect(after.messages.map((message) => message.content)).toEqual(
      Array.from({ length: 10 }, (_, index) => `message ${index + 20}`),
    );

    // An older fold arriving late does not take the notes back.
    const stale = await owner.mutation(api.threadHistory.fold, {
      threadId, runId, executionId: "attempt-1", notes: "Old notes", through: now + 5,
    });
    expect(stale.recorded).toBe(false);
    const thread = await t.run((ctx) => ctx.db.get(threadId));
    expect(thread?.summaryLong).toMatch(/essay plan/);
    // Notes are not the user's activity: the thread keeps its place.
    expect(thread?.updatedAt).toBe(now);
  });

  it("write older messages down once, and read the same from them", async () => {
    const t = setupTest();
    const { threadId, runId, now } = await seedThread(t, 60);
    const owner = t.withIdentity(identity);
    const rows = () => t.run((ctx) => ctx.db.query("spectraThreadHistory").collect());
    const before = await owner.query(api.threadHistory.read, { threadId });
    expect(before.long).toBe(true);
    await owner.mutation(api.threadHistory.writeDown, { threadId });
    expect(await rows()).toHaveLength(1);
    const after = await owner.query(api.threadHistory.read, { threadId });
    expect(after.long).toBe(false);
    expect(after.messages).toEqual(before.messages);
    // Few new ones: nothing to write down yet.
    expect(await owner.mutation(api.threadHistory.writeDown, { threadId })).toEqual({ written: 0 });

    // Notes that reach into the middle of what is written down: only the rest of it is told.
    await owner.mutation(api.threadHistory.fold, { threadId, runId, executionId: "attempt-1", notes: "Notes", through: now + 9 });
    const folded = await owner.query(api.threadHistory.read, { threadId });
    expect(folded.messages[0]?.content).toBe("message 10");
    expect(folded.messages).toHaveLength(50);
    await owner.mutation(api.threadHistory.fold, { threadId, runId, executionId: "attempt-1", notes: "Notes", through: now + 55 });
    expect(await rows()).toHaveLength(0);
    expect((await owner.query(api.threadHistory.read, { threadId })).messages).toHaveLength(4);
  });

  it("take a thread back to before a message that was written down", async () => {
    const t = setupTest();
    const { threadId, runId } = await seedThread(t, 60);
    await t.run((ctx) => ctx.db.patch(runId, { status: "completed" }));
    const owner = t.withIdentity(identity);
    await owner.mutation(api.threadHistory.writeDown, { threadId });
    const messageId = await t.run(async (ctx) => (await ctx.db.query("spectraMessages").collect()).find((message) => message.content === "message 20")!._id);
    await owner.mutation(api.spectraThreads.rewindThread, { threadId, messageId });
    const left = await owner.query(api.threadHistory.read, { threadId });
    expect(left.messages.map((message) => message.content)).toEqual(Array.from({ length: 20 }, (_, index) => `message ${index}`));
  });

  it("refuse notes from another run attempt", async () => {
    const t = setupTest();
    const { threadId, runId, now } = await seedThread(t, 2);
    await expect(
      t.withIdentity(identity).mutation(api.threadHistory.fold, {
        threadId, runId, executionId: "attempt-0", notes: "Notes", through: now + 1,
      }),
    ).rejects.toThrow(/older run attempt/);
  });
});
