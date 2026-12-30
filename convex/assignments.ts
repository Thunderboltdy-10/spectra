import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { bumpPolicyVersion, evaluateArtifactAccessForActor } from "./authorityShared";
import type { AuthenticatedActor } from "./identityShared";
import { loadSnapshotObject, releaseSnapshotObject } from "./artifactSnapshots";
import { requireSpectraActor } from "./spectraShared";
import { createArtifact } from "./spectraArtifacts";
import { asFrozen, copyHome, freezeArtifact, frozenOf, inWorkspace, isLeader, memberWorkspaces, personOf, placeSources, workspaceMembers } from "./sharingShared";

/*
 * Assignments (11-sharing.md): a leader asks a class or group for work.
 * Each member's copy is made the first time they open it, and a hand-in is a
 * frozen snapshot of it. Leaders see only "Handed in" or "Not handed in
 * yet": nobody watches anyone, so nothing here tells a leader whether a
 * member has started or what an unhanded copy holds.
 */

const TITLE_LIMIT = 200;
const INSTRUCTIONS_LIMIT = 4_000;
const FEEDBACK_LIMIT = 4_000;
const PLACES_LIMIT = 10;
/** One reminder an hour at most, so Remind can't become a stream of notifications. */
export const REMIND_EVERY_MS = 3_600_000;
const NOT_ASSIGNABLE = new Set(["agent", "timetable", "thread_reference", "planner_task"]);

type Ctx = QueryCtx | MutationCtx;
type BlueprintKey = Parameters<typeof createArtifact>[1]["blueprintKey"];

async function live(ctx: Ctx, assignmentId: Id<"assignments">) {
  const row = await ctx.db.get(assignmentId);
  return row && row.deletedAt === undefined ? row : null;
}

/** The assignment, for its leader. */
async function requireLed(ctx: Ctx, actor: AuthenticatedActor, assignmentId: Id<"assignments">) {
  const row = await live(ctx, assignmentId);
  const workspace = row ? await ctx.db.get(row.workspaceId) : null;
  if (!row || !workspace || row.schoolId !== actor.schoolId || !isLeader(workspace, actor.accountId))
    throw new Error("ASSIGNMENT_NOT_FOUND: This assignment is no longer here.");
  return { row, workspace };
}

/** The assignment, for one of its members. */
async function requireMember(ctx: Ctx, actor: AuthenticatedActor, assignmentId: Id<"assignments">) {
  const row = await live(ctx, assignmentId);
  const workspace = row ? await ctx.db.get(row.workspaceId) : null;
  if (!row || !workspace || row.schoolId !== actor.schoolId || isLeader(workspace, actor.accountId) || !(await inWorkspace(ctx, actor, workspace)))
    throw new Error("ASSIGNMENT_NOT_FOUND: This assignment is no longer here.");
  return { row, workspace };
}

async function handInOf(ctx: Ctx, assignmentId: Id<"assignments">, accountId: Id<"accounts">) {
  return ctx.db
    .query("handIns")
    .withIndex("by_assignment_account", (q) => q.eq("assignmentId", assignmentId).eq("accountId", accountId))
    .first();
}

/** What a member sees of their own progress. */
export type MemberState = "not_started" | "started" | "handed_in" | "returned";
const memberState = (handIn: Doc<"handIns"> | null): MemberState => handIn?.state ?? "not_started";

const late = (row: Pick<Doc<"assignments">, "dueAt">, at: number | undefined) => row.dueAt !== undefined && at !== undefined && at > row.dueAt;

function cleanText(text: string | undefined, limit: number) {
  const value = text?.trim().slice(0, limit);
  return value ? value : undefined;
}

