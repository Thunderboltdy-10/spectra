/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

/*
 * An answer that stopped because everybody is used up, "Go on at 20:00", and a try
 * again after some of the work was saved: always the same execution, so its
 * operations and its Undo stay whole and nothing is done twice.
 */

const modules = import.meta.glob("./**/*.ts");
const HOUR = 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const { accountId, threadId } = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "S", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const threadId = await ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title: "Chat", origin: "chat", status: "active", messageCount: 0, createdAt: now, updatedAt: now });
    return { accountId, threadId };
  });
  const ana = t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true });
  const begin = async (key: string) => {
    const run = await ana.mutation(api.spectraRuns.beginRun, { sourceSurface: "chat", userPrompt: "Explain osmosis", submissionKey: key, threadId, modelUsed: "m" });
    await t.run((ctx) => ctx.db.patch(run.runId, { status: "running" }));
    return { runId: run.runId, executionId: run.executionId, resultCardId: run.resultCardId! };
  };
  const run = await begin("one");
  const { runId, executionId } = run;
  await ana.mutation(api.spectraHarness.saveCheckpoint, { runId, executionId, state: { messages: [{ role: "user", content: "Explain osmosis" }], text: "Osmosis is" } });
  const fails = () => ana.mutation(api.spectraRuns.updateStatus, { runId, executionId, status: "failed", retryable: true, recoveryState: "interrupted" });
  const until = Date.now() + HOUR;
  const waits = () => ana.mutation(api.limitWaits.begin, { runId, executionId, resultCardId: run.resultCardId, until, maker: "claude", name: "Opus 5.6", payload: { mode: "retry", prompt: "Explain osmosis" } });
  const stored = () => t.run((ctx) => ctx.db.get(runId));
  const left = () => t.run(async (ctx) => (await ctx.db.query("limitWaits").collect()).length);
  /** What its moment does, without the app that would be woken. */
  const over = () => t.run(async (ctx) => (await ctx.db.query("limitWaits").first())!._id).then((waitId) => t.mutation(internal.limitWaits.over, { waitId }));
  return { t, ana, accountId, threadId, run, begin, fails, until, waits, stored, left, over };
}

describe("go on then", () => {
  it("is offered while the answer stands where it stopped, and goes on once in the same execution", async () => {
    const { ana, threadId, run, fails, until, waits, stored, left, over } = await setup();
    await fails();
    await waits();
    expect(await ana.query(api.limitWaits.forThread, { threadId })).toEqual({ until, maker: "claude", name: "Opus 5.6", going: false });
    expect(await ana.mutation(api.limitWaits.goOnThen, { threadId, on: true })).toEqual({ going: true });
    expect(await ana.query(api.limitWaits.forThread, { threadId })).toMatchObject({ going: true });
    await over();
    const now = await stored();
    expect(now).toMatchObject({ status: "queued", executionId: run.executionId, attemptCount: 2 });
    expect(now?.attemptId).not.toBe(run.executionId);
    expect(await left()).toBe(0);
    expect(await ana.query(api.limitWaits.forThread, { threadId })).toBeNull();
  });
  it("does nothing by itself when it wasn't pressed or was taken back", async () => {
    const { ana, threadId, fails, waits, stored, left, over } = await setup();
    await fails();
    await waits();
    await ana.mutation(api.limitWaits.goOnThen, { threadId, on: true });
    await ana.mutation(api.limitWaits.goOnThen, { threadId, on: false });
    await over();
    expect((await stored())?.status).toBe("failed");
    expect(await left()).toBe(0);
  });
  it("is over with the next message", async () => {
    const { ana, threadId, fails, waits, begin, stored, over } = await setup();
    await fails();
    await waits();
    await ana.mutation(api.limitWaits.goOnThen, { threadId, on: true });
    await begin("two");
    expect(await ana.query(api.limitWaits.forThread, { threadId })).toBeNull();
    await over();
    expect((await stored())?.status).toBe("failed");
  });
  it("is nobody else's", async () => {
    const { t, threadId, fails, waits } = await setup();
    await fails();
    await waits();
    const ben = t.withIdentity({ subject: "ben", email: "ben@example.test", emailVerified: true });
    await expect(ben.query(api.limitWaits.forThread, { threadId })).rejects.toThrow("Thread not found");
    await expect(ben.mutation(api.limitWaits.goOnThen, { threadId, on: true })).rejects.toThrow("Thread not found");
  });
});

describe("trying again after some of it was saved", () => {
  const did = (s: Awaited<ReturnType<typeof setup>>, status: "executed" | "executing") =>
    s.t.run(async (ctx) => {
      await ctx.db.insert("spectraOperations", { runId: s.run.runId, executionId: s.run.executionId, actorType: "ai", type: "app.command", status, input: {}, affected: [], createdAt: 1 });
    });
  const again = (s: Awaited<ReturnType<typeof setup>>) => s.ana.mutation(api.spectraRuns.resetForRetry, { runId: s.run.runId, executionId: s.run.executionId, retryKey: "k" });
  it("goes on in the same execution, from the saved transcript", async () => {
    const s = await setup();
    await did(s, "executed");
    await s.fails();
    expect(await again(s)).toMatchObject({ created: true, executionId: s.run.executionId });
    expect(await again(s)).toMatchObject({ created: false, executionId: s.run.executionId });
  });
  it("is refused while one operation may still be under way", async () => {
    const s = await setup();
    await did(s, "executing");
    await s.fails();
    await expect(again(s)).rejects.toThrow("already saved");
  });
});

it("another model for the answer being written is told to its worker once", async () => {
  const { ana, threadId, run, stored } = await setup();
  await ana.mutation(api.spectraThreads.setModels, { threadId, main: "claude:haiku" });
  expect((await stored())?.changeNow).toBeUndefined();
  await ana.mutation(api.spectraThreads.setModels, { threadId, main: "claude:haiku", now: true });
  expect(await ana.mutation(api.spectraRuns.appendEvents, { runId: run.runId, executionId: run.executionId, events: [] })).toMatchObject({ changeNow: true });
  await ana.mutation(api.spectraHarness.handoff, { ...run, payload: {} });
  expect((await stored())?.changeNow).toBeUndefined();
});
