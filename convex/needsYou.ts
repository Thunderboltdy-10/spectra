import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { getAuthenticatedAccount } from "./identityShared";

/*
 * Needs you (docs/workspace/02-sync.md, 01-map.md "Toasts, Needs you and
 * activity"): one list across Spectra of the decisions only the person can
 * make. Rows are raised and cleared by the triggers on their causes
 * (orgNodeMutation.ts), never by a page, so the list is truth while a
 * decision is open and empty once it is settled or its cause goes away.
 */

type Writer = Pick<MutationCtx, "db">;
export type NeedsYouEntry = Pick<Doc<"needsYou">, "kind" | "title" | "detail" | "workId" | "actions"> & { emailId?: Doc<"needsYou">["emailId"] };

/** The list never reads more than this many rows; the bell says "50+" beyond it. */
export const NEEDS_YOU_READ_CAP = 50;

function rowFor(ctx: Writer, accountId: Id<"accounts">, causeKey: string) {
  return ctx.db
    .query("needsYou")
    .withIndex("by_account_cause", (q) => q.eq("accountId", accountId).eq("causeKey", causeKey))
    .unique();
}

/** Opens (or refreshes) the decision for this cause. Writes only when something the person sees changed. */
export async function raiseNeedsYou(ctx: Writer, accountId: Id<"accounts">, causeKey: string, entry: NeedsYouEntry) {
  const now = Date.now();
  const row = await rowFor(ctx, accountId, causeKey);
  if (!row) {
    await ctx.db.insert("needsYou", { accountId, causeKey, ...entry, createdAt: now, updatedAt: now });
    return;
  }
  const same =
    row.kind === entry.kind &&
    row.title === entry.title &&
    row.detail === entry.detail &&
    row.workId === entry.workId &&
    row.emailId === entry.emailId &&
    JSON.stringify(row.actions) === JSON.stringify(entry.actions);
  if (!same) await ctx.db.patch(row._id, { ...entry, updatedAt: now });
}

/** The cause was settled or went away. */
export async function settleNeedsYou(ctx: Writer, accountId: Id<"accounts">, causeKey: string) {
  const row = await rowFor(ctx, accountId, causeKey);
  if (row) await ctx.db.delete(row._id);
}

const NO_ACCESS_ERRORS = ["CONNECTION_REVOKED", "REMOTE_GONE", "REMOTE_FORBIDDEN"];

/** A write to a computer that failed three times for a reason other than Office holding the file (02, "Budgets and breakers"). */
export const WRITER_STOPPED = "writer-stopped";

async function workTitle(ctx: Writer, workId: Id<"spectraArtifacts">) {
  const work = await ctx.db.get(workId);
  return work?.title?.trim() || "Untitled";
}

/** A clash between Spectra and a source is open while its row is `open`. */
export async function needsYouForConflict(
  ctx: Writer,
  id: Id<"syncConflicts">,
  oldDoc: Doc<"syncConflicts"> | null,
  newDoc: Doc<"syncConflicts"> | null,
) {
  const wasOpen = oldDoc?.state === "open";
  const isOpen = newDoc?.state === "open";
  if (wasOpen === isOpen) return;
  const doc = (newDoc ?? oldDoc)!;
  const causeKey = `conflict:${id}`;
  if (!isOpen) return settleNeedsYou(ctx, doc.accountId, causeKey);
  await raiseNeedsYou(ctx, doc.accountId, causeKey, {
    kind: "clash",
    title: `"${await workTitle(ctx, doc.workId)}" was edited in both places`,
    detail: "Choose which version to keep.",
    workId: doc.workId,
    actions: [{ label: "Review", to: "work" }],
  });
}

