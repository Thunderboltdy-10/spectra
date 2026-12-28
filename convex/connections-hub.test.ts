/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { abilityStates, defaultNickname, nextColour } from "./connectionsShared";
import { observeDatabase } from "../scripts/perf-read-ledger";

/*
 * Connections (docs/workspace/03): each account's name, colour and
 * abilities, Sync now for a whole account, Disconnect with its files kept or
 * moved to Trash, the one Activity feed, the School card and the push
 * channels the events Worker feeds.
 */

const modules = import.meta.glob("./**/*.ts");
const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };

function setup() {
  const t = convexTest(schema, modules);
  return t;
}
type T = ReturnType<typeof setup>;

async function seed(t: T, provider: "google" | "microsoft" | "notion" = "google") {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Hub School", slug: `hub-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const clerkId = `clerk_hub_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "hub@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider, externalId: `ext-${provider}`, label: "Ana", email: "ana@school.example", token: TOKEN, state: "active",
      nickname: defaultNickname(provider, "ana@school.example", "Ana"), colour: "blue", abilities: { files: "on" },
      lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { schoolId, accountId, clerkId, connectionId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "hub@example.test", emailVerified: true });
  const connection = () => t.run((ctx) => ctx.db.get(ids.connectionId));
  return { ...ids, me, connection };
}

/** A work linked through the connection, as the import route leaves it. */
async function linked(world: Awaited<ReturnType<typeof seed>>, title: string, externalId: string) {
  const { artifactId } = (await world.me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title } as never)) as { artifactId: Id<"spectraArtifacts"> };
  await world.me.mutation(api.cloudConnections.link, { workId: artifactId, connectionId: world.connectionId, kind: "google_doc", externalId, externalTitle: title });
  return artifactId;
}

describe("the shared rules", () => {
  it("names a new account after its provider and domain", () => {
    expect(defaultNickname("google", "ana@gmail.com", "Ana")).toBe("Google · personal");
    expect(defaultNickname("microsoft", "ana@ib-school.org", "Ana")).toBe("Microsoft · ib-school");
    expect(defaultNickname("google", undefined, "Ana")).toBe("Google");
    expect(defaultNickname("notion", undefined, "Ana's workspace")).toBe("Ana's workspace");
  });

  it("gives out colours nobody uses first, then the least used", () => {
    expect(nextColour([])).toBe("blue");
    expect(nextColour(["blue", "green"])).toBe("violet");
    expect(nextColour(["blue", "green", "violet", "orange", "red", "yellow", "blue"])).toBe("green");
  });

  it("reads an old row as files on, and every other ability as off", () => {
    expect(abilityStates({ provider: "google", abilities: undefined })).toEqual({ files: "on", calendar: "off", mail: "off", tasks: "off" });
    expect(abilityStates({ provider: "notion", abilities: { files: "on" } })).toEqual({ files: "on", calendar: "off", mail: "off", tasks: "off" });
  });
});

describe("each account", () => {
  it("takes a name, and an empty one goes back to the one Spectra gave it", async () => {
    const world = await seed(setup());
    await world.me.mutation(api.cloudConnections.rename, { connectionId: world.connectionId, nickname: "  School   Drive " });
    expect((await world.connection())?.nickname).toBe("School Drive");
    await world.me.mutation(api.cloudConnections.rename, { connectionId: world.connectionId, nickname: "   " });
    expect((await world.connection())?.nickname).toBe("Google · school");
  });

  it("takes one of the six colours and nothing else", async () => {
    const world = await seed(setup());
    await world.me.mutation(api.cloudConnections.setColour, { connectionId: world.connectionId, colour: "violet" });
    expect((await world.connection())?.colour).toBe("violet");
    await expect(world.me.mutation(api.cloudConnections.setColour, { connectionId: world.connectionId, colour: "pink" })).rejects.toThrow(/CONNECTION_COLOUR_INVALID/);
  });

  it("switches files off at once and on again with the grant it kept; a new ability asks the provider", async () => {
    const world = await seed(setup());
    expect(await world.me.mutation(api.cloudConnections.setAbility, { connectionId: world.connectionId, ability: "files", on: false })).toEqual({ status: "off" });
    expect((await world.connection())?.abilities?.files).toBeUndefined();
    expect(await world.me.mutation(api.cloudConnections.setAbility, { connectionId: world.connectionId, ability: "files", on: true })).toEqual({ status: "on" });
    expect((await world.connection())?.abilities?.files).toBe("on");
    expect(await world.me.mutation(api.cloudConnections.setAbility, { connectionId: world.connectionId, ability: "mail", on: true })).toEqual({ status: "consent" });
    expect((await world.connection())?.abilities?.mail).toBe("needs_permission");
  });

  it("is only ever changed by the person it belongs to", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t);
    await expect(other.me.mutation(api.cloudConnections.rename, { connectionId: world.connectionId, nickname: "Mine" })).rejects.toThrow(/CONNECTION_NOT_FOUND/);
    await expect(other.me.mutation(api.cloudConnections.syncConnection, { connectionId: world.connectionId })).rejects.toThrow(/CONNECTION_NOT_FOUND/);
  });

  it("shows its name, colour and abilities in the overview", async () => {
    const world = await seed(setup());
    const { connections } = await world.me.query(api.cloudConnections.overview, {});
    expect(connections[0]).toMatchObject({ nickname: "Google · school", colour: "blue", abilities: { files: "on", calendar: "off", mail: "off" }, linked: 0 });
  });
});

