/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { recordRunCost } from "./aiCost";
import { usagePart } from "../shared/code-usage";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "ai-usage-person", email: "person@aiusage.test", emailVerified: true };

const report = (input: number, output: number, more: object = {}) => ({
  byModel: {
    a: { source: "own_subscription", model: "claude/claude-opus-5-6", input, cachedInput: input * 10, output, reasoning: 0, calls: 1, cacheWrite: 5 },
    ...more,
  },
});

describe("AI use by hour and model", () => {
  it("looks prices up once, however often a page asks about names without one", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Person", status: "active", createdAt: now, updatedAt: now }),
    );
    const person = t.withIdentity(identity);
    for (let n = 0; n < 5; n += 1) await person.mutation(api.aiUsage.wantPrices, { models: [`gpt-made-up-${n}`] });
    const jobs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("priceModels")).length);
    expect(jobs).toBe(1);
  });

  it("adds only each report's growth, in the hour it came, and shows it to its person alone", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const accountId = await t.run((ctx) =>
      ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Person", status: "active", createdAt: now, updatedAt: now }),
    );
    await t.run(async (ctx) => {
      const first = await recordRunCost(ctx, { accountId, usage: report(100, 10), newRun: true, now });
      const second = await recordRunCost(ctx, {
        accountId, usage: report(300, 30, { b: { source: "spectra", model: "z-ai/glm-5.3", input: 7, cachedInput: 0, output: 1, reasoning: 0, calls: 1 } }), before: first, newRun: false, now,
      });
      await recordRunCost(ctx, { accountId, usage: report(300, 30), before: second, newRun: false, now });
    });
    const mine = await t.withIdentity(identity).query(api.aiUsage.mine, { since: now - 1_000 });
    expect(mine).toHaveLength(2);
    expect(mine.find((row) => row.provider === "claude")).toMatchObject({ input: 300, cachedInput: 3_000, output: 30, cacheWrite: 5, hour: Math.floor(now / 3_600_000) });
    expect(mine.find((row) => row.provider === "spectra")).toMatchObject({ model: "spectra-ai", input: 7 });
    await expect(t.query(api.aiUsage.mine, { since: 0 })).rejects.toThrow("AUTH_NOT_SIGNED_IN");
  });

  it("keeps what it was used in apart, and side work as Spectra's own", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const accountId = await t.run((ctx) =>
      ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Person", status: "active", createdAt: now, updatedAt: now }),
    );
    await t.run(async (ctx) => {
      await recordRunCost(ctx, { accountId, usage: report(100, 10), newRun: true, now, part: "work" });
      await recordRunCost(ctx, { accountId, usage: report(40, 4), newRun: true, now, part: "helper" });
      await recordRunCost(ctx, { accountId, usage: report(1, 1), newRun: false, now });
      await recordRunCost(ctx, { accountId, usage: report(5, 5), newRun: true, now, part: "work" });
    });
    const mine = await t.withIdentity(identity).query(api.aiUsage.mine, { since: now - 1_000 });
    expect(mine.map(({ part, input }) => [part, input])).toEqual([["work", 105], ["helper", 40], ["background", 1]]);
  });

  it("keeps each code project's use apart", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const accountId = await t.run((ctx) =>
      ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Person", status: "active", createdAt: now, updatedAt: now }),
    );
    const project = await t.run(async (ctx) => {
      const id = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, blueprintKey: "code", title: "Snake", content: {}, schemaVersion: 1, tags: [], status: "active", createdAt: now, updatedAt: now } as never);
      await recordRunCost(ctx, { accountId, usage: report(100, 10), newRun: true, now, part: "code", project: id });
      await recordRunCost(ctx, { accountId, usage: report(20, 2), newRun: true, now, part: "code", project: id });
      await recordRunCost(ctx, { accountId, usage: report(7, 1), newRun: true, now, part: "code" });
      return id;
    });
    const mine = await t.withIdentity(identity).query(api.aiUsage.mine, { since: now - 1_000 });
    expect(mine.map((row) => [row.project, row.input])).toEqual([[project, 120], [undefined, 7]]);
  });

  it("knows a thread's part from whose chat it is", () => {
    expect([null, {}, { workRole: "main" }, { workRole: "helper" }, { scheduleRunId: "s" }, { workRole: "earlier" }].map((thread) => usagePart(thread, false))).toEqual(["thread", "thread", "work", "helper", "background", "thread"]);
    expect([usagePart({ workRole: "main" }, true), usagePart({ workRole: "helper" }, true)]).toEqual(["code", "helper"]);
  });
});
