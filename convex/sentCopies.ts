import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { requireCapability, listDirectlyGrantedResourceIds, evaluateArtifactAccessForActor } from "./authorityShared";
import { getActiveMembership, type AuthenticatedActor } from "./identityShared";
import { loadSnapshotObject, releaseSnapshotObject } from "./artifactSnapshots";
import { requireSpectraActor } from "./spectraShared";
import { artifactCard } from "./orgTreeShared";
import { createArtifact } from "./spectraArtifacts";
import { asFrozen, copyHome, freezeArtifact, inWorkspace, memberWorkspaces, personOf, placeSources, workspaceMembers } from "./sharingShared";

/*
 * Send a copy (11-sharing.md): a frozen snapshot of an artifact, one per
 * send however many receive it. People find it in Shared with me, a class
 * finds it under "Shared in this class". Opening it reads the snapshot and
 * costs them nothing; editing or "Add to my Library" makes a copy theirs.
 */

/** People one send can name; a class or group is one target however big. */
export const SEND_PEOPLE_LIMIT = 50;
export const SEND_PLACES_LIMIT = 10;
/** Unsent copies go this long after unsending. */
export const UNSENT_KEEP_MS = 30 * 86_400_000;
const MESSAGE_LIMIT = 500;
const SHARED_WITH_ME_LIMIT = 100;
const NOT_COPYABLE = new Set(["agent", "timetable", "thread_reference"]);

type Ctx = QueryCtx | MutationCtx;

async function sentCopyFor(ctx: Ctx, actor: AuthenticatedActor, sentCopyId: Id<"sentCopies">) {
  const row = await ctx.db.get(sentCopyId);
  if (!row || row.schoolId !== actor.schoolId) return null;
  const mine = row.senderAccountId === actor.accountId;
  const recipient = await ctx.db
    .query("sentCopyRecipients")
    .withIndex("by_copy_account", (q) => q.eq("sentCopyId", row._id).eq("accountId", actor.accountId))
    .first();
  if (mine) return { row, recipient, mine };
  if (recipient?.keptArtifactId) return { row, recipient, mine };
  if (row.unsentAt !== undefined || recipient?.removedAt !== undefined) return null;
  if (recipient?.named) return { row, recipient, mine };
  if (row.workspaceId) {
    const workspace = await ctx.db.get(row.workspaceId);
    if (workspace && (await inWorkspace(ctx, actor, workspace))) return { row, recipient, mine };
  }
  return null;
}

async function requireSentCopy(ctx: Ctx, actor: AuthenticatedActor, sentCopyId: Id<"sentCopies">) {
  const found = await sentCopyFor(ctx, actor, sentCopyId);
  if (!found) throw new Error("SENT_COPY_NOT_FOUND: This copy is no longer shared with you.");
  return found;
}

/** Where the person can send copies: the classes and groups they lead or belong to that have people in them. */
export const targets = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const owned = await ctx.db
      .query("spectraWorkspaces")
      .withIndex("by_account_status_activity", (q) => q.eq("ownerAccountId", actor.accountId).eq("status", "active"))
      .order("desc")
      .take(40);
    const places = [];
    for (const workspace of owned) {
      const people = await workspaceMembers(ctx, workspace, 300);
      if (people.length) places.push({ workspaceId: workspace._id, title: workspace.title, color: workspace.color, people: people.length, leader: true });
    }
    for (const workspace of await memberWorkspaces(ctx, actor)) {
      const people = await workspaceMembers(ctx, workspace, 300);
      places.push({ workspaceId: workspace._id, title: workspace.title, color: workspace.color, people: people.length + 1, leader: false });
    }
    return places;
  },
});

