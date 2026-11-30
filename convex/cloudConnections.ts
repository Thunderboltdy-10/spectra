import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
// Linking marks the work (`cloudBound`); that write must run the artifact triggers.
import { mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { BINDINGS_PER_WORK, OFFLINE_ERRORS, PUSH_IDLE_MS, connectionOpensAt, cutWithLastCopy, flagBinding, hasBase, removeBinding } from "./cloudSyncShared";
import { LAST_COPY_WAIT_MS, ensureChannel } from "./cloudSync";
import { countLink } from "./sourceMountsShared";

/*
 * What a student sees and does with their cloud connections: Notion
 * workspaces and Google accounts they connected, and the works linked to a
 * page or file in them. Tokens never leave Convex through these: the app
 * encrypts them before `save` and reads them only through the signed gateway.
 * Sync state (bases, versions) is written only by the gateway too.
 */

const tokenEnvelope = v.object({ ciphertext: v.string(), nonce: v.string(), authTag: v.string(), keyVersion: v.number() });
const provider = v.union(v.literal("notion"), v.literal("google"));
const kind = v.union(v.literal("notion_page"), v.literal("google_doc"), v.literal("google_sheet"), v.literal("google_slides"));
const CONNECTIONS_LISTED = 20;
/** Opening a linked work checks the remote once; opened again within this, it doesn't. */
const OPEN_CHECK_GAP_MS = 60_000;

const KIND_FOR_TYPE: Record<string, Array<Doc<"cloudBindings">["kind"]>> = {
  document: ["notion_page", "google_doc"],
  sheets: ["google_sheet"],
  presentation: ["google_slides"],
};

export function kindFitsWork(kindValue: Doc<"cloudBindings">["kind"], blueprintKey: string) {
  return KIND_FOR_TYPE[blueprintKey]?.includes(kindValue) ?? false;
}

function providerOf(kindValue: Doc<"cloudBindings">["kind"]) {
  return kindValue === "notion_page" ? "notion" as const : "google" as const;
}

async function ownWork(ctx: Pick<QueryCtx, "db">, workId: Id<"spectraArtifacts">, accountId: Id<"accounts">) {
  const work = await ctx.db.get(workId);
  if (!work || work.status === "deleted" || work.ownerAccountId !== accountId) throw new Error("WORK_NOT_FOUND");
  return work;
}

function publicConnection(connection: Doc<"cloudConnections">) {
  return {
    _id: connection._id,
    provider: connection.provider,
    label: connection.label,
    iconUrl: connection.iconUrl,
    state: connection.state,
    errorCode: connection.errorCode,
    /** Past its daily budget: automatic syncs carry on at this time. */
    waitingUntil: connectionOpensAt(connection, Date.now()) > Date.now() ? connectionOpensAt(connection, Date.now()) : undefined,
    createdAt: connection.createdAt,
  };
}

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const rows = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(CONNECTIONS_LISTED);
    // One being disconnected is already gone for the person; it only finishes its last reads.
    return rows.filter((row) => row.errorCode !== "DISCONNECTING").map(publicConnection);
  },
});

/** Links counted for the places panel; past this the count reads as "100+". */
const LINKS_COUNTED = 100;

/**
 * The connections with how their links stand, for the places panel on the
 * profile and Devices. One bounded read of this account's links; nothing
 * per work.
 */
export const overview = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return { connections: [], more: false };
    const [rows, links] = await Promise.all([
      ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(CONNECTIONS_LISTED),
      ctx.db.query("cloudBindings").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(LINKS_COUNTED + 1),
    ]);
    const counted = links.slice(0, LINKS_COUNTED);
    return {
      more: links.length > LINKS_COUNTED,
      connections: rows.filter((row) => row.errorCode !== "DISCONNECTING").map((connection) => {
        const own = counted.filter((link) => link.connectionId === connection._id);
        return {
          ...publicConnection(connection),
          linked: own.length,
          syncing: own.filter((link) => link.state === "sending" || link.state === "waiting" || link.pull || link.push).length,
          paused: own.filter((link) => link.state === "parked").length,
          syncedAt: own.reduce<number | undefined>((latest, link) => (link.syncedAt && (!latest || link.syncedAt > latest) ? link.syncedAt : latest), undefined),
        };
      }),
    };
  },
});

/** The links of one work, for its workbar. Empty for anyone but the owner. */
export const forWork = query({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
    const own = bindings.filter((binding) => binding.accountId === actor.accountId);
    return Promise.all(own.map(async (binding) => {
      const connection = await ctx.db.get(binding.connectionId);
      return {
        _id: binding._id,
        provider: binding.provider,
        kind: binding.kind,
        externalUrl: binding.externalUrl,
        externalTitle: binding.externalTitle,
        connectionLabel: connection?.label ?? "",
        connectionState: connection?.state ?? "revoked",
        state: binding.state,
        pull: binding.pull,
        push: binding.push,
        syncedAt: binding.syncedAt,
        lastError: binding.lastError,
        note: binding.note,
      };
    }));
  },
});

