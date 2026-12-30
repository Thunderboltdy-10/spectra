/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { sweepTalks } from "./spectraTalks";
import { TALK_KEPT_MS, TALK_PIECE_BYTES, TALK_PIECES } from "../shared/talks";

/* A chat as Spectra AI's model was sent it: locked bytes that go with the thread (docs/ai/HARNESS.md, "The kept talk"). */

const modules = import.meta.glob("./**/*.ts");
const bytes = (length = 8) => new Uint8Array(length).fill(7).buffer;

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = 1_000_000;
    const schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const person = async (clerkId: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId, email: `${clerkId}@example.test`, emailVerified: true, name: clerkId, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const owner = await person("owner");
    await person("other");
    const threadId = await ctx.db.insert("spectraThreads", { ownerAccountId: owner, schoolId, title: "T", origin: "chat", status: "active", messageCount: 2, createdAt: now, updatedAt: now });
    const run = () => ctx.db.insert("spectraAiRuns", { ownerAccountId: owner, schoolId, sourceSurface: "chat", userPrompt: "p", status: "completed", executionId: "e", threadId, createdAt: now, updatedAt: now });
    const [first, second] = [await run(), await run()];
    const usage = { byModel: { "anthropic/claude-haiku-5.5": { input: 1 } }, model: "anthropic/claude-haiku-5.5", promptTokens: 1 };
    const messageId = await ctx.db.insert("spectraMessages", { threadId, schoolId, role: "user", content: "hello", createdAt: now });
    await ctx.db.insert("spectraMessages", { threadId, schoolId, role: "assistant", content: "hi", runId: first, createdAt: now + 1, metadata: { model: "openai/gpt-6-luna", provider: "OpenRouter", usage, workedMs: 5 } });
    await ctx.db.patch(first, { modelUsed: "openai/gpt-6-luna", usage });
    await ctx.db.patch(threadId, { lastRunId: second });
    return { threadId, first, second, messageId };
  });
  const as = (name: string) => t.withIdentity({ subject: name, email: `${name}@example.test`, emailVerified: true });
  return { t, owner: as("owner"), other: as("other"), ...ids };
}

const kept = (t: Awaited<ReturnType<typeof setup>>["t"]) => t.run((ctx) => ctx.db.query("spectraTalks").collect());

describe("a kept talk", () => {
  it("grows at the end, and is its owner's only", async () => {
    const { t, owner, other, threadId, second } = await setup();
    expect(await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: [bytes(), bytes()] })).toEqual({ kept: true });
    expect(await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: 0, pieces: [bytes()] })).toEqual({ kept: true });
    expect((await owner.query(api.spectraTalks.load, { threadId })).map(({ seq, part, parts }) => [seq, part, parts])).toEqual([[0, 0, 2], [0, 1, 2], [1, 0, 1]]);
    await expect(other.query(api.spectraTalks.load, { threadId })).rejects.toThrow("Thread not found");
    await expect(other.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: [] })).rejects.toThrow("Thread not found");
    expect(await kept(t)).toHaveLength(3);
  });

  it("isn't written by an older run, nor over a gap, nor past its size", async () => {
    const { t, owner, threadId, first, second } = await setup();
    await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: [bytes()] });
    expect(await owner.mutation(api.spectraTalks.save, { threadId, runId: first, after: -1, pieces: [bytes()] })).toEqual({ kept: false });
    expect(await kept(t)).toHaveLength(1);
    // It went meanwhile, or grew too long: nothing half stays.
    expect(await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: 4, pieces: [bytes()] })).toEqual({ kept: false });
    expect(await kept(t)).toHaveLength(0);
    expect(await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: [bytes(TALK_PIECE_BYTES + 1)] })).toEqual({ kept: false });
    expect(await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: Array.from({ length: TALK_PIECES + 1 }, () => bytes()) })).toEqual({ kept: false });
  });

  it("goes with a rewind, and a month after its last message", async () => {
    const { t, owner, threadId, second, messageId } = await setup();
    await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: [bytes()] });
    const { through } = (await kept(t))[0]!;
    expect(await t.run((ctx) => sweepTalks(ctx, through + TALK_KEPT_MS))).toEqual({ removed: 0, more: false });
    expect(await t.run((ctx) => sweepTalks(ctx, through + TALK_KEPT_MS + 1))).toEqual({ removed: 1, more: false });
    await owner.mutation(api.spectraTalks.save, { threadId, runId: second, after: -1, pieces: [bytes()] });
    await owner.mutation(api.spectraThreads.rewindThread, { threadId, messageId });
    expect(await kept(t)).toHaveLength(0);
  });
});

it("a person's page never gets the name of a model, from older rows either", async () => {
  const { owner, threadId, first, messageId } = await setup();
  const seen = [
    await owner.query(api.spectraThreads.listMessagesFrom, { threadId, messageId, direction: "newer" }),
    await owner.query(api.spectraRuns.get, { runId: first }),
  ];
  expect(JSON.stringify(seen)).toContain("workedMs");
  expect(JSON.stringify(seen)).not.toMatch(/haiku|luna|anthropic|openai|openrouter|claude|gpt/i);
});
