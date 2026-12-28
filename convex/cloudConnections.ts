import { v, type ObjectType } from "convex/values";
import { rememberFingerprint } from "./sourcesShared";
import { reattachFormerRoutes } from "./sourceRoutes";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
// Linking marks the work (`cloudBound`); that write must run the artifact triggers.
import { mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { noteHere } from "./awayShared";
import { BINDINGS_PER_WORK, FILES_OFF, OFFLINE_ERRORS, PUSH_IDLE_MS, cutWithLastCopy, flagBinding, hasBase, removeBinding, scanWanted } from "./cloudSyncShared";
import { LAST_COPY_WAIT_MS, ensureChannel } from "./cloudSync";
import { countLink, lookThroughAll } from "./sourceMountsShared";
import { trashNode } from "./orgTreeShared";
import { PROVIDER_NAME, ability as abilityValue, abilityStates, connectorProvider, defaultNickname, isConnectionColour, nextColour, offeredAbilities } from "./connectionsShared";
import { dropConnectionLayers } from "./calendarLayers";
import { dropMailboxesOf } from "./mail";
import { spendManualSync } from "./manualSyncs";

/*
 * What a student sees and does with their cloud connections: Notion
 * workspaces and Google accounts they connected, and the works linked to a
 * page or file in them. Tokens never leave Convex through these: the app
 * encrypts them before `save` and reads them only through the signed gateway.
 * Sync state (bases, versions) is written only by the gateway too.
 */

const tokenEnvelope = v.object({ ciphertext: v.string(), nonce: v.string(), authTag: v.string(), keyVersion: v.number() });
const provider = connectorProvider;
const kind = v.union(
  v.literal("notion_page"), v.literal("google_doc"), v.literal("google_sheet"), v.literal("google_slides"),
  v.literal("onedrive_docx"), v.literal("onedrive_xlsx"), v.literal("onedrive_pptx"),
);
const CONNECTIONS_LISTED = 20;
/** Opening a linked work checks the remote once; opened again within this, it doesn't. */
const OPEN_CHECK_GAP_MS = 60_000;

const KIND_FOR_TYPE: Record<string, Array<Doc<"cloudBindings">["kind"]>> = {
  document: ["notion_page", "google_doc", "onedrive_docx"],
  sheets: ["google_sheet", "onedrive_xlsx"],
  presentation: ["google_slides", "onedrive_pptx"],
};

export function kindFitsWork(kindValue: Doc<"cloudBindings">["kind"], blueprintKey: string) {
  return KIND_FOR_TYPE[blueprintKey]?.includes(kindValue) ?? false;
}

function providerOf(kindValue: Doc<"cloudBindings">["kind"]) {
  return kindValue === "notion_page" ? "notion" as const : kindValue.startsWith("onedrive_") ? "microsoft" as const : "google" as const;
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
    nickname: connection.nickname ?? defaultNickname(connection.provider, connection.email, connection.label),
    colour: connection.colour,
    abilities: abilityStates(connection),
    iconUrl: connection.iconUrl,
    state: connection.state,
    errorCode: connection.errorCode,
    /** Past its daily budget: automatic syncs carry on at this time. */
    /** Heavy use this week: automatic syncs are taking turns until then. */
    waitingUntil: (connection.paceAt ?? 0) > Date.now() ? connection.paceAt : undefined,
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
    const [rows, links, mounts] = await Promise.all([
      ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(CONNECTIONS_LISTED),
      ctx.db.query("cloudBindings").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(LINKS_COUNTED + 1),
      ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(200),
    ]);
    const counted = links.slice(0, LINKS_COUNTED);
    return {
      more: links.length > LINKS_COUNTED,
      connections: rows.filter((row) => row.errorCode !== "DISCONNECTING").map((connection) => {
        const own = counted.filter((link) => link.connectionId === connection._id);
        // A synced folder's count has its PDFs and pictures too, which come in without a link.
        const inFolders = mounts
          .filter((mount) => mount.connectionId === connection._id && mount.retiredAt === undefined && mount.state !== "stopped")
          .reduce((sum, mount) => sum + mount.fileCount, 0);
        return {
          ...publicConnection(connection),
          email: connection.email,
          /** Folders that sync from it (a Drive or OneDrive folder, a Notion page tree). */
          folders: new Set(own.flatMap((link) => (link.sourceMountId ? [link.sourceMountId] : []))).size,
          files: own.filter((link) => !link.sourceMountId).length,
          needsYou: own.filter((link) => link.state === "parked" && !link.lastError?.startsWith("REMOTE_TRASHED") && link.lastError !== FILES_OFF).length,
          linked: Math.max(own.length, own.filter((link) => !link.sourceMountId).length + inFolders),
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
/** What a provider's sign-in gives to keep: one connection per outside account. */
export const saveArgs = {
  provider,
  externalId: v.string(),
  label: v.string(),
  iconUrl: v.optional(v.string()),
  botId: v.optional(v.string()),
  token: tokenEnvelope,
  email: v.optional(v.string()),
  /** The scopes the provider granted; they say which abilities are on. */
  scopes: v.optional(v.array(v.string())),
  abilities: v.optional(v.object({
    files: v.optional(v.literal("on")), calendar: v.optional(v.literal("on")),
    mail: v.optional(v.literal("on")), tasks: v.optional(v.literal("on")),
  })),
};
export type SaveConnection = ObjectType<typeof saveArgs>;

export const save = mutation({
  args: saveArgs,
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    return saveConnectionFor(ctx, actor.accountId, args);
  },
});

/**
 * Keeps a sign-in's grant for an account: called as the person (`save`), or by
 * a sign-in finished in another browser (connectorSignIns.ts), which checked
 * the account through its one-time record.
 */
export async function saveConnectionFor(ctx: MutationCtx, accountId: Id<"accounts">, args: SaveConnection) {
  if (!args.externalId.trim() || args.externalId.length > 200) throw new Error("CONNECTION_INVALID");
  const at = Date.now();
  const fields = {
    label: args.label.trim().slice(0, 120) || PROVIDER_NAME[args.provider],
    ...(args.email ? { email: args.email.trim().slice(0, 200) } : {}),
    ...(args.scopes ? { scopes: args.scopes.slice(0, 40).map((scope) => scope.slice(0, 200)) } : {}),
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
      q.eq("accountId", accountId).eq("provider", args.provider).eq("externalId", args.externalId))
    .unique();
  if (existing) {
    // Asking again for more (a calendar) keeps what was already on.
    const abilities = { ...(existing.abilities ?? { files: "on" as const }), ...(args.abilities ?? {}) };
    await ctx.db.patch(existing._id, { ...fields, abilities, ...(abilities.files === "on" ? { filesOffAt: undefined } : {}) });
    // Reconnected: whatever waited on the old token goes again.
    const parked = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", existing._id)).take(100);
    for (const binding of parked) if (binding.state === "parked") await flagBinding(ctx, binding, "pull", { unstick: true, trigger: "manual" });
    await findCalendars(ctx, existing._id, args.provider, args.abilities);
    return existing._id;
  }
  const count = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(CONNECTIONS_LISTED);
  if (count.length >= CONNECTIONS_LISTED) throw new Error("CONNECTION_LIMIT: Disconnect one first.");
  const connectionId = await ctx.db.insert("cloudConnections", {
    accountId, provider: args.provider, externalId: args.externalId, ...fields, createdAt: at,
    nickname: defaultNickname(args.provider, args.email, fields.label),
    colour: nextColour(count.map((row) => row.colour)),
    abilities: args.abilities ?? { files: "on" },
  });
  await findCalendars(ctx, connectionId, args.provider, args.abilities);
  // An account signed in to again: its synced folders kept since it was disconnected pick up where they were.
  const inserted = await ctx.db.get(connectionId);
  if (inserted) await reattachFormerRoutes(ctx, inserted);
  return connectionId;
}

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
    /** The SHA-256 of the file's bytes as read, so the same file is found again (sourcesShared.ts). */
    sha256: v.optional(v.string()),
    size: v.optional(v.number()),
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
    // Personal OneDrive item ids carry a "!" (ABC123!456).
    if (!(connection.provider === "microsoft" ? /^[A-Za-z0-9_!-]{8,200}$/ : /^[A-Za-z0-9_-]{8,200}$/).test(externalId)) throw new Error("REMOTE_INVALID");
    const existing = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", work._id)).take(BINDINGS_PER_WORK);
    const same = existing.find((binding) => binding.provider === connection.provider);
    if (same) {
      if (same.externalId === externalId) return same._id;
      throw new Error(`ALREADY_LINKED: This work is already linked to ${connection.provider === "notion" ? "a Notion page" : connection.provider === "microsoft" ? "a OneDrive file" : "a Google file"}.`);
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
    await rememberFingerprint(ctx, { accountId: actor.accountId, workId: work._id, sha256: args.sha256, size: args.size });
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
 * Ends a connection. By default every artifact stays in Spectra as a copy:
 * each link is read one last time (writing nothing), then goes; when the last
 * one has, the connection goes and the app revokes the token and stops
 * Google's channel. Reads that don't come back in ten minutes are let go as
 * they are. `remove` puts the linked artifacts (and synced folders) in Trash
 * instead, where they stay restorable for 30 days.
 */
export const disconnect = mutation({
  args: { connectionId: v.id("cloudConnections"), remove: v.optional(v.boolean()) },
  handler: async (ctx, { connectionId, remove }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const connection = await ctx.db.get(connectionId);
    if (!connection || connection.accountId !== actor.accountId) return { removed: 0 };
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(200);
    for (const binding of bindings) {
      if (!remove) {
        await cutWithLastCopy(ctx, connection, binding);
        continue;
      }
      await removeBinding(ctx, binding);
      const node = await ctx.db.query("orgNodes").withIndex("by_kind_source_live", (q) => q.eq("kind", "work").eq("sourceId", String(binding.workId)).eq("deletedAt", undefined)).first();
      if (node && node.accountId === actor.accountId) await trashNode(ctx, node).catch(() => undefined);
    }
    if (remove) {
      const mounts = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(200);
      for (const mount of mounts.filter((row) => row.connectionId === connectionId)) {
        const root = await ctx.db.get(mount.rootNodeId);
        if (root && root.deletedAt === undefined) await trashNode(ctx, root).catch(() => undefined);
      }
    }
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
    // Each provider's tries by hand are counted, once per press.
    for (const provider of new Set(bindings.map((binding) => binding.provider))) await spendManualSync(ctx, actor.accountId, provider, at);
    for (const binding of bindings) {
      const sending = binding.state === "sending";
      await ctx.db.patch(binding._id, {
        pull: true, push: true, generation: binding.generation + 1, changedAt: at - PUSH_IDLE_MS, updatedAt: at,
        // Sync now is also Resume for a link the flap breaker paused. Its automatic tries stay counted.
        ...(sending ? {} : { state: "waiting", dueAt: at, manual: true, lastError: undefined, flaps: 0, flapAt: undefined }),
      });
      if (!sending) await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id, manual: true });
    }
    return { sent: bindings.length };
  },
});

/** "Sync now" for a whole account: each of its links goes now, a page at a time. */
export const syncConnection = mutation({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const connection = await ownConnection(ctx, connectionId);
    if (connection.state !== "active") throw new Error("CONNECTION_REVOKED: Reconnect this account first.");
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(ACCOUNT_SYNC_PAGE);
    const at = Date.now();
    await spendManualSync(ctx, connection.accountId, connection.provider, at);
    let sent = 0;
    for (const binding of bindings) {
      if (binding.state === "sending") continue;
      await ctx.db.patch(binding._id, {
        pull: true, push: true, generation: binding.generation + 1, changedAt: at - PUSH_IDLE_MS, updatedAt: at,
        state: "waiting", dueAt: at, manual: true, lastError: undefined, flaps: 0, flapAt: undefined,
      });
      await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id, manual: true });
      sent += 1;
    }
    // New files too, and the change list for what is past the page above.
    const looking = await lookThroughAll(ctx, connection);
    await scanNow(ctx, connection, at);
    return { sent, looking };
  },
});

/** Reads a drive's change list now. Notion has none: it says each change itself. */
async function scanNow(ctx: MutationCtx, connection: Doc<"cloudConnections">, at: number) {
  if (connection.provider === "notion") return false;
  await ctx.db.patch(connection._id, { changesDueAt: at, updatedAt: at });
  await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "changes", connectionId: connection._id, provider: connection.provider } });
  return true;
}