describe("Sync now for an account", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("sends every link of the account now", async () => {
    const world = await seed(setup());
    await linked(world, "Essay", "doc-00000001");
    await linked(world, "Lab", "doc-00000002");
    expect(await world.me.mutation(api.cloudConnections.syncConnection, { connectionId: world.connectionId })).toEqual({ sent: 2, looking: 0 });
    const rows = await setupRows(world);
    expect(rows.every((row) => row.state === "waiting" && row.pull && row.push)).toBe(true);
  });

  it("asks for a sign-in first when the account is signed out", async () => {
    const t = setup();
    const world = await seed(t);
    await t.run((ctx) => ctx.db.patch(world.connectionId, { state: "revoked" }));
    await expect(world.me.mutation(api.cloudConnections.syncConnection, { connectionId: world.connectionId })).rejects.toThrow(/CONNECTION_REVOKED/);
  });
});

/** Every link of the account as Activity shows it. */
async function setupRows(world: Awaited<ReturnType<typeof seed>>) {
  return (await world.me.query(api.cloudConnections.activity, {})).rows;
}

describe("Activity", () => {
  it("lists every link, newest change first, with its work's title and account", async () => {
    const t = setup();
    const world = await seed(t);
    const first = await linked(world, "Essay", "doc-00000001");
    const second = await linked(world, "Lab", "doc-00000002");
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("cloudBindings").collect();
      for (const row of rows) await ctx.db.patch(row._id, { syncedAt: row.workId === first ? 2_000 : 1_000 });
    });
    const { rows, more } = await world.me.query(api.cloudConnections.activity, {});
    expect(more).toBe(false);
    expect(rows.map((row) => row.title)).toEqual(["Essay", "Lab"]);
    expect(rows[1]).toMatchObject({ workId: second, connectionId: world.connectionId, kind: "google_doc", at: 1_000 });
  });

  it("shows nobody else's links", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t);
    await linked(world, "Essay", "doc-00000001");
    expect(await other.me.query(api.cloudConnections.activity, {})).toEqual({ rows: [], more: false });
  });
});

