import { v, type Infer } from "convex/values";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { evaluateArtifactAccessForActorWithSummary } from "./authorityShared";
import { artifactSummaryFor } from "./orgTreeShared";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { suggestedCounts } from "./suggestedEdits";
import { trashGoesAt } from "../shared/trash";
import { adoptInto, chatInWork, putChatAway, renameMain } from "./workChats";
import { workArrangement, workUnitEdit, workUnitFields, workUnitRole, type workUnitLink, type workUnitNext } from "./workUnitSchema";

/*
 * Work units: what a person is trying to finish, and where to pick it up
 * (docs/product/WORK.md). A unit is its owner's alone. Linking a work gives no
 * one access to it: every read checks each link again and leaves out what the
 * owner can no longer open, without saying that anything is missing.
 */

/** How many a person can be working on at once, and keep altogether. */
const MAX_ACTIVE = 30;
const MAX_UNITS = 200;
const LISTED = 50;
const MAX_ENTRIES = 12;
const MAX_OPTIONS = 4;
export const MAX_LINKS = 24;
const KEPT_RECEIPTS = 10;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function line(value: string, max: number, what: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`WORK_UNIT_INVALID: ${what} is empty.`);
  if (text.length > max) throw new Error(`WORK_UNIT_INVALID: ${what} is longer than ${max} characters.`);
  return text;
}

async function ownUnit(ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) {
  const actor = await requireSpectraActor(ctx);
  const unit = await ctx.db.get(workUnitId);
  if (!unit || unit.removedAt || unit.ownerAccountId !== actor.accountId || unit.schoolId !== actor.schoolId)
    throw new Error("WORK_UNIT_NOT_FOUND: That work isn't here any more.");
  return { actor, unit };
}

type Actor = Awaited<ReturnType<typeof requireSpectraActor>>;

/** Reads each linked work once, however many units name it, and never its body: the list stays live while people write. */
function linkedWorks(ctx: QueryCtx | MutationCtx, actor: Actor) {
  let counts: ReturnType<typeof suggestedCounts> | undefined;
  const read = async (artifactId: Id<"spectraArtifacts">) => {
    const summary = await artifactSummaryFor(ctx, artifactId);
    if (!summary) return null;
    const access = await evaluateArtifactAccessForActorWithSummary(ctx, actor, artifactId, undefined, summary);
    if (!access.allowed || !access.capabilities.includes("read") || access.loaded.resource.status !== "active") return null;
    const suggested = (await (counts ??= suggestedCounts(ctx, actor.accountId))).get(artifactId);
    const { nativeFormat, storageHome } = (summary.projection ?? {}) as { nativeFormat?: string; storageHome?: "device" };
    return {
      artifactId,
      title: String(summary.projection?.title ?? "Untitled"),
      type: access.loaded.resource.blueprintKey,
      // What a file is, when its title doesn't say: its card and tab show a picture as a picture.
      ...(nativeFormat ? { nativeFormat } : {}),
      ...(storageHome ? { storageHome } : {}),
      canEdit: access.capabilities.includes("modify"),
      updatedAt: summary.updatedAt,
      /** Changes Spectra suggests in it, waiting for this person. */
      ...(suggested ? { suggested } : {}),
    };
  };
  const works = new Map<Id<"spectraArtifacts">, ReturnType<typeof read>>();
  return (artifactId: Id<"spectraArtifacts">) => {
    const known = works.get(artifactId) ?? read(artifactId);
    works.set(artifactId, known);
    return known;
  };
}

