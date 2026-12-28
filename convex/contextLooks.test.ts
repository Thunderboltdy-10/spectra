/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const day = "2026-12-28";

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
  });
  return t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true });
}
const work = (title: string, from: "school" | "memory" | "library" = "school") => ({ title, goal: `${title}, handed in.`, artifactIds: [], from });

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-28T10:00:00Z"), toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

describe("when it is time for a look", () => {
  it("looks once for a burst of news, three times a day, and never twice at the same", async () => {
    const ana = await setup();
    const look = (mark: string) => ana.mutation(api.contextLooks.begin, { reason: "import", day, mark });
    const claim = () => ana.mutation(api.contextLooks.claim, { reason: "import", day });
    expect(await claim()).toEqual({ go: true });
    expect(await look("a")).toEqual({ fresh: true });
    expect(await claim()).toMatchObject({ go: false, waitMs: 45 * 60_000 });
    for (const [mark, fresh] of [["a", false], ["b", true], ["c", true]] as const) {
      vi.setSystemTime(Date.now() + 46 * 60_000);
      expect(await claim()).toEqual({ go: true });
      expect(await look(mark)).toEqual({ fresh });
    }
    vi.setSystemTime(Date.now() + 46 * 60_000);
    expect(await claim()).toEqual({ go: false });
    expect(await ana.mutation(api.contextLooks.claim, { reason: "import", day: "2026-12-29" })).toEqual({ go: true });
  });
  it("doesn't make Setup wait for one that ran before it", async () => {
    const ana = await setup();
    await ana.mutation(api.contextLooks.claim, { reason: "memory", day });
    vi.setSystemTime(Date.now() + 61_000);
    expect(await ana.mutation(api.contextLooks.claim, { reason: "setup", day })).toEqual({ go: true });
  });
});

describe("what a look keeps", () => {
  it("makes what may be made at once, offers the rest on one card, and remembers what was turned down", async () => {
    const ana = await setup();
    const kept = await ana.mutation(api.proposals.keepLook, { setup: true, make: ["school"], workspaces: [{ name: "Physics", from: "school" }, { name: "Music", from: "memory" }], works: [work("Physics IA"), work("Band album", "memory")] });
    expect(kept).toEqual({ made: 2, offered: 2 });
    const there = await ana.query(api.contextLooks.prepare, {});
    expect(there.workspaces.map(({ name }) => name)).toContain("Physics");
    expect(there.workspaces.map(({ name }) => name)).not.toContain("Music");
    expect(there.works).toEqual(["Physics IA", "Band album"]);
    const [card] = await ana.query(api.proposals.pending, {});
    expect(card!.setUp).toMatchObject({ assistantName: "Spectra", works: [expect.objectContaining({ title: "Band album" })] });
    await ana.mutation(api.proposals.answer, { proposalId: card!.proposalId, accept: false });
    expect((await ana.query(api.contextLooks.prepare, {})).declined).toEqual(["Band album"]);
  });
  it("outside Setup makes nothing, and offers two at most", async () => {
    const ana = await setup();
    expect(await ana.mutation(api.proposals.keepLook, { setup: false, make: ["school"], workspaces: [{ name: "Physics", from: "school" }], works: [work("Physics IA"), work("History essay"), work("French oral")] })).toMatchObject({ made: 0 });
    const there = await ana.query(api.contextLooks.prepare, {});
    expect(there.workspaces.map(({ name }) => name)).not.toContain("Physics");
    expect((await ana.query(api.proposals.pending, {})).length).toBeLessThanOrEqual(2);
  });
});