describe("Disconnect", () => {
  it("keeps the files as copies by default", async () => {
    const t = setup();
    const world = await seed(t);
    const workId = await linked(world, "Essay", "doc-00000001");
    await world.me.mutation(api.cloudConnections.disconnect, { connectionId: world.connectionId });
    expect((await world.connection())?.errorCode).toBe("DISCONNECTING");
    const work = await t.run((ctx) => ctx.db.get(workId));
    expect(work?.status).toBe("active");
    const node = await t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_kind_source_live", (q) => q.eq("kind", "work").eq("sourceId", String(workId)).eq("deletedAt", undefined)).first());
    expect(node).not.toBeNull();
    // Gone for the person at once.
    expect(await world.me.query(api.cloudConnections.mine, {})).toEqual([]);
  });

  it("moves the files to Trash when asked, where they can be restored", async () => {
    const t = setup();
    const world = await seed(t);
    const workId = await linked(world, "Essay", "doc-00000001");
    expect(await world.me.mutation(api.cloudConnections.disconnect, { connectionId: world.connectionId, remove: true })).toEqual({ removed: 1 });
    const live = await t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_kind_source_live", (q) => q.eq("kind", "work").eq("sourceId", String(workId)).eq("deletedAt", undefined)).first());
    expect(live).toBeNull();
    const links = await t.run((ctx) => ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", world.connectionId)).collect());
    expect(links).toEqual([]);
  });
});

describe("the School card", () => {
  it("is empty when the school has no ManageBac", async () => {
    const world = await seed(setup());
    expect(await world.me.query(api.managebac.connectionCard, {})).toBeNull();
  });

  it("says how the school's ManageBac stands for this person", async () => {
    const t = setup();
    const world = await seed(t);
    const integrationId = await t.run(async (ctx) => {
      const now = Date.now();
      const integrationId = await ctx.db.insert("schoolIntegrations", {
        schoolId: world.schoolId, provider: "managebac", baseUrl: "https://mb.example.test", authHeaderName: "X-API-Key", authScheme: "raw",
        status: "connected", tokenMode: "read_only", secretPurpose: "managebac-test", manifestVersion: 1,
        capabilityCoverage: { discovered: 1, verifiedReadable: 1, unverified: 0, failed: 0, quarantined: 0 },
        syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
        freshnessSlaMinutes: 60, requestBudgetPerMinute: 30, bootstrapVersion: 1,
        createdByAccountId: world.accountId, updatedByAccountId: world.accountId, createdAt: now, updatedAt: now,
      } as never);
      return integrationId;
    });
    expect(await world.me.query(api.managebac.connectionCard, {})).toMatchObject({ status: "connected", running: false, failed: false, classes: 0, toReview: 0 });
    const ran = (errorCode: string) => t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("externalSyncRuns", {
        schoolId: world.schoolId, accountId: world.accountId, integrationId, kind: "manual", syncKind: "dropbox_files", status: "failed", errorCode, trigger: "user", stage: "complete", capabilityIds: [],
        counts: { fetched: 0, created: 0, updated: 0, unchanged: 0, tombstoned: 0, projected: 0, skipped: 0, quarantined: 0, conflicts: 0, errors: 0 }, attemptCount: 1, nextAttemptAt: now, createdAt: now, updatedAt: now,
      } as never);
    });
    // A kind the school's key was never given asks nothing of anyone; a real failure does.
    await ran("INTEGRATION_PERMISSION_DENIED");
    expect(await world.me.query(api.managebac.connectionCard, {})).toMatchObject({ failed: false });
    await ran("INTEGRATION_SYNC_FAILED");
    expect(await world.me.query(api.managebac.connectionCard, {})).toMatchObject({ failed: true });
  });
});

