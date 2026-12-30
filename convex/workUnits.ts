import { v, type Infer } from "convex/values";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { evaluateArtifactAccessForActorWithSummary } from "./authorityShared";
import { artifactSummaryFor } from "./orgTreeShared";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { suggestedCounts } from "./suggestedEdits";
import { noteFinished } from "./finishedWorksShared";
import { trashGoesAt } from "../shared/trash";
import { bumpArtifacts, pushPolicyChange } from "./authorityShared";
import { forgetPlace } from "./placeForgetting";
import { peopleOf, worksSharedWith } from "./placeAccess";
import { withoutLinks } from "./placeMembers";
import { adoptInto, chatInWork, letChatsGo, putChatAway, renameMain } from "./workChats";
import { noteChange } from "./workLogShared";
import { asPerson, keepForPerson, workFor, type WorkOf } from "./workPeople";
import { workArrangement, workUnitEdit, workUnitFields, workUnitRole, type workUnitLink, type workUnitNext } from "./workUnitSchema";

/*
 * Work units: what a person is trying to finish, and where to pick it up
 * (docs/product/WORK.md). A unit is its owner's until they share it with
 * people (convex/sharedPlaces.ts); then its record is everybody's in it, and
 * each has their own chat (workPeople.ts). Every read checks each link again
 * and leaves out what the person asking can't open, without saying that
 * anything is missing.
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

const NOT_HERE = "WORK_UNIT_NOT_FOUND: That work isn't here any more.";

/** A work of the person's own, for what only its owner does. */
async function ownUnit(ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) {
  const found = await openUnit(ctx, workUnitId);
  if (!found.owner) throw new Error("WORK_UNIT_NOT_YOURS: Only the person who shared this work can do that.");
  return found;
}