export const send = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    people: v.array(v.id("accounts")),
    workspaceIds: v.array(v.id("spectraWorkspaces")),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    await requireCapability(ctx, "artifact", args.artifactId, "share");
    const artifact = await ctx.db.get(args.artifactId);
    if (!artifact || artifact.schoolId !== actor.schoolId) throw new Error("SENT_COPY_NOT_FOUND: That artifact is no longer here.");
    if (NOT_COPYABLE.has(artifact.blueprintKey)) throw new Error("SENT_COPY_KIND: This kind of artifact can't be sent as a copy.");
    const people = [...new Set(args.people)].filter((id) => id !== actor.accountId);
    const places = [...new Set(args.workspaceIds)];
    if (!people.length && !places.length) throw new Error("SENT_COPY_NOBODY: Choose who gets the copy.");
    if (people.length > SEND_PEOPLE_LIMIT) throw new Error(`SENT_COPY_TOO_MANY: Send to ${SEND_PEOPLE_LIMIT} people at most, or to a class.`);
    if (places.length > SEND_PLACES_LIMIT) throw new Error(`SENT_COPY_TOO_MANY: Send to ${SEND_PLACES_LIMIT} classes or groups at most.`);
    for (const accountId of people) {
      const membership = await getActiveMembership(ctx, accountId);
      if (!membership || membership.schoolId !== actor.schoolId)
        throw new Error("SHARING_SCHOOL_BOUNDARY: Sharing stays inside your school.");
    }
    const workspaces: Doc<"spectraWorkspaces">[] = [];
    for (const workspaceId of places) {
      const workspace = await ctx.db.get(workspaceId);
      if (!workspace || workspace.schoolId !== actor.schoolId || !(await inWorkspace(ctx, actor, workspace)))
        throw new Error("SENT_COPY_PLACE: You can only send to classes and groups you are in.");
      workspaces.push(workspace);
    }
    const message = args.message?.trim().slice(0, MESSAGE_LIMIT) || undefined;
    const frozen = await freezeArtifact(ctx, artifact);
    const now = Date.now();
    const base = {
      schoolId: actor.schoolId,
      senderAccountId: actor.accountId,
      artifactId: artifact._id,
      blueprintKey: artifact.blueprintKey,
      title: artifact.title,
      byteLength: frozen.byteLength,
      version: 1,
      ...(message ? { message } : {}),
      sentAt: now,
      updatedAt: now,
    };
    const ids: Id<"sentCopies">[] = [];
    // Every row holds the one content-addressed snapshot; a release recounts the rows.
    if (people.length) {
      const id = await ctx.db.insert("sentCopies", { ...base, snapshotRef: frozen.snapshotRef, recipientCount: people.length });
      for (const accountId of people)
        await ctx.db.insert("sentCopyRecipients", { sentCopyId: id, accountId, schoolId: actor.schoolId, named: true, sentAt: now });
      ids.push(id);
    }
    for (const workspace of workspaces) {
      const count = (await workspaceMembers(ctx, workspace)).length + (workspace.ownerAccountId === actor.accountId ? 0 : 1);
      ids.push(await ctx.db.insert("sentCopies", { ...base, snapshotRef: frozen.snapshotRef, workspaceId: workspace._id, recipientCount: count }));
    }
    return { sentCopyIds: ids, people: people.length, places: workspaces.length };
  },
});

/** What the person sent of this artifact, newest first, for the Share sheet. */
export const sentOf = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await ctx.db
      .query("sentCopies")
      .withIndex("by_artifact_sent", (q) => q.eq("artifactId", args.artifactId))
      .order("desc")
      .take(30);
    const artifact = await artifactCard(ctx, args.artifactId);
    const out = [];
    for (const row of rows) {
      if (row.senderAccountId !== actor.accountId || row.unsentAt !== undefined) continue;
      const workspace = row.workspaceId ? await ctx.db.get(row.workspaceId) : null;
      const named = row.workspaceId
        ? []
        : await ctx.db.query("sentCopyRecipients").withIndex("by_copy_account", (q) => q.eq("sentCopyId", row._id)).take(6);
      out.push({
        sentCopyId: row._id,
        sentAt: row.sentAt,
        version: row.version,
        to: workspace ? workspace.title : null,
        people: await Promise.all(named.map((entry) => personOf(ctx, entry.accountId))),
        recipientCount: row.recipientCount,
        // The original changed since this was sent: Send the new version has something to send.
        changed: Boolean(artifact && artifact.updatedAt > row.updatedAt),
      });
    }
    return out;
  },
});

/** One new snapshot for everyone the copy went to; copies already made stay as they are. */
export const sendNewVersion = mutation({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await ctx.db.get(args.sentCopyId);
    if (!row || row.senderAccountId !== actor.accountId || row.unsentAt !== undefined) throw new Error("SENT_COPY_NOT_FOUND: That copy is no longer sent.");
    const artifact = await ctx.db.get(row.artifactId);
    if (!artifact || artifact.status === "deleted") throw new Error("SENT_COPY_NOT_FOUND: The original is gone, so there is no newer version.");
    const frozen = await freezeArtifact(ctx, artifact);
    const now = Date.now();
    await ctx.db.patch(row._id, { snapshotRef: frozen.snapshotRef, byteLength: frozen.byteLength, title: artifact.title, version: row.version + 1, updatedAt: now });
    // Released after the row lets go of it: a release recounts the rows that still hold it.
    if (row.snapshotRef !== frozen.snapshotRef) await releaseSnapshotObject(ctx, row.schoolId, row.snapshotRef);
    return { version: row.version + 1 };
  },
});