async function readUnit(unit: Doc<"workUnits">, linked: ReturnType<typeof linkedWorks>) {
  const links = (
    await Promise.all(
      unit.links.map(async (link) => {
        const work = await linked(link.artifactId);
        return work && { ...work, role: link.role };
      }),
    )
  ).filter((link) => link !== null);
  const reachable = (id: string | undefined) => Boolean(id && links.some((link) => link.artifactId === id));
  const stepRead = ({ text, why, artifactId, anchor }: Step) => ({ text, ...(why ? { why } : {}), ...(reachable(artifactId) ? { artifactId, anchor } : {}) });
  return {
    workUnitId: unit._id,
    revision: unit.revision,
    title: unit.title,
    goal: unit.goal,
    why: unit.why,
    /** What the card says: the message kept for it, or plainly what changed last. */
    cardMessage: unit.cardMessage || plainMessage(links),
    /** Whether that message was written for it. */
    told: Boolean(unit.cardMessage),
    criteria: unit.criteria,
    decisions: unit.decisions,
    openQuestions: unit.openQuestions,
    next: unit.next ? stepRead(unit.next) : undefined,
    options: (unit.options ?? []).map(stepRead),
    links,
    dueDay: unit.dueDay,
    dueTime: unit.dueTime,
    status: unit.status,
    /** Finished: the day its conversations are deleted, unless it is taken up again. */
    threadsEndAt: unit.threadsEndAt,
    fixture: unit.fixture,
    notFor: unit.notFor ?? [],
    arrangement: unit.arrangement ? { ...unit.arrangement, open: unit.arrangement.open.filter((id) => reachable(id)) } : undefined,
    /** Its one chat, once something was said in it (convex/workChats.ts). */
    mainThreadId: unit.mainThreadId,
    /** When it was last worked on: something in it was changed, or something was said in its chat. Opening it doesn't count. */
    workedAt: Math.max(unit.updatedAt, ...links.filter((link) => link.canEdit).map((link) => link.updatedAt)),
    createdAt: unit.createdAt,
    updatedAt: unit.updatedAt,
  };
}

/** The work a conversation belongs to, as a run in it needs to know it (convex/workChats.ts). */
export const chatForRun = query({
  args: { threadId: v.id("spectraThreads") },
  handler: (ctx, { threadId }) => chatInWork(ctx, threadId, (actor, unit) => readUnit(unit, linkedWorks(ctx, actor))),
});

function plainMessage(links: ReadonlyArray<{ title: string; updatedAt: number }>) {
  const last = [...links].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return last ? `Last changed: ${last.title}` : "Nothing in it yet";
}

const ownUnits = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, limit: number) =>
  ctx.db
    .query("workUnits")
    .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", accountId))
    .order("desc")
    .take(limit);

/** Room for one more. One taken away before works had chats has nothing left to keep, and leaves here. */
async function makeRoom(ctx: MutationCtx, accountId: Id<"accounts">) {
  const units = await ownUnits(ctx, accountId, MAX_UNITS);
  const old = units.filter((unit) => unit.removedAt && !unit.threadsEndAt && trashGoesAt(unit.removedAt) < Date.now());
  for (const unit of old) await ctx.db.delete(unit._id);
  const kept = units.filter((unit) => !unit.removedAt);
  if (kept.length >= MAX_UNITS || kept.filter((unit) => unit.status === "active").length >= MAX_ACTIVE)
    throw new Error("WORK_UNIT_LIMIT: Finish or remove some work before adding more.");
  return units;
}

type Link = Infer<typeof workUnitLink>;
type Step = Infer<typeof workUnitNext>;

/** A step as it is kept: its words whole, and pointing only at something the work includes. */
function stepOf(step: Step, links: readonly Link[]): Step {
  if (step.artifactId && !links.some((link) => link.artifactId === step.artifactId))
    throw new Error("WORK_UNIT_INVALID: The next step points at something this work doesn't include.");
  return {
    text: line(step.text, 240, "The next step"),
    ...(step.why?.trim() ? { why: line(step.why, 160, "The reason") } : {}),
    ...(step.artifactId ? { artifactId: step.artifactId, ...(step.anchor ? { anchor: step.anchor } : {}) } : {}),
  };
}

/** The links the person can open, each once. */
async function openableLinks(ctx: QueryCtx | MutationCtx, links: readonly Link[]) {
  const once = [...new Map(links.map((link) => [link.artifactId, link])).values()];
  const found = await Promise.all(
    once.map(async (link) => {
      const access = await requireArtifactAuthority(ctx, link.artifactId).catch(() => null);
      return access?.artifact.status === "active" ? link : null;
    }),
  );
  return found.filter((link) => link !== null);
}