/** Spectra opened: a drive read this recently is up to date; one whose pushes arrive needs asking far less. */
const CATCH_UP_GAP_MS = 5 * 60_000;
const CATCH_UP_WATCHED_GAP_MS = 60 * 60_000;

/**
 * Spectra was opened or come back to (connectors/source-walks.tsx): each drive
 * is asked once what changed since it was last read, so a push that never came,
 * or a watch that lapsed while Spectra was closed, still shows up. One small
 * call per drive that needs it, and the watch is made again.
 */
export const catchUp = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return { asked: 0 };
    const account = await ctx.db.get(actor.accountId);
    // Back after days away: what rested starts again before the first ping is weighed.
    if (account) await noteHere(ctx, account, Date.now());
    const connections = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(CONNECTIONS_LISTED);
    const at = Date.now();
    let asked = 0;
    for (const connection of connections) {
      if (connection.provider === "notion" || connection.state !== "active" || connection.errorCode === "DISCONNECTING" || abilityStates(connection).files !== "on") continue;
      const watched = (connection.channelExpiresAt ?? 0) > at;
      if (at - (connection.changesScannedAt ?? 0) < (watched ? CATCH_UP_WATCHED_GAP_MS : CATCH_UP_GAP_MS)) continue;
      if (connection.changesDueAt && connection.changesDueAt > at - CATCH_UP_GAP_MS) continue;
      if (!(await scanWanted(ctx, connection, at))) continue;
      if (at - connection.lastUsedAt > CATCH_UP_WATCHED_GAP_MS) await ctx.db.patch(connection._id, { lastUsedAt: at });
      if (!watched) await ensureChannel(ctx, connection);
      await scanNow(ctx, connection, at);
      asked += 1;
    }
    return { asked };
  },
});