export const create = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    workspaceIds: v.array(v.id("spectraWorkspaces")),
    title: v.string(),
    instructions: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    answersOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const access = await evaluateArtifactAccessForActor(ctx, actor, args.artifactId);
    const artifact = await ctx.db.get(args.artifactId);
    if (!access.allowed || !artifact || artifact.schoolId !== actor.schoolId) throw new Error("ASSIGNMENT_ARTIFACT: That artifact is no longer here.");
    if (NOT_ASSIGNABLE.has(artifact.blueprintKey)) throw new Error("ASSIGNMENT_KIND: This kind of artifact can't be assigned.");
    const title = cleanText(args.title, TITLE_LIMIT);
    if (!title) throw new Error("ASSIGNMENT_TITLE: Give the assignment a title.");
    const places = [...new Set(args.workspaceIds)];
    if (!places.length) throw new Error("ASSIGNMENT_PLACE: Choose a class or group.");
    if (places.length > PLACES_LIMIT) throw new Error(`ASSIGNMENT_PLACE: Choose ${PLACES_LIMIT} classes or groups at most.`);
    const workspaces: Doc<"spectraWorkspaces">[] = [];
    for (const id of places) {
      const workspace = await ctx.db.get(id);
      if (!workspace || workspace.status !== "active" || workspace.schoolId !== actor.schoolId || !isLeader(workspace, actor.accountId))
        throw new Error("ASSIGNMENT_PLACE: You can assign work only in classes and groups you lead.");
      workspaces.push(workspace);
    }
    const frozen = frozenOf(artifact);
    const now = Date.now();
    const batchKey = `${actor.accountId}:${now}:${Math.random().toString(36).slice(2, 8)}`;
    const answersOnly = artifact.blueprintKey === "document" && args.answersOnly === true;
    const ids: Id<"assignments">[] = [];
    for (const workspace of workspaces) {
      // The template is the leader's own copy in the class; their original stays as it is.
      const template = await createArtifact(ctx, {
        blueprintKey: frozen.blueprintKey as BlueprintKey,
        title,
        ...(frozen.summary ? { summary: frozen.summary } : {}),
        content: frozen.content,
        tags: frozen.tags,
        workspaceId: workspace._id,
        ...(frozen.nativeFormat ? { nativeFormat: frozen.nativeFormat } : {}),
        ...(frozen.contextSummary ? { contextSummary: frozen.contextSummary } : {}),
        source: "artifact",
      });
      if (artifact.blueprintKey === "quiz") await shareWithWorkspace(ctx, actor, template.artifactId, workspace._id);
      ids.push(
        await ctx.db.insert("assignments", {
          schoolId: actor.schoolId,
          workspaceId: workspace._id,
          creatorAccountId: actor.accountId,
          batchKey,
          title,
          ...(cleanText(args.instructions, INSTRUCTIONS_LIMIT) ? { instructions: cleanText(args.instructions, INSTRUCTIONS_LIMIT) } : {}),
          templateArtifactId: template.artifactId,
          blueprintKey: artifact.blueprintKey,
          ...(args.dueAt ? { dueAt: args.dueAt } : {}),
          answersOnly,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    return { assignmentIds: ids };
  },
});

/** A quiz is taken from the template, so its members can open it (answers stay hidden from readers). */
async function shareWithWorkspace(ctx: MutationCtx, actor: AuthenticatedActor, artifactId: Id<"spectraArtifacts">, workspaceId: Id<"spectraWorkspaces">) {
  const nodes = await ctx.db
    .query("orgNodes")
    .withIndex("by_account_kind_source", (q) => q.eq("accountId", actor.accountId).eq("kind", "work").eq("sourceId", artifactId))
    .take(4);
  for (const node of nodes) {
    if (node.deletedAt !== undefined || node.workspaceContextId !== workspaceId || node.accessProjection === true) continue;
    await ctx.db.patch(node._id, { accessProjection: true });
    await bumpPolicyVersion(ctx, "artifact", artifactId, actor.schoolId, actor.accountId);
  }
}

/** Editing the title, instructions or due time reaches every class it was given to. */
export const update = mutation({
  args: {
    assignmentId: v.id("assignments"),
    title: v.optional(v.string()),
    instructions: v.optional(v.string()),
    dueAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireLed(ctx, actor, args.assignmentId);
    const title = args.title === undefined ? undefined : cleanText(args.title, TITLE_LIMIT);
    if (args.title !== undefined && !title) throw new Error("ASSIGNMENT_TITLE: Give the assignment a title.");
    const now = Date.now();
    const batch = await ctx.db.query("assignments").withIndex("by_batch", (q) => q.eq("batchKey", row.batchKey)).take(PLACES_LIMIT);
    for (const entry of batch) {
      if (entry.deletedAt !== undefined || entry.creatorAccountId !== actor.accountId) continue;
      await ctx.db.patch(entry._id, {
        ...(title ? { title } : {}),
        ...(args.instructions !== undefined ? { instructions: cleanText(args.instructions, INSTRUCTIONS_LIMIT) } : {}),
        ...(args.dueAt !== undefined ? { dueAt: args.dueAt ?? undefined } : {}),
        updatedAt: now,
      });
    }
    return { ok: true };
  },
});

/** Gone from Tasks and the class; members' copies and hand-ins stay theirs. */
export const remove = mutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireLed(ctx, actor, args.assignmentId);
    await ctx.db.patch(row._id, { deletedAt: Date.now(), updatedAt: Date.now() });
    return { ok: true };
  },
});

