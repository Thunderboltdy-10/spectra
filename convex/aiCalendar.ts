import { v } from "convex/values";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { upsertCalendarItemReadModel } from "./calendarReadModels";
import { CONNECTION_PALETTE } from "./connectionsShared";
import { mutation } from "./functions";
import { getAuthenticatedActor } from "./identityShared";

/*
 * What Spectra's AI does with one thing on the calendar or the Tasks page: it
 * names it by the id it read, wherever the thing lives (Spectra, Google Tasks
 * or To Do, school), and the same change as the person's own control is made.
 * Each says how it was before, so "Undo this run" can put it back.
 *
 * Ticking a school task off is the student's own mark in Spectra. It never
 * hands anything in, and ManageBac is never told.
 */

type Found =
  | { at: "spectra"; item: Doc<"calendarItems"> }
  | { at: "outside"; item: Doc<"outsideItems"> }
  | { at: "school"; recordId: Id<"externalRecords">; mine: Doc<"calendarItems"> | null };

const NOT_FOUND = "CALENDAR_ITEM_NOT_FOUND: Nothing on the user's calendar or tasks has this id. Read it again with read_calendar.";

async function me(ctx: MutationCtx) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return actor.accountId;
}

async function find(ctx: MutationCtx, id: string): Promise<Found> {
  const accountId = await me(ctx);
  const school = async (recordId: Id<"externalRecords">): Promise<Found> => {
    const rows = await ctx.db.query("calendarItems").withIndex("by_source_record", (q) => q.eq("sourceRecordId", recordId)).take(16);
    return { at: "school", recordId, mine: rows.find((row) => row.ownerAccountId === accountId && row.kind === "task" && row.status !== "removed") ?? null };
  };
  const itemId = ctx.db.normalizeId("calendarItems", id);
  const item = itemId ? await ctx.db.get(itemId) : null;
  if (item?.ownerAccountId === accountId && item.status !== "removed") return item.sourceRecordId ? school(item.sourceRecordId) : { at: "spectra", item };
  const outsideId = ctx.db.normalizeId("outsideItems", id);
  const outside = outsideId ? await ctx.db.get(outsideId) : null;
  if (outside && (await ctx.db.get(outside.layerId))?.accountId === accountId) return { at: "outside", item: outside };
  const recordId = ctx.db.normalizeId("externalRecords", id);
  const record = recordId ? await ctx.db.get(recordId) : null;
  if (record?.mappedAccountId === accountId) return school(record._id);
  // A task is an artifact too, and search gives that id.
  const workId = ctx.db.normalizeId("spectraArtifacts", id);
  const work = workId ? await ctx.db.query("calendarItems").withIndex("by_plan_task", (q) => q.eq("planArtifactId", workId)).first() : null;
  if (work?.ownerAccountId === accountId && work.status !== "removed") return { at: "spectra", item: work };
  throw new Error(NOT_FOUND);
}

export const markDone = mutation({
  args: { itemId: v.string(), done: v.boolean() },
  handler: async (ctx, { itemId, done }): Promise<{ title?: string; done: boolean; before: { done: boolean } }> => {
    const found = await find(ctx, itemId);
    if (found.at === "outside") {
      await ctx.runMutation(api.calendarLayers.setTaskDone, { itemId: found.item._id, done });
      return { title: found.item.title, done, before: { done: Boolean(found.item.doneAt) } };
    }
    if (found.at === "school") {
      await ctx.runMutation(api.school.setTaskDone, { recordId: found.recordId, done });
      return { ...(found.mine ? { title: found.mine.title } : {}), done, before: { done: found.mine?.status === "completed" } };
    }
    const { item } = found;
    // All of one day with no hours is something to do that day: it becomes the task the person means.
    if (item.kind === "personal_event" && item.allDay && !item.sourceLocked && item.startAt !== undefined && item.endAt !== undefined && item.endAt - item.startAt <= 86_400_000) {
      const due = item.endAt - 60_000;
      await ctx.db.patch(item._id, { kind: "task", startAt: due, endAt: due, status: done ? "completed" : "active", completedAt: done ? Date.now() : undefined, revision: item.revision + 1, updatedAt: Date.now() });
      await upsertCalendarItemReadModel(ctx, (await ctx.db.get(item._id))!);
      return { title: item.title, done, before: { done: false } };
    }
    if (item.kind !== "task" && item.kind !== "scheduled_work_block" && !item.planArtifactId)
      throw new Error("CALENDAR_NOT_A_TASK: Only a task or a work block can be done. An event passes by itself.");
    const before = { done: item.status === "completed" };
    if (before.done !== done) await ctx.runMutation(api.calendar.completeWorkBlock, { itemId: item._id, expectedRevision: item.revision, done });
    return { title: item.title, done, before };
  },
});

