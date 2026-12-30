import { v } from "convex/values";

/*
 * What a work unit remembers (docs/product/WORK.md, "The record agents
 * maintain"). Kept small on purpose: a unit points at the works it is about
 * and never copies what is in them.
 */

/** A step to take. A work has the one that comes next and, when there is a real choice, a few others beside it. */
export const workUnitNext = v.object({
  text: v.string(),
  /** Why it is worth doing, in a few words. */
  why: v.optional(v.string()),
  artifactId: v.optional(v.id("spectraArtifacts")),
  /** The block to open at. */
  anchor: v.optional(v.string()),
});

/** What an artifact is for in the work; "material" when nothing more is known. */
export const workUnitRole = v.union(v.literal("draft"), v.literal("evidence"), v.literal("criteria"), v.literal("practice"), v.literal("material"));

export const workUnitLink = v.object({
  artifactId: v.id("spectraArtifacts"),
  role: workUnitRole,
  /** Who put it there, when it wasn't the work's owner. */
  by: v.optional(v.id("accounts")),
  /** In a shared work: only for whoever put it there. */
  private: v.optional(v.boolean()),
});

/** Where the person left it: what was open, how it was laid out and the thread beside it. */
/** The last edits made through an assistant, by the key each came with. */
export const workReceipts = v.array(v.object({ key: v.string(), digest: v.string(), revision: v.number(), changed: v.array(v.string()) }));

export const workArrangement = v.object({
  open: v.array(v.id("spectraArtifacts")),
  /** The tiles as the workbench keeps them, written and checked by the page. */
  layout: v.optional(v.string()),
  thread: v.optional(v.object({ id: v.string(), title: v.string() })),
  /** The tabs open beside it. */
  side: v.optional(v.array(v.object({ kind: v.string(), ref: v.string(), title: v.string() }))),
});

export const workUnitDecision = v.object({
  choice: v.string(),
  reason: v.optional(v.string()),
  /** Who decided it, in a shared work. */
  by: v.optional(v.id("accounts")),
});

export const workUnitFields = {
  title: v.string(),
  /** What finished looks like. */
  goal: v.string(),
  why: v.optional(v.string()),
  /** The one or two lines on the card. */
  cardMessage: v.string(),
  criteria: v.array(v.string()),
  decisions: v.array(workUnitDecision),
  openQuestions: v.array(v.string()),
  next: v.optional(workUnitNext),
  /** Other ways to go on, the likeliest first. */
  options: v.optional(v.array(workUnitNext)),
  links: v.array(workUnitLink),
  /** The day it is due, "YYYY-MM-DD". */
  dueDay: v.optional(v.string()),
  /** The time on that day, "HH:MM" on the person's own clock. Without one it is due by the end of the day. */
  dueTime: v.optional(v.string()),
  status: v.union(v.literal("active"), v.literal("completed")),
};

/** One selective change. A whole record is never replaced from a chat. */
export const workUnitEdit = v.union(
  v.object({ kind: v.literal("set_title"), text: v.string() }),
  v.object({ kind: v.literal("set_card_message"), text: v.string() }),
  v.object({ kind: v.literal("set_next_step"), text: v.string(), why: v.optional(v.string()), artifactId: v.optional(v.id("spectraArtifacts")), anchor: v.optional(v.string()) }),
  v.object({ kind: v.literal("set_options"), options: v.array(workUnitNext) }),
  /** One of the others becomes the next step; the one it replaces stays beside it. */
  v.object({ kind: v.literal("choose_option"), text: v.string() }),
  v.object({ kind: v.literal("record_decision"), text: v.string(), reason: v.optional(v.string()) }),
  v.object({ kind: v.literal("forget_decision"), text: v.string() }),
  v.object({ kind: v.literal("resolve_question"), text: v.string() }),
  v.object({ kind: v.literal("set_goal"), text: v.string() }),
  /** A day alone keeps the time it had; "none" takes the time away. Neither, and it is no longer due. */
  v.object({ kind: v.literal("set_due"), day: v.optional(v.string()), time: v.optional(v.string()) }),
  v.object({ kind: v.literal("set_status"), status: v.union(v.literal("active"), v.literal("completed")) }),
  v.object({ kind: v.literal("add_links"), links: v.array(workUnitLink) }),
  v.object({ kind: v.literal("remove_links"), artifactIds: v.array(v.id("spectraArtifacts")) }),
  v.object({ kind: v.literal("set_role"), artifactId: v.id("spectraArtifacts"), role: workUnitRole }),
  /** Suggested for this work and turned down, so not suggested again. */
  v.object({ kind: v.literal("not_for"), artifactIds: v.array(v.id("spectraArtifacts")) }),
);