export const remind = mutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireLed(ctx, actor, args.assignmentId);
    const now = Date.now();
    if (row.remindedAt !== undefined && now - row.remindedAt < REMIND_EVERY_MS) return { reminded: false, next: row.remindedAt + REMIND_EVERY_MS };
    await ctx.db.patch(row._id, { remindedAt: now, updatedAt: now });
    return { reminded: true, next: now + REMIND_EVERY_MS };
  },
});

async function leaderSummary(ctx: Ctx, row: Doc<"assignments">, workspace: Doc<"spectraWorkspaces">) {
  const members = await workspaceMembers(ctx, workspace);
  const handedIn = await ctx.db
    .query("handIns")
    .withIndex("by_assignment_state", (q) => q.eq("assignmentId", row._id).eq("state", "handed_in"))
    .take(members.length + 1);
  const returned = await ctx.db
    .query("handIns")
    .withIndex("by_assignment_state", (q) => q.eq("assignmentId", row._id).eq("state", "returned"))
    .take(members.length + 1);
  const fresh = handedIn.filter((entry) => (entry.handedInAt ?? 0) > (row.leaderSeenAt ?? 0)).length;
  return { members: members.length, handedIn: handedIn.length + returned.length, toReturn: handedIn.length, fresh };
}

function view(row: Doc<"assignments">, workspace: Doc<"spectraWorkspaces">) {
  return {
    assignmentId: row._id,
    title: row.title,
    instructions: row.instructions,
    dueAt: row.dueAt,
    blueprintKey: row.blueprintKey,
    answersOnly: row.answersOnly,
    templateArtifactId: row.templateArtifactId,
    place: { workspaceId: workspace._id, title: workspace.title, color: workspace.color },
    createdAt: row.createdAt,
  };
}

async function memberView(ctx: Ctx, actor: AuthenticatedActor, row: Doc<"assignments">, workspace: Doc<"spectraWorkspaces">) {
  const handIn = await handInOf(ctx, row._id, actor.accountId);
  return {
    ...view(row, workspace),
    leader: false as const,
    from: await personOf(ctx, row.creatorAccountId),
    state: memberState(handIn),
    late: late(row, handIn?.handedInAt) || (handIn?.state !== "handed_in" && handIn?.state !== "returned" && row.dueAt !== undefined && row.dueAt < Date.now()),
    copyArtifactId: handIn?.copyArtifactId,
    handedInAt: handIn?.state === "handed_in" || handIn?.state === "returned" ? handIn.handedInAt : undefined,
    score: handIn?.state === "returned" ? handIn.score : undefined,
    maxScore: handIn?.state === "returned" ? handIn.maxScore : undefined,
    feedback: handIn?.state === "returned" ? handIn.feedback : undefined,
  };
}

