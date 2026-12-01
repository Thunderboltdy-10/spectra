/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "thread-runtime-owner", email: "thread-runtime-owner@example.test", emailVerified: true };

function setupTest() {
  const t = convexTest(schema, modules);
  aggregateTest.register(t, "orgNodeCountByType");
  aggregateTest.register(t, "orgNodeCountByWorkspace");
  aggregateTest.register(t, "orgNodeCountByParent");
  return t;
}

async function seedThread(t: ReturnType<typeof setupTest>) {
  return t.run(async (ctx) => {
    const now = 1_000_000;
    const schoolId = await ctx.db.insert("schools", {
      name: "Runtime School", slug: `runtime-${crypto.randomUUID()}`, verifiedDomains: [],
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
      ownerAccountId: accountId, schoolId, title: "Cells", origin: "chat",
      status: "active", messageCount: 2, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("spectraMessages", { threadId, schoolId, role: "user", content: "Explain mitosis", createdAt: now });
    await ctx.db.insert("spectraMessages", {
      threadId, schoolId, role: "assistant", content: "Mitosis copies a cell.", createdAt: now + 1, metadata: { answeredWith: "spectra" },
    });
    return { threadId };
  });
}

describe("a conversation's runtime", () => {
  it("is stamped once by its first run and then changed only by the person", async () => {
    const t = setupTest();
    const { threadId } = await seedThread(t);
    const owner = t.withIdentity(identity);
    expect((await owner.query(api.spectraThreads.liveName, { threadId }))?.runtime).toBeUndefined();

    await owner.mutation(api.spectraThreads.setRuntime, { threadId, provider: "spectra", onlyIfUnset: true });
    // A later default never moves it.
    await owner.mutation(api.spectraThreads.setRuntime, { threadId, provider: "codex", onlyIfUnset: true });
    expect((await owner.query(api.spectraThreads.getSummary, { threadId })).runtime).toEqual({ provider: "spectra" });

    await owner.mutation(api.spectraThreads.setRuntime, { threadId, provider: "claude", model: "opus" });
    expect((await owner.query(api.spectraThreads.liveName, { threadId }))?.runtime).toEqual({ provider: "claude", model: "opus" });
    await owner.mutation(api.spectraThreads.setRuntime, { threadId, provider: "spectra", model: "ignored" });
    expect((await owner.query(api.spectraThreads.liveName, { threadId }))?.runtime).toEqual({ provider: "spectra" });
  });

  it("is not anyone else's to change", async () => {
    const t = setupTest();
    const { threadId } = await seedThread(t);
    const stranger = t.withIdentity({ subject: "someone-else", email: "else@example.test", emailVerified: true });
    await expect(stranger.mutation(api.spectraThreads.setRuntime, { threadId, provider: "claude" })).rejects.toThrow();
  });

  it("tells a run which runtime wrote the last reply", async () => {
    const t = setupTest();
    const { threadId } = await seedThread(t);
    const history = await t.withIdentity(identity).query(api.spectraThreads.agentHistory, { threadId, limit: 80 });
    expect(history.messages.at(-1)).toMatchObject({ role: "assistant", answeredWith: "spectra" });
  });
});
