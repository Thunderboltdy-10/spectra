import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { artifactCard } from "./orgTreeShared";
import { PROVIDER_NAME, ability as abilityValue, abilityStates, defaultNickname } from "./connectionsShared";
import { FILES_OFF, removeBinding } from "./cloudSyncShared";
import { sendWalk } from "./sourceMountsShared";
import { FORMER_ROUTE_MS, routesOf, sourceRoot } from "./sourcesShared";
import { freshWalk } from "./sourceWalkState";

/*
 * One account, opened in Connections › Overview (docs/connectors/README.md,
 * "When an account goes away"): what syncs through it, grouped the way the
 * drive has it; what needs the person, each with its fix in place; and, before
 * any change to it applies, what that change would do.
 */

type Reader = Pick<QueryCtx, "db">;

/** Read at most this many of an account's links, folders or problems at once. */
const READ = { links: 400, mounts: 60, shown: 12 } as const;
/** Grouping one synced folder under another asks the drive's folders pairwise: only for a short list. */
const NEST_PAIRS_UP_TO = 24;

const LOST_ACCESS = ["CONNECTION_REVOKED", "REMOTE_GONE", "REMOTE_FORBIDDEN"];

async function actorOf(ctx: Parameters<typeof getAuthenticatedActor>[0]) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return actor;
}

async function ownConnection(ctx: Reader, connectionId: Id<"cloudConnections">, accountId: Id<"accounts">) {
  const connection = await ctx.db.get(connectionId);
  if (!connection || connection.accountId !== accountId) throw new Error("CONNECTION_NOT_FOUND");
  return connection;
}

const nameOf = (connection: Doc<"cloudConnections">) => connection.nickname ?? defaultNickname(connection.provider, connection.email, connection.label);

async function titleOf(ctx: QueryCtx, workId: Id<"spectraArtifacts">) {
  const work = await artifactCard(ctx, workId);
  return work?.title?.trim() || "Untitled";
}

/** Where a folder sits in the Library, as the name of the folder holding it. */
async function placeOf(ctx: Reader, nodeId: Id<"orgNodes">) {
  const node = await ctx.db.get(nodeId);
  if (!node || node.deletedAt !== undefined) return { live: false, name: null as string | null, parentName: null as string | null };
  const parent = node.parentId ? await ctx.db.get(node.parentId) : null;
  return { live: true, name: node.name, parentName: parent && parent.deletedAt === undefined ? parent.name : null };
}

export type ConnectionIssue = {
  key: string;
  kind: "lost-access" | "walk-stopped" | "removed" | "clash" | "failed" | "flapping";
  title: string;
  detail: string;
  workId?: Id<"spectraArtifacts">;
  bindingId?: Id<"cloudBindings">;
  sourceMountId?: Id<"sourceMounts">;
  rootNodeId?: Id<"orgNodes">;
  sourceDeleteId?: Id<"sourceDeletes">;
  count?: number;
};

