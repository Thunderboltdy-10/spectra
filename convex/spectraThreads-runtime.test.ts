/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "thread-runtime-owner", email: "thread-runtime-owner@example.test", emailVerified: true };

function setupTest() {
  const t = convexTest(schema, modules);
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
    const models = async () => (await owner.query(api.spectraThreads.liveName, { threadId }))?.models;
    const set = (patch: Record<string, string | null | boolean>) => owner.mutation(api.spectraThreads.setModels, { threadId, ...patch });
    expect(await models()).toEqual({});

    await set({ main: "spectra", onlyIfUnset: true });
    // A later default never moves it.
    await set({ main: "codex", onlyIfUnset: true });
    expect((await owner.query(api.spectraThreads.getSummary, { threadId })).models).toEqual({ main: "spectra" });

    await set({ main: "claude:opus@high", helpers: "same", simple: "codex:luna" });
    expect(await models()).toEqual({ main: "claude:opus@high", helpers: "same", simple: "codex:luna" });
    // Null goes back to what Settings says; what isn't named stays.
    await set({ helpers: null });
    expect(await models()).toEqual({ main: "claude:opus@high", simple: "codex:luna" });
    await expect(set({ main: "llama" })).rejects.toThrow(/MODEL_UNKNOWN/);
    await expect(set({ main: "same" })).rejects.toThrow(/MODEL_UNKNOWN/);
  });

  it("is read from a row of the time before models, and written anew over it", async () => {
    const t = setupTest();
    const { threadId } = await seedThread(t);
    const owner = t.withIdentity(identity);
    await t.run((ctx) => ctx.db.patch(threadId, { runtime: { provider: "claude", model: "opus" } }));
    expect((await owner.query(api.spectraThreads.liveName, { threadId }))?.models).toEqual({ main: "claude:opus" });
    await owner.mutation(api.spectraThreads.setModels, { threadId, simple: "spectra" });
    expect(await t.run((ctx) => ctx.db.get(threadId))).toMatchObject({ models: { main: "claude:opus", simple: "spectra" } });
    expect((await t.run((ctx) => ctx.db.get(threadId)))?.runtime).toBeUndefined();
  });

  it("is not anyone else's to change", async () => {
    const t = setupTest();
    const { threadId } = await seedThread(t);
    const stranger = t.withIdentity({ subject: "someone-else", email: "else@example.test", emailVerified: true });
    await expect(stranger.mutation(api.spectraThreads.setModels, { threadId, main: "claude" })).rejects.toThrow();
  });

  it("tells a run which runtime wrote the last reply", async () => {
    const t = setupTest();
    const { threadId } = await seedThread(t);
    const history = await t.withIdentity(identity).query(api.threadHistory.read, { threadId });
    expect(history.messages.at(-1)).toMatchObject({ role: "assistant", answeredWith: "spectra" });
  });
});