/** Gone from Shared with me for everyone who hadn't made it theirs. */
export const unsend = mutation({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await ctx.db.get(args.sentCopyId);
    if (!row || row.senderAccountId !== actor.accountId) throw new Error("SENT_COPY_NOT_FOUND: That copy is no longer sent.");
    if (row.unsentAt === undefined) await ctx.db.patch(row._id, { unsentAt: Date.now(), updatedAt: Date.now() });
    return { ok: true };
  },
});

type SharedItem = {
  key: string;
  kind: "copy" | "together";
  sentCopyId?: Id<"sentCopies">;
  artifactId?: Id<"spectraArtifacts">;
  keptArtifactId?: Id<"spectraArtifacts">;
  title: string;
  blueprintKey: string;
  from: { accountId: Id<"accounts">; name: string; avatarUrl?: string };
  place: { workspaceId: Id<"spectraWorkspaces">; title: string } | null;
  at: number;
  opened: boolean;
  newer: boolean;
  level?: "read" | "modify";
};

function copyItem(row: Doc<"sentCopies">, from: SharedItem["from"], place: SharedItem["place"], recipient: Doc<"sentCopyRecipients"> | null): SharedItem {
  return {
    key: `copy:${row._id}`,
    kind: "copy",
    sentCopyId: row._id,
    ...(recipient?.keptArtifactId ? { keptArtifactId: recipient.keptArtifactId } : {}),
    title: row.title,
    blueprintKey: row.blueprintKey,
    from,
    place,
    at: row.updatedAt,
    opened: recipient?.openedAt !== undefined,
    newer: recipient?.openedAt !== undefined && (recipient.seenVersion ?? 1) < row.version,
  };
}

/**
 * Shared with me (11, "What is saved, and what is only shown"): copies sent
 * to the person or to their classes, and artifacts they edit together with
 * someone, newest first. None of it counts as theirs.
 */
export const sharedWithMe = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const people = new Map<string, SharedItem["from"]>();
    const who = async (accountId: Id<"accounts">) => {
      const known = people.get(accountId);
      if (known) return known;
      const person = await personOf(ctx, accountId);
      people.set(accountId, person);
      return person;
    };
    const items: SharedItem[] = [];
    const seen = new Set<string>();
    const rows = await ctx.db
      .query("sentCopyRecipients")
      .withIndex("by_account_sent", (q) => q.eq("accountId", actor.accountId))
      .order("desc")
      .take(SHARED_WITH_ME_LIMIT);
    const mine = new Map(rows.map((row) => [row.sentCopyId as string, row]));
    // A Library copy deleted for good is no copy: the item opens what was sent again.
    const keptLive = async (recipient: Doc<"sentCopyRecipients"> | null) => {
      if (!recipient?.keptArtifactId) return recipient;
      const kept = await artifactCard(ctx, recipient.keptArtifactId);
      return kept && kept.status !== "deleted" ? recipient : { ...recipient, keptArtifactId: undefined };
    };
    for (const raw of rows) {
      if (raw.removedAt !== undefined || !raw.named) continue;
      const row = await ctx.db.get(raw.sentCopyId);
      if (!row) continue;
      const recipient = (await keptLive(raw))!;
      if (row.unsentAt !== undefined && !recipient.keptArtifactId) continue;
      seen.add(row._id);
      items.push(copyItem(row, await who(row.senderAccountId), null, recipient));
    }
    for (const workspace of await memberWorkspaces(ctx, actor)) {
      const sends = await ctx.db
        .query("sentCopies")
        .withIndex("by_workspace_sent", (q) => q.eq("workspaceId", workspace._id).eq("unsentAt", undefined))
        .order("desc")
        .take(20);
      for (const row of sends) {
        if (seen.has(row._id) || row.senderAccountId === actor.accountId) continue;
        const recipient = await keptLive(mine.get(row._id) ?? null);
        if (recipient?.removedAt !== undefined) continue;
        seen.add(row._id);
        items.push(copyItem(row, await who(row.senderAccountId), { workspaceId: workspace._id, title: workspace.title }, recipient));
      }
    }
    for (const raw of (await listDirectlyGrantedResourceIds(ctx, actor, "artifact")).slice(0, 60)) {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", raw);
      const artifact = artifactId ? await artifactCard(ctx, artifactId) : null;
      if (!artifact || artifact.status === "deleted" || artifact.ownerAccountId === actor.accountId) continue;
      if (NOT_COPYABLE.has(artifact.blueprintKey)) continue;
      const access = await evaluateArtifactAccessForActor(ctx, actor, artifact._id).catch(() => null);
      if (!access?.allowed || !access.level) continue;
      items.push({
        key: `together:${artifact._id}`,
        kind: "together",
        artifactId: artifact._id,
        title: artifact.title,
        blueprintKey: artifact.blueprintKey,
        from: await who(artifact.ownerAccountId),
        place: null,
        at: artifact.updatedAt,
        opened: true,
        newer: false,
        level: access.level,
      });
    }
    return items.sort((a, b) => b.at - a.at);
  },
});

