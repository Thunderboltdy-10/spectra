import { v, type Infer } from "convex/values";
import { mutation, query } from "./functions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { artifactSummaryFor } from "./orgTreeShared";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { workUnitEdit, workUnitFields } from "./workUnitSchema";

/*
 * Work units: what a person is trying to finish, and where to pick it up
 * (docs/product/WORK.md). A unit is its owner's alone. Linking a work gives no
 * one access to it: every read checks each link again and leaves out what the
 * owner can no longer open, without saying that anything is missing.
 */

const MAX_UNITS = 50;
const MAX_ENTRIES = 12;
const KEPT_RECEIPTS = 10;

function line(value: string, max: number, what: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`WORK_UNIT_INVALID: ${what} is empty.`);
  if (text.length > max) throw new Error(`WORK_UNIT_INVALID: ${what} is longer than ${max} characters.`);
  return text;
}

async function ownUnit(ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) {
  const actor = await requireSpectraActor(ctx);
  const unit = await ctx.db.get(workUnitId);
  if (!unit || unit.ownerAccountId !== actor.accountId || unit.schoolId !== actor.schoolId)
    throw new Error("WORK_UNIT_NOT_FOUND: That work isn't here any more.");
  return { actor, unit };
}

async function readUnit(ctx: QueryCtx | MutationCtx, unit: Doc<"workUnits">) {
  const links = (
    await Promise.all(
      unit.links.map(async (link) => {
        const access = await requireArtifactAuthority(ctx, link.artifactId).catch(() => null);
        if (!access || access.artifact.status !== "active") return null;
        const summary = await artifactSummaryFor(ctx, link.artifactId);
        if (!summary) return null;
        return {
          artifactId: link.artifactId,
          role: link.role,
          title: String(summary.projection?.title ?? "Untitled"),
          type: access.artifact.blueprintKey,
          canEdit: access.capabilities.includes("modify"),
          updatedAt: summary.updatedAt,
        };
      }),
    )
  ).filter((link) => link !== null);
  const reachable = (id: string | undefined) => Boolean(id && links.some((link) => link.artifactId === id));
  return {
    workUnitId: unit._id,
    revision: unit.revision,
    title: unit.title,
    goal: unit.goal,
    why: unit.why,
    cardMessage: unit.cardMessage,
    criteria: unit.criteria,
    decisions: unit.decisions,
    openQuestions: unit.openQuestions,
    next: unit.next
      ? { text: unit.next.text, ...(reachable(unit.next.artifactId) ? { artifactId: unit.next.artifactId, anchor: unit.next.anchor } : {}) }
      : undefined,
    links,
    dueDay: unit.dueDay,
    status: unit.status,
    fixture: unit.fixture,
    updatedAt: unit.updatedAt,
  };
}

export type WorkUnitRead = Awaited<ReturnType<typeof readUnit>>;

export const list = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId))
      .order("desc")
      .take(MAX_UNITS);
    return await Promise.all(units.filter((unit) => unit.schoolId === actor.schoolId).map((unit) => readUnit(ctx, unit)));
  },
});

export const get = query({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => readUnit(ctx, (await ownUnit(ctx, workUnitId)).unit),
});

export const create = mutation({
  args: { ...workUnitFields, fixture: v.boolean() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const existing = await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId))
      .take(MAX_UNITS);
    if (existing.length >= MAX_UNITS) throw new Error("WORK_UNIT_LIMIT: Finish or remove some work before adding more.");
    for (const link of args.links) await requireArtifactAuthority(ctx, link.artifactId);
    const now = Date.now();
    return await ctx.db.insert("workUnits", {
      ...args,
      title: line(args.title, 120, "The title"),
      goal: line(args.goal, 400, "The goal"),
      cardMessage: line(args.cardMessage, 240, "The message"),
      criteria: args.criteria.slice(0, MAX_ENTRIES),
      decisions: args.decisions.slice(0, MAX_ENTRIES),
      openQuestions: args.openQuestions.slice(0, MAX_ENTRIES),
      links: args.links.slice(0, MAX_ENTRIES),
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/** Removes the caller's own synthetic work; the documents it links stay. */
export const removeFixtures = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId))
      .take(MAX_UNITS);
    const fixtures = units.filter((unit) => unit.fixture);
    for (const unit of fixtures) await ctx.db.delete(unit._id);
    return fixtures.length;
  },
});