export const edit = mutation({
  args: {
    itemId: v.string(),
    title: v.optional(v.string()),
    notes: v.optional(v.string()),
    /** Artifacts to link as well. */
    link: v.optional(v.array(v.string())),
    /** All it links to: how it was, put back. */
    linkedArtifactIds: v.optional(v.array(v.id("spectraArtifacts"))),
  },
  handler: async (ctx, { itemId, title, notes, link, linkedArtifactIds }): Promise<{ title?: string; before: { title?: string; notes?: string; linkedArtifactIds?: Id<"spectraArtifacts">[] } }> => {
    const found = await find(ctx, itemId);
    if (found.at === "outside") throw new Error("CALENDAR_SOURCE_LOCKED: That task is changed in Google Tasks or To Do. Here it can only be ticked off.");
    if (found.at === "school") {
      if (notes === undefined || title !== undefined || link?.length) throw new Error("CALENDAR_SOURCE_LOCKED: On a school task only the user's own notes and done can be changed.");
      await ctx.runMutation(api.school.setTaskNotes, { recordId: found.recordId, notes });
      return { ...(found.mine ? { title: found.mine.title } : {}), before: { notes: found.mine?.notes ?? "" } };
    }
    const { item } = found;
    if (item.planArtifactId) throw new Error(`CALENDAR_SOURCE_LOCKED: This task is an artifact of its own: change it with edit_artifact, id ${item.planArtifactId}.`);
    const added = (link ?? []).map((id) => {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", id);
      if (!artifactId) throw new Error("CALENDAR_LINK_NOT_FOUND: That artifact isn't there. Take its id from list_library or search.");
      return artifactId;
    });
    const links = linkedArtifactIds ?? (added.length ? [...item.linkedArtifactIds, ...added] : undefined);
    await ctx.runMutation(api.calendar.editPersonalItem, {
      itemId: item._id,
      ...(title !== undefined ? { title } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(links ? { linkedArtifactIds: links } : {}),
    });
    return {
      title: title ?? item.title,
      before: { ...(title !== undefined ? { title: item.title } : {}), ...(notes !== undefined ? { notes: item.notes ?? "" } : {}), ...(links ? { linkedArtifactIds: item.linkedArtifactIds } : {}) },
    };
  },
});

/** The plan of a task: made once, then the same one again. */
export const makePlan = mutation({
  args: { itemId: v.string() },
  handler: async (ctx, { itemId }): Promise<{ artifactId: Id<"spectraArtifacts">; made: boolean }> => {
    const found = await find(ctx, itemId);
    if (found.at === "outside") throw new Error("CALENDAR_SOURCE_LOCKED: A plan is linked from a task in Spectra or from school. Make a planner_task artifact for this one instead.");
    const startedAt = Date.now();
    const artifactId = found.at === "school"
      ? await ctx.runMutation(api.school.makeTaskPlan, { recordId: found.recordId })
      : (await ctx.runMutation(api.calendar.makePlanFor, { itemId: found.item._id })).artifactId;
    return { artifactId, made: ((await ctx.db.get(artifactId))?._creationTime ?? 0) >= startedAt };
  },
});

const vLook = v.object({ layerId: v.id("calendarLayers"), shown: v.boolean(), colour: v.string() });

/** Which outside calendars and lists show, and their colour, by the name the person knows. */
export const showCalendars = mutation({
  args: {
    calendar: v.optional(v.string()),
    show: v.optional(v.union(v.literal("yes"), v.literal("no"), v.literal("only"), v.literal("all"))),
    colour: v.optional(v.string()),
    /** How they were, put back. */
    before: v.optional(v.array(vLook)),
  },
  handler: async (ctx, args): Promise<{ calendars: Array<{ name: string; shown: boolean; colour: string }>; before: Array<{ layerId: Id<"calendarLayers">; shown: boolean; colour: string }> }> => {
    const accountId = await me(ctx);
    const mine = () => ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(100);
    const layers = await mine();
    const before = layers.map(({ _id, shown, colour }) => ({ layerId: _id, shown, colour }));
    if (args.before) {
      for (const was of args.before) {
        const layer = layers.find(({ _id }) => _id === was.layerId);
        if (layer && layer.shown !== was.shown) await ctx.runMutation(api.calendarLayers.setShown, { layerId: layer._id, shown: was.shown });
        if (layer && layer.colour !== was.colour) await ctx.db.patch(layer._id, { colour: was.colour });
      }
    } else if (args.show === "all") await ctx.runMutation(api.calendarLayers.showAll, {});
    else {
      const wanted = args.calendar?.trim().toLowerCase() ?? "";
      const exact = layers.filter((layer) => layer.name.toLowerCase() === wanted);
      const matching = exact.length ? exact : wanted ? layers.filter((layer) => layer.name.toLowerCase().includes(wanted)) : [];
      if (matching.length !== 1)
        throw new Error(`CALENDAR_LAYER_NOT_FOUND: ${layers.length ? `${matching.length ? "More than one is called that" : "None is called that"}. Theirs: ${layers.map((layer) => `"${layer.name}"${layer.shown ? "" : " (hidden)"}`).join(", ")}.` : "No calendar outside Spectra is connected."}`);
      const layerId = matching[0]!._id;
      if (args.colour) {
        if (!(CONNECTION_PALETTE as readonly string[]).includes(args.colour)) throw new Error(`CALENDAR_COLOUR_INVALID: The colours are ${CONNECTION_PALETTE.join(", ")}.`);
        await ctx.runMutation(api.calendarLayers.setColour, { layerId, colour: args.colour });
      }
      if (args.show === "only") await ctx.runMutation(api.calendarLayers.onlyShow, { layerId });
      else if (args.show) await ctx.runMutation(api.calendarLayers.setShown, { layerId, shown: args.show === "yes" });
    }
    return { calendars: (await mine()).map(({ name, shown, colour }) => ({ name, shown, colour })), before };
  },
});
