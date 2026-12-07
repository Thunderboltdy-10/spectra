/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SIGN_IN_TTL_MS } from "./connectorSignIns";

const modules = import.meta.glob("./**/*.ts");
const make = () => convexTest(schema, modules);
type T = ReturnType<typeof make>;

async function seed(t: T, clerkId = "clerk_sign_in") {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("accounts", { clerkId, email: `${clerkId}@example.test`, emailVerified: true,
      name: "Sign in", status: "active", createdAt: now, updatedAt: now });
  });
}

const as = (t: T, clerkId: string) => t.withIdentity({ subject: clerkId, email: `${clerkId}@example.test`, emailVerified: true });
const token = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };
const grant = (externalId = "ms-1") => ({
  provider: "microsoft" as const, externalId, label: "pablo@example.test", email: "pablo@example.test", token,
  abilities: { files: "on" as const },
});
const connections = (t: T, accountId: Id<"accounts">) =>
  t.run((ctx) => ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", accountId)).collect());

describe("provider sign-ins that end in another browser", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("a recorded sign-in keeps the grant for the account that started it, once", async () => {
    const t = make();
    const accountId = await seed(t);
    await t.mutation(internal.connectorSignIns.start, { accountId, provider: "microsoft", codeHash: "h1", watch: "watch-word-123456" });
    const connectionId = await t.mutation(internal.connectorSignIns.finish, {
      codeHash: "h1", accountId, provider: "microsoft", sameBrowser: false, connection: grant(),
    });
    expect((await connections(t, accountId)).map((row) => row._id)).toEqual([connectionId]);
    // Used once: the same answer again (a replay) is refused.
    await expect(t.mutation(internal.connectorSignIns.finish, {
      codeHash: "h1", accountId, provider: "microsoft", sameBrowser: false, connection: grant("ms-2"),
    })).rejects.toThrow(/SIGN_IN_EXPIRED/);
    // The app's window that started it sees how it ended.
    const me = as(t, "clerk_sign_in");
    expect(await me.query(api.connectorSignIns.outcome, { watch: "watch-word-123456" })).toEqual({
      provider: "microsoft", outcome: "connected", connectionId,
    });
  });

  it("a sign-in past ten minutes, for another account or another provider, keeps nothing", async () => {
    const t = make();
    const accountId = await seed(t);
    const other = await seed(t, "clerk_other");
    await t.mutation(internal.connectorSignIns.start, { accountId, provider: "microsoft", codeHash: "h1" });
    await expect(t.mutation(internal.connectorSignIns.finish, {
      codeHash: "h1", accountId: other, provider: "microsoft", sameBrowser: false, connection: grant(),
    })).rejects.toThrow(/SIGN_IN_EXPIRED/);
    await expect(t.mutation(internal.connectorSignIns.finish, {
      codeHash: "h1", accountId, provider: "google", sameBrowser: false, connection: { ...grant(), provider: "google" },
    })).rejects.toThrow(/SIGN_IN_EXPIRED/);
    vi.setSystemTime(Date.now() + SIGN_IN_TTL_MS + 1);
    await expect(t.mutation(internal.connectorSignIns.finish, {
      codeHash: "h1", accountId, provider: "microsoft", sameBrowser: false, connection: grant(),
    })).rejects.toThrow(/SIGN_IN_EXPIRED/);
    expect(await connections(t, accountId)).toEqual([]);
    expect(await connections(t, other)).toEqual([]);
  });

  it("without a record only the browser that started it may finish it", async () => {
    const t = make();
    const accountId = await seed(t);
    await expect(t.mutation(internal.connectorSignIns.finish, {
      codeHash: "unknown", accountId, provider: "microsoft", sameBrowser: false, connection: grant(),
    })).rejects.toThrow(/SIGN_IN_EXPIRED/);
    await t.mutation(internal.connectorSignIns.finish, { codeHash: "unknown", accountId, provider: "microsoft", sameBrowser: true, connection: grant() });
    expect(await connections(t, accountId)).toHaveLength(1);
  });

  it("a cancelled sign-in is said to the window waiting on it, and only to its account", async () => {
    const t = make();
    const accountId = await seed(t);
    await seed(t, "clerk_other");
    await t.mutation(internal.connectorSignIns.start, { accountId, provider: "google", codeHash: "h2", watch: "watch-word-abcdef" });
    await t.mutation(internal.connectorSignIns.fail, { accountId, provider: "google", codeHash: "h2", outcome: "cancelled" });
    expect(await as(t, "clerk_sign_in").query(api.connectorSignIns.outcome, { watch: "watch-word-abcdef" }))
      .toEqual({ provider: "google", outcome: "cancelled", connectionId: null });
    expect(await as(t, "clerk_other").query(api.connectorSignIns.outcome, { watch: "watch-word-abcdef" })).toBeNull();
  });

  it("ended sign-ins go when the next one starts, and an account keeps at most eight open", async () => {
    const t = make();
    const accountId = await seed(t);
    for (let i = 0; i < 3; i += 1) await t.mutation(internal.connectorSignIns.start, { accountId, provider: "microsoft", codeHash: `old-${i}` });
    vi.setSystemTime(Date.now() + SIGN_IN_TTL_MS + 1);
    for (let i = 0; i < 10; i += 1) await t.mutation(internal.connectorSignIns.start, { accountId, provider: "microsoft", codeHash: `new-${i}` });
    const rows = await t.run((ctx) => ctx.db.query("connectorSignIns").collect());
    expect(rows.map((row) => row.codeHash)).toEqual(["new-2", "new-3", "new-4", "new-5", "new-6", "new-7", "new-8", "new-9"]);
  });
});