/** "Shared in this class": copies sent to the class, or to a class shown inside it. */
export const inPlace = query({
  args: { workspaceId: v.id("spectraWorkspaces") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const out: SharedItem[] = [];
    for (const workspace of await placeSources(ctx, actor, args.workspaceId)) {
      const sends = await ctx.db
        .query("sentCopies")
        .withIndex("by_workspace_sent", (q) => q.eq("workspaceId", workspace._id).eq("unsentAt", undefined))
        .order("desc")
        .take(30);
      for (const row of sends) {
        const recipient = await ctx.db
          .query("sentCopyRecipients")
          .withIndex("by_copy_account", (q) => q.eq("sentCopyId", row._id).eq("accountId", actor.accountId))
          .first();
        if (recipient?.removedAt !== undefined) continue;
        out.push(copyItem(row, await personOf(ctx, row.senderAccountId), { workspaceId: workspace._id, title: workspace.title }, recipient));
      }
    }
    return out.sort((a, b) => b.at - a.at);
  },
});

/** The copy as it was sent, to read. */
export const open = query({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const found = await sentCopyFor(ctx, actor, args.sentCopyId);
    if (!found) return null;
    const { row, recipient, mine } = found;
    const frozen = asFrozen(await loadSnapshotObject(ctx, row.schoolId, row.snapshotRef).catch(() => null));
    const workspace = row.workspaceId ? await ctx.db.get(row.workspaceId) : null;
    const kept = recipient?.keptArtifactId ? await artifactCard(ctx, recipient.keptArtifactId) : null;
    return {
      sentCopyId: row._id,
      ...frozen,
      from: await personOf(ctx, row.senderAccountId),
      place: workspace ? { workspaceId: workspace._id, title: workspace.title } : null,
      message: row.message,
      sentAt: row.sentAt,
      updatedAt: row.updatedAt,
      version: row.version,
      mine,
      keptArtifactId: kept && kept.status !== "deleted" ? kept._id : null,
    };
  },
});

async function recipientRow(ctx: MutationCtx, actor: AuthenticatedActor, row: Doc<"sentCopies">, existing: Doc<"sentCopyRecipients"> | null) {
  if (existing) return existing;
  const id = await ctx.db.insert("sentCopyRecipients", { sentCopyId: row._id, accountId: actor.accountId, schoolId: actor.schoolId, named: false, sentAt: row.sentAt });
  return (await ctx.db.get(id))!;
}

export const markOpened = mutation({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row, recipient, mine } = await requireSentCopy(ctx, actor, args.sentCopyId);
    if (mine) return { ok: true };
    const entry = await recipientRow(ctx, actor, row, recipient);
    if (entry.openedAt === undefined || (entry.seenVersion ?? 0) < row.version)
      await ctx.db.patch(entry._id, { openedAt: entry.openedAt ?? Date.now(), seenVersion: row.version });
    return { ok: true };
  },
});

/**
 * Make it theirs: a copy in their Library (in the class it was sent to, or
 * General), made once. Editing a sent copy calls this first.
 */
