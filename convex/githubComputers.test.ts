/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import type { GitHubAsk } from "./github";
import schema from "./schema";

/** Which computer may get the person's GitHub key (githubComputers.ts): the first time, only after they showed that it is them. */

const modules = import.meta.glob("./**/*.ts");
const MINUTE = 60_000;
const START = Date.UTC(2027, 0, 4, 9);

async function setup() {
  const t = convexTest(schema, modules);
  const person = (name: string) => t.run((ctx) => ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: START, updatedAt: START }));
  const [ana, ben] = [await person("ana"), await person("ben")];
  const pair = (accountId: Id<"accounts">, name: string, lastSeenAt = START) =>
    t.run((ctx) => ctx.db.insert("bridgeDevices", { accountId, installationId: name, name, platform: "windows", credentialHash: name, protocolVersion: "1", appVersion: "1", state: "active", pairedAt: START, lastSeenAt }));
  const serve = (ask: GitHubAsk) => t.mutation(internal.github.serve, { ask });
  const which = (computer?: string, accountId = ana) => serve({ do: "computer", accountId, ...(computer ? { computer } : {}) }) as Promise<{ id: string; name: string; since: number; may: boolean } | null>;
  /** `proved`: when they showed it. `began`: when the session did; long ago, unless said. */
  const yes = (computer: string, proved: number, began = START - 86_400_000, accountId = ana) => serve({ do: "confirm", accountId, computer, provedAt: proved, sessionAt: began });
  return { t, ana, ben, pair, serve, which, yes };
}

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: START }));
afterEach(() => void vi.useRealTimers());

describe("a computer and the person's GitHub key", () => {
  it("may have it once they showed it is them after it was asked, and keeps that", async () => {
    const { ana, pair, which, yes } = await setup();
    const pc = await pair(ana, "Studio PC");
    // Nobody asked for this computer yet: no proof is an answer.
    expect(await yes(pc, START)).toBe(false);
    expect(await which(pc)).toEqual({ id: pc, name: "Studio PC", since: START, may: false });
    expect(await yes(pc, START - 1)).toBe(false);
    expect(await which(pc)).toMatchObject({ may: false });
    expect(await yes(pc, START + 5_000)).toBe(true);
    vi.setSystemTime(START + 90 * 86_400_000);
    expect(await which(pc)).toMatchObject({ may: true });
  });

  it("is asked again when it was paired again, and gets nothing once removed", async () => {
    const { t, ana, pair, which, yes } = await setup();
    const pc = await pair(ana, "Studio PC");
    await which(pc);
    await yes(pc, START + 5_000);
    await t.run((ctx) => ctx.db.patch(pc, { pairedAt: START + 10_000 }));
    expect(await which(pc)).toMatchObject({ may: false });
    await t.run((ctx) => ctx.db.patch(pc, { state: "revoked" }));
    expect(await which(pc)).toBeNull();
    await expect(yes(pc, START + 20_000)).rejects.toThrow("isn’t connected");
  });

  it("is one of their own: another account neither sees nor confirms it", async () => {
    const { ana, ben, pair, which, yes } = await setup();
    const pc = await pair(ana, "Studio PC");
    await which(pc);
    expect(await which(pc, ben)).toBeNull();
    await expect(yes(pc, START + 5_000, undefined, ben)).rejects.toThrow("isn’t connected");
    expect(await which(pc)).toMatchObject({ may: false });
  });

  it("with none named, is one that may already, before a newer one nobody said yes to", async () => {
    const { ana, pair, which, yes } = await setup();
    const pc = await pair(ana, "Studio PC");
    await which(pc);
    await yes(pc, START + 5_000);
    const strange = await pair(ana, "Somebody’s", START + MINUTE);
    expect(await which()).toMatchObject({ id: pc, may: true });
    expect(await which(strange)).toMatchObject({ id: strange, may: false });
  });

  it("has no stand-in: connecting another one under its name doesn't bring the question or the key there", async () => {
    const { t, ana, pair, which, yes } = await setup();
    const pc = await pair(ana, "Studio PC");
    await which(pc);
    await yes(pc, START + 5_000);
    // What pairing does with a computer of the same name (bridge.ts, confirmPairing): the old one is let go.
    const strange = await pair(ana, "Studio PC ", START + MINUTE);
    await t.run((ctx) => ctx.db.patch(pc, { state: "revoked" }));
    expect(await which(pc)).toBeNull();
    // Nobody asked for it, so no proof is an answer.
    expect(await yes(strange, START + 2 * MINUTE)).toBe(false);
  });

  it("each needs a proof of its own", async () => {
    const { ana, pair, which, yes } = await setup();
    const [pc, laptop] = [await pair(ana, "Studio PC"), await pair(ana, "Laptop")];
    await which(pc);
    await which(laptop);
    expect(await yes(pc, START + 5_000)).toBe(true);
    // Clerk says the time to the minute: the same proof can look a little newer.
    expect(await yes(laptop, START + 40_000)).toBe(false);
    expect(await yes(laptop, START + 2 * MINUTE)).toBe(true);
  });
});