function dayOf(value: string | undefined) {
  if (value !== undefined && (!DAY.test(value) || Number.isNaN(Date.parse(value)))) throw new Error("WORK_UNIT_INVALID: The due day is not a day.");
  return value;
}

/** When it is due: a time only stands on a day. */
function dueOf(unit: Pick<Doc<"workUnits">, "dueDay" | "dueTime">, day: string | undefined, time: string | undefined): Pick<Doc<"workUnits">, "dueDay" | "dueTime"> {
  if (!day && !time) return { dueDay: undefined, dueTime: undefined };
  const dueDay = dayOf(day ?? unit.dueDay);
  if (!dueDay) throw new Error("WORK_UNIT_INVALID: A due time needs its day.");
  if (time && time !== "none" && !TIME.test(time)) throw new Error("WORK_UNIT_INVALID: The due time is not a time.");
  return { dueDay, dueTime: time === "none" ? undefined : (time ?? unit.dueTime) };
}

function arrangementOf(value: Infer<typeof workArrangement>): Infer<typeof workArrangement> {
  return {
    open: value.open.slice(0, MAX_LINKS),
    ...(value.layout && value.layout.length <= 20_000 ? { layout: value.layout } : {}),
    ...(value.thread ? { thread: { id: value.thread.id.slice(0, 200), title: value.thread.title.slice(0, 200) } } : {}),
    ...(value.side ? { side: value.side.slice(0, 12).map((tab) => ({ kind: tab.kind.slice(0, 40), ref: tab.ref.slice(0, 400), title: tab.title.slice(0, 200) })) } : {}),
  };
}

export type WorkUnitRead = Awaited<ReturnType<typeof readUnit>>;

export const list = query({
  args: { status: v.optional(workUnitFields.status) },
  handler: async (ctx, { status }) => {
    const actor = await requireSpectraActor(ctx);
    const units = (await ownUnits(ctx, actor.accountId, MAX_UNITS)).filter(
      (unit) => unit.schoolId === actor.schoolId && !unit.removedAt && (!status || unit.status === status),
    );
    const linked = linkedWorks(ctx, actor);
    // What was worked on last stands first, everywhere works are listed.
    return (await Promise.all(units.slice(0, LISTED).map((unit) => readUnit(unit, linked)))).sort((a, b) => b.workedAt - a.workedAt);
  },
});

/** Every work by its name alone, last worked on first: what the lists beside every page show. Read once in a while, not subscribed to. */
export const names = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = (await ownUnits(ctx, actor.accountId, MAX_UNITS)).filter((unit) => unit.schoolId === actor.schoolId && !unit.removedAt);
    const linked = linkedWorks(ctx, actor);
    const read = await Promise.all(units.slice(0, LISTED).map((unit) => readUnit(unit, linked)));
    return read
      .map(({ workUnitId, title, status, mainThreadId, workedAt, links }) => ({ workUnitId, title, status, mainThreadId, workedAt, artifactIds: links.filter((link) => link.canEdit).map((link) => link.artifactId) }))
      .sort((a, b) => b.workedAt - a.workedAt);
  },
});

export const get = query({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => {
    const { actor, unit } = await ownUnit(ctx, workUnitId);
    return await readUnit(unit, linkedWorks(ctx, actor));
  },
});

/** One to show on a page: nothing when it was taken away meanwhile. */
export const open = query({
  args: { workUnitId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const workUnitId = ctx.db.normalizeId("workUnits", args.workUnitId);
    const unit = workUnitId && (await ctx.db.get(workUnitId));
    return unit && !unit.removedAt && unit.ownerAccountId === actor.accountId && unit.schoolId === actor.schoolId ? await readUnit(unit, linkedWorks(ctx, actor)) : null;
  },
});

export const create = mutation({
  args: { ...workUnitFields, fixture: v.boolean() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    await makeRoom(ctx, actor.accountId);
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
      links: args.links.slice(0, MAX_LINKS),
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
  },
});

const startFields = {
  title: v.string(),
  goal: v.optional(v.string()),
  links: v.array(v.object({ artifactId: v.id("spectraArtifacts"), role: v.optional(workUnitRole) })),
  cardMessage: v.optional(v.string()),
  dueDay: v.optional(v.string()),
  dueTime: v.optional(v.string()),
  arrangement: v.optional(workArrangement),
};