/** Links shown in Activity; past this the feed says there are more. */
const ACTIVITY_SHOWN = 60;
const ACCOUNT_SYNC_PAGE = 100;

/**
 * Activity: every link the person has, newest change first, with its work's
 * title and the account it goes through, so one feed covers every account.
 */
export const activity = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return { rows: [], more: false };
    const links = await ctx.db.query("cloudBindings").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(LINKS_COUNTED + 1);
    const shown = [...links.slice(0, LINKS_COUNTED)].sort((a, b) => (b.syncedAt ?? b.updatedAt) - (a.syncedAt ?? a.updatedAt)).slice(0, ACTIVITY_SHOWN);
    const rows = await Promise.all(shown.map(async (link) => {
      const work = await ctx.db.get(link.workId);
      return {
        _id: link._id,
        workId: link.workId,
        title: work?.title ?? link.externalTitle ?? "Untitled",
        connectionId: link.connectionId,
        provider: link.provider,
        kind: link.kind,
        externalUrl: link.externalUrl,
        state: link.state,
        pull: link.pull,
        push: link.push,
        lastError: link.lastError,
        syncedAt: link.syncedAt,
        at: link.syncedAt ?? link.updatedAt,
      };
    }));
    return { rows, more: links.length > ACTIVITY_SHOWN };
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