/** A class's assignments, for its page: a leader's with counts, a member's with their own progress. */
export const inPlace = query({
  args: { workspaceId: v.id("spectraWorkspaces") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const out = [];
    for (const workspace of await placeSources(ctx, actor, args.workspaceId)) {
      const rows = await ctx.db
        .query("assignments")
        .withIndex("by_workspace_created", (q) => q.eq("workspaceId", workspace._id).eq("deletedAt", undefined))
        .order("desc")
        .take(40);
      for (const row of rows) {
        if (isLeader(workspace, actor.accountId)) out.push({ ...view(row, workspace), leader: true as const, ...(await leaderSummary(ctx, row, workspace)) });
        else out.push(await memberView(ctx, actor, row, workspace));
      }
    }
    return out;
  },
});

/** Everything assigned to the person, for Tasks: open ones by due date, then the rest. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const out = [];
    for (const workspace of await memberWorkspaces(ctx, actor)) {
      if (isLeader(workspace, actor.accountId)) continue;
      const rows = await ctx.db
        .query("assignments")
        .withIndex("by_workspace_created", (q) => q.eq("workspaceId", workspace._id).eq("deletedAt", undefined))
        .order("desc")
        .take(20);
      for (const row of rows) out.push(await memberView(ctx, actor, row, workspace));
    }
    return out.sort((a, b) => (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER));
  },
});

/**
 * The assignment's page. A leader sees every member with Handed in (the
 * time, and Late) or Not handed in yet; a member sees their own.
 */
export const page = query({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await live(ctx, args.assignmentId);
    const workspace = row ? await ctx.db.get(row.workspaceId) : null;
    if (!row || !workspace || row.schoolId !== actor.schoolId) return null;
    if (!isLeader(workspace, actor.accountId)) {
      if (!(await inWorkspace(ctx, actor, workspace))) return null;
      return { ...(await memberView(ctx, actor, row, workspace)), roster: null };
    }
    const members = await workspaceMembers(ctx, workspace);
    const roster = [];
    for (const accountId of members) {
      const handIn = await handInOf(ctx, row._id, accountId);
      const shown = handIn && (handIn.state === "handed_in" || handIn.state === "returned") ? handIn : null;
      roster.push({
        person: await personOf(ctx, accountId),
        handInId: shown?._id ?? null,
        state: shown ? shown.state : ("not_handed_in" as const),
        handedInAt: shown?.handedInAt,
        late: shown ? late(row, shown.handedInAt) : false,
        score: shown?.score,
        maxScore: shown?.maxScore,
        feedback: shown?.feedback,
        returnedAt: shown?.returnedAt,
      });
    }
    roster.sort((a, b) => (a.state === "not_handed_in" ? 1 : 0) - (b.state === "not_handed_in" ? 1 : 0) || a.person.name.localeCompare(b.person.name));
    return {
      ...view(row, workspace),
      leader: true as const,
      ...(await leaderSummary(ctx, row, workspace)),
      remindedAt: row.remindedAt,
      roster,
    };
  },
});

/** The leader has seen the hand-ins so far: the bell's "12 people handed in" settles. */
export const markSeen = mutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireLed(ctx, actor, args.assignmentId);
    await ctx.db.patch(row._id, { leaderSeenAt: Date.now() });
    return { ok: true };
  },
});

/**
 * A member opens the assignment: their own copy is made the first time, in
 * their class. A quiz is taken from the template, so nothing is copied.
 */