/** A connection the app just made (OAuth callback): its token arrives already encrypted. */
export const save = mutation({
  args: {
    provider,
    externalId: v.string(),
    label: v.string(),
    iconUrl: v.optional(v.string()),
    botId: v.optional(v.string()),
    token: tokenEnvelope,
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    if (!args.externalId.trim() || args.externalId.length > 200) throw new Error("CONNECTION_INVALID");
    const at = Date.now();
    const fields = {
      label: args.label.trim().slice(0, 120) || (args.provider === "notion" ? "Notion" : "Google"),
      iconUrl: args.iconUrl && /^https:\/\//.test(args.iconUrl) && args.iconUrl.length < 1_000 ? args.iconUrl : undefined,
      botId: args.botId?.slice(0, 120),
      token: args.token,
      state: "active" as const,
      errorCode: undefined,
      lastUsedAt: at,
      updatedAt: at,
    };
    const existing = await ctx.db.query("cloudConnections")
      .withIndex("by_account_provider_external", (q) =>
        q.eq("accountId", actor.accountId).eq("provider", args.provider).eq("externalId", args.externalId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, fields);
      // Reconnected: whatever waited on the old token goes again.
      const parked = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", existing._id)).take(100);
      for (const binding of parked) if (binding.state === "parked") await flagBinding(ctx, binding, "pull", { unstick: true, trigger: "manual" });
      return existing._id;
    }
    const count = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(CONNECTIONS_LISTED);
    if (count.length >= CONNECTIONS_LISTED) throw new Error("CONNECTION_LIMIT: Disconnect one first.");
    return ctx.db.insert("cloudConnections", {
      accountId: actor.accountId, provider: args.provider, externalId: args.externalId, ...fields, createdAt: at,
    });
  },
});

/**
 * Links a work to a page or file: called by the app's import and export
 * routes as the student, right before they set the first base through the
 * gateway. One link per provider per work.
 */
export const link = mutation({
  args: {
    workId: v.id("spectraArtifacts"),
    connectionId: v.id("cloudConnections"),
    kind,
    externalId: v.string(),
    externalUrl: v.optional(v.string()),
    externalTitle: v.optional(v.string()),
    /** Part of a synced folder (a Notion page tree, a Drive folder). */
    sourceMountId: v.optional(v.id("sourceMounts")),
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const [work, connection] = await Promise.all([ownWork(ctx, args.workId, actor.accountId), ctx.db.get(args.connectionId)]);
    const mount = args.sourceMountId ? await ctx.db.get(args.sourceMountId) : null;
    if (args.sourceMountId && (!mount || mount.accountId !== actor.accountId || mount.connectionId !== args.connectionId)) throw new Error("SOURCE_MOUNT_NOT_FOUND");
    if (!connection || connection.accountId !== actor.accountId || connection.state !== "active" || connection.errorCode === "DISCONNECTING")
      throw new Error("CONNECTION_NOT_FOUND");
    if (connection.provider !== providerOf(args.kind)) throw new Error("CONNECTION_NOT_FOUND");
    if (!kindFitsWork(args.kind, work.blueprintKey)) throw new Error("WORK_TYPE_UNSUPPORTED");
    const externalId = args.kind === "notion_page" ? args.externalId.replace(/-/g, "").toLowerCase() : args.externalId;
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(externalId)) throw new Error("REMOTE_INVALID");
    const existing = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", work._id)).take(BINDINGS_PER_WORK);
    const same = existing.find((binding) => binding.provider === connection.provider);
    if (same) {
      if (same.externalId === externalId) return same._id;
      throw new Error(`ALREADY_LINKED: This work is already linked to ${connection.provider === "notion" ? "a Notion page" : "a Google file"}.`);
    }
    const elsewhere = await ctx.db.query("cloudBindings")
      .withIndex("by_connection_external", (q) => q.eq("connectionId", connection._id).eq("externalId", externalId))
      .first();
    if (elsewhere) throw new Error("ALREADY_LINKED: That page is already linked to another work.");
    const at = Date.now();
    const bindingId = await ctx.db.insert("cloudBindings", {
      workId: work._id, accountId: actor.accountId, connectionId: connection._id, provider: connection.provider, kind: args.kind,
      externalId,
      externalUrl: args.externalUrl && /^https:\/\//.test(args.externalUrl) ? args.externalUrl.slice(0, 500) : undefined,
      externalTitle: args.externalTitle?.slice(0, 300),
      pull: false, push: false, state: "settled", generation: 1, changedAt: at, dueAt: at, attempts: 0,
      ...(mount ? { sourceMountId: mount._id } : {}),
      createdAt: at, updatedAt: at,
    });
    if (mount) await countLink(ctx, mount._id, 1);
    if (!work.cloudBound) await ctx.db.patch(work._id, { cloudBound: true });
    await ctx.db.patch(connection._id, { lastUsedAt: at });
    await ensureChannel(ctx, connection);
    return bindingId;
  },
});