async function ownConnection(ctx: QueryCtx, connectionId: Id<"cloudConnections">) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  const connection = await ctx.db.get(connectionId);
  if (!connection || connection.accountId !== actor.accountId || connection.errorCode === "DISCONNECTING") throw new Error("CONNECTION_NOT_FOUND");
  return connection;
}

/** What the person calls a connection, shown wherever it appears. Empty goes back to the one Spectra gave it. */
export const rename = mutation({
  args: { connectionId: v.id("cloudConnections"), nickname: v.string() },
  handler: async (ctx, { connectionId, nickname }) => {
    const connection = await ownConnection(ctx, connectionId);
    const name = nickname.replace(/\s+/g, " ").trim().slice(0, 60);
    await ctx.db.patch(connection._id, { nickname: name || defaultNickname(connection.provider, connection.email, connection.label), updatedAt: Date.now() });
  },
});

/** A connection's colour, one of the prism's six. */
export const setColour = mutation({
  args: { connectionId: v.id("cloudConnections"), colour: v.string() },
  handler: async (ctx, { connectionId, colour }) => {
    const connection = await ownConnection(ctx, connectionId);
    if (!isConnectionColour(colour)) throw new Error("CONNECTION_COLOUR_INVALID");
    await ctx.db.patch(connection._id, { colour, updatedAt: Date.now() });
  },
});

