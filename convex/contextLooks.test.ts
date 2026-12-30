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

describe("whether there is anything to look at", () => {
  it("counts what was read only once a look came to its end", async () => {
    const ana = await setup();
    const fresh = (mark: string) => ana.query(api.contextLooks.fresh, { mark });
    expect(await fresh("a")).toBe(true);
    // A look that failed left nothing behind, so the same is looked at again.
    expect(await fresh("a")).toBe(true);
    await ana.mutation(api.contextLooks.looked, { mark: "a", day });
    expect(await fresh("a")).toBe(false);
    expect(await fresh("b")).toBe(true);
  });
  it("lets two tabs at the end of Setup look once", async () => {
    const ana = await setup();
    const claim = () => ana.mutation(api.contextLooks.claim, { reason: "setup", day });
    expect(await claim()).toEqual({ go: true });
    expect(await claim()).toMatchObject({ go: false });
    vi.setSystemTime(Date.now() + 61_000);
    expect(await claim()).toEqual({ go: true });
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
  const keep = (ana: Awaited<ReturnType<typeof setup>>, works: object[], more: object = {}) =>
    ana.mutation(api.proposals.keepLook, { setup: false, make: ["school"], workspaces: [], works: works as never, day, ...more });
  const offered = async (ana: Awaited<ReturnType<typeof setup>>) => ((await ana.query(api.contextLooks.prepare, {})).waiting ?? []).map(({ title }) => title);

  it("outside Setup makes nothing, and offers a missing space beside the works", async () => {
    const ana = await setup();
    expect(await keep(ana, [work("Physics IA"), work("History essay"), work("French oral")], { workspaces: [{ name: "Physics", from: "school" }] })).toMatchObject({ made: 0, offered: 3 });
    expect((await ana.query(api.contextLooks.prepare, {})).workspaces.map(({ name }) => name)).not.toContain("Physics");
    expect(await offered(ana)).toEqual(expect.arrayContaining(["Physics IA", "History essay"]));
  });
  it("goes on offering while an earlier one waits, and says when there is no room", async () => {
    const ana = await setup();
    expect(await keep(ana, [work("Physics IA")])).toMatchObject({ offered: 1, waiting: 0 });
    expect(await keep(ana, [work("History essay"), work("French oral")])).toMatchObject({ offered: 2, waiting: 0 });
    expect(await keep(ana, [work("Maths exam")])).toMatchObject({ offered: 0, waiting: 1 });
  });
  it("takes away what no longer fits or is past, and may suggest it again", async () => {
    const ana = await setup();
    await keep(ana, [{ ...work("Physics IA"), dueDay: "2027-01-07" }, { ...work("History essay"), dueDay: "2026-12-28" }]);
    const physics = (await ana.query(api.contextLooks.prepare, {})).waiting!.find(({ title }) => title === "Physics IA")!;
    // The physics date moved, so it is said again; the essay's day went by.
    await keep(ana, [{ ...work("Physics IA"), dueDay: "2027-01-14" }], { over: [physics.id], day: "2026-12-29" });
    expect((await ana.query(api.contextLooks.prepare, {})).waiting).toMatchObject([{ title: "Physics IA", due: "2027-01-14" }]);
  });

});