/**
 * The link an import or export would make, if it is already there: a repeated
 * or concurrent request reuses it instead of making a second work or file.
 * By page or file for an import; by work (any connection of that provider,
 * since a work has one link per provider) for an export.
 */
export const existingLink = query({
  args: {
    connectionId: v.id("cloudConnections"),
    externalId: v.optional(v.string()),
    workId: v.optional(v.id("spectraArtifacts")),
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.accountId !== actor.accountId) return null;
    let binding: Doc<"cloudBindings"> | null = null;
    if (args.externalId) {
      const externalId = connection.provider === "notion" ? args.externalId.replace(/-/g, "").toLowerCase() : args.externalId;
      binding = await ctx.db.query("cloudBindings")
        .withIndex("by_connection_external", (q) => q.eq("connectionId", connection._id).eq("externalId", externalId))
        .first();
    } else if (args.workId) {
      const workId = args.workId;
      const links = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
      binding = links.find((link) => link.provider === connection.provider) ?? null;
    }
    if (!binding || binding.accountId !== actor.accountId) return null;
    const work = await ctx.db.get(binding.workId);
    return {
      bindingId: binding._id,
      workId: binding.workId,
      connectionId: binding.connectionId,
      externalId: binding.externalId,
      externalUrl: binding.externalUrl,
      seeded: hasBase(binding),
      createdAt: binding.createdAt,
      workLive: Boolean(work && (work.status === "active" || work.status === "draft")),
    };
  },
});

/**
 * Ends one link. Stop syncing (`lastCopy`) reads the source once more first, so
 * the copy Spectra keeps has its newest words; cleaning up a link that never
 * took goes at once.
 */
export const unlink = mutation({
  args: { bindingId: v.id("cloudBindings"), lastCopy: v.optional(v.boolean()) },
  handler: async (ctx, { bindingId, lastCopy }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const binding = await ctx.db.get(bindingId);
    if (!binding || binding.accountId !== actor.accountId) return { removed: false };
    if (lastCopy) await cutWithLastCopy(ctx, await ctx.db.get(binding.connectionId), binding);
    else await removeBinding(ctx, binding);
    return { removed: true };
  },
});

/**
 * Ends a connection. Every artifact stays in Spectra as a copy: each link is
 * read one last time (writing nothing), then goes; when the last one has, the
 * connection goes and the app revokes the token and stops Google's channel.
 * Reads that don't come back in ten minutes are let go as they are.
 */
export const disconnect = mutation({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const connection = await ctx.db.get(connectionId);
    if (!connection || connection.accountId !== actor.accountId) return { removed: 0 };
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(200);
    for (const binding of bindings) await cutWithLastCopy(ctx, connection, binding);
    // Still "active" so the last reads can use it; nothing new starts on a connection being ended.
    await ctx.db.patch(connectionId, { errorCode: "DISCONNECTING", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.cloudSync.finishDisconnect, { connectionId });
    await ctx.scheduler.runAfter(LAST_COPY_WAIT_MS, internal.cloudSync.finishDisconnect, { connectionId, force: true });
    return { removed: bindings.length };
  },
});

/** "Sync now": every link of the work goes now, whatever was waiting or given up. */
export const syncNow = mutation({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    await ownWork(ctx, workId, actor.accountId);
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
    const at = Date.now();
    for (const binding of bindings) {
      const sending = binding.state === "sending";
      await ctx.db.patch(binding._id, {
        pull: true, push: true, generation: binding.generation + 1, changedAt: at - PUSH_IDLE_MS, updatedAt: at,
        // Sync now is also Resume for a link the flap breaker paused.
        ...(sending ? {} : { state: "waiting", dueAt: at, attempts: 0, lastError: undefined, flaps: 0, flapAt: undefined }),
      });
      if (!sending) await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id, manual: true });
    }
    return { sent: bindings.length };
  },
});

/**
 * A linked work was opened: one cheap version check per link, so a change
 * whose webhook was missed (or a Google channel that lapsed while idle) still
 * shows up while the student is there. Opened again within a minute, nothing.
 */
export const opened = mutation({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return { checked: 0 };
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
    const at = Date.now();
    let checked = 0;
    for (const binding of bindings) {
      if (binding.accountId !== actor.accountId) continue;
      // Waiting for the computer that keeps it: that computer (or the relay to it) is on now.
      if (binding.state === "waiting" && OFFLINE_ERRORS.some((code) => binding.lastError?.includes(code))) {
        await ctx.db.patch(binding._id, { dueAt: at, updatedAt: at });
        await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id });
        checked += 1;
        continue;
      }
      const restingOffline = binding.state === "parked" && OFFLINE_ERRORS.some((code) => binding.lastError?.includes(code));
      if (binding.state !== "settled" && !restingOffline) continue;
      if (at - (binding.syncedAt ?? 0) < OPEN_CHECK_GAP_MS) continue;
      await flagBinding(ctx, binding, "pull", { trigger: "open" });
      checked += 1;
    }
    return { checked };
  },
});
