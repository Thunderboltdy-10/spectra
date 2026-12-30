/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { SHIPPED_FAMILIES } from "../shared/model-families";

/* What a person's plans offer and have left, as their programs last said. */

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "ai-models", email: "models@example.test", emailVerified: true as const };

async function fixture() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Models", status: "active", createdAt: now, updatedAt: now });
  });
  const user = t.withIdentity(identity);
  return { t, user, mine: () => user.query(api.aiModels.mine, {}) };
}

describe("what a plan offers and has left", () => {
  it("keeps the models and the windows a program names, and leaves the others as they were", async () => {
    const { user, mine } = await fixture();
    const resetsAt = Date.now() + 3_600_000;
    await user.mutation(api.aiModels.note, { maker: "claude", models: [{ id: "opus", label: "Opus 5.6" }], windows: [{ span: "session", usedPercent: 40, resetsAt }, { span: "week", family: "opus", usedPercent: 10 }], whole: true });
    await user.mutation(api.aiModels.note, { maker: "claude", windows: [{ span: "session", usedPercent: 130, resetsAt }] });
    expect((await mine()).standings.claude).toMatchObject({ models: [{ id: "opus" }], windows: [{ span: "session", usedPercent: 100 }, { span: "week", family: "opus", usedPercent: 10 }] });
  });

  it("keeps a refusal until its time, and forgets it once that family answers", async () => {
    const { user, mine } = await fixture();
    const until = Date.now() + 3_600_000;
    await user.mutation(api.aiModels.note, { maker: "claude", spent: { family: "fable", until } });
    await user.mutation(api.aiModels.note, { maker: "claude", spent: { family: "opus", until } });
    await user.mutation(api.aiModels.note, { maker: "claude", answered: "opus" });
    expect((await mine()).standings.claude?.spent).toEqual([{ family: "fable", until }]);
    // One already over is not worth keeping.
    await user.mutation(api.aiModels.note, { maker: "codex", spent: { until: 1 } });
    expect((await mine()).standings.codex).toBeUndefined();
  });

  it("writes nothing when nothing changed", async () => {
    const { t, user } = await fixture();
    const said = { maker: "codex" as const, windows: [{ span: "week" as const, usedPercent: 12 }] };
    await user.mutation(api.aiModels.note, said);
    const rows = () => t.run((ctx) => ctx.db.query("aiStandings").collect());
    const [before] = await rows();
    await user.mutation(api.aiModels.note, said);
    expect((await rows())[0]!.windowsAt).toBe(before!.windowsAt);
  });

  it("is one person's own, and the list of families isn't theirs to put", async () => {
    const { t, user } = await fixture();
    await user.mutation(api.aiModels.note, { maker: "claude", windows: [{ span: "week", usedPercent: 12 }] });
    await t.run(async (ctx) => void (await ctx.db.insert("accounts", { clerkId: "another", email: "another@example.test", emailVerified: true, name: "Another", status: "active", createdAt: 1, updatedAt: 1 })));
    expect(await t.withIdentity({ subject: "another", email: "another@example.test", emailVerified: true }).query(api.aiModels.mine, {})).toEqual({ standings: {}, families: null });
    await expect(user.mutation(api.aiModels.putFamilies, { list: JSON.stringify(SHIPPED_FAMILIES) })).rejects.toThrow();
  });
});