/** A work the person may open, theirs or shared with them. */
async function openUnit(ctx: QueryCtx | MutationCtx, workUnitId: Id<"workUnits">) {
  const actor = await requireSpectraActor(ctx);
  const found = await workFor(ctx, actor, workUnitId);
  if (!found) throw new Error(NOT_HERE);
  return { actor, ...found };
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

async function readUnit(ctx: QueryCtx | MutationCtx, unit: WorkOf, linked: ReturnType<typeof linkedWorks>) {
  const viewer = unit.person ?? unit.ownerAccountId;
  const mine = viewer === unit.ownerAccountId;
  const shared = await sharedRead(ctx, unit, viewer);
  const links = (
    await Promise.all(
      unit.links.map(async (link) => {
        // Kept to whoever put it there, and only a question to them about it.
        if (link.private && (link.by ?? unit.ownerAccountId) !== viewer) return null;
        const work = await linked(link.artifactId);
        return work && { ...work, role: link.role, ...(shared && link.private ? { private: true } : {}), ...(shared ? { mine: (link.by ?? unit.ownerAccountId) === viewer, by: shared.names.get(link.by ?? unit.ownerAccountId) } : {}) };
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
    /** What the card says: the message kept for it, or plainly what changed last. That message comes from its owner's own chat, so nobody else reads it. */
    cardMessage: (mine && unit.cardMessage) || plainMessage(links),
    /** Whether that message was written for it. */
    told: mine && Boolean(unit.cardMessage),
    criteria: unit.criteria,
    decisions: unit.decisions.map(({ by, ...decision }) => ({ ...decision, ...(shared && by ? { by: shared.names.get(by) } : {}) })),
    openQuestions: unit.openQuestions,
    next: unit.next ? stepRead(unit.next) : undefined,
    options: (unit.options ?? []).map(stepRead),
    links,
    /** A code project: where its files are, its repository and how it starts. */
    ...(unit.code ? { code: unit.code } : {}),
    dueDay: unit.dueDay,
    dueTime: unit.dueTime,
    status: unit.status,
    /** Finished: the day its conversations are deleted, unless it is taken up again. */
    threadsEndAt: mine ? unit.threadsEndAt : undefined,
    /** Shared with other people: who is in it, whose it is and what this person may do. */
    ...(shared ? { shared: { mine, level: shared.level, owner: shared.owner, people: shared.people } } : {}),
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

/** Who is in a shared work, for the names on it. Nothing for one that is its owner's alone. */
async function sharedRead(ctx: QueryCtx | MutationCtx, unit: WorkOf, viewer: Id<"accounts">) {
  if (unit.sharedAt === undefined && viewer === unit.ownerAccountId) return null;
  const members = await peopleOf(ctx, "work", unit._id);
  if (!members.size) return null;
  const names = new Map<Id<"accounts">, string>();
  const people = [];
  for (const [accountId, level] of [[unit.ownerAccountId, "modify"] as const, ...members]) {
    const account = await ctx.db.get(accountId);
    const name = account?.name?.trim() || "Someone";
    names.set(accountId, name);
    people.push({ accountId, name, ...(account?.avatarUrl ? { avatarUrl: account.avatarUrl } : {}), me: accountId === viewer, level, owner: accountId === unit.ownerAccountId });
  }
  return { names, people, owner: names.get(unit.ownerAccountId)!, level: viewer === unit.ownerAccountId ? ("modify" as const) : (members.get(viewer) ?? "read") };
}

/** The work a conversation belongs to, as a run in it needs to know it (convex/workChats.ts). */
export const chatForRun = query({
  args: { threadId: v.id("spectraThreads") },
  handler: (ctx, { threadId }) => chatInWork(ctx, threadId, (actor, unit) => readUnit(ctx, unit, linkedWorks(ctx, actor))),
});

function plainMessage(links: ReadonlyArray<{ title: string; updatedAt: number }>) {
  const last = [...links].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return last ? `Last changed: ${last.title}` : "Nothing in it yet";
}

/** A code project is one underneath, and has its own page and list (convex/codeProjects.ts). */
export const isWork = (unit: Pick<Doc<"workUnits">, "code">) => !unit.code;

const ownUnits = async (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, limit: number) =>
  (
    await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", accountId))
      .order("desc")
      .take(limit)
  ).filter(isWork);

/** Room for one more. One taken away before works had chats has nothing left to keep, and leaves here. */
async function makeRoom(ctx: MutationCtx, accountId: Id<"accounts">) {
  const units = await ownUnits(ctx, accountId, MAX_UNITS);
  const old = units.filter((unit) => unit.removedAt && !unit.threadsEndAt && trashGoesAt(unit.removedAt) < Date.now());
  for (const unit of old) {
    await forgetPlace(ctx, "work", unit._id);
    await ctx.db.delete(unit._id);
  }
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

/** The works a person has: their own, and those shared with them, as each has them. */
async function theirUnits(ctx: QueryCtx, actor: Actor): Promise<WorkOf[]> {
  const [own, shared] = await Promise.all([ownUnits(ctx, actor.accountId, MAX_UNITS), worksSharedWith(ctx, actor)]);
  return [
    ...own.filter((unit) => unit.schoolId === actor.schoolId && !unit.removedAt),
    ...(await Promise.all(shared.map(({ unit }) => asPerson(ctx, unit, actor.accountId)))),
  ];
}

export type WorkUnitRead = Awaited<ReturnType<typeof readUnit>>;

export const list = query({
  args: { status: v.optional(workUnitFields.status) },
  handler: async (ctx, { status }) => {
    const actor = await requireSpectraActor(ctx);
    const units = (await theirUnits(ctx, actor)).filter((unit) => !status || unit.status === status);
    const linked = linkedWorks(ctx, actor);
    // What was worked on last stands first, everywhere works are listed.
    return (await Promise.all(units.slice(0, LISTED).map((unit) => readUnit(ctx, unit, linked)))).sort((a, b) => b.workedAt - a.workedAt);
  },
});

/** Every work by its name alone, last worked on first: what the lists beside every page show. Read once in a while, not subscribed to. */
export const names = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const units = await theirUnits(ctx, actor);
    const linked = linkedWorks(ctx, actor);
    const read = await Promise.all(units.slice(0, LISTED).map((unit) => readUnit(ctx, unit, linked)));
    return read
      .map(({ workUnitId, title, status, mainThreadId, workedAt, links, shared }) => ({ workUnitId, title, ...(shared ? { shared: { mine: shared.mine, owner: shared.owner, level: shared.level } } : {}), status, mainThreadId, workedAt, artifactIds: links.filter((link) => link.canEdit).map((link) => link.artifactId) }))
      .sort((a, b) => b.workedAt - a.workedAt);
  },
});

export const get = query({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, { workUnitId }) => {
    const { actor, unit } = await openUnit(ctx, workUnitId);
    return await readUnit(ctx, unit, linkedWorks(ctx, actor));
  },
});

/** One to show on a page: nothing when it was taken away meanwhile. */
export const open = query({
  args: { workUnitId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const workUnitId = ctx.db.normalizeId("workUnits", args.workUnitId);
    const unit = workUnitId && (await workFor(ctx, actor, workUnitId))?.unit;
    return unit ? await readUnit(ctx, unit, linkedWorks(ctx, actor)) : null;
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
      // Who put or decided something is ours to say, never the caller's.
      decisions: args.decisions.slice(0, MAX_ENTRIES).map(({ choice, reason }) => ({ choice, ...(reason ? { reason } : {}) })),
      openQuestions: args.openQuestions.slice(0, MAX_ENTRIES),
      links: args.links.slice(0, MAX_LINKS).map(({ artifactId, role }) => ({ artifactId, role })),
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
    return await readUnit(ctx, unit, linkedWorks(ctx, await requireSpectraActor(ctx)));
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
    const others = unit.sharedAt === undefined ? [] : [...(await peopleOf(ctx, "work", unit._id)).keys()];
    await ctx.db.patch(unit._id, { removedAt: now, threadsEndAt: trashGoesAt(now) });
    for (const accountId of others) await letChatsGo(ctx, unit._id, accountId);
    if (others.length) {
      await bumpArtifacts(ctx, unit.links.map((link) => link.artifactId), unit.ownerAccountId);
      // Whoever has it open leaves its room now, not when they are next asked about.
      await pushPolicyChange(ctx, [], [`work:${unit._id}`]);
    }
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
    /** The revision the change made. Somebody changed it since: putting it back would take theirs away. */
    revision: v.optional(v.number()),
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
  handler: async (ctx, { workUnitId, fields, revision }) => {
    const { actor, unit, owner, level } = await openUnit(ctx, workUnitId);
    if (level !== "modify") throw new Error(LOOK_ONLY);
    if (unit.sharedAt !== undefined && (revision === undefined || unit.revision !== revision))
      throw new Error("WORK_UNIT_CHANGED: Somebody changed this work since, so it was left as it is.");
    if (!owner && fields.status !== unit.status) throw new Error(OWNER_ONLY);
    const title = line(fields.title, 120, "The title");
    const links = sharedLinks(unit, fields.links, actor.accountId);
    const step = (each: Step) => stepOf(links.some((link) => link.artifactId === each.artifactId) ? each : { text: each.text, why: each.why }, links);
    await noteChange(ctx, unit, { accountId: actor.accountId, kind: "put_back" });
    await ctx.db.patch(unit._id, {
      title,
      goal: line(fields.goal, 400, "The goal"),
      openQuestions: fields.openQuestions.slice(0, MAX_ENTRIES).map((question) => line(question, 240, "The question")),
      // The message on its card is its owner's, and what was read by somebody else was never it.
      cardMessage: owner ? fields.cardMessage.slice(0, 240) : unit.cardMessage,
      links,
      decisions: fields.decisions.slice(0, MAX_ENTRIES).map((decision) => ({ choice: line(decision.choice, 240, "The decision"), ...(decision.reason?.trim() ? { reason: line(decision.reason, 240, "The reason") } : {}), by: unit.decisions.find((each) => each.choice === decision.choice)?.by ?? (unit.sharedAt === undefined ? undefined : actor.accountId) })),
      next: fields.next && step(fields.next),
      options: fields.options?.slice(0, MAX_OPTIONS).map(step),
      ...dueOf({}, fields.dueDay, fields.dueTime),
      ...(owner ? statusOf(unit, fields.status) : {}),
      revision: unit.revision + 1,
      updatedAt: Date.now(),
    });
    if (unit.sharedAt !== undefined) await settleItems(ctx, unit, links, actor.accountId);
    await renameForAll(ctx, unit, title);
    return { workUnitId: unit._id, title: unit.title };
  },
});

/** Where the person left it. Not a change to the work: it moves nothing on Home and no assistant's revision. */
export const saveArrangement = mutation({
  args: { workUnitId: v.id("workUnits"), arrangement: workArrangement },
  handler: async (ctx, { workUnitId, arrangement }) => {
    // Saved a moment after leaving it, so the work may be gone or no longer theirs by now: nothing to keep then.
    const found = await workFor(ctx, await requireSpectraActor(ctx), workUnitId);
    if (!found) return null;
    const { unit } = found;
    const next = arrangementOf(arrangement);
    if (JSON.stringify(next) !== JSON.stringify(unit.arrangement)) await keepForPerson(ctx, unit, { arrangement: next });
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

const LOOK_ONLY = "WORK_UNIT_LOOK_ONLY: You can read this work, not change it. Ask whoever shared it.";
const OWNER_ONLY = "WORK_UNIT_NOT_YOURS: Only the person who shared this work can finish it.";
/** Its owner's to say: whether it is finished, what stands on their card, and what isn't suggested to them. */
const OWNERS = new Set<Infer<typeof workUnitEdit>["kind"]>(["set_status", "set_card_message", "not_for"]);
/** What is the owner's own on the record, kept as it is when somebody else changes the rest. */
const ownersOwn = (unit: Doc<"workUnits"> | null) => (unit ? { cardMessage: unit.cardMessage, status: unit.status, threadsEndAt: unit.threadsEndAt, notFor: unit.notFor, receipts: unit.receipts } : {});

/**
 * The links a work goes back to. Who put a thing there and whether it is kept
 * private are never taken from what is sent, and what somebody else keeps
 * private in it stays: whoever undoes can't see that it is there.
 */
const sharedLinks = (unit: Doc<"workUnits">, links: readonly Link[], actorId: Id<"accounts">): Link[] => {
  const held = new Map(unit.links.map((link) => [link.artifactId, link]));
  const back = new Map(links.map((link) => [link.artifactId, held.get(link.artifactId) ?? { artifactId: link.artifactId, role: link.role, ...(unit.sharedAt !== undefined ? { private: true, ...(actorId === unit.ownerAccountId ? {} : { by: actorId }) } : {}) }]));
  for (const link of unit.links) if (link.private && (link.by ?? unit.ownerAccountId) !== actorId) back.set(link.artifactId, link);
  return [...back.values()].slice(0, MAX_LINKS);
};

/** Somebody else's own artifact is in the work for as long as its link is, and is not kept private. */
async function settleItems(ctx: MutationCtx, unit: Doc<"workUnits">, links: readonly Link[], actorId: Id<"accounts">) {
  const rows = await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", "work").eq("placeId", unit._id)).take(MAX_LINKS * 4);
  const wanted = new Map(links.flatMap((link) => (link.by && !link.private ? [[link.artifactId, link.by] as const] : [])));
  const moved = new Set<Id<"spectraArtifacts">>();
  for (const row of rows) {
    if (wanted.get(row.artifactId) === row.accountId) wanted.delete(row.artifactId);
    else {
      await ctx.db.delete(row._id);
      moved.add(row.artifactId);
    }
  }
  for (const [artifactId, accountId] of wanted) {
    const owner = (await artifactSummaryFor(ctx, artifactId))?.ownerAccountId;
    if (owner !== accountId) continue;
    await ctx.db.insert("sharedPlaceItems", { placeType: "work", placeId: unit._id, artifactId, accountId, createdAt: Date.now() });
    moved.add(artifactId);
  }
  const said = (link: Link) => `${link.artifactId}:${link.private ?? false}`;
  const before = new Set(unit.links.map(said));
  const after = new Set(links.map(said));
  for (const link of unit.links) if (!after.has(said(link))) moved.add(link.artifactId);
  for (const link of links) if (!before.has(said(link))) moved.add(link.artifactId);
  await bumpArtifacts(ctx, moved, actorId);
}

/** Each person's chat about a work is called what the work is called. */
async function renameForAll(ctx: MutationCtx, unit: WorkOf, title: string) {
  const kept = await ctx.db.get(unit._id);
  if (!kept) return;
  await renameMain(ctx, kept, title);
  if (kept.sharedAt === undefined) return;
  for (const accountId of (await peopleOf(ctx, "work", kept._id)).keys()) await renameMain(ctx, await asPerson(ctx, kept, accountId), title);
}

/** The words of a change, as what the others did shows it. */
function saidOf(edit: Infer<typeof workUnitEdit>): { text?: string; artifactId?: Id<"spectraArtifacts"> } {
  switch (edit.kind) {
    case "add_links":
      return { artifactId: edit.links[0]?.artifactId };
    case "remove_links":
      return { artifactId: edit.artifactIds[0] };
    case "set_role":
      return { artifactId: edit.artifactId };
    case "set_status":
      return { text: edit.status };
    case "set_due":
      return { text: [edit.day, edit.time === "none" ? undefined : edit.time].filter(Boolean).join(" ") || undefined };
    default:
      return "text" in edit ? { text: edit.text } : {};
  }
}

/**
 * In a shared work: lets the others open something in it, or keeps it to
 * whoever put it there. Theirs to say, nobody else's.
 */
export const setLinkPrivate = mutation({
  args: { workUnitId: v.id("workUnits"), artifactId: v.id("spectraArtifacts"), private: v.boolean() },
  handler: async (ctx, args) => {
    const { actor, unit, level } = await openUnit(ctx, args.workUnitId);
    if (level !== "modify") throw new Error(LOOK_ONLY);
    const link = unit.links.find((each) => each.artifactId === args.artifactId);
    if (!link || (link.by ?? unit.ownerAccountId) !== actor.accountId) throw new Error("WORK_UNIT_NOT_YOURS: Only whoever put this here can change who opens it.");
    const links = unit.links.map((each) => (each === link ? { artifactId: link.artifactId, role: link.role, ...(link.by ? { by: link.by } : {}), ...(args.private ? { private: true } : {}) } : each));
    await ctx.db.patch(unit._id, { links, revision: unit.revision + 1 });
    await settleItems(ctx, unit, links, actor.accountId);
    if (!args.private) await noteChange(ctx, unit, { accountId: actor.accountId, kind: "add_links", artifactId: args.artifactId });
    return { private: args.private };
  },
});

/** Finished, its conversations have their day to go; taken up again, they stay. */
const statusOf = (unit: Doc<"workUnits">, status: Doc<"workUnits">["status"]) =>
  status === unit.status ? { status } : { status, threadsEndAt: status === "completed" ? trashGoesAt(Date.now()) : undefined };

function applyEdit(unit: Doc<"workUnits">, edit: Infer<typeof workUnitEdit>, by: Id<"accounts"> | undefined): Partial<Doc<"workUnits">> {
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
      return { decisions: [...others, { choice, ...(reason ? { reason } : {}), ...(by ? { by } : {}) }].slice(-MAX_ENTRIES) };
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
      return withoutLinks(unit, new Set(edit.artifactIds));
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
    /** Spectra or another assistant does it for them: what it adds to a shared work stays the person's to share. */
    byAi: v.optional(v.boolean()),
    edits: v.array(workUnitEdit),
    key: v.optional(v.string()),
    digest: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { actor, unit: kept, owner, level } = await openUnit(ctx, args.workUnitId);
    const unit = kept as WorkOf;
    if (level !== "modify") throw new Error(LOOK_ONLY);
    if (!owner && args.edits.some((edit) => edit.kind === "set_status")) throw new Error(OWNER_ONLY);
    const byAi = args.byAi === true || args.expectedRevision !== undefined;
    const edits = owner ? args.edits : args.edits.filter((edit) => !OWNERS.has(edit.kind));
    const linked = linkedWorks(ctx, actor);
    const before = args.key ? unit.receipts?.find((receipt) => receipt.key === args.key) : undefined;
    if (before) {
      if (before.digest !== args.digest)
        throw new Error("WORK_UNIT_KEY_REUSED: That key was already used for a different change.");
      return { status: "saved" as const, replayed: true, revision: before.revision, changed: before.changed, unit: await readUnit(ctx, unit, linked) };
    }
    if (args.expectedRevision !== undefined && unit.revision !== args.expectedRevision)
      return { status: "conflict" as const, replayed: false, revision: unit.revision, changed: [], unit: await readUnit(ctx, unit, linked) };
    if (!args.edits.length || args.edits.length > 10) throw new Error("WORK_UNIT_INVALID: Send one to ten changes.");
    let next = unit;
    for (const edit of edits)
      next = { ...next, ...applyEdit(next, edit.kind === "add_links" ? { ...edit, links: (await openableLinks(ctx, edit.links)).map((link) => ({ artifactId: link.artifactId, role: link.role, ...(owner ? {} : { by: actor.accountId }), ...(byAi && unit.sharedAt !== undefined ? { private: true } : {}) })) } : edit, unit.sharedAt === undefined ? undefined : actor.accountId) };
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
    await ctx.db.patch(unit._id, owner ? saved : { ...saved, notFor: undefined, receipts: undefined, ...ownersOwn(await ctx.db.get(unit._id)) });
    if (!owner && saved.receipts) await keepForPerson(ctx, unit, { receipts: saved.receipts });
    if (unit.sharedAt !== undefined && changed.length) {
      await settleItems(ctx, unit, next.links, actor.accountId);
      for (const edit of edits) await noteChange(ctx, unit, { accountId: actor.accountId, byAi, kind: edit.kind, ...saidOf(edit) });
    }
    if (next.title !== unit.title) await renameForAll(ctx, unit, next.title);
    if (next.status === "completed" && unit.status !== "completed") await noteFinished(ctx, unit, Date.now());
    return { status: "saved" as const, replayed: false, revision, changed: [...changed], unit: await readUnit(ctx, { ...unit, ...saved }, linked) };
  },
});