describe("a session that began with a sign-in ticket", () => {
  const TWO = 2 * MINUTE;
  const setupTickets = async () => {
    const all = await setup();
    const shown = (provedAt: number, sessionAt: number, ticketUntil?: number) => all.serve({ do: "shown", clerkId: "ana", provedAt, sessionAt, ...(ticketUntil ? { ticketUntil } : {}) });
    return { ...all, shown };
  };

  it("is no proof by its beginning: not for a computer, and not for another ticket", async () => {
    const { ana, pair, which, yes, shown } = await setupTickets();
    const pc = await pair(ana, "Studio PC");
    await which(pc);
    expect(await shown(START, START - MINUTE, START + TWO)).toBe(true);
    for (const began of [START, START + 30_000, START + 110_000]) {
      expect(await yes(pc, began + 5_000, began)).toBe(false);
      expect(await shown(began + 5_000, began)).toBe(false);
      expect(await shown(began + 5_000, began, began + TWO)).toBe(false);
    }
    // Shown in it afterwards, it is one like any other.
    expect(await shown(START + 5 * MINUTE, START + 30_000)).toBe(true);
    expect(await yes(pc, START + 5 * MINUTE, START + 30_000)).toBe(true);
  });

  it("doesn't spoil the sign-in the ticket was given out on, nor one long after", async () => {
    const { shown } = await setupTickets();
    const signedIn = START - MINUTE;
    expect(await shown(signedIn, signedIn, START + TWO)).toBe(true);
    expect(await shown(signedIn, signedIn, START + TWO)).toBe(true);
    expect(await shown(START + 5 * MINUTE, START + 5 * MINUTE)).toBe(true);
  });

  it("stays known when another ticket is given out, for as long as its beginning would count", async () => {
    const { t, ana, shown } = await setupTickets();
    await shown(START, START - MINUTE, START + TWO);
    vi.setSystemTime(START + 9 * MINUTE);
    await shown(START + 9 * MINUTE, START - MINUTE, START + 11 * MINUTE);
    expect(await shown(START + 30_000, START + 30_000)).toBe(false);
    vi.setSystemTime(START + 60 * MINUTE);
    await shown(START + 60 * MINUTE, START - MINUTE, START + 62 * MINUTE);
    expect((await t.run((ctx) => ctx.db.get(ana)))?.signInTickets).toHaveLength(1);
  });

  it("is known too when Clerk made its ticket a moment later than it was noted", async () => {
    const { shown } = await setupTickets();
    await shown(START, START - MINUTE, START + TWO);
    const began = START + TWO + 20_000;
    expect(await shown(began, began)).toBe(false);
  });

  it("stays one line however many tickets are given out in a row, and one for nobody is refused", async () => {
    const { t, ana, serve, shown } = await setupTickets();
    for (let second = 0; second < 600; second += 60) {
      vi.setSystemTime(START + second * 1_000);
      await shown(START, START - MINUTE, START + second * 1_000 + TWO);
    }
    expect((await t.run((ctx) => ctx.db.get(ana)))?.signInTickets).toEqual([{ from: START, until: START + 540_000 + TWO }]);
    await expect(serve({ do: "shown", clerkId: "nobody", provedAt: START, sessionAt: START, ticketUntil: START + TWO })).rejects.toThrow("AUTH_ACCOUNT_REQUIRED");
  });

  it("of one person says nothing about another", async () => {
    const { serve, shown } = await setupTickets();
    await shown(START, START - MINUTE, START + TWO);
    expect(await serve({ do: "shown", clerkId: "ben", provedAt: START + 30_000, sessionAt: START + 30_000 })).toBe(true);
  });
});

describe("an asking", () => {
  it("stands for an hour", async () => {
    const { ana, pair, which, yes } = await setup();
    const pc = await pair(ana, "Studio PC");
    await which(pc);
    vi.setSystemTime(START + 61 * MINUTE);
    expect(await yes(pc, START + 61 * MINUTE)).toBe(false);
    await which(pc);
    expect(await yes(pc, START + 62 * MINUTE)).toBe(true);
  });
});
