/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { DAY_MS, FLAP_LIMIT, LATE_SPREAD_MS, LINK_PACE, RETURN_PULLS, turned, OFFLINE_RETRY_MS, PULL_IDLE_MS, PUSH_IDLE_MS, noteCloudChange, untrashAtSource } from "./cloudSyncShared";
import { PERSON_SYNCS_PER_WEEK } from "../shared/sync-protocol";
import { AWAY_AFTER_MS } from "../shared/away";

const modules = import.meta.glob("./**/*.ts");
const make = () => convexTest(schema, modules);
type T = ReturnType<typeof make>;

const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };

async function seed(t: T, options: { kind?: "notion_page" | "google_doc"; botId?: string } = {}) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Cloud", slug: `cloud-${crypto.randomUUID()}`, verifiedDomains: [],
      status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "clerk_cloud", email: "cloud@example.test", emailVerified: true,
      name: "Cloud", status: "active", createdAt: now, updatedAt: now });
    const workId = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey: "document",
      title: "Notes", content: { blocks: [] }, contentHash: "a", tags: [], status: "active", cloudBound: true, createdAt: now, updatedAt: now });
    const notion = (options.kind ?? "notion_page") === "notion_page";
    const connectionId = await ctx.db.insert("cloudConnections", { accountId, provider: notion ? "notion" : "google",
      externalId: "workspace-1", label: "Pablo's Notion", botId: options.botId ?? "bot-1", token: TOKEN, state: "active",
      channelId: "channel-1", lastUsedAt: now, createdAt: now, updatedAt: now });
    const bindingId = await ctx.db.insert("cloudBindings", { workId, accountId, connectionId, provider: notion ? "notion" : "google",
      kind: options.kind ?? "notion_page", externalId: "abcdef0123456789abcdef0123456789", pull: false, push: false,
      state: "settled", generation: 1, changedAt: now, dueAt: now, attempts: 0, createdAt: now, updatedAt: now });
    return { accountId, workId, connectionId, bindingId };
  });
}

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** The seeded person, signed in, as a member of the work's school. */
async function member(t: T, workId: Id<"spectraArtifacts">) {
  await t.run(async (ctx) => {
    const work = (await ctx.db.get(workId))!;
    const now = Date.now();
    await ctx.db.insert("schoolMemberships", { accountId: work.ownerAccountId, schoolId: work.schoolId!, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
  });
  return t.withIdentity({ subject: "clerk_cloud", email: "cloud@example.test", emailVerified: true });
}
const row = (t: T, id: Id<"cloudBindings">) => t.run((ctx) => ctx.db.get(id));
const edit = (t: T, workId: Id<"spectraArtifacts">) => t.run((ctx) => noteCloudChange(ctx, workId));

describe("cloud links keep a work and its Notion page or Google file together", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("sends many Spectra edits as one sync once the work is quiet", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(2_000);
    await edit(t, workId);
    later(4_000);
    await edit(t, workId);
    expect(await row(t, bindingId)).toMatchObject({ push: true, state: "waiting", generation: 3 });
    expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toMatchObject({ state: "early" });
    later(PUSH_IDLE_MS);
    expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toMatchObject({ state: "sending" });
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 3, ok: true })).toMatchObject({ state: "done" });
    expect(await row(t, bindingId)).toMatchObject({ state: "settled", push: false, pull: false });
  });

  it("runs again when the work changed during a sync", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(PUSH_IDLE_MS + 1);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    later(1_000);
    await edit(t, workId);
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: true })).toMatchObject({ state: "continuing" });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", push: true });
  });

  it("drops Notion events made by its own bot and pulls the others quickly", async () => {
    const t = make();
    const { bindingId } = await seed(t, { botId: "bot-1" });
    const event = { type: "page.content_updated", pageId: "abcdef01-2345-6789-abcd-ef0123456789", workspaceId: "workspace-1" };
    expect(await t.mutation(internal.cloudSync.notionEvent, { ...event, authors: [{ id: "bot-1", type: "bot" }] })).toEqual({ flagged: 0 });
    expect(await row(t, bindingId)).toMatchObject({ state: "settled" });
    expect(await t.mutation(internal.cloudSync.notionEvent, { ...event, authors: [{ id: "person-1", type: "person" }] })).toEqual({ flagged: 1 });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", pull: true, push: false });
    later(PULL_IDLE_MS);
    expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toMatchObject({ state: "sending" });
  });

  it("passes over what is pushed for someone away, and starts from now on when they are back", async () => {
    const t = make();
    const { workId, bindingId, connectionId, accountId } = await seed(t, { kind: "google_doc" });
    const me = await member(t, workId);
    await t.run((ctx) => ctx.db.patch(connectionId, { changesScannedAt: Date.now(), changesPageToken: "p1" }));
    const ping = { channelId: "channel-1", token: String(connectionId), state: "change" };
    later(AWAY_AFTER_MS + 1);
    expect(await t.mutation(internal.cloudSync.googlePing, ping)).toEqual({ status: "away" });
    const batch = { events: [{ provider: "google", ability: "files", key: String(connectionId), connectionId: String(connectionId), channelId: "channel-1" }], pings: 3 };
    expect(await t.mutation(internal.providerChannels.batch, batch)).toMatchObject({ scans: 0 });
    // Back: the drive is asked once, and only the first few of what changed are read now.
    expect(await me.mutation(api.cloudConnections.catchUp, {})).toEqual({ asked: 1 });
    expect((await t.run((ctx) => ctx.db.get(accountId)))?.lastSeenAt).toBe(Date.now());
    const more = await t.run(async (ctx) => {
      const { _id, _creationTime, ...link } = (await ctx.db.get(bindingId))!;
      void _id; void _creationTime;
      return Promise.all(Array.from({ length: RETURN_PULLS + 5 }, async (_, index) => {
        await ctx.db.insert("cloudBindings", { ...link, externalId: `file-${index}` });
        return `file-${index}`;
      }));
    });
    const changes = more.map((fileId) => ({ fileId, version: "2" }));
    expect(await t.mutation(internal.cloudSync.flagChanges, { connectionId, pageToken: "p2", changes })).toMatchObject({ flagged: RETURN_PULLS });
    // From then on everything that moves is read.
    expect(await t.mutation(internal.cloudSync.flagChanges, { connectionId, pageToken: "p3", changes: changes.slice(RETURN_PULLS) })).toMatchObject({ flagged: 5 });
    expect(await t.mutation(internal.cloudSync.googlePing, { ...ping })).toMatchObject({ status: "scanning" });
  });

  it("spreads the turns that all came due while Spectra was down", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(2 * 60 * 60_000);
    expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toEqual({ state: "late" });
    expect((await row(t, bindingId))!.dueAt).toBeLessThanOrEqual(Date.now() + LATE_SPREAD_MS);
    later(LATE_SPREAD_MS);
    // Asked by the person, or its spread turn come: it goes.
    expect(await t.mutation(internal.cloudSync.claim, { bindingId, manual: true })).toEqual({ state: "sending" });
  });

  it("follows the link's timing: only Sync now when it is manual, opens and edits when on save and open", async () => {
    const t = make();
    const { accountId, workId, bindingId } = await seed(t);
    const choose = (timing: "manual" | "on-save-open") => t.run(async (ctx) => {
      const existing = await ctx.db.query("syncPolicies").withIndex("by_account_scope", (q) => q.eq("accountId", accountId).eq("scopeKind", "item").eq("scopeId", String(workId))).unique();
      if (existing) return ctx.db.patch(existing._id, { timing });
      await ctx.db.insert("syncPolicies", { accountId, scopeKind: "item", scopeId: String(workId), preset: "both", contentDirection: "bidirectional",
        discovery: "explicit", structure: "independent", cloudContent: "full", includeGlobs: [], excludeGlobs: [], timing,
        protectedOriginal: false, createdAt: Date.now(), updatedAt: Date.now() });
    });
    const event = { type: "page.content_updated", pageId: "abcdef0123456789abcdef0123456789", workspaceId: "workspace-1", authors: [] };
    await choose("manual");
    await edit(t, workId);
    await t.mutation(internal.cloudSync.notionEvent, event);
    expect(await row(t, bindingId)).toMatchObject({ state: "settled", pull: false, push: false });
    await choose("on-save-open");
    await t.mutation(internal.cloudSync.notionEvent, event);
    expect(await row(t, bindingId)).toMatchObject({ state: "settled", pull: false });
    await edit(t, workId);
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", push: true });
  });

  it("writes today's effective timing as each stored choice before enforcing it, and can put it back", async () => {
    const t = make();
    const { accountId, workId } = await seed(t);
    await t.run((ctx) => ctx.db.insert("syncPolicies", { accountId, scopeKind: "item", scopeId: String(workId), preset: "both",
      contentDirection: "bidirectional", discovery: "explicit", structure: "independent", cloudContent: "full", includeGlobs: [],
      excludeGlobs: [], timing: "manual", protectedOriginal: false, createdAt: Date.now(), updatedAt: Date.now() }));
    expect(await t.mutation(internal.syncPolicy.adoptEffectiveTiming, {})).toMatchObject({ done: true, scanned: 1, changed: 1 });
    const timing = () => t.run(async (ctx) => (await ctx.db.query("syncPolicies").first())?.timing);
    expect(await timing()).toBe("continuous");
    expect(await t.mutation(internal.syncPolicy.undoEffectiveTimingAdoption, { accountId })).toEqual({ restored: 1 });
    expect(await timing()).toBe("manual");
  });

  it("ignores another workspace's event for the same page id", async () => {
    const t = make();
    const { bindingId } = await seed(t);
    await t.mutation(internal.cloudSync.notionEvent, {
      type: "page.content_updated", pageId: "abcdef0123456789abcdef0123456789", workspaceId: "workspace-2", authors: [],
    });
    expect(await row(t, bindingId)).toMatchObject({ state: "settled" });
  });

  it("parks a deleted page, and a Spectra edit doesn't wake it; Notion undeleting it does", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    const page = { pageId: "abcdef0123456789abcdef0123456789", workspaceId: "workspace-1", authors: [] };
    await t.mutation(internal.cloudSync.notionEvent, { ...page, type: "page.deleted" });
    // In Notion's trash: the link rests and the artifact goes to Spectra's Trash with its content.
    expect(await row(t, bindingId)).toMatchObject({ state: "parked", lastError: "REMOTE_TRASHED" });
    await edit(t, workId);
    expect(await row(t, bindingId)).toMatchObject({ state: "parked", push: true });
    await t.mutation(internal.cloudSync.notionEvent, { ...page, type: "page.undeleted" });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", pull: true });
  });

  it("reads a deleted page one last time before it rests, and a restore in Spectra takes it out of the trash", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await t.run(async (ctx) => ctx.db.patch(bindingId, { baseStorageId: await ctx.storage.store(new Blob(["{}"])) }));
    const page = { pageId: "abcdef0123456789abcdef0123456789", workspaceId: "workspace-1", authors: [] };
    await t.mutation(internal.cloudSync.notionEvent, { ...page, type: "page.deleted" });
    // An edit made just before the delete may not be in yet: one read, nothing written.
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", pull: true });
    later(PULL_IDLE_MS + 1);
    expect(await t.mutation(internal.cloudSync.claim, { bindingId, manual: true })).toMatchObject({ state: "sending" });
    expect(await t.query(internal.cloudSync.context, { bindingId })).toMatchObject({ binding: { final: true } });
    // Deleted again while reading: nothing new happens.
    await t.mutation(internal.cloudSync.notionEvent, { ...page, type: "page.deleted" });
    const reading = await row(t, bindingId);
    expect(reading).toMatchObject({ state: "sending" });
    // Whatever the read found (or a failed read), the link then rests.
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: reading!.generation, ok: false, error: "REMOTE_GONE: x" }))
      .toMatchObject({ state: "parked" });
    expect(await row(t, bindingId)).toMatchObject({ state: "parked", lastError: "REMOTE_TRASHED", pull: false });

    // Restored from Spectra's Trash: out of Notion's trash first, kept through a failed try.
    expect(await t.run((ctx) => untrashAtSource(ctx, workId))).toBe(1);
    later(PULL_IDLE_MS + 1);
    await t.mutation(internal.cloudSync.claim, { bindingId, manual: true });
    expect(await t.query(internal.cloudSync.context, { bindingId })).toMatchObject({ binding: { untrash: true } });
    let current = await row(t, bindingId);
    await t.mutation(internal.cloudSync.finish, { bindingId, generation: current!.generation, ok: false, error: "fetch failed" });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", lastError: "REMOTE_TRASHED_RESTORING" });
    later(30_001);
    await t.mutation(internal.cloudSync.claim, { bindingId, manual: true });
    current = await row(t, bindingId);
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: current!.generation, ok: true })).toMatchObject({ state: "done" });
    const settled = await row(t, bindingId);
    expect(settled).toMatchObject({ state: "settled" });
    expect(settled!.lastError).toBeUndefined();
  });

  it("reads a link once more when the person disconnects, then leaves the artifact as a copy", async () => {
    const t = make();
    const { workId, bindingId, connectionId } = await seed(t);
    await t.run(async (ctx) => ctx.db.patch(bindingId, { baseStorageId: await ctx.storage.store(new Blob(["{}"])) }));
    const owner = await member(t, workId);
    expect(await owner.mutation(api.cloudConnections.disconnect, { connectionId })).toEqual({ removed: 1 });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", lastError: "REMOTE_LAST_COPY", pull: true, push: false });
    // The connection waits for its last read, which writes nothing.
    expect(await t.mutation(internal.cloudSync.finishDisconnect, { connectionId })).toEqual({ done: false });
    expect(await t.mutation(internal.cloudSync.claim, { bindingId, manual: true })).toMatchObject({ state: "sending" });
    expect(await t.query(internal.cloudSync.context, { bindingId })).toMatchObject({ binding: { final: true } });
    // An edit in Spectra meanwhile doesn't turn the read into a write.
    await edit(t, workId);
    const reading = await row(t, bindingId);
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: reading!.sentGeneration!, ok: true })).toMatchObject({ state: "given-up" });
    expect(await row(t, bindingId)).toBeNull();
    expect(await t.mutation(internal.cloudSync.finishDisconnect, { connectionId })).toEqual({ done: true });
    const left = await t.run(async (ctx) => ({ work: await ctx.db.get(workId), connection: await ctx.db.get(connectionId) }));
    expect(left.connection).toBeNull();
    expect(left.work).toMatchObject({ status: "active", title: "Notes" });
    expect(left.work!.cloudBound).toBeUndefined();
  });

  it("lets a stuck last read go after the wait, and turns links with no access for 30 days into copies", async () => {
    const t = make();
    const first = await seed(t);
    await t.run(async (ctx) => ctx.db.patch(first.bindingId, { baseStorageId: await ctx.storage.store(new Blob(["{}"])) }));
    const owner = await member(t, first.workId);
    await owner.mutation(api.cloudConnections.disconnect, { connectionId: first.connectionId });
    expect(await t.mutation(internal.cloudSync.finishDisconnect, { connectionId: first.connectionId, force: true })).toEqual({ done: true });
    expect(await row(t, first.bindingId)).toBeNull();

    // A second Notion account that lost access: its link rests, then becomes a copy.
    const { workId, bindingId, connectionId } = await t.run(async (ctx) => {
      const now = Date.now();
      const work = (await ctx.db.get(first.workId))!;
      const { _id: _work, _creationTime: _workTime, ...workFields } = work;
      const workId = await ctx.db.insert("spectraArtifacts", { ...workFields, title: "Essay", cloudBound: true });
      const connectionId = await ctx.db.insert("cloudConnections", { accountId: first.accountId, provider: "notion",
        externalId: "workspace-2", label: "School Notion", botId: "bot-2", token: TOKEN, state: "revoked", errorCode: "invalid_grant",
        lastUsedAt: now, createdAt: now, updatedAt: now });
      const bindingId = await ctx.db.insert("cloudBindings", { workId, accountId: first.accountId, connectionId, provider: "notion",
        kind: "notion_page", externalId: "fedcba9876543210fedcba9876543210", pull: false, push: false, lastError: "CONNECTION_REVOKED",
        state: "parked", generation: 1, changedAt: now, dueAt: now, attempts: 0, createdAt: now, updatedAt: now });
      return { workId, bindingId, connectionId };
    });
    later(29 * DAY_MS);
    await t.mutation(internal.cloudSync.daily, {});
    expect(await row(t, bindingId)).not.toBeNull();
    later(2 * DAY_MS);
    expect(await t.mutation(internal.cloudSync.daily, {})).toMatchObject({ removed: 1 });
    expect(await row(t, bindingId)).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(workId))).toMatchObject({ status: "active" });
    const notices = await t.run((ctx) => ctx.db.query("needsYou").collect());
    expect(notices).toEqual([expect.objectContaining({ causeKey: `copied:${connectionId}`, title: "1 synced file from Notion became a copy" })]);
    // Read: it goes.
    expect(await owner.mutation(api.sourceDeletes.settleHeld, { needsYouId: notices[0]!._id, choice: "keep-held" })).toEqual({ settled: true });
    expect(await t.run((ctx) => ctx.db.query("needsYou").collect())).toEqual([]);
  });

  it("syncs a file written all day less often, never not at all", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    for (let send = 0; send < LINK_PACE.hour; send += 1) {
      await edit(t, workId);
      later(PUSH_IDLE_MS + 1);
      await t.mutation(internal.cloudSync.claim, { bindingId });
      const current = await row(t, bindingId);
      await t.mutation(internal.cloudSync.finish, { bindingId, generation: current!.generation, ok: true });
    }
    await edit(t, workId);
    const waiting = await row(t, bindingId);
    expect(waiting!.dueAt).toBe(waiting!.sentAt! + LINK_PACE.gapsMs[0]);
    vi.setSystemTime(waiting!.dueAt);
    expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toMatchObject({ state: "sending" });
  });

  it("a big first day runs at full speed; a week far past it takes turns, and Sync now never waits", async () => {
    const t = make();
    const { workId, bindingId, connectionId, accountId } = await seed(t);
    const day = new Date(Date.now()).toISOString().slice(0, 10);
    const rowId = await t.run((ctx) => ctx.db.insert("connectorDailySends", { accountId, day, sends: PERSON_SYNCS_PER_WEEK - 1 }));
    const sync = async () => {
      await edit(t, workId);
      later(PUSH_IDLE_MS + 1);
      return t.mutation(internal.cloudSync.claim, { bindingId });
    };
    const done = async () => t.mutation(internal.cloudSync.finish, { bindingId, generation: (await row(t, bindingId))!.generation, ok: true });
    expect(await sync()).toMatchObject({ state: "sending" });
    await done();

    // Past the week's ease: it takes the next place in the line, two seconds on.
    expect(await sync()).toMatchObject({ state: "limited" });
    const waiting = (await row(t, bindingId))!;
    expect(waiting).toMatchObject({ state: "waiting", lastError: "SYNC_BUDGET", dueAt: Date.now() + 2_000 });
    expect((await t.run((ctx) => ctx.db.get(connectionId)))!.paceAt).toBe(waiting.dueAt);
    const user = await member(t, workId);
    const [place] = (await user.query(api.cloudConnections.overview, {})).connections;
    expect(place.waitingUntil).toBe(waiting.dueAt);
    // Its turn comes: it goes, whatever the week holds by then.
    await t.run((ctx) => ctx.db.patch(rowId, { sends: 10 * PERSON_SYNCS_PER_WEEK }));
    vi.setSystemTime(waiting.dueAt);
    expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toMatchObject({ state: "sending" });
    await done();

    // Far past it the turns are a minute apart. The person's own Sync now goes straight through.
    expect(await sync()).toMatchObject({ state: "limited" });
    expect((await row(t, bindingId))!.dueAt).toBe(Date.now() + 60_000);
    await t.run((ctx) => ctx.db.patch(bindingId, { dueAt: Date.now() }));
    expect(await t.mutation(internal.cloudSync.claim, { bindingId, manual: true })).toMatchObject({ state: "sending" });
    expect((await row(t, bindingId))!.lastError).toBeUndefined();
    await done();

    // A quiet week later nothing waits.
    later(8 * DAY_MS);
    expect(await sync()).toMatchObject({ state: "sending" });
  });

  it("pauses a link that keeps turning between the two sides, until Sync now", async () => {
    let flaps: ReturnType<typeof turned> = turned({}, "pull", Date.now());
    for (let turn = 0; turn <= FLAP_LIMIT; turn += 1) flaps = turned({ ...flaps }, turn % 2 ? "pull" : "push", Date.now());
    expect(flaps.flaps).toBe(FLAP_LIMIT + 1);
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(PUSH_IDLE_MS + 1);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    await t.run((ctx) => ctx.db.patch(bindingId, { ...flaps }));
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: true })).toMatchObject({ state: "parked" });
    expect(await row(t, bindingId)).toMatchObject({ state: "parked", lastError: "FLAPPING", note: expect.stringContaining("kept changing") });
    const user = await member(t, workId);
    await user.mutation(api.cloudConnections.syncNow, { workId });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", flaps: 0 });
  });

  it("backs off on failures, waits out a provider's rate limit, and parks on a revoked connection", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(PUSH_IDLE_MS + 1);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: false, error: "fetch failed" }))
      .toMatchObject({ state: "retrying" });
    expect(await row(t, bindingId)).toMatchObject({ attempts: 1 });
    later(30_001);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: false, error: "RATE_LIMITED:120" }))
      .toMatchObject({ state: "retrying" });
    const limited = await row(t, bindingId);
    expect(limited).toMatchObject({ attempts: 1 });
    expect(limited!.dueAt).toBe(Date.now() + 120_000);
    later(120_001);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: false, error: "CONNECTION_REVOKED" }))
      .toMatchObject({ state: "parked" });
  });

  it("waits out days of Spectra's own server refusing, without parking, and sends once it is back", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(PUSH_IDLE_MS + 1);
    let calls = 0;
    const until = Date.now() + 2 * DAY_MS;
    while (Date.now() < until) {
      expect(await t.mutation(internal.cloudSync.claim, { bindingId })).toMatchObject({ state: "sending" });
      calls += 1;
      expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: false, error: "APP_UNAVAILABLE: Scheduled callback failed (402)." }))
        .toMatchObject({ state: "retrying" });
      const waiting = (await row(t, bindingId))!;
      expect(waiting).toMatchObject({ state: "waiting", attempts: 0, push: true });
      expect(waiting.dueAt - Date.now()).toBeLessThanOrEqual(60 * 60_000);
      vi.setSystemTime(waiting.dueAt + 1);
    }
    expect(calls).toBeLessThan(65);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: true })).toMatchObject({ state: "done" });
  });

  it("tries a failed scan again a few times, later each time, and pings can't start more meanwhile", async () => {
    const t = make();
    const { connectionId } = await seed(t, { kind: "google_doc" });
    const ping = { channelId: "channel-1", token: String(connectionId), state: "change" };
    const scans = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length);
    await t.mutation(internal.cloudSync.googlePing, ping);
    const waits: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await t.mutation(internal.cloudSync.scanFailed, { connectionId, code: "HTTP_502" });
      const due = (await t.run((ctx) => ctx.db.get(connectionId)))!.changesDueAt;
      waits.push(due === undefined ? 0 : due - Date.now());
      const before = await scans();
      if (due !== undefined) expect(await t.mutation(internal.cloudSync.googlePing, ping)).toMatchObject({ status: "queued" });
      expect(await scans()).toBe(before);
      later(waits.at(-1)!);
    }
    expect(waits).toEqual([60_000, 5 * 60_000, 30 * 60_000, 0]);
    // Given up on: a ping asks again, a quarter of an hour after the last failure.
    expect(await t.mutation(internal.cloudSync.googlePing, ping)).toMatchObject({ status: "scanning" });
    expect((await t.run((ctx) => ctx.db.get(connectionId)))!.changesDueAt! - Date.now()).toBe(15 * 60_000);
    await t.mutation(internal.cloudSync.flagChanges, { connectionId, pageToken: "p9", changes: [] });
    expect((await t.run((ctx) => ctx.db.get(connectionId)))!.changesFailures).toBeUndefined();
  });

  it("starts the change list again when the provider forgot the place, and checks every link once", async () => {
    const t = make();
    const { connectionId, bindingId } = await seed(t, { kind: "google_doc" });
    await t.run((ctx) => ctx.db.patch(connectionId, { changesPageToken: "old" }));
    await t.mutation(internal.cloudSync.scanFailed, { connectionId, code: "GOOGLE_410: gone" });
    expect((await t.run((ctx) => ctx.db.get(connectionId)))!.changesPageToken).toBeUndefined();
    await t.mutation(internal.cloudSync.checkLinks, { connectionId });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", pull: true, check: true });
  });

  it("doesn't scan a drive no work is linked to more than once a day", async () => {
    const t = make();
    const { connectionId, bindingId } = await seed(t, { kind: "google_doc" });
    await t.run(async (ctx) => {
      await ctx.db.delete(bindingId);
      await ctx.db.patch(connectionId, { changesScannedAt: Date.now() - 2 * 60 * 60_000 });
    });
    const ping = { channelId: "channel-1", token: String(connectionId), state: "change" };
    expect(await t.mutation(internal.cloudSync.googlePing, ping)).toMatchObject({ status: "idle" });
    later(DAY_MS);
    expect(await t.mutation(internal.cloudSync.googlePing, ping)).toMatchObject({ status: "scanning" });
  });

  it("the daily clean-up goes past links that rest for other reasons", async () => {
    const t = make();
    const { bindingId } = await seed(t);
    const lost = await t.run(async (ctx) => {
      const { _id, _creationTime, ...binding } = (await ctx.db.get(bindingId))!;
      const old = Date.now() - 60 * DAY_MS;
      for (let n = 0; n < 200; n += 1) await ctx.db.insert("cloudBindings", { ...binding, externalId: `rest-${n}`, state: "parked", lastError: "HTTP_502", dueAt: old + n });
      return ctx.db.insert("cloudBindings", { ...binding, externalId: "gone", state: "parked", lastError: "REMOTE_GONE", dueAt: old + 500 });
    });
    await t.mutation(internal.cloudSync.daily, {});
    expect(await row(t, lost)).not.toBeNull();
    vi.runAllTimers();
    await t.finishInProgressScheduledFunctions();
    expect(await row(t, lost)).toBeNull();
  });

  it("flags only bound Google files that changed, minus its own writes", async () => {
    const t = make();
    const { connectionId, bindingId } = await seed(t, { kind: "google_doc" });
    await t.run((ctx) => ctx.db.patch(bindingId, { externalId: "file-1", pushedVersion: "41" }));
    await t.mutation(internal.cloudSync.flagChanges, { connectionId, pageToken: "p2", changes: [
      { fileId: "file-1", version: "41" }, { fileId: "unbound", version: "3" },
    ] });
    expect(await row(t, bindingId)).toMatchObject({ state: "settled" });
    await t.mutation(internal.cloudSync.flagChanges, { connectionId, pageToken: "p3", changes: [{ fileId: "file-1", version: "42" }] });
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", pull: true });
    expect(await t.run((ctx) => ctx.db.get(connectionId))).toMatchObject({ changesPageToken: "p3" });
  });

  it("coalesces a burst of Google pings into one scan", async () => {
    const t = make();
    const { connectionId } = await seed(t, { kind: "google_doc" });
    const ping = { channelId: "channel-1", token: String(connectionId), state: "change" };
    expect(await t.mutation(internal.cloudSync.googlePing, ping)).toMatchObject({ status: "scanning" });
    expect(await t.mutation(internal.cloudSync.googlePing, ping)).toMatchObject({ status: "queued" });
    expect(await t.mutation(internal.cloudSync.googlePing, { ...ping, token: "forged" })).toMatchObject({ status: "unknown" });
  });

  it("removes a work's links and their bases when the work is deleted", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["[]"])));
    await t.run((ctx) => ctx.db.patch(bindingId, { baseStorageId: storageId }));
    await t.mutation(internal.cloudSync.workDeleted, { workId });
    expect(await row(t, bindingId)).toBeNull();
    expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(workId)))?.cloudBound).toBeUndefined();
  });

  it("refuses a commit from a send that no longer holds the link", async () => {
    const t = make();
    const { bindingId } = await seed(t);
    expect(await t.mutation(internal.cloudSync.commit, { bindingId, generation: 1, remoteVersion: "x" })).toEqual({ status: "stale" });
    expect(await t.mutation(internal.cloudSync.commit, { bindingId, generation: 1, seed: true, remoteVersion: "v1" }))
      .toMatchObject({ status: "committed" });
    expect(await row(t, bindingId)).toMatchObject({ remoteVersion: "v1" });
  });

  it("preserves a roomless artifact edited after the sync read it", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(PUSH_IDLE_MS + 1);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    const snapshot = await t.query(internal.cloudSync.context, { bindingId });
    const content = { blocks: [{ text: "The student's newer edit" }] };
    await t.run((ctx) => ctx.db.patch(workId, { content, updatedAt: Date.now() }));
    await expect(t.mutation(internal.cloudSync.commit, {
      bindingId, generation: 2, remoteVersion: "new-remote",
      change: { kind: "direct", expectedUpdatedAt: snapshot!.work.updatedAt, title: "Remote", tags: [], content: { blocks: [] } },
    })).rejects.toThrow(/CONNECTOR_HEAD_STALE/);
    expect((await t.run((ctx) => ctx.db.get(workId)))?.content).toEqual(content);
    expect((await row(t, bindingId))?.remoteVersion).toBeUndefined();
  });

  it("waits for the computer a work is kept on without using up its tries, and rests after days off", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await edit(t, workId);
    later(PUSH_IDLE_MS + 1);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    const offline = "DEVICE_WORK_OFFLINE: The computer this work is kept on isn't on.";
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: false, error: offline })).toMatchObject({ state: "retrying" });
    const waiting = await row(t, bindingId);
    expect(waiting).toMatchObject({ state: "waiting", attempts: 0, lastError: offline });
    expect(waiting!.dueAt - Date.now()).toBe(OFFLINE_RETRY_MS);
    later(3 * DAY_MS + 1);
    // It looked every quarter of an hour meanwhile, and does once more now.
    await t.run((ctx) => ctx.db.patch(bindingId, { dueAt: Date.now() }));
    await t.mutation(internal.cloudSync.claim, { bindingId });
    expect(await t.mutation(internal.cloudSync.finish, { bindingId, generation: 2, ok: false, error: offline })).toMatchObject({ state: "parked" });
    // An edit on that computer wakes it.
    await edit(t, workId);
    expect(await row(t, bindingId)).toMatchObject({ state: "waiting", push: true });
  });

  it("commits a change made on the computer as what lists show, never as the work's words", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await t.run((ctx) => ctx.db.patch(workId, { storageHome: "device", storageStoreId: "store-home", content: { blocks: [] } }));
    await edit(t, workId);
    later(PULL_IDLE_MS + PUSH_IDLE_MS);
    await t.mutation(internal.cloudSync.claim, { bindingId });
    const result = await t.mutation(internal.cloudSync.commit, { bindingId, generation: 2,
      change: { kind: "device", title: "Notes from Notion", tags: ["notion"] }, remoteVersion: "v2" });
    expect(result).toMatchObject({ status: "committed" });
    const work = await t.run((ctx) => ctx.db.get(workId));
    expect(work).toMatchObject({ title: "Notes from Notion", textIndex: "Notes from Notion", tags: ["notion"], storageSeeded: true, content: { blocks: [] } });
    // Its own echo doesn't owe Notion another write.
    expect(await row(t, bindingId)).toMatchObject({ generation: 2, remoteVersion: "v2" });
    // A work that moved online since is synced again from its room, not patched here.
    await t.run((ctx) => ctx.db.patch(workId, { storageHome: undefined }));
    await t.run((ctx) => ctx.db.patch(bindingId, { state: "sending", sentGeneration: 2 }));
    await expect(t.mutation(internal.cloudSync.commit, { bindingId, generation: 2, change: { kind: "device", title: "x", tags: [] } }))
      .rejects.toThrow(/CONNECTOR_HEAD_STALE/);
  });

  it("opening a linked work asks only whether the remote moved, until something else needs a sync", async () => {
    const t = make();
    const { workId, bindingId } = await seed(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      const binding = (await ctx.db.get(bindingId))!;
      const work = (await ctx.db.get(workId))!;
      await ctx.db.insert("schoolMemberships", { accountId: binding.accountId, schoolId: work.schoolId!, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      await ctx.db.patch(bindingId, { syncedAt: now - 120_000, remoteVersion: "v1" });
    });
    const owner = t.withIdentity({ subject: "clerk_cloud", email: "cloud@example.test", emailVerified: true });
    expect(await owner.mutation(api.cloudConnections.opened, { workId })).toEqual({ checked: 1 });
    expect(await row(t, bindingId)).toMatchObject({ pull: true, check: true, state: "waiting" });
    const checking = await t.query(internal.cloudSync.context, { bindingId });
    expect(checking?.binding).toMatchObject({ pull: true, check: true });
    // A Spectra edit while it waits: the sync has something to write, so it reads the remote too.
    await edit(t, workId);
    expect(await row(t, bindingId)).toMatchObject({ push: true });
    expect((await t.query(internal.cloudSync.context, { bindingId }))?.binding.check).toBe(false);
  });

  it("counts each connection's links for the places panel, and only the owner sees them", async () => {
    const t = make();
    const { connectionId, bindingId } = await seed(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      const connection = await ctx.db.get(connectionId);
      const work = await ctx.db.get((await ctx.db.get(bindingId))!.workId);
      await ctx.db.insert("schoolMemberships", { accountId: connection!.accountId, schoolId: work!.schoolId!, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      await ctx.db.patch(bindingId, { syncedAt: now - 60_000 });
    });
    const owner = t.withIdentity({ subject: "clerk_cloud", email: "cloud@example.test", emailVerified: true });
    const seen = await owner.query(api.cloudConnections.overview, {});
    expect(seen.more).toBe(false);
    expect(seen.connections).toEqual([expect.objectContaining({ _id: connectionId, provider: "notion", linked: 1, syncing: 0, paused: 0 })]);
    expect(seen.connections[0]).not.toHaveProperty("token");
    await t.run((ctx) => ctx.db.patch(bindingId, { state: "parked", lastError: "REMOTE_GONE" }));
    expect((await owner.query(api.cloudConnections.overview, {})).connections[0]).toMatchObject({ paused: 1 });
    // Someone else signed in sees none of them.
    const stranger = t.withIdentity({ subject: "clerk_other", email: "other@example.test", emailVerified: true });
    expect(await stranger.query(api.cloudConnections.overview, {})).toEqual({ connections: [], more: false });
  });
});