describe("push channels", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const DAY = 86_400_000;

  it("keeps one channel per connection and resource; a new one replaces the old", async () => {
    const t = setup();
    const world = await seed(t);
    await t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability: "files", resource: "drive", channelId: "ch-1", expiresAt: Date.now() + DAY });
    await t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability: "files", resource: "drive", channelId: "ch-2", expiresAt: Date.now() + 2 * DAY });
    const rows = await t.run((ctx) => ctx.db.query("providerChannels").collect());
    expect(rows.map((row) => row.channelId)).toEqual(["ch-2"]);
  });

  it("turns a batch of pings into one scan per connection, and counts them on the channel", async () => {
    const t = setup();
    const world = await seed(t);
    await t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability: "files", resource: "drive", channelId: "ch-1", expiresAt: Date.now() + DAY });
    const event = { provider: "google", key: world.connectionId, ability: "files", resource: "drive", connectionId: world.connectionId, channelId: "ch-1" };
    const answer = await t.mutation(internal.providerChannels.batch, { events: [event, event], pings: 12 });
    expect(answer).toMatchObject({ ok: true, scans: 1 });
    expect((await world.connection())?.changesDueAt).toBe(Date.now());
    const [channel] = await t.run((ctx) => ctx.db.query("providerChannels").collect());
    expect(channel).toMatchObject({ batches: 2, pings: 12, version: 2 });
    // Another batch a moment later doesn't ask again.
    vi.setSystemTime(Date.now() + 1_000);
    expect(await t.mutation(internal.providerChannels.batch, { events: [event], pings: 1 })).toMatchObject({ scans: 0 });
  });

  it("ignores events for a connection that's signed out or someone else's provider", async () => {
    const t = setup();
    const world = await seed(t);
    const wrong = { provider: "microsoft", key: world.connectionId, ability: "files", resource: "drive", connectionId: world.connectionId };
    expect(await t.mutation(internal.providerChannels.batch, { events: [wrong], pings: 1 })).toMatchObject({ scans: 0 });
    await t.run((ctx) => ctx.db.patch(world.connectionId, { state: "revoked" }));
    const right = { ...wrong, provider: "google" };
    expect(await t.mutation(internal.providerChannels.batch, { events: [right], pings: 1 })).toMatchObject({ scans: 0 });
  });

  it("renews channels that end within a day for connections used this week", async () => {
    const t = setup();
    const world = await seed(t);
    await t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability: "files", resource: "drive", channelId: "soon", expiresAt: Date.now() + DAY / 2 });
    expect(await t.mutation(internal.providerChannels.renew, {})).toMatchObject({ renewed: 1, lapsed: 0 });
    vi.setSystemTime(Date.now() + DAY);
    expect(await t.mutation(internal.providerChannels.renew, {})).toMatchObject({ renewed: 1, lapsed: 1 });
    const [row] = await t.run((ctx) => ctx.db.query("providerChannels").collect());
    expect(row?.state).toBe("lapsed");
  });

  it("asks again on each run for a channel that lapsed while the app was out, and forgets one that is switched off", async () => {
    const t = setup();
    const world = await seed(t);
    const store = (ability: "files" | "mail") => t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability, resource: ability, channelId: ability, expiresAt: Date.now() + DAY / 2 });
    await store("files");
    await store("mail");
    vi.setSystemTime(Date.now() + DAY);
    await t.mutation(internal.providerChannels.renew, {});
    expect(await t.mutation(internal.providerChannels.renew, { state: "lapsed" })).toMatchObject({ renewed: 1 });
    expect(await t.mutation(internal.providerChannels.renew, { state: "lapsed" })).toMatchObject({ renewed: 1 });
    // Mail is off on this account.
    expect((await t.run((ctx) => ctx.db.query("providerChannels").collect())).map((row) => row.ability)).toEqual(["files"]);
  });

  it("lets the channels of someone who is away lapse without renewing them", async () => {
    const t = setup();
    const world = await seed(t);
    await t.run(async (ctx) => {
      const { accountId } = (await ctx.db.get(world.connectionId))!;
      await ctx.db.patch(accountId, { lastSeenAt: Date.now() - 4 * DAY });
    });
    await t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability: "files", resource: "drive", channelId: "idle", expiresAt: Date.now() + DAY / 2 });
    expect(await t.mutation(internal.providerChannels.renew, {})).toMatchObject({ renewed: 0 });
  });
});

describe("read budgets", () => {
  it("renewal reads only channels due, through its index", async () => {
    const t = setup();
    const world = await seed(t);
    const now = Date.now();
    for (let n = 0; n < 6; n += 1)
      await t.mutation(internal.providerChannels.store, { connectionId: world.connectionId, ability: "calendar", resource: `cal-${n}`, channelId: `c-${n}`, expiresAt: now + (n < 2 ? 3_600_000 : 5 * 86_400_000) });
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const due = await observer.db.query("providerChannels").withIndex("by_state_expiry", (q) => q.eq("state", "active").lt("expiresAt", now + 86_400_000)).take(100);
      return { due: due.length, snapshot: observer.snapshot() };
    });
    expect(measured.due).toBe(2);
    expect(measured.snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0)).toBe(2);
    expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });

  it("a connection's channels are read through its own index", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t);
    for (const [owner, n] of [[world, 1], [world, 2], [other, 3]] as const)
      await t.mutation(internal.providerChannels.store, { connectionId: owner.connectionId, ability: "files", resource: `r-${n}`, channelId: `x-${n}`, expiresAt: Date.now() + 86_400_000 });
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const rows = await observer.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", world.connectionId)).take(50);
      return { rows: rows.length, snapshot: observer.snapshot() };
    });
    expect(measured.rows).toBe(2);
    expect(measured.snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0)).toBe(2);
  });
});