function applyEdit(unit: Doc<"workUnits">, edit: Infer<typeof workUnitEdit>): Partial<Doc<"workUnits">> {
  switch (edit.kind) {
    case "set_title":
      return { title: line(edit.text, 120, "The title") };
    case "set_card_message":
      return { cardMessage: line(edit.text, 240, "The message") };
    case "set_next_step": {
      const text = line(edit.text, 240, "The next step");
      if (edit.artifactId && !unit.links.some((link) => link.artifactId === edit.artifactId))
        throw new Error("WORK_UNIT_INVALID: The next step points at something this work doesn't include.");
      // A step in new words keeps its document, but not the old place in it.
      const artifactId = edit.artifactId ?? unit.next?.artifactId;
      return { next: { text, ...(artifactId ? { artifactId } : {}), ...(edit.anchor ? { anchor: edit.anchor } : {}) } };
    }
    case "record_decision": {
      const choice = line(edit.text, 240, "The decision");
      const reason = edit.reason ? line(edit.reason, 240, "The reason") : undefined;
      const others = unit.decisions.filter((decision) => decision.choice !== choice);
      return { decisions: [...others, { choice, ...(reason ? { reason } : {}) }].slice(-MAX_ENTRIES) };
    }
    case "resolve_question": {
      const question = line(edit.text, 240, "The question");
      if (!unit.openQuestions.includes(question)) throw new Error("WORK_UNIT_INVALID: That question isn't open on this work.");
      return { openQuestions: unit.openQuestions.filter((open) => open !== question) };
    }
  }
}

export const update = mutation({
  args: {
    workUnitId: v.id("workUnits"),
    expectedRevision: v.number(),
    edits: v.array(workUnitEdit),
    key: v.string(),
    digest: v.string(),
  },
  handler: async (ctx, args) => {
    const { unit } = await ownUnit(ctx, args.workUnitId);
    const before = unit.receipts?.find((receipt) => receipt.key === args.key);
    if (before) {
      if (before.digest !== args.digest)
        throw new Error("WORK_UNIT_KEY_REUSED: That key was already used for a different change.");
      return { status: "saved" as const, replayed: true, revision: before.revision, changed: before.changed, unit: await readUnit(ctx, unit) };
    }
    if (unit.revision !== args.expectedRevision)
      return { status: "conflict" as const, replayed: false, revision: unit.revision, changed: [], unit: await readUnit(ctx, unit) };
    if (!args.edits.length || args.edits.length > 6) throw new Error("WORK_UNIT_INVALID: Send one to six changes.");
    let next = unit;
    for (const edit of args.edits) next = { ...next, ...applyEdit(next, edit) };
    const changed = (["title", "cardMessage", "next", "decisions", "openQuestions"] as const).filter(
      (field) => JSON.stringify(next[field]) !== JSON.stringify(unit[field]),
    );
    const revision = changed.length ? unit.revision + 1 : unit.revision;
    const saved = {
      title: next.title,
      cardMessage: next.cardMessage,
      next: next.next,
      decisions: next.decisions,
      openQuestions: next.openQuestions,
      revision,
      receipts: [...(unit.receipts ?? []), { key: args.key, digest: args.digest, revision, changed: [...changed] }].slice(-KEPT_RECEIPTS),
      updatedAt: Date.now(),
    };
    await ctx.db.patch(unit._id, saved);
    return { status: "saved" as const, replayed: false, revision, changed: [...changed], unit: await readUnit(ctx, { ...unit, ...saved }) };
  },
});