export const keep = mutation({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row, recipient } = await requireSentCopy(ctx, actor, args.sentCopyId);
    if (recipient?.keptArtifactId) {
      const kept = await ctx.db.get(recipient.keptArtifactId);
      if (kept && kept.status !== "deleted") return { artifactId: kept._id, made: false };
    }
    const frozen = asFrozen(await loadSnapshotObject(ctx, row.schoolId, row.snapshotRef));
    const workspaceId = await copyHome(ctx, actor, row.workspaceId);
    const created = await createArtifact(ctx, {
      blueprintKey: frozen.blueprintKey as Parameters<typeof createArtifact>[1]["blueprintKey"],
      title: frozen.title.slice(0, 300),
      ...(frozen.summary ? { summary: frozen.summary } : {}),
      content: frozen.content,
      tags: frozen.tags,
      ...(workspaceId ? { workspaceId } : {}),
      ...(frozen.nativeFormat ? { nativeFormat: frozen.nativeFormat } : {}),
      ...(frozen.contextSummary ? { contextSummary: frozen.contextSummary } : {}),
      source: "artifact",
    }, row.artifactId);
    const entry = await recipientRow(ctx, actor, row, recipient);
    await ctx.db.patch(entry._id, { keptArtifactId: created.artifactId, openedAt: entry.openedAt ?? Date.now(), seenVersion: row.version });
    return { artifactId: created.artifactId, made: true };
  },
});

/** Out of the person's Shared with me; the sender's copy and anyone else's stay. */
export const removeFromShared = mutation({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row, recipient, mine } = await requireSentCopy(ctx, actor, args.sentCopyId);
    if (mine) throw new Error("SENT_COPY_YOURS: To take back a copy you sent, use Unsend.");
    const entry = await recipientRow(ctx, actor, row, recipient);
    await ctx.db.patch(entry._id, { removedAt: Date.now() });
    return { ok: true };
  },
});

/** Back in Shared with me, for "Undo this run". */
export const putBack = mutation({
  args: { sentCopyId: v.id("sentCopies") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const entry = await ctx.db.query("sentCopyRecipients").withIndex("by_copy_account", (q) => q.eq("sentCopyId", args.sentCopyId).eq("accountId", actor.accountId)).first();
    if (entry?.removedAt !== undefined) await ctx.db.patch(entry._id, { removedAt: undefined });
    return { ok: true };
  },
});

/** Unsent copies go 30 days after unsending, with their snapshot and recipient rows. */
export async function sweepSentCopies(ctx: MutationCtx, now: number, limit: number) {
  const rows = await ctx.db
    .query("sentCopies")
    .withIndex("by_unsent", (q) => q.gt("unsentAt", 0).lt("unsentAt", now - UNSENT_KEEP_MS))
    .take(limit);
  let copies = 0;
  let recipients = 0;
  for (const row of rows) {
    const page = await ctx.db.query("sentCopyRecipients").withIndex("by_copy_account", (q) => q.eq("sentCopyId", row._id)).take(limit);
    for (const entry of page) await ctx.db.delete(entry._id);
    recipients += page.length;
    if (page.length === limit) break;
    await ctx.db.delete(row._id);
    await releaseSnapshotObject(ctx, row.schoolId, row.snapshotRef);
    copies += 1;
  }
  const removed: Record<string, number> = {};
  if (copies) removed.sentCopies = copies;
  if (recipients) removed.sentCopyRecipients = recipients;
  return { removed, more: rows.length === limit || recipients >= limit };
}

/** Notices for the bell: a copy sent to the person and not opened yet, or a newer version of one they opened. */
export async function loadSentCopyNotices(ctx: QueryCtx, actor: AuthenticatedActor) {
  const rows = await ctx.db
    .query("sentCopyRecipients")
    .withIndex("by_account_sent", (q) => q.eq("accountId", actor.accountId))
    .order("desc")
    .take(20);
  const out = [];
  for (const entry of rows) {
    if (!entry.named || entry.removedAt !== undefined || entry.keptArtifactId) continue;
    const row = await ctx.db.get(entry.sentCopyId);
    if (!row || row.unsentAt !== undefined) continue;
    const fresh = entry.openedAt === undefined;
    const newer = !fresh && (entry.seenVersion ?? 1) < row.version;
    if (!fresh && !newer) continue;
    const from = await personOf(ctx, row.senderAccountId);
    out.push({
      id: `sent:${row._id}:${row.version}`,
      sentCopyId: row._id,
      title: newer ? `${from.name} sent a newer version` : `${from.name} sent you a copy`,
      detail: row.title,
      createdAt: row.updatedAt,
    });
  }
  return out;
}