export const open = mutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireMember(ctx, actor, args.assignmentId);
    const existing = await handInOf(ctx, row._id, actor.accountId);
    if (existing?.copyArtifactId) {
      const copy = await ctx.db.get(existing.copyArtifactId);
      if (copy && copy.status !== "deleted") return { artifactId: copy._id, made: false };
    }
    const now = Date.now();
    if (row.blueprintKey === "quiz") {
      if (!existing) await ctx.db.insert("handIns", { assignmentId: row._id, accountId: actor.accountId, schoolId: actor.schoolId, state: "started", createdAt: now, updatedAt: now });
      return { artifactId: row.templateArtifactId, made: false };
    }
    const template = await ctx.db.get(row.templateArtifactId);
    if (!template || template.status === "deleted") throw new Error("ASSIGNMENT_TEMPLATE_GONE: The work for this assignment was deleted. Ask the person who set it.");
    const frozen = frozenOf(template);
    const workspaceId = await copyHome(ctx, actor, row.workspaceId);
    const created = await createArtifact(ctx, {
      blueprintKey: frozen.blueprintKey as BlueprintKey,
      title: row.title,
      ...(frozen.summary ? { summary: frozen.summary } : {}),
      content: frozen.content,
      tags: frozen.tags,
      ...(workspaceId ? { workspaceId } : {}),
      ...(frozen.nativeFormat ? { nativeFormat: frozen.nativeFormat } : {}),
      ...(frozen.contextSummary ? { contextSummary: frozen.contextSummary } : {}),
      source: "artifact",
    }, template._id);
    if (existing) await ctx.db.patch(existing._id, { copyArtifactId: created.artifactId, updatedAt: now });
    else
      await ctx.db.insert("handIns", {
        assignmentId: row._id,
        accountId: actor.accountId,
        schoolId: actor.schoolId,
        copyArtifactId: created.artifactId,
        state: "started",
        createdAt: now,
        updatedAt: now,
      });
    return { artifactId: created.artifactId, made: true };
  },
});

/** What the AI wrote or changed in the copy, from its versions, for a hand-in that includes it. */
async function aiChangesOf(ctx: Ctx, artifactId: Id<"spectraArtifacts">) {
  const versions = await ctx.db
    .query("spectraArtifactVersions")
    .withIndex("by_artifact_created", (q) => q.eq("artifactId", artifactId))
    .order("desc")
    .take(200);
  return versions
    .filter((version) => version.source === "ai")
    .map((version) => `${new Date(version.createdAt).toISOString().slice(0, 16).replace("T", " ")} ${version.summary ?? "Changed by Spectra"}`)
    .slice(0, 50);
}

/** Hand in: the copy frozen as it is now (a quiz: its latest finished attempt). Late shows, but nothing stops it. */
export const handIn = mutation({
  args: { assignmentId: v.id("assignments"), includeAiChanges: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireMember(ctx, actor, args.assignmentId);
    const entry = await handInOf(ctx, row._id, actor.accountId);
    if (!entry) throw new Error("ASSIGNMENT_NOT_OPENED: Open the assignment first.");
    if (entry.state === "handed_in") return { state: entry.state };
    if (entry.state === "returned") throw new Error("ASSIGNMENT_RETURNED: This was already returned to you.");
    const now = Date.now();
    if (row.blueprintKey === "quiz") {
      const attempts = await ctx.db
        .query("quizPracticeAttempts")
        .withIndex("by_account_artifact_started", (q) => q.eq("accountId", actor.accountId).eq("artifactId", row.templateArtifactId))
        .order("desc")
        .take(20);
      const attempt = attempts.find((candidate) => candidate.status === "submitted");
      if (!attempt) throw new Error("ASSIGNMENT_QUIZ_NOT_TAKEN: Finish the quiz, then hand it in.");
      await ctx.db.patch(entry._id, {
        state: "handed_in",
        handedInAt: now,
        quizAttemptId: attempt._id,
        ...(attempt.score !== undefined ? { score: attempt.score } : {}),
        ...(attempt.maxScore !== undefined ? { maxScore: attempt.maxScore } : {}),
        updatedAt: now,
      });
      return { state: "handed_in" as const, late: late(row, now) };
    }
    const copy = entry.copyArtifactId ? await ctx.db.get(entry.copyArtifactId) : null;
    if (!copy || copy.status === "deleted") throw new Error("ASSIGNMENT_COPY_GONE: Your copy was deleted. Restore it from Trash to hand it in.");
    const frozen = await freezeArtifact(ctx, copy);
    await ctx.db.patch(entry._id, {
      state: "handed_in",
      handedInAt: now,
      snapshotRef: frozen.snapshotRef,
      ...(args.includeAiChanges ? { aiChanges: await aiChangesOf(ctx, copy._id) } : { aiChanges: undefined }),
      updatedAt: now,
    });
    return { state: "handed_in" as const, late: late(row, now) };
  },
});