/** Starts a work for the signed-in person. The same key again answers with the one it already started. */
export async function startUnit(ctx: MutationCtx, args: Infer<ReturnType<typeof v.object<typeof startFields>>>, key: string) {
  const actor = await requireSpectraActor(ctx);
  const units = await makeRoom(ctx, actor.accountId);
  const already = units.find((unit) => unit.startKey === key && !unit.removedAt);
  if (already) return already._id;
  const title = line(args.title, 120, "The title");
  const links = (await openableLinks(ctx, args.links.map((link) => ({ artifactId: link.artifactId, role: link.role ?? ("material" as const) })))).slice(0, MAX_LINKS);
  const now = Date.now();
  return await ctx.db.insert("workUnits", {
    ownerAccountId: actor.accountId,
    schoolId: actor.schoolId,
    title,
    goal: args.goal?.trim() ? line(args.goal, 400, "The goal") : title,
    cardMessage: args.cardMessage?.trim() ? line(args.cardMessage, 240, "The message") : "",
    criteria: [],
    decisions: [],
    openQuestions: [],
    links,
    ...(args.dueDay ? dueOf({}, args.dueDay, args.dueTime) : {}),
    status: "active",
    fixture: false,
    ...(args.arrangement ? { arrangement: arrangementOf(args.arrangement) } : {}),
    startKey: key,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
}

export const start = mutation({
  args: { ...startFields, key: v.string(), /** The conversation it was started in, which becomes its chat. */ threadId: v.optional(v.string()) },
  handler: async (ctx, { key, threadId, ...args }) => {
    const workUnitId = await startUnit(ctx, args, key);
    await adoptInto(ctx, workUnitId, threadId);
    const unit = (await ctx.db.get(workUnitId))!;
    return await readUnit(unit, linkedWorks(ctx, await requireSpectraActor(ctx)));
  },
});

/**
 * Takes a work away. What it links stays exactly where it is; its
 * conversations go out of sight with it, and are deleted with it after as
 * long as anything stays in Trash.
 */
export const remove = mutation({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => {
    const { unit } = await ownUnit(ctx, workUnitId);
    const now = Date.now();
    await putChatAway(ctx, unit);
    await ctx.db.patch(unit._id, { removedAt: now, threadsEndAt: trashGoesAt(now) });
    return { workUnitId: unit._id, title: unit.title };
  },
});

/** Works taken away that can still come back, the last one first: what Trash lists beside deleted artifacts. */
export const removed = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    return (await ownUnits(ctx, actor.accountId, MAX_UNITS))
      .flatMap((unit) => (unit.schoolId === actor.schoolId && unit.removedAt ? [{ workUnitId: unit._id, title: unit.title, removedAt: unit.removedAt, goesAt: unit.threadsEndAt ?? trashGoesAt(unit.removedAt), artifacts: unit.links.length }] : []))
      .sort((a, b) => b.removedAt - a.removedAt)
      .slice(0, LISTED);
  },
});

/** Brings back a work that was taken away, with its conversations. */
export const restore = mutation({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => {
    const actor = await requireSpectraActor(ctx);
    const unit = await ctx.db.get(workUnitId);
    if (!unit || unit.ownerAccountId !== actor.accountId || unit.schoolId !== actor.schoolId)
      throw new Error("WORK_UNIT_NOT_FOUND: That work isn't here any more.");
    if (unit.removedAt) await ctx.db.patch(unit._id, { removedAt: undefined, threadsEndAt: unit.status === "completed" ? trashGoesAt(Date.now()) : undefined });
    return { workUnitId: unit._id, title: unit.title };
  },
});