/** What syncs through one account and what needs the person there. */
export const forConnection = query({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const connection = await ctx.db.get(connectionId);
    if (!connection || connection.accountId !== actor.accountId) return null;
    const provider = PROVIDER_NAME[connection.provider];
    const filesOff = abilityStates(connection).files !== "on";
    const mounts = (await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(READ.mounts * 3))
      .filter((mount) => mount.connectionId === connection._id)
      .slice(0, READ.mounts);
    const live = mounts.filter((mount) => mount.retiredAt === undefined && mount.state !== "stopped");
    const now = Date.now();
    const former = mounts.filter((mount) => mount.retiredAt !== undefined && now - mount.retiredAt < FORMER_ROUTE_MS);

    // A synced folder inside another one is shown under it, the way the drive has it; the Library keeps it where the person put it.
    const parentOf = new Map<string, Id<"sourceMounts">>();
    if (live.length <= NEST_PAIRS_UP_TO)
      for (const child of live)
        for (const parent of live) {
          if (parent._id === child._id) continue;
          const inside = await ctx.db.query("syncedFolders")
            .withIndex("by_mount_external", (q) => q.eq("sourceMountId", parent._id).eq("externalId", child.rootExternalId))
            .first();
          if (inside) {
            parentOf.set(child._id, parent._id);
            break;
          }
        }

    const sources = [];
    for (const mount of live) {
      const place = await placeOf(ctx, mount.rootNodeId);
      const source = mount.sourceId ? await ctx.db.get(mount.sourceId) : null;
      const routes = source ? await routesOf(ctx, source._id) : null;
      const computers = [];
      for (const route of routes?.computer ?? []) {
        const device = await ctx.db.get(route.deviceId);
        computers.push(device?.name ?? "A computer");
      }
      sources.push({
        sourceMountId: mount._id,
        sourceId: mount.sourceId ?? null,
        title: place.live ? (place.name ?? mount.rootTitle) : mount.rootTitle,
        rootNodeId: place.live ? mount.rootNodeId : null,
        /** The Library folder holding it; null at the top of the Library. */
        place: place.parentName,
        parentMountId: parentOf.get(mount._id) ?? null,
        files: mount.fileCount,
        folders: mount.folderCount,
        state: filesOff ? ("off" as const)
          : connection.state !== "active" ? ("waiting" as const)
          : mount.walkError ? ("stopped" as const)
          // A quiet look for new files isn't adding: the folder reads as synced while it looks.
          : mount.walk && !mount.walk.rescan ? ("adding" as const)
          : mount.state === "paused" ? ("paused" as const)
          : ("synced" as const),
        note: mount.walkNote ?? null,
        followsNew: mount.followsNew,
        /** Also on a computer: the same folder reached through its Bridge. */
        computers,
        writes: source && routes ? (routes.liveComputer.length && source.writer === "computer" ? "computer" as const : "online" as const) : "online" as const,
      });
    }

    const formerSources = [];
    for (const mount of former) {
      if (!mount.sourceId) continue;
      const source = await ctx.db.get(mount.sourceId);
      if (!source) continue;
      const root = await sourceRoot(ctx, source);
      const routes = await routesOf(ctx, source._id);
      const current = routes.liveOnline[0] ? await ctx.db.get(routes.liveOnline[0].connectionId) : null;
      formerSources.push({
        sourceMountId: mount._id,
        sourceId: source._id,
        title: root?.name ?? mount.rootTitle,
        rootNodeId: root && root.deletedAt === undefined ? root._id : null,
        /** The account it moved to, if it moved; otherwise it was let go (kept in Spectra). */
        movedTo: current ? nameOf(current) : null,
        canSwitchBack: connection.state === "active" && connection.errorCode !== "DISCONNECTING",
        until: mount.retiredAt! + FORMER_ROUTE_MS,
      });
    }

    // What needs the person, from this account only.
    const issues: ConnectionIssue[] = [];
    for (const mount of live)
      if (mount.walkError && !filesOff)
        issues.push({
          key: `walk:${mount._id}`, kind: "walk-stopped", sourceMountId: mount._id, rootNodeId: mount.rootNodeId,
          title: `Adding "${mount.rootTitle}" stopped`,
          detail: `${provider} didn't answer after six tries. What came in so far stays.`,
        });
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(READ.links);
    const parked = bindings.filter((binding) => binding.state === "parked" && binding.lastError !== FILES_OFF);
    const lost = parked.filter((binding) => LOST_ACCESS.some((code) => (binding.lastError ?? "").startsWith(code)));
    if (lost.length)
      issues.push({
        key: "lost", kind: "lost-access", count: lost.length,
        title: lost.length === 1 ? `"${await titleOf(ctx, lost[0]!.workId)}" can't reach ${provider}` : `${lost.length} files can't reach ${provider}`,
        detail: connection.state === "active"
          ? `${provider} no longer lets Spectra open ${lost.length === 1 ? "it" : "them"}. Edits wait in Spectra.`
          : `Signed out of ${nameOf(connection)}. Edits wait in Spectra until you sign in again.`,
        ...(lost.length === 1 ? { workId: lost[0]!.workId, bindingId: lost[0]!._id } : {}),
      });
    for (const binding of parked) {
      if (issues.length >= READ.shown) break;
      if (lost.includes(binding)) continue;
      if (binding.lastError?.startsWith("REMOTE_TRASHED")) {
        const notice = (await ctx.db.query("sourceDeletes").withIndex("by_work_state", (q) => q.eq("workId", binding.workId).eq("state", "trashed")).first())
          ?? (await ctx.db.query("sourceDeletes").withIndex("by_work_state", (q) => q.eq("workId", binding.workId).eq("state", "held")).first());
        if (!notice || notice.accountId !== actor.accountId) continue;
        issues.push({
          key: `removed:${binding._id}`, kind: "removed", workId: binding.workId, bindingId: binding._id, sourceDeleteId: notice._id,
          title: `"${await titleOf(ctx, binding.workId)}" was deleted in ${provider}`,
          detail: notice.state === "held" ? "Spectra held it with others deleted at once. It's still in your Library." : "Spectra moved it to Trash with its newest words.",
        });
        continue;
      }
      const title = await titleOf(ctx, binding.workId);
      issues.push(binding.lastError === "FLAPPING"
        ? {
            key: `flap:${binding._id}`, kind: "flapping", workId: binding.workId, bindingId: binding._id,
            title: `"${title}" kept changing in Spectra and ${provider}`,
            detail: "Syncing paused so nothing gets lost. Check it reads right, then sync it.",
          }
        : {
            key: `failed:${binding._id}`, kind: "failed", workId: binding.workId, bindingId: binding._id,
            title: `Couldn't send "${title}" to ${provider}`,
            detail: "Your edit is kept in Spectra.",
          });
    }
    const bound = new Set(bindings.map((binding) => String(binding.workId)));
    const clashes = await ctx.db.query("syncConflicts").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "open")).take(50);
    for (const clash of clashes) {
      if (issues.length >= READ.shown) break;
      if (!bound.has(String(clash.workId))) continue;
      issues.push({
        key: `clash:${clash._id}`, kind: "clash", workId: clash.workId,
        title: `"${await titleOf(ctx, clash.workId)}" was edited in both places`,
        detail: "Pick which version to keep, or keep both.",
      });
    }

    return {
      filesOff,
      signedOut: connection.state !== "active",
      linked: bindings.length,
      sources,
      former: formerSources,
      issues,
    };
  },
});

