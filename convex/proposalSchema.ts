import { v } from "convex/values";

/*
 * What a proposal is made of (docs/product/PROPOSALS.md): the places it would
 * make, what it would move into them, new names, and a work it would start. A
 * first setup from ChatGPT or Claude adds dates and lines to remember.
 */

/** Where something would go: a place that exists, one this proposal makes, or one another pending proposal makes. `null` is the Library itself. */
export const vProposedPlace = v.union(
  v.null(),
  v.object({ node: v.id("orgNodes") }),
  v.object({ key: v.string() }),
  v.object({ proposal: v.id("proposals"), key: v.string() }),
);

export const vProposalStep = v.union(
  v.object({ kind: v.literal("workspace"), key: v.string(), name: v.string(), color: v.optional(v.string()) }),
  v.object({ kind: v.literal("folder"), key: v.string(), name: v.string(), into: vProposedPlace }),
  /** `from` is where it was when it was offered: moved by someone since, it is left alone. */
  v.object({ kind: v.literal("move"), nodeId: v.id("orgNodes"), from: v.union(v.id("orgNodes"), v.null()), into: vProposedPlace }),
  v.object({ kind: v.literal("rename"), nodeId: v.id("orgNodes"), from: v.string(), name: v.string() }),
  v.object({ kind: v.literal("work"), /** Only where there is more than one. */ key: v.optional(v.string()), title: v.string(), goal: v.string(), artifactIds: v.array(v.id("spectraArtifacts")), dueDay: v.optional(v.string()), dueTime: v.optional(v.string()), next: v.optional(v.object({ text: v.string(), why: v.optional(v.string()) })) }),
  v.object({ kind: v.literal("date"), key: v.string(), title: v.string(), startAt: v.number(), allDay: v.boolean(), timezone: v.string(), /** Something to do by then, not something to be at. */ task: v.boolean() }),
  v.object({ kind: v.literal("fact"), key: v.string(), text: v.string() }),
);

/** What accepting did, for its Undo and for what builds on it. */
export const vProposalApplied = v.object({
  made: v.array(v.object({ key: v.string(), nodeId: v.id("orgNodes"), /** It was there already and was used. */ found: v.boolean() })),
  moved: v.array(v.object({ nodeId: v.id("orgNodes"), from: v.union(v.id("orgNodes"), v.null()), into: v.union(v.id("orgNodes"), v.null()) })),
  renamed: v.array(v.object({ nodeId: v.id("orgNodes"), from: v.string(), name: v.string() })),
  /** The first work it started; `workUnitIds` has all of them where there were more. */
  workUnitId: v.optional(v.id("workUnits")),
  workUnitIds: v.optional(v.array(v.id("workUnits"))),
  /** What a first setup added besides its places. */
  setUp: v.optional(v.object({ workUnitIds: v.array(v.id("workUnits")), itemIds: v.array(v.id("calendarItems")), facts: v.array(v.string()) })),
});
