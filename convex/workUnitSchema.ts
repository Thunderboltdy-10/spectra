import { v } from "convex/values";

/*
 * What a work unit remembers (docs/product/WORK.md, "The record agents
 * maintain"). Kept small on purpose: a unit points at the works it is about
 * and never copies what is in them.
 */

export const workUnitNext = v.object({
  text: v.string(),
  artifactId: v.optional(v.id("spectraArtifacts")),
  /** The block to open at. */
  anchor: v.optional(v.string()),
});

export const workUnitLink = v.object({
  artifactId: v.id("spectraArtifacts"),
  role: v.union(v.literal("draft"), v.literal("evidence"), v.literal("criteria"), v.literal("practice")),
});

export const workUnitDecision = v.object({ choice: v.string(), reason: v.optional(v.string()) });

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
  links: v.array(workUnitLink),
  /** The day it is due, "YYYY-MM-DD". */
  dueDay: v.optional(v.string()),
  status: v.union(v.literal("active"), v.literal("completed")),
};

/** One selective change. A whole record is never replaced from a chat. */
export const workUnitEdit = v.union(
  v.object({ kind: v.literal("set_title"), text: v.string() }),
  v.object({ kind: v.literal("set_card_message"), text: v.string() }),
  v.object({ kind: v.literal("set_next_step"), text: v.string(), artifactId: v.optional(v.id("spectraArtifacts")), anchor: v.optional(v.string()) }),
  v.object({ kind: v.literal("record_decision"), text: v.string(), reason: v.optional(v.string()) }),
  v.object({ kind: v.literal("resolve_question"), text: v.string() }),
);