/** Take back, until it is returned: the copy can change and be handed in again. */
export const takeBack = mutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const { row } = await requireMember(ctx, actor, args.assignmentId);
    const entry = await handInOf(ctx, row._id, actor.accountId);
    if (!entry || entry.state !== "handed_in") throw new Error("ASSIGNMENT_NOT_HANDED_IN: There is nothing handed in to take back.");
    await ctx.db.patch(entry._id, { state: "started", handedInAt: undefined, snapshotRef: undefined, quizAttemptId: undefined, score: undefined, maxScore: undefined, aiChanges: undefined, updatedAt: Date.now() });
    if (entry.snapshotRef) await releaseSnapshotObject(ctx, entry.schoolId, entry.snapshotRef);
    return { state: "started" as const };
  },
});

async function requireHandIn(ctx: Ctx, actor: AuthenticatedActor, handInId: Id<"handIns">) {
  const entry = await ctx.db.get(handInId);
  const row = entry ? await ctx.db.get(entry.assignmentId) : null;
  const workspace = row ? await ctx.db.get(row.workspaceId) : null;
  if (!entry || !row || !workspace || entry.schoolId !== actor.schoolId) return null;
  const leader = isLeader(workspace, actor.accountId);
  if (!leader && entry.accountId !== actor.accountId) return null;
  if (leader && entry.state === "started") return null;
  return { entry, row, workspace, leader };
}

/** A hand-in as it was handed in, read-only, for its leader or the member. */
export const handInView = query({
  args: { handInId: v.id("handIns") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const found = await requireHandIn(ctx, actor, args.handInId);
    if (!found) return null;
    const { entry, row, leader } = found;
    const frozen = entry.snapshotRef ? asFrozen(await loadSnapshotObject(ctx, entry.schoolId, entry.snapshotRef).catch(() => null)) : null;
    return {
      handInId: entry._id,
      assignmentId: row._id,
      title: row.title,
      blueprintKey: row.blueprintKey,
      person: await personOf(ctx, entry.accountId),
      state: entry.state,
      handedInAt: entry.handedInAt,
      late: late(row, entry.handedInAt),
      content: frozen?.content ?? null,
      score: entry.score,
      maxScore: entry.maxScore,
      feedback: entry.feedback,
      returnedAt: entry.returnedAt,
      aiChanges: entry.aiChanges ?? null,
      leader,
    };
  },
});

/** Return it, with an optional score and a few words. The member sees Returned in their copy. */
export const giveBack = mutation({
  // A score left out keeps the one given before; null takes it away.
  args: {
    handInId: v.id("handIns"),
    score: v.optional(v.union(v.number(), v.null())),
    maxScore: v.optional(v.union(v.number(), v.null())),
    feedback: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const found = await requireHandIn(ctx, actor, args.handInId);
    if (!found?.leader) throw new Error("ASSIGNMENT_NOT_FOUND: This hand-in is no longer here.");
    const { entry } = found;
    if (entry.state !== "handed_in" && entry.state !== "returned") throw new Error("ASSIGNMENT_NOT_HANDED_IN: Only a hand-in can be returned.");
    if (typeof args.score === "number" && (!Number.isFinite(args.score) || args.score < 0)) throw new Error("ASSIGNMENT_SCORE: A score is a number from 0.");
    const now = Date.now();
    await ctx.db.patch(entry._id, {
      state: "returned",
      returnedAt: now,
      returnSeenAt: undefined,
      ...(args.score !== undefined ? { score: args.score ?? undefined } : {}),
      ...(args.maxScore !== undefined ? { maxScore: args.maxScore ?? undefined } : {}),
      feedback: cleanText(args.feedback, FEEDBACK_LIMIT),
      updatedAt: now,
    });
    return { ok: true };
  },
});

/**
 * The assignment an artifact belongs to, for its header: the member's own
 * copy (Hand in, Take back, Returned) or the leader's template (open the
 * hand-ins).
 */