/**
 * What a change to an account would do, before it applies: each ability
 * switched, or disconnecting it. Every line is plain and counted, so the
 * dialog says exactly what happens.
 */
export const previewChange = query({
  args: {
    connectionId: v.id("cloudConnections"),
    changes: v.optional(v.array(v.object({ ability: abilityValue, on: v.boolean() }))),
    disconnect: v.optional(v.object({ remove: v.boolean() })),
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.accountId !== actor.accountId) return null;
    const provider = PROVIDER_NAME[connection.provider];
    const name = nameOf(connection);
    const states = abilityStates(connection);
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(READ.links + 1);
    const mounts = (await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(READ.mounts * 3))
      .filter((mount) => mount.connectionId === connection._id && mount.retiredAt === undefined && mount.state !== "stopped");
    const layers = await ctx.db.query("calendarLayers").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(50);
    const calendars = layers.filter((layer) => layer.kind === "calendar").length;
    const lists = layers.filter((layer) => layer.kind === "tasks").length;
    const mailbox = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).first();
    // Folders that also come through a computer go on there.
    const alsoOnComputer: string[] = [];
    for (const mount of mounts) {
      if (!mount.sourceId) continue;
      const routes = await routesOf(ctx, mount.sourceId);
      if (routes.liveComputer.length) alsoOnComputer.push(mount.rootTitle);
    }
    // Files in synced folders count their PDFs and pictures too, which come in without a link.
    const fileCount = Math.max(bindings.length, bindings.filter((binding) => !binding.sourceMountId).length + mounts.reduce((sum, mount) => sum + mount.fileCount, 0));
    const files = bindings.length > READ.links ? `${READ.links}+ files` : plural(fileCount, "file");
    const folders = plural(mounts.length, "synced folder");
    const app = connection.provider === "microsoft" ? "Outlook" : connection.provider === "google" ? "Google" : "Notion";

    type Line = { tone: "stop" | "go" | "ask" | "keep"; text: string };
    const lines: Line[] = [];
    if (args.disconnect) {
      if (bindings.length || mounts.length) {
        lines.push(args.disconnect.remove
          ? { tone: "stop", text: `${files}${mounts.length ? ` and ${folders}` : ""} go to Trash, restorable for 30 days.` }
          : { tone: "keep", text: `${files}${mounts.length ? ` and ${folders}` : ""} stay in Spectra as copies and stop syncing.` });
        if (!args.disconnect.remove && mounts.length)
          lines.push({ tone: "keep", text: `Sign in to ${name} again within 180 days and its folders pick up where they were.` });
      }
      if (states.mail === "on" && mailbox) lines.push({ tone: "stop", text: `Its inbox leaves Spectra's Mail. Drafts stay.` });
      if (states.calendar === "on" && calendars) lines.push({ tone: "stop", text: `${plural(calendars, "calendar")} leave${calendars === 1 ? "s" : ""} Spectra's Calendar.` });
      if (states.tasks === "on" && lists) lines.push({ tone: "stop", text: `${plural(lists, "task list")} leave${lists === 1 ? "s" : ""} Tasks.` });
      for (const title of alsoOnComputer.slice(0, 3)) lines.push({ tone: "keep", text: `"${title}" keeps syncing through your computer.` });
      lines.push({ tone: "keep", text: `Nothing changes in ${provider}.` });
      return { lines };
    }
    for (const change of args.changes ?? []) {
      if ((states[change.ability] === "on") === change.on) continue;
      if (change.ability === "files") {
        if (!change.on) {
          lines.push(fileCount || mounts.length
            ? { tone: "stop", text: `${files}${mounts.length ? ` in ${folders}` : ""} stop syncing with ${provider}. They stay in Spectra as they are, and you can keep editing.` }
            : { tone: "stop", text: `Nothing new comes in from ${provider}.` });
          for (const title of alsoOnComputer.slice(0, 3)) lines.push({ tone: "keep", text: `"${title}" keeps syncing through your computer.` });
          if (bindings.length) lines.push({ tone: "keep", text: "Switching Files on again sends your edits and brings theirs, with no sign-in." });
        } else
          lines.push(connection.filesOffAt !== undefined
            ? { tone: "go", text: `${files} start syncing again. Edits made meanwhile go both ways.` }
            : { tone: "ask", text: `${provider} asks once for permission to open the files you pick.` });
        continue;
      }
      if (change.ability === "mail")
        lines.push(change.on
          ? { tone: "ask", text: `${provider} asks once for permission to read and send mail. Your inbox shows in Spectra's Mail.` }
          : { tone: "stop", text: mailbox ? `Your ${app} inbox leaves Spectra's Mail. Drafts stay, and nothing changes in ${app}.` : `Mail stops coming in from ${name}.` });
      if (change.ability === "calendar")
        lines.push(change.on
          ? { tone: "ask", text: `${provider} asks once for your calendars. They show in Spectra's Calendar.` }
          : { tone: "stop", text: `${calendars ? plural(calendars, "calendar") : "Its calendars"} leave Spectra's Calendar. Nothing changes in ${app}.` });
      if (change.ability === "tasks")
        lines.push(change.on
          ? { tone: "ask", text: `${provider} asks once for your task lists.` }
          : { tone: "stop", text: `${lists ? plural(lists, "task list") : "Its task lists"} leave Tasks. Nothing changes in ${app}.` });
    }
    return { lines };
  },
});

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** A synced folder whose adding stopped: start it again from the top; files already in are passed over. */
export const retryWalk = mutation({
  args: { sourceMountId: v.id("sourceMounts") },
  handler: async (ctx, { sourceMountId }) => {
    const actor = await actorOf(ctx);
    const mount = await ctx.db.get(sourceMountId);
    if (!mount || mount.accountId !== actor.accountId) throw new Error("SOURCE_MOUNT_NOT_FOUND");
    const connection = await ownConnection(ctx, mount.connectionId, actor.accountId);
    if (connection.state !== "active") throw new Error(`CONNECTION_REVOKED: Sign in to ${nameOf(connection)} again first.`);
    if (mount.walk || mount.retiredAt !== undefined) return { started: false };
    const at = Date.now();
    await ctx.db.patch(mount._id, {
      state: "active", walkError: undefined,
      walk: { state: freshWalk(mount.rootExternalId, mount.rootNodeId, mount.rootTitle, at), failures: 0, updatedAt: at },
      updatedAt: at,
    });
    await sendWalk(ctx, mount);
    return { started: true };
  },
});

/**
 * The files of an account that can't reach it any more stay as Spectra's own:
 * their links go, the words in Spectra stay, and nothing waits on the account.
 */
export const keepLostInSpectra = mutation({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const actor = await actorOf(ctx);
    const connection = await ownConnection(ctx, connectionId, actor.accountId);
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(READ.links);
    let kept = 0;
    for (const binding of bindings) {
      if (binding.state !== "parked" || !LOST_ACCESS.some((code) => (binding.lastError ?? "").startsWith(code))) continue;
      await removeBinding(ctx, binding);
      kept += 1;
    }
    return { kept };
  },
});
