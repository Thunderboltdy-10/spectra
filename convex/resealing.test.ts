/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { resealTable, TABLES, type Store } from "../scripts/ops/reseal";
import { lock, masterKeys, schoolSecretOwner, tokenOwner } from "../src/lib/master-key";
import { openTokens, sealTokens } from "../src/lib/connectors/crypto";
import { createState, readState } from "../src/lib/connectors/oauth-state";

/* Replacing the master key (docs/RUNBOOK.md, "Replacing keys"), the job itself against the real functions. */

const modules = import.meta.glob("./**/*.ts");
const OLD = Buffer.alloc(32, 7).toString("base64");
const NEW = Buffer.alloc(32, 9).toString("base64");
const under = (current: string, before = "") => {
  vi.stubEnv("SPECTRA_MASTER_ENCRYPTION_KEY", current);
  vi.stubEnv("SPECTRA_MASTER_ENCRYPTION_KEY_BEFORE", before);
};
afterEach(() => vi.unstubAllEnvs());

async function setup(connections: number) {
  under(OLD);
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    const schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    for (let index = 0; index < connections; index += 1)
      await ctx.db.insert("cloudConnections", {
        accountId, provider: "google", externalId: `drive-${index}`, label: "Google", state: "active", lastUsedAt: now, createdAt: now, updatedAt: now,
        token: sealTokens({ accessToken: `token-${index}` }, accountId, "google"),
      });
    await ctx.db.insert("githubAccounts", { accountId, login: "ana", email: "a@example.test", userId: 1, state: "active", connectedAt: now, token: sealTokens({ accessToken: "hub" }, accountId, "github") });
    await ctx.db.insert("secretRecords", {
      schoolId, purpose: "managebac-api-token", algorithm: "aes-256-gcm", fingerprint: "f", status: "active", label: "M", createdByAccountId: accountId, createdAt: now,
      ...lock("school-key", schoolSecretOwner(schoolId, "managebac-api-token"), 1),
    });
    return { accountId, schoolId };
  });
  const store: Store = {
    page: (table, cursor) => t.query(internal.resealing.page, { table, cursor }) as ReturnType<Store["page"]>,
    put: (table, rows) => t.mutation(internal.resealing.put, { table, rows }),
  };
  const connectionsNow = () => t.run((ctx) => ctx.db.query("cloudConnections").collect());
  const all = (write: boolean) => Promise.all(TABLES.map((table) => resealTable(store, table, masterKeys(), write)));
  return { t, store, connectionsNow, all, ...ids };
}

describe("replacing the master key", () => {
  it("counts first, then moves everything, and only the new key is needed afterwards", async () => {
    const { all, connectionsNow, accountId } = await setup(230);
    under(NEW, OLD);
    expect(openTokens((await connectionsNow())[0]!.token, accountId, "google").accessToken).toBe("token-0");
    expect((await all(false)).map(({ done, left }) => [done, left])).toEqual([[0, 230], [0, 1], [0, 1]]);
    expect((await all(true)).map(({ done, left, unreadable }) => [done, left, unreadable.length])).toEqual([[230, 0, 0], [1, 0, 0], [1, 0, 0]]);
    under(NEW);
    const rows = await connectionsNow();
    expect(rows.map((row) => openTokens(row.token, accountId, "google").accessToken)).toEqual(rows.map((_, index) => `token-${index}`));
    expect((await all(true)).map(({ done, left }) => [done, left])).toEqual([[230, 0], [1, 0], [1, 0]]);
    under(OLD);
    expect(() => openTokens(rows[0]!.token, accountId, "google")).toThrow("CONNECTION_REVOKED");
  });

  it("goes on where it was stopped", async () => {
    const { store, all, connectionsNow } = await setup(150);
    under(NEW, OLD);
    let puts = 0;
    const stopped: Store = { ...store, put: (table, rows) => (puts++ ? Promise.reject(new Error("stopped")) : store.put(table, rows)) };
    await expect(resealTable(stopped, "cloudConnections", masterKeys(), true)).rejects.toThrow("stopped");
    expect((await all(false))[0]).toMatchObject({ done: 100, left: 50 });
    const before = (await connectionsNow())[0]!.token.ciphertext;
    expect((await all(true))[0]).toMatchObject({ done: 150, left: 0 });
    expect((await connectionsNow())[0]!.token.ciphertext).toBe(before);
  });

  it("never puts an old token over one renewed meanwhile, and says it is left", async () => {
    const { t, store, connectionsNow, accountId } = await setup(2);
    under(NEW, OLD);
    const renewing: Store = {
      ...store,
      put: async (table, rows) => {
        const [first] = await connectionsNow();
        await t.run((ctx) => ctx.db.patch(first!._id, { token: sealTokens({ accessToken: "renewed" }, accountId, "google") }));
        return store.put(table, rows);
      },
    };
    expect(await resealTable(renewing, "cloudConnections", masterKeys(), true)).toMatchObject({ done: 1, left: 1 });
    expect(openTokens((await connectionsNow())[0]!.token, accountId, "google").accessToken).toBe("renewed");
  });

  it("leaves what no key opens as it is, and names its row", async () => {
    const { t, all, connectionsNow, accountId } = await setup(1);
    const [row] = await connectionsNow();
    const foreign = lock("{}", tokenOwner(accountId, "google"), 1, Buffer.alloc(32, 1));
    await t.run((ctx) => ctx.db.patch(row!._id, { token: foreign }));
    under(NEW, OLD);
    expect((await all(true))[0]).toEqual({ done: 0, left: 0, unreadable: [row!._id] });
    expect((await connectionsNow())[0]!.token).toEqual(foreign);
  });

  it("finishes a sign-in that started under the old key", () => {
    under(OLD);
    const { state, nonce } = createState({ accountId: "a", provider: "google", returnTo: "/x" });
    under(NEW, OLD);
    expect(readState(state, nonce, "google")).toMatchObject({ accountId: "a", returnTo: "/x" });
    under(NEW);
    expect(readState(state, nonce, "google")).toBeNull();
  });
});