export const forArtifact = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const own = await ctx.db.query("handIns").withIndex("by_copy", (q) => q.eq("copyArtifactId", args.artifactId)).first();
    if (own && own.accountId === actor.accountId) {
      const row = await live(ctx, own.assignmentId);
      const workspace = row ? await ctx.db.get(row.workspaceId) : null;
      if (row && workspace) return { as: "member" as const, ...(await memberView(ctx, actor, row, workspace)), handedInAt: own.handedInAt };
      return null;
    }
    const template = await ctx.db.query("assignments").withIndex("by_template", (q) => q.eq("templateArtifactId", args.artifactId)).first();
    if (!template || template.deletedAt !== undefined) return null;
    const workspace = await ctx.db.get(template.workspaceId);
    if (!workspace) return null;
    if (isLeader(workspace, actor.accountId)) return { as: "leader" as const, ...view(template, workspace), ...(await leaderSummary(ctx, template, workspace)) };
    if (template.blueprintKey === "quiz" && (await inWorkspace(ctx, actor, workspace))) {
      const entry = await handInOf(ctx, template._id, actor.accountId);
      return { as: "member" as const, ...(await memberView(ctx, actor, template, workspace)), handedInAt: entry?.handedInAt };
    }
    return null;
  },
});

/** The member has read their returned work: the bell's notice settles. */
export const markReturnSeen = mutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const entry = await handInOf(ctx, args.assignmentId, actor.accountId);
    if (entry?.state === "returned" && entry.returnSeenAt === undefined) await ctx.db.patch(entry._id, { returnSeenAt: Date.now() });
    return { ok: true };
  },
});

/**
 * Notices for the bell: a new assignment not opened yet, a reminder, work
 * returned; and for a leader, hand-ins gathered into one line per assignment.
 */
export async function loadAssignmentNotices(ctx: QueryCtx, actor: AuthenticatedActor) {
  const out: Array<{ id: string; assignmentId: Id<"assignments">; title: string; detail: string; createdAt: number }> = [];
  const week = Date.now() - 7 * 86_400_000;
  for (const workspace of await memberWorkspaces(ctx, actor)) {
    if (isLeader(workspace, actor.accountId)) continue;
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_workspace_created", (q) => q.eq("workspaceId", workspace._id).eq("deletedAt", undefined))
      .order("desc")
      .take(10);
    for (const row of rows) {
      const entry = await handInOf(ctx, row._id, actor.accountId);
      const done = entry?.state === "handed_in" || entry?.state === "returned";
      if (entry?.state === "returned" && entry.returnSeenAt === undefined && entry.returnedAt)
        out.push({ id: `returned:${entry._id}:${entry.returnedAt}`, assignmentId: row._id, title: "Returned to you", detail: row.title, createdAt: entry.returnedAt });
      else if (!done && row.remindedAt !== undefined && row.remindedAt > week)
        out.push({ id: `remind:${row._id}:${row.remindedAt}`, assignmentId: row._id, title: "A reminder to hand in", detail: row.title, createdAt: row.remindedAt });
      else if (!entry && row.createdAt > week)
        out.push({ id: `assigned:${row._id}`, assignmentId: row._id, title: `New assignment in ${workspace.title}`, detail: row.title, createdAt: row.createdAt });
    }
  }
  const led = await ctx.db
    .query("assignments")
    .withIndex("by_creator_created", (q) => q.eq("creatorAccountId", actor.accountId))
    .order("desc")
    .take(10);
  for (const row of led) {
    if (row.deletedAt !== undefined) continue;
    const fresh = (
      await ctx.db
        .query("handIns")
        .withIndex("by_assignment_state", (q) => q.eq("assignmentId", row._id).eq("state", "handed_in").gt("handedInAt", row.leaderSeenAt ?? 0))
        .take(ROSTER_NOTICE_LIMIT)
    );
    if (!fresh.length) continue;
    const latest = Math.max(...fresh.map((entry) => entry.handedInAt ?? 0));
    const count = fresh.length >= ROSTER_NOTICE_LIMIT ? `${ROSTER_NOTICE_LIMIT}+` : String(fresh.length);
    out.push({ id: `handed:${row._id}:${latest}`, assignmentId: row._id, title: fresh.length === 1 ? "1 person handed in" : `${count} people handed in`, detail: row.title, createdAt: latest });
  }
  return out;
}
const ROSTER_NOTICE_LIMIT = 50;