/**
 * Switches an ability off (Spectra stops using it; what it kept for it goes)
 * or asks for it on. On needs the provider's consent unless it was already
 * granted, so the answer says whether the app should send the person there.
 */
/** Calendar or tasks just granted: the account's calendars and lists are found and fetched. */
async function findCalendars(ctx: MutationCtx, connectionId: Id<"cloudConnections">, provider: string, abilities: { calendar?: "on"; tasks?: "on" } | undefined) {
  if (provider === "notion" || (!abilities?.calendar && !abilities?.tasks)) return;
  await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "calendar", connectionId, provider: provider as "google" | "microsoft" } });
}

export const setAbility = mutation({
  args: { connectionId: v.id("cloudConnections"), ability: abilityValue, on: v.boolean() },
  handler: async (ctx, args) => {
    const connection = await ownConnection(ctx, args.connectionId);
    if (!offeredAbilities(connection.provider).includes(args.ability)) throw new Error("ABILITY_NOT_OFFERED");
    const states = abilityStates(connection);
    if (states[args.ability] === "not_yet") throw new Error("ABILITY_NOT_YET: This isn't available yet.");
    const abilities = { ...(connection.abilities ?? { files: "on" as const }) };
    if (!args.on) {
      delete abilities[args.ability];
      // Files off rests every link of the account (cloudSync.claim); the grant stays, so on again needs no sign-in.
      await ctx.db.patch(connection._id, {
        abilities, updatedAt: Date.now(),
        ...(args.ability === "files" && states.files === "on" ? { filesOffAt: Date.now() } : {}),
      });
      // Calendars and lists leave Spectra with the ability; they stay in the account.
      if (args.ability === "calendar" || args.ability === "tasks") await dropConnectionLayers(ctx, connection._id, args.ability);
      // The mailbox and its digest go; drafts stay, waiting for another account (05, "Edge cases").
      if (args.ability === "mail") await dropMailboxesOf(ctx, connection._id);
      return { status: "off" as const };
    }
    if (states[args.ability] === "on") return { status: "on" as const };
    // Files was only switched off here: on again at once, and what rested goes again.
    if (args.ability === "files" && connection.filesOffAt !== undefined && connection.state === "active") {
      abilities.files = "on";
      await ctx.db.patch(connection._id, { abilities, filesOffAt: undefined, updatedAt: Date.now() });
      const rested = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(ACCOUNT_SYNC_PAGE * 2);
      for (const binding of rested)
        if (binding.state === "parked" && binding.lastError === FILES_OFF) await flagBinding(ctx, binding, "pull", { unstick: true, trigger: "manual" });
      return { status: "on" as const };
    }
    // Marked until the consent comes back; the callback switches it on with what was granted.
    abilities[args.ability] = "needs_permission";
    await ctx.db.patch(connection._id, { abilities, updatedAt: Date.now() });
    return { status: "consent" as const };
  },
});