/** Puts a work back to how it was before an assistant's change: "Undo this run". */
export const putBack = mutation({
  args: {
    workUnitId: v.id("workUnits"),
    fields: v.object({
      title: workUnitFields.title,
      goal: workUnitFields.goal,
      cardMessage: workUnitFields.cardMessage,
      next: workUnitFields.next,
      options: workUnitFields.options,
      decisions: workUnitFields.decisions,
      openQuestions: workUnitFields.openQuestions,
      dueDay: workUnitFields.dueDay,
      dueTime: workUnitFields.dueTime,
      status: workUnitFields.status,
      links: workUnitFields.links,
    }),
  },
  handler: async (ctx, { workUnitId, fields }) => {
    const { unit } = await ownUnit(ctx, workUnitId);
    await ctx.db.patch(unit._id, {
      ...fields,
      next: fields.next,
      options: fields.options,
      dueDay: fields.dueDay,
      dueTime: fields.dueTime,
      ...statusOf(unit, fields.status),
      revision: unit.revision + 1,
      updatedAt: Date.now(),
    });
    await renameMain(ctx, unit, fields.title);
    return { workUnitId: unit._id, title: unit.title };
  },
});

/** Where the person left it. Not a change to the work: it moves nothing on Home and no assistant's revision. */
export const saveArrangement = mutation({
  args: { workUnitId: v.id("workUnits"), arrangement: workArrangement },
  handler: async (ctx, { workUnitId, arrangement }) => {
    const { unit } = await ownUnit(ctx, workUnitId);
    const next = arrangementOf(arrangement);
    if (JSON.stringify(next) !== JSON.stringify(unit.arrangement)) await ctx.db.patch(unit._id, { arrangement: next });
    return null;
  },
});

/** Removes the caller's own synthetic work; the documents it links stay. */
export const removeFixtures = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = await ownUnits(ctx, actor.accountId, MAX_UNITS);
    const fixtures = units.filter((unit) => unit.fixture);
    for (const unit of fixtures) await ctx.db.delete(unit._id);
    return fixtures.length;
  },
});

/** Finished, its conversations have their day to go; taken up again, they stay. */
const statusOf = (unit: Doc<"workUnits">, status: Doc<"workUnits">["status"]) =>
  status === unit.status ? { status } : { status, threadsEndAt: status === "completed" ? trashGoesAt(Date.now()) : undefined };

function applyEdit(unit: Doc<"workUnits">, edit: Infer<typeof workUnitEdit>): Partial<Doc<"workUnits">> {
  switch (edit.kind) {
    case "set_title":
      return { title: line(edit.text, 120, "The title") };
    case "set_card_message":
      return { cardMessage: line(edit.text, 240, "The message") };
    case "set_next_step": {
      // A step in new words keeps its document, but not the old place in it.
      const next = stepOf({ text: edit.text, why: edit.why, artifactId: edit.artifactId ?? unit.next?.artifactId, anchor: edit.anchor }, unit.links);
      return { next, options: unit.options?.filter((option) => option.text !== next.text) };
    }
    case "set_options":
      return { options: edit.options.map((option) => stepOf(option, unit.links)).filter((option) => option.text !== unit.next?.text).slice(0, MAX_OPTIONS) };
    case "choose_option": {
      const chosen = unit.options?.find((option) => option.text === edit.text);
      if (!chosen) throw new Error("WORK_UNIT_INVALID: That isn't one of the steps offered on this work.");
      return { next: chosen, options: [...(unit.next ? [unit.next] : []), ...unit.options!.filter((option) => option !== chosen)].slice(0, MAX_OPTIONS) };
    }
    case "record_decision": {
      const choice = line(edit.text, 240, "The decision");
      const reason = edit.reason ? line(edit.reason, 240, "The reason") : undefined;
      const others = unit.decisions.filter((decision) => decision.choice !== choice);
      return { decisions: [...others, { choice, ...(reason ? { reason } : {}) }].slice(-MAX_ENTRIES) };
    }
    case "forget_decision":
      return { decisions: unit.decisions.filter((decision) => decision.choice !== edit.text) };
    case "resolve_question": {
      const question = line(edit.text, 240, "The question");
      if (!unit.openQuestions.includes(question)) throw new Error("WORK_UNIT_INVALID: That question isn't open on this work.");
      return { openQuestions: unit.openQuestions.filter((open) => open !== question) };
    }
    case "set_goal":
      return { goal: line(edit.text, 400, "The goal") };
    case "set_due":
      return dueOf(unit, edit.day, edit.time);
    case "set_status":
      return statusOf(unit, edit.status);
    case "add_links": {
      const held = new Set(unit.links.map((link) => link.artifactId));
      const links = [...unit.links, ...edit.links.filter((link) => !held.has(link.artifactId))];
      if (links.length > MAX_LINKS) throw new Error(`WORK_UNIT_LIMIT: One work holds up to ${MAX_LINKS} artifacts.`);
      return { links, notFor: unit.notFor?.filter((id) => !links.some((link) => link.artifactId === id)) };
    }
    case "remove_links": {
      const gone = new Set(edit.artifactIds);
      const without = (step: Step): Step => (step.artifactId && gone.has(step.artifactId) ? { text: step.text, ...(step.why ? { why: step.why } : {}) } : step);
      return {
        links: unit.links.filter((link) => !gone.has(link.artifactId)),
        ...(unit.next ? { next: without(unit.next) } : {}),
        ...(unit.options ? { options: unit.options.map(without) } : {}),
      };
    }
    case "set_role":
      return { links: unit.links.map((link) => (link.artifactId === edit.artifactId ? { ...link, role: edit.role } : link)) };
    case "not_for":
      return { notFor: [...new Set([...(unit.notFor ?? []), ...edit.artifactIds])].slice(-60) };
  }
}