/** A write to Notion or Google that stopped: lost access is reconnecting, anything else a failed write. */
export async function needsYouForCloudBinding(
  ctx: Writer,
  id: Id<"cloudBindings">,
  oldDoc: Doc<"cloudBindings"> | null,
  newDoc: Doc<"cloudBindings"> | null,
) {
  const wasParked = oldDoc?.state === "parked";
  const isParked = newDoc?.state === "parked";
  if (wasParked === isParked && (!isParked || oldDoc?.lastError === newDoc?.lastError)) return;
  const doc = (newDoc ?? oldDoc)!;
  const causeKey = `cloud:${id}`;
  // Deleted at the source: the bell's notice says so, and the guard asks when it must.
  // Files switched off is the person's own choice, not something to fix.
  if (!isParked || doc.lastError?.startsWith("REMOTE_TRASHED") || doc.lastError === "FILES_OFF") return settleNeedsYou(ctx, doc.accountId, causeKey);
  const provider = doc.provider === "notion" ? "Notion" : "Google";
  const lostAccess = NO_ACCESS_ERRORS.some((code) => (doc.lastError ?? "").startsWith(code));
  const title = await workTitle(ctx, doc.workId);
  await raiseNeedsYou(
    ctx,
    doc.accountId,
    causeKey,
    doc.lastError === "FLAPPING"
      ? {
          kind: "failed_write",
          title: `"${title}" kept changing in Spectra and ${provider}`,
          detail: "Syncing paused so nothing gets lost. Open it, check it reads right, then Sync now.",
          workId: doc.workId,
          actions: [{ label: "Open", to: "work" }],
        }
      : lostAccess
      ? {
          kind: "reconnect",
          title: `Spectra can't reach "${title}" in ${provider}`,
          detail: "Reconnect the account, or stop syncing it and keep Spectra's copy.",
          workId: doc.workId,
          actions: [{ label: "Reconnect", to: "connections" }],
        }
      : {
          kind: "failed_write",
          title: `Couldn't send "${title}" to ${provider}`,
          detail: "Your edit is kept in Spectra. Open it to try again.",
          workId: doc.workId,
          actions: [{ label: "Open", to: "work" }],
        },
  );
}

/** An Office file that couldn't be written on the computer. */
export async function needsYouForNativeOutbox(
  ctx: Writer,
  id: Id<"nativeOutbox">,
  oldDoc: Doc<"nativeOutbox"> | null,
  newDoc: Doc<"nativeOutbox"> | null,
) {
  const wasParked = oldDoc?.state === "parked";
  const isParked = newDoc?.state === "parked";
  if (wasParked === isParked) return;
  const doc = (newDoc ?? oldDoc)!;
  const causeKey = `native:${id}`;
  if (!isParked) return settleNeedsYou(ctx, doc.accountId, causeKey);
  await raiseNeedsYou(ctx, doc.accountId, causeKey, {
    kind: "failed_write",
    title: `Couldn't save "${await workTitle(ctx, doc.workId)}" on your computer`,
    detail: "Your edit is kept in Spectra. Check the computer in Connections.",
    workId: doc.workId,
    actions: [{ label: "Open Connections", to: "devices" }],
  });
}

/**
 * A save to a computer that stopped after its tries. One entry per file on
 * that computer; any later save of it that lands clears it.
 */
export async function needsYouForBridgeWrite(
  ctx: Writer,
  _id: Id<"bridgeWriteRequests">,
  oldDoc: Doc<"bridgeWriteRequests"> | null,
  newDoc: Doc<"bridgeWriteRequests"> | null,
) {
  const stopped = (doc: Doc<"bridgeWriteRequests"> | null) => doc?.state === "failed" && doc.errorCode === WRITER_STOPPED;
  const landed = newDoc?.state === "verified" && oldDoc?.state !== "verified";
  if (stopped(oldDoc) === stopped(newDoc) && !landed) return;
  const doc = (newDoc ?? oldDoc)!;
  const causeKey = `write:${doc.replicaId}`;
  if (!stopped(newDoc)) return settleNeedsYou(ctx, doc.accountId, causeKey);
  const device = await ctx.db.get(doc.deviceId);
  const where = device?.name ?? "your computer";
  await raiseNeedsYou(ctx, doc.accountId, causeKey, {
    kind: "failed_write",
    title: `Couldn't save "${await workTitle(ctx, doc.workId)}" on ${where}`,
    detail: `${doc.errorMessage ? `${where} said: ${doc.errorMessage}. ` : ""}Your edit is kept in Spectra.`,
    workId: doc.workId,
    actions: [{ label: "Try again", to: "settle", settle: "retry" }, { label: "Open Connections", to: "devices" }],
  });
}

/** A folder change the computer couldn't make after its tries waits in Needs you. */
export async function needsYouForFolderOp(
  ctx: Writer,
  id: Id<"bridgeFolderOps">,
  oldDoc: Doc<"bridgeFolderOps"> | null,
  newDoc: Doc<"bridgeFolderOps"> | null,
) {
  const wasFailed = oldDoc?.state === "failed";
  const isFailed = newDoc?.state === "failed";
  if (wasFailed === isFailed) return;
  const doc = (newDoc ?? oldDoc)!;
  const causeKey = `folder:${id}`;
  if (!isFailed) return settleNeedsYou(ctx, doc.accountId, causeKey);
  const device = await ctx.db.get(doc.deviceId);
  const where = device?.name ?? "your computer";
  const name = (doc.targetPath ?? doc.path).split("/").pop() ?? doc.path;
  const verb = doc.kind === "create" ? "make" : doc.kind === "trash" ? "delete" : doc.kind === "rename" ? "rename" : "move";
  await raiseNeedsYou(ctx, doc.accountId, causeKey, {
    kind: "failed_write",
    title: `Couldn't ${verb} the folder "${name}" on ${where}`,
    detail: doc.error ? `${where} said: ${doc.error}` : "Spectra tried five times. Check the computer, then try again.",
    actions: [{ label: "Try again", to: "settle", settle: "retry" }, { label: "Open Connections", to: "devices" }],
  });
}

/** The table each cause's id is in; the other causes have no single row behind them. */
const CAUSE_TABLES = { aside: ["sourceMounts", "bridgeMounts"], conflict: ["syncConflicts"], cloud: ["cloudBindings"], native: ["nativeOutbox"], folder: ["bridgeFolderOps"] } as const;

/** Whether what a row asks about is still there: one whose cause is gone asks nothing, however it went. */
async function causeStands(ctx: Pick<QueryCtx, "db">, row: Doc<"needsYou">) {
  const [kind, raw] = [row.causeKey.slice(0, row.causeKey.indexOf(":")), row.causeKey.slice(row.causeKey.indexOf(":") + 1)];
  const tables = CAUSE_TABLES[kind as keyof typeof CAUSE_TABLES];
  if (!tables) return true;
  for (const table of tables) {
    const id = ctx.db.normalizeId(table, raw);
    const cause = id ? await ctx.db.get(id) : null;
    // A folder that stopped syncing has nothing left to bring in.
    if (cause) return kind !== "aside" || cause.state === "active";
  }
  return false;
}

/**
 * The open decisions, newest first. `limit` is how many entries the place
 * shows (three on Connections › Overview); `count` is the bell's number, read
 * no further than the cap.
 */
export const list = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Asked before sign-in settles (the bell, Home): an empty list, never an error.
    if (!(await ctx.auth.getUserIdentity())) return { entries: [], count: 0, more: false };
    const account = await getAuthenticatedAccount(ctx).catch(() => null);
    if (!account) return { entries: [], count: 0, more: false };
    const limit = Math.max(1, Math.min(args.limit ?? 3, NEEDS_YOU_READ_CAP));
    const rows = await ctx.db
      .query("needsYou")
      .withIndex("by_account_updated", (q) => q.eq("accountId", account._id))
      .order("desc")
      .take(NEEDS_YOU_READ_CAP + 1);
    // Two causes that read the same (one conflict seen from two replicas) are one decision to the reader: the newest stands for both.
    const seen = new Set<string>();
    const distinct = rows.filter((row) => {
      const said = `${row.kind}:${row.title}`;
      if (seen.has(said)) return false;
      seen.add(said);
      return true;
    });
    const stands = await Promise.all(distinct.map((row) => causeStands(ctx, row)));
    const open = distinct.filter((_, index) => stands[index]);
    return {
      entries: open.slice(0, limit).map((row) => ({
        id: row._id,
        kind: row.kind,
        title: row.title,
        detail: row.detail,
        workId: row.workId,
        emailId: row.emailId,
        actions: row.actions,
        updatedAt: row.updatedAt,
      })),
      count: Math.min(open.length, NEEDS_YOU_READ_CAP),
      more: rows.length > NEEDS_YOU_READ_CAP,
    };
  },
});