export const update = mutation({
  args: {
    workUnitId: v.id("workUnits"),
    /** The revision an assistant read; a person changing their own work in Spectra needs none. */
    expectedRevision: v.optional(v.number()),
    edits: v.array(workUnitEdit),
    key: v.optional(v.string()),
    digest: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { actor, unit } = await ownUnit(ctx, args.workUnitId);
    const linked = linkedWorks(ctx, actor);
    const before = args.key ? unit.receipts?.find((receipt) => receipt.key === args.key) : undefined;
    if (before) {
      if (before.digest !== args.digest)
        throw new Error("WORK_UNIT_KEY_REUSED: That key was already used for a different change.");
      return { status: "saved" as const, replayed: true, revision: before.revision, changed: before.changed, unit: await readUnit(unit, linked) };
    }
    if (args.expectedRevision !== undefined && unit.revision !== args.expectedRevision)
      return { status: "conflict" as const, replayed: false, revision: unit.revision, changed: [], unit: await readUnit(unit, linked) };
    if (!args.edits.length || args.edits.length > 10) throw new Error("WORK_UNIT_INVALID: Send one to ten changes.");
    let next = unit;
    for (const edit of args.edits)
      next = { ...next, ...applyEdit(next, edit.kind === "add_links" ? { ...edit, links: await openableLinks(ctx, edit.links) } : edit) };
    const changed = (["title", "goal", "cardMessage", "next", "options", "decisions", "openQuestions", "dueDay", "dueTime", "status", "links", "notFor"] as const).filter(
      (field) => JSON.stringify(next[field]) !== JSON.stringify(unit[field]),
    );
    const revision = changed.length ? unit.revision + 1 : unit.revision;
    const saved = {
      title: next.title,
      cardMessage: next.cardMessage,
      next: next.next,
      options: next.options,
      decisions: next.decisions,
      openQuestions: next.openQuestions,
      goal: next.goal,
      dueDay: next.dueDay,
      dueTime: next.dueTime,
      status: next.status,
      threadsEndAt: next.threadsEndAt,
      links: next.links,
      notFor: next.notFor,
      revision,
      ...(args.key ? { receipts: [...(unit.receipts ?? []), { key: args.key, digest: args.digest ?? "", revision, changed: [...changed] }].slice(-KEPT_RECEIPTS) } : {}),
      // Turning down a suggestion is not working on it.
      ...(changed.some((field) => field !== "notFor") ? { updatedAt: Date.now() } : {}),
    };
    await ctx.db.patch(unit._id, saved);
    if (next.title !== unit.title) await renameMain(ctx, unit, next.title);
    return { status: "saved" as const, replayed: false, revision, changed: [...changed], unit: await readUnit({ ...unit, ...saved }, linked) };
  },
});
