import { v, type Infer } from "convex/values";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { action, internalQuery, query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { makeOwnFolder, moveOwnNodes, removeEmptyFolder, renameOwnNode } from "./orgTree";
import { artifactSummaryFor, findPrimaryNode, isContainerKind, listChildNodes, purgeTrashedNodes, requireOwnNode, trashNode, type OrgNode } from "./orgTreeShared";
import type { vProposalApplied, vProposalStep, vProposedPlace } from "./proposalSchema";
import { addedBy, applySetUp, readSetUp, setUpSteps, undoSetUp } from "./proposalSetup";
import { embeddingVersion } from "./embeddingProvider";
import { guessPlaces, isSynced, type ToPlace } from "./placement";
import { requireArtifactAuthority, requireSpectraActor } from "./spectraShared";
import { makeWorkspace } from "./spectraWorkspaces";
import { adoptInto } from "./workChats";
import { startUnit } from "./workUnits";
import { motifShown } from "./workspaceMotifs";
import { LOOK_WORKS_WAITING } from "../shared/context-look";
import { MAX_MOVES, MAX_PLACES, MAX_RENAMES, MAX_WAITING, MAX_WORKS, filingBySubject, readProposedRef, sameEvidence } from "../shared/proposals";

/*
 * What Spectra would make or tidy, drawn before it exists
 * (docs/product/PROPOSALS.md): a workspace, a folder, a few things filed, new
 * names, or a work to start. Nothing changes until the person accepts. Several
 * can wait at once and one may build on another: accepting it accepts what it
 * needs, and one whose ground has gone is simply not shown.
 */

type Step = Infer<typeof vProposalStep>;
type Place = Infer<typeof vProposedPlace>;
type Applied = Infer<typeof vProposalApplied>;
type Row = Doc<"proposals">;
type Actor = Awaited<ReturnType<typeof requireSpectraActor>>;

const KEPT = 40;
const MAX_ARTIFACTS = 12;
const DAY_MS = 24 * 60 * 60 * 1_000;
/** Spectra looks for one piece of work by itself at most this often, and only among what was touched lately. */
const LOOK_EVERY_MS = 20 * 60 * 60 * 1_000;
/** Sorting what is loose is offered again sooner, for things that came in since. */
const SORT_EVERY_MS = 3 * 60 * 60 * 1_000;
/** Loose things looked at by what they are about, at once. */
const SORT_MAX = 24;
const LATELY_MS = 14 * DAY_MS;
/** How alike two artifacts are before they look like one piece of work. */
const ALIKE = 0.62;
/** Never filed by Spectra: a sync or a class put them where they are. */
const FIXED_TYPES = new Set(["planner_task", "timetable", "syllabus"]);

const tidy = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);
const INKS = ["violet", "blue", "green", "orange", "red", "yellow"] as const;

const latest = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) =>
  ctx.db
    .query("proposals")
    .withIndex("by_owner_created", (q) => q.eq("ownerAccountId", accountId))
    .order("desc")
    .take(KEPT);

async function ownProposal(ctx: QueryCtx | MutationCtx, actor: Actor, proposalId: string) {
  const id = ctx.db.normalizeId("proposals", proposalId);
  const row = id ? await ctx.db.get(id) : null;
  return row && row.ownerAccountId === actor.accountId && row.schoolId === actor.schoolId ? row : null;
}

const refsOf = (steps: readonly Step[]) =>
  steps.flatMap((step) => ((step.kind === "folder" || step.kind === "move") && step.into && "proposal" in step.into ? [step.into] : []));

/* -------------------------------------------------------------- reading one */

/** Reads nodes and other proposals once each, however often a card names them. */
function reader(ctx: QueryCtx | MutationCtx, actor: Actor) {
  const nodes = new Map<string, Promise<OrgNode | null>>();
  const rows = new Map<string, Promise<Row | null>>();
  const node = (id: Id<"orgNodes">) => {
    const known = nodes.get(id) ?? ctx.db.get(id).then((row) => (row && row.accountId === actor.accountId && row.deletedAt === undefined ? row : null));
    nodes.set(id, known);
    return known;
  };
  const proposal = (id: Id<"proposals">) => {
    const known = rows.get(id) ?? ownProposal(ctx, actor, id);
    rows.set(id, known);
    return known;
  };
  return { node, proposal };
}

type Reader = ReturnType<typeof reader>;
type Standing = { state: "node"; node: OrgNode } | { state: "top" } | { state: "waiting"; row: Row; key: string; name: string } | { state: "gone" };

/** What a place comes to now: somewhere real, somewhere another proposal still has to make, or nowhere any more. */
async function standing(read: Reader, place: Exclude<Place, { key: string } & { proposal?: undefined }> | null, seen: ReadonlySet<string> = new Set()): Promise<Standing> {
  if (!place) return { state: "top" };
  if ("node" in place) {
    const node = await read.node(place.node);
    return node ? { state: "node", node } : { state: "gone" };
  }
  if (!("proposal" in place)) return { state: "gone" };
  const row = await read.proposal(place.proposal);
  const made = row?.applied?.made.find((each) => each.key === place.key);
  if (made) {
    const node = await read.node(made.nodeId);
    return node ? { state: "node", node } : { state: "gone" };
  }
  const step = row?.status === "offered" ? row.steps.find((each) => (each.kind === "workspace" || each.kind === "folder") && each.key === place.key) : undefined;
  if (!row || !step || (step.kind !== "workspace" && step.kind !== "folder") || seen.has(row._id)) return { state: "gone" };
  // What it stands on may itself have gone.
  if (step.kind === "folder" && !(await stands(read, row, step.into, new Set([...seen, row._id])))) return { state: "gone" };
  return { state: "waiting", row, key: place.key, name: step.name };
}

/** Whether a place in one proposal can still be made or is there. */
async function stands(read: Reader, row: Row, place: Place, seen: ReadonlySet<string>): Promise<boolean> {
  if (place && "key" in place && !("proposal" in place)) {
    const step = row.steps.find((each) => (each.kind === "workspace" || each.kind === "folder") && each.key === place.key);
    return step?.kind === "workspace" || (step?.kind === "folder" && (await stands(read, row, step.into, seen)));
  }
  return (await standing(read, place, seen)).state !== "gone";
}

const placeId = (place: Place) => (!place ? "library" : "node" in place ? `node:${place.node}` : "proposal" in place ? `proposed:${place.proposal}:${place.key}` : `key:${place.key}`);

async function readProposal(ctx: QueryCtx | MutationCtx, read: Reader, row: Row) {
  const setUp = row.source === "setup" ? readSetUp(row) : null;
  type Item = { id: string; title: string; kind: OrgNode["kind"]; typeKey?: string; /** The artifact it is, so its first lines can be read. */ artifactId?: string; updatedAt?: number; from: string | null; fromId: Id<"orgNodes"> | null };
  type PlaceRead = { id: string; /** The key it is left out by; none for a place that exists already. */ key?: string; kind: "workspace" | "folder" | "library"; name: string; color?: string; motif?: string; isNew: boolean; /** Another proposal would make it. */ waiting?: true; nodeId?: Id<"orgNodes">; into: string | null; intoName?: string; has: number; shared?: true; items: Item[] };
  const places = new Map<string, PlaceRead>();
  const needs = new Map<string, Row>();

  const exists = async (place: Place): Promise<PlaceRead | null> => {
    const id = placeId(place);
    const known = places.get(id);
    if (known) return known;
    if (place && "key" in place && !("proposal" in place)) return null;
    const at = await standing(read, place);
    if (at.state === "gone") return null;
    let found: PlaceRead;
    if (at.state === "top") found = { id, kind: "library", name: "Library", isNew: false, into: null, has: 0, items: [] };
    else if (at.state === "waiting") {
      needs.set(at.row._id, at.row);
      const step = at.row.steps.find((each) => (each.kind === "workspace" || each.kind === "folder") && each.key === at.key)!;
      found = { id, kind: step.kind === "workspace" ? "workspace" : "folder", name: at.name, ...(step.kind === "workspace" && step.color ? { color: step.color } : {}), isNew: false, waiting: true, into: null, has: 0, items: [] };
    } else {
      const { node } = at;
      const workspaceId = node.kind === "workspace" && node.sourceId ? ctx.db.normalizeId("spectraWorkspaces", node.sourceId) : null;
      const workspace = workspaceId ? await ctx.db.get(workspaceId) : null;
      const inside = node.workspaceContextId ? await ctx.db.get(node.workspaceContextId) : null;
      const color = workspace?.color ?? node.color;
      const motif = workspace ? motifShown(workspace) : undefined;
      found = { id, kind: node.kind === "workspace" ? "workspace" : "folder", name: node.name, ...(color ? { color } : {}), ...(motif ? { motif } : {}), isNew: false, nodeId: node._id, into: null, has: node.childCount ?? 0, ...(inside?.shareNewWork ? { shared: true as const } : {}), items: [] };
    }
    places.set(id, found);
    return found;
  };

  const top = { moves: 0, live: 0 };
  const works: Array<{ /** The key it is left out by, where there are several. */ key?: string; title: string; goal: string; dueDay?: string; dueTime?: string; next?: string; artifacts: Array<{ artifactId: Id<"spectraArtifacts">; title: string; type: string; updatedAt: number }> }> = [];
  const renames: Array<{ id: string; kind: OrgNode["kind"]; typeKey?: string; artifactId?: string; from: string; name: string }> = [];

  for (const step of setUp ? [] : row.steps) {
    if (step.kind === "workspace") {
      places.set(`key:${step.key}`, { id: `key:${step.key}`, key: step.key, kind: "workspace", name: step.name, ...(step.color ? { color: step.color } : {}), isNew: true, into: null, has: 0, items: [] });
    } else if (step.kind === "folder") {
      if (!(await stands(read, row, step.into, new Set([row._id])))) continue;
      const own = places.get(placeId(step.into));
      const parent = own ?? (step.into ? await exists(step.into) : null);
      const inside = !own && parent?.nodeId ? parent.shared : own?.shared;
      places.set(`key:${step.key}`, { id: `key:${step.key}`, key: step.key, kind: "folder", name: step.name, isNew: true, into: step.into ? placeId(step.into) : null, ...(parent && parent.kind !== "library" ? { intoName: parent.name } : {}), has: 0, ...(inside ? { shared: true as const } : {}), items: [] });
    } else if (step.kind === "move") {
      top.moves += 1;
      const node = await read.node(step.nodeId);
      if (!node || (node.parentId ?? null) !== step.from) continue;
      const place = places.get(placeId(step.into)) ?? (await exists(step.into));
      if (!place) continue;
      const from = step.from ? await read.node(step.from) : null;
      place.items.push({ id: node._id, title: node.name, kind: node.kind, ...(node.typeKey ? { typeKey: node.typeKey } : {}), ...(node.kind === "work" && node.sourceId ? { artifactId: node.sourceId, updatedAt: node.updatedAt } : {}), from: from?.name ?? null, fromId: step.from });
      top.live += 1;
    } else if (step.kind === "rename") {
      const node = await read.node(step.nodeId);
      if (node && node.name === step.from) renames.push({ id: node._id, kind: node.kind, ...(node.typeKey ? { typeKey: node.typeKey } : {}), ...(node.kind === "work" && node.sourceId ? { artifactId: node.sourceId } : {}), from: step.from, name: step.name });
    } else if (step.kind === "work") {
      const artifacts = (
        await Promise.all(
          step.artifactIds.map(async (artifactId) => {
            const access = await requireArtifactAuthority(ctx, artifactId).catch(() => null);
            if (!access || access.artifact.status !== "active") return null;
            const summary = await artifactSummaryFor(ctx, artifactId);
            return summary ? { artifactId, title: String(summary.projection?.title ?? "Untitled"), type: access.artifact.blueprintKey, updatedAt: summary.updatedAt } : null;
          }),
        )
      ).filter((artifact) => artifact !== null);
      if (artifacts.length || !step.artifactIds.length) works.push({ ...(step.key ? { key: step.key } : {}), title: step.title, goal: step.goal, ...(step.dueDay ? { dueDay: step.dueDay } : {}), ...(step.dueTime ? { dueTime: step.dueTime } : {}), ...(step.next ? { next: step.next.text } : {}), artifacts });
    }
  }

  const drawn = [...places.values()];
  const made = drawn.filter((place) => place.isNew);
  // Everything it was about has gone or been put somewhere else since.
  const alive = Boolean(setUp) || works.length > 0 || renames.length > 0 || top.live > 0 || (top.moves === 0 && made.length > 0);
  const lead = made[0] ?? drawn.find((place) => place.items.length);
  const applied = row.applied;
  /** Sorting into several places at once has no one place to be called by. */
  const apart = !made.length && new Set(row.steps.flatMap((step) => (step.kind === "move" ? [placeId(step.into)] : []))).size > 1;
  const firstMade = applied?.made[0];
  const placed = firstMade ? await read.node(firstMade.nodeId) : null;
  const unit = applied?.workUnitId ? await ctx.db.get(applied.workUnitId) : null;
  const started = applied?.workUnitIds?.length ?? (unit ? 1 : 0);
  /** Several works at once, with whatever is sorted beside them: a card of everything, called by none of it. */
  const several = row.steps.filter((step) => step.kind === "work").length > 1;
  // Once accepted, everything has left where it was and nothing is drawn: where it went still names it.
  const moved = applied && !lead ? row.steps.find((step) => step.kind === "move") : undefined;
  const went = moved?.kind === "move" ? await exists(moved.into) : null;
  return {
    proposalId: row._id,
    /** What it is called wherever it is named: its new place, the work it starts, or where things would go. */
    title: setUp ? "Set up Spectra" : several ? "What you're working on" : unit?.title ?? placed?.name ?? works[0]?.title ?? (apart ? "where they belong" : undefined) ?? ((lead ?? went)?.kind === "library" ? "your Library" : (lead ?? went)?.name) ?? renames[0]?.name ?? "Your Library",
    // Suggested before a workspace was called a space.
    ...(row.why ? { why: row.why.replace(/\b(in a|no) workspace yet\b/, "$1 space yet") } : {}),
    source: row.source,
    ...(row.threadId ? { threadId: row.threadId } : {}),
    ...(row.runId ? { runId: row.runId } : {}),
    status: row.status,
    alive,
    places: drawn,
    renames,
    works,
    /** The first setup from ChatGPT or Claude, which has a card of its own. */
    ...(setUp ? { setUp } : {}),
    /** Others still waiting that this one builds on. */
    needs: [...needs.values()].map((base) => ({ proposalId: base._id, title: nameOf(base) })),
    /** The places in the Library it is about, `null` for the top. */
    at: [
      ...new Set<Id<"orgNodes"> | null>([
        ...drawn.flatMap((place) => (place.nodeId ? [place.nodeId] : place.isNew && !place.into ? [null] : [])),
        ...drawn.flatMap((place) => place.items.map((item) => item.fromId)),
        ...renames.flatMap(() => [null]),
      ]),
    ],
    ...(applied
      ? {
          done: {
            ...(placed ? { nodeId: placed._id, kind: placed.kind, ...(placed.sourceId ? { sourceId: placed.sourceId } : {}) } : {}),
            ...(unit && !unit.removedAt ? { workUnitId: unit._id } : {}),
            ...(setUp ? { added: addedBy(applied) } : {}),
            /** How many works it started, where one card held several. */
            ...(several ? { works: started } : {}),
            moved: applied.moved.length,
            renamed: applied.renamed.length,
          },
        }
      : {}),
  };
}

const nameOf = (row: Row) => {
  if (row.source === "setup") return "Set up Spectra";
  if (row.steps.filter((each) => each.kind === "work").length > 1) return "What you're working on";
  const step = row.steps.find((each) => each.kind === "workspace" || each.kind === "folder" || each.kind === "work");
  return step?.kind === "work" ? step.title : step && "name" in step ? step.name : "the last one";
};

export type ProposalRead = Awaited<ReturnType<typeof readProposal>>;

/** The ones waiting for an answer, newest first, each after what it builds on. */
async function waiting(ctx: QueryCtx | MutationCtx, actor: Actor) {
  const read = reader(ctx, actor);
  const rows = (await latest(ctx, actor.accountId)).filter((row) => row.status === "offered" && row.schoolId === actor.schoolId);
  const live = (await Promise.all(rows.map((row) => readProposal(ctx, read, row)))).filter((proposal) => proposal.alive);
  const placed = new Set<string>();
  const ordered: ProposalRead[] = [];
  const put = (proposal: ProposalRead) => {
    if (placed.has(proposal.proposalId)) return;
    placed.add(proposal.proposalId);
    for (const need of proposal.needs) {
      const base = live.find((each) => each.proposalId === need.proposalId);
      if (base) put(base);
    }
    ordered.push(proposal);
  };
  live.forEach(put);
  return ordered;
}

export const pending = query({
  args: {},
  handler: async (ctx): Promise<ProposalRead[]> => waiting(ctx, await requireSpectraActor(ctx)),
});

/** One by id, whatever became of it, with the others that wait beside it. */
export const get = query({
  args: { proposalId: v.string() },
  handler: async (ctx, args): Promise<ProposalRead | null> => {
    const actor = await requireSpectraActor(ctx);
    const row = await ownProposal(ctx, actor, args.proposalId);
    return row ? await readProposal(ctx, reader(ctx, actor), row) : null;
  },
});

/** What was proposed in a conversation: still waiting, or what it became. */
export const inThread = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }): Promise<ProposalRead[]> => {
    const actor = await requireSpectraActor(ctx);
    const read = reader(ctx, actor);
    const rows = (await latest(ctx, actor.accountId)).filter((row) => row.threadId === threadId && row.schoolId === actor.schoolId && (row.status === "offered" || row.status === "accepted")).slice(0, MAX_WAITING);
    const proposals = await Promise.all(rows.reverse().map((row) => readProposal(ctx, read, row)));
    // Accepted and taken away since: the conversation says nothing about it any more.
    return proposals.filter((proposal) => (proposal.status === "offered" ? proposal.alive : proposal.done && (proposal.done.added || proposal.done.nodeId || proposal.done.workUnitId || proposal.done.works || proposal.done.moved || proposal.done.renamed)));
  },
});

/* -------------------------------------------------------------- offering one */

const offeredWork = v.object({ title: v.string(), goal: v.optional(v.string()), artifactIds: v.array(v.string()), dueDay: v.optional(v.string()), dueTime: v.optional(v.string()), next: v.optional(v.object({ text: v.string(), why: v.optional(v.string()) })) });

const offerFields = {
  why: v.optional(v.string()),
  /** Places to make; `into` names another `key`, a folder or workspace, or a place another proposal makes. */
  make: v.optional(v.array(v.object({ key: v.optional(v.string()), kind: v.union(v.literal("workspace"), v.literal("folder")), name: v.string(), color: v.optional(v.string()), into: v.optional(v.string()) }))),
  move: v.optional(v.array(v.object({ ids: v.array(v.string()), into: v.optional(v.string()) }))),
  rename: v.optional(v.array(v.object({ id: v.string(), name: v.string() }))),
  work: v.optional(offeredWork),
  /** Several at once: what someone is in the middle of, on one card. */
  works: v.optional(v.array(offeredWork)),
  threadId: v.optional(v.string()),
  runId: v.optional(v.string()),
};
type Offer = Infer<ReturnType<typeof v.object<typeof offerFields>>>;

/** A Library item by any id the AI may hold: its own, or the artifact's, thread's or workspace's. */
async function ownItem(ctx: MutationCtx, actor: Actor, id: string): Promise<OrgNode | null> {
  const nodeId = ctx.db.normalizeId("orgNodes", id);
  const named = nodeId ? await ctx.db.get(nodeId) : null;
  const kind = ctx.db.normalizeId("spectraArtifacts", id) ? "work" : ctx.db.normalizeId("spectraWorkspaces", id) ? "workspace" : ctx.db.normalizeId("spectraThreads", id) ? "thread" : null;
  const node = named ?? (kind ? await findPrimaryNode(ctx, actor.accountId, kind, id) : null);
  return node && node.accountId === actor.accountId && node.deletedAt === undefined ? node : null;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A place of that name that is there already: it is used, never made twice. */
async function twin(ctx: MutationCtx, actor: Actor, kind: "workspace" | "folder", name: string, parentId: Id<"orgNodes"> | null) {
  if (kind === "folder") return (await listChildNodes(ctx, actor.accountId, parentId)).find((node) => node.kind === "folder" && sameName(node.name, name)) ?? null;
  const rows = await ctx.db
    .query("orgNodes")
    .withIndex("by_account_kind_source", (q) => q.eq("accountId", actor.accountId).eq("kind", "workspace"))
    .take(300);
  return rows.find((node) => node.deletedAt === undefined && sameName(node.name, name)) ?? null;
}

async function stepsOf(ctx: MutationCtx, actor: Actor, args: Offer): Promise<Step[]> {
  const steps: Step[] = [];
  const read = reader(ctx, actor);
  /** Keys whose place turned out to exist. */
  const found = new Map<string, Id<"orgNodes">>();
  const made = new Set<string>();
  const place = async (text: string | undefined): Promise<Place> => {
    const said = text?.trim();
    if (!said || said === "library") return null;
    if (found.has(said)) return { node: found.get(said)! };
    if (made.has(said)) return { key: said };
    const proposed = readProposedRef(said);
    if (proposed) {
      const row = await ownProposal(ctx, actor, proposed.proposal);
      const at = row ? await standing(read, { proposal: row._id, key: proposed.key }) : null;
      if (at?.state === "node") return { node: at.node._id };
      if (at?.state === "waiting") return { proposal: at.row._id, key: proposed.key };
      throw new Error("PROPOSAL_INVALID: That proposal isn't waiting any more. Read the Library again and propose what still helps.");
    }
    const node = await ownItem(ctx, actor, said);
    if (!node || !isContainerKind(node.kind)) throw new Error(`PROPOSAL_INVALID: "${said.slice(0, 80)}" is not one of their folders or spaces, nor a key made earlier in this proposal.`);
    return { node: node._id };
  };

  for (const [index, make] of (args.make ?? []).slice(0, MAX_PLACES).entries()) {
    const key = make.key?.trim() || `place${index + 1}`;
    const name = tidy(make.name, 80);
    if (!name) throw new Error("PROPOSAL_INVALID: A new place needs a name.");
    const into = make.kind === "folder" ? await place(make.into) : null;
    const at = !into ? null : "node" in into ? into.node : undefined;
    const there = at === undefined ? null : await twin(ctx, actor, make.kind, name, at);
    if (there) {
      found.set(key, there._id);
      continue;
    }
    made.add(key);
    const ink = make.color?.trim().toLowerCase();
    if (make.kind === "workspace") steps.push({ kind: "workspace", key, name, ...(INKS.some((each) => each === ink) ? { color: `var(--ink-${ink})` } : {}) });
    else steps.push({ kind: "folder", key, name, into });
  }

  const moving = new Set<string>();
  for (const move of args.move ?? []) {
    const into = await place(move.into);
    for (const id of move.ids) {
      const node = await ownItem(ctx, actor, id);
      // What isn't theirs to move, is there already or can't go there is left out.
      if (!node || node.kind === "workspace" || moving.has(node._id) || moving.size >= MAX_MOVES) continue;
      if (node.typeKey && FIXED_TYPES.has(node.typeKey)) continue;
      if (into && "node" in into && (into.node === node._id || node.parentId === into.node)) continue;
      if (!into && !node.parentId) continue;
      moving.add(node._id);
      steps.push({ kind: "move", nodeId: node._id, from: node.parentId ?? null, into });
    }
  }
  for (const each of (args.rename ?? []).slice(0, MAX_RENAMES)) {
    const node = await ownItem(ctx, actor, each.id);
    const name = tidy(each.name, 120);
    if (node && name && node.kind !== "link" && node.name !== name) steps.push({ kind: "rename", nodeId: node._id, from: node.name, name });
  }
  const wanted = [...(args.work ? [args.work] : []), ...(args.works ?? [])].slice(0, MAX_WORKS);
  // On a card of several, one that is there already is left out rather than started twice.
  const going = wanted.length > 1 ? (await ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(60)).filter((unit) => !unit.removedAt && !unit.code) : [];
  for (const [index, work] of wanted.entries()) {
    const title = tidy(work.title, 120);
    if (!title) throw new Error("PROPOSAL_INVALID: The work needs a title.");
    const artifactIds: Id<"spectraArtifacts">[] = [];
    for (const id of [...new Set(work.artifactIds)].slice(0, MAX_ARTIFACTS)) {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", id);
      if (!artifactId) throw new Error("PROPOSAL_INVALID: A work is about artifacts: use their ids.");
      await requireArtifactAuthority(ctx, artifactId);
      artifactIds.push(artifactId);
    }
    if (going.some((unit) => sameName(unit.title, title) || (artifactIds.length > 0 && artifactIds.every((id) => unit.links.some((link) => link.artifactId === id))))) continue;
    const next = tidy(work.next?.text ?? "", 240);
    const why = tidy(work.next?.why ?? "", 240);
    steps.push({
      kind: "work",
      ...(wanted.length > 1 ? { key: `work${index + 1}` } : {}),
      title,
      goal: tidy(work.goal ?? "", 400) || title,
      artifactIds,
      ...(/^\d{4}-\d{2}-\d{2}$/.test(work.dueDay ?? "") ? { dueDay: work.dueDay, ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(work.dueTime ?? "") ? { dueTime: work.dueTime } : {}) } : {}),
      ...(next ? { next: { text: next, ...(why ? { why } : {}) } } : {}),
    });
  }
  return steps;
}

/** What it is about, so the same thing is not offered again: the items it would touch, or its names when it touches none. */
function evidenceOf(steps: readonly Step[]) {
  const touched = steps.flatMap((step) =>
    step.kind === "date" || step.kind === "fact" ? [] : step.kind === "move" ? [`file:${step.nodeId}`] : step.kind === "rename" ? [`name:${step.nodeId}`] : step.kind === "work" ? (step.artifactIds.length ? step.artifactIds.map((id) => `work:${id}`) : [`called:${step.title.toLowerCase()}`]) : [],
  );
  return touched.length ? touched : steps.flatMap((step) => ("name" in step ? [`called:${step.name.toLowerCase()}`] : []));
}

const isWork = (steps: readonly Step[]) => steps.some((step) => step.kind === "work");

type OfferAnswer = { proposalId: Id<"proposals"> | null; reason: null | "declined" | "exists" | "waiting"; workUnitId?: Id<"workUnits">; places: Array<{ key: string; name: string }>; leftOut: number };

async function offerOne(ctx: MutationCtx, args: Offer, source: "chat" | "look"): Promise<OfferAnswer> {
  const actor = await requireSpectraActor(ctx);
  const steps = await stepsOf(ctx, actor, args);
  const asked = (args.move ?? []).reduce((total, move) => total + move.ids.length, 0);
  const leftOut = asked - steps.filter((step) => step.kind === "move").length;
  const no = (reason: OfferAnswer["reason"], workUnitId?: Id<"workUnits">): OfferAnswer => ({ proposalId: null, reason, places: [], leftOut, ...(workUnitId ? { workUnitId } : {}) });
  // A new place was asked to hold things and none can go in it: nothing worth a card.
  if (!steps.length || (asked > 0 && leftOut === asked && steps.every((step) => step.kind === "workspace" || step.kind === "folder"))) return no("exists");

  const work = steps.find((step) => step.kind === "work");
  if (work && steps.length === 1 && work.artifactIds.length) {
    const units = await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId))
      .order("desc")
      .take(50);
    const held = units.find((unit) => !unit.removedAt && !unit.code && work.artifactIds.every((id) => unit.links.some((link) => link.artifactId === id)));
    if (held) return no("exists", held._id);
  }

  const evidence = evidenceOf(steps);
  const before = await latest(ctx, actor.accountId);
  if (before.some((row) => row.status === "declined" && sameEvidence(evidence, row.evidence))) return no("declined");
  const needed = new Set(refsOf(steps).map((ref) => String(ref.proposal)));
  const again = before.filter((row) => row.status === "offered" && !needed.has(row._id) && sameEvidence(evidence, row.evidence));
  // What Spectra noticed by itself waits its turn; what a conversation is about now takes the place of an older one.
  // A work and some sorting can wait side by side: they are different questions.
  const beside = before.filter((row) => row.status === "offered" && row.source === "look" && isWork(row.steps) === isWork(steps)).length;
  if (source === "look" && (again.length || beside >= (isWork(steps) ? LOOK_WORKS_WAITING : 1))) return no("waiting");

  const proposalId = await ctx.db.insert("proposals", {
    ownerAccountId: actor.accountId,
    schoolId: actor.schoolId,
    ...(args.why?.trim() ? { why: tidy(args.why, 160) } : {}),
    source,
    ...(args.threadId ? { threadId: args.threadId } : {}),
    ...(args.runId ? { runId: args.runId } : {}),
    steps,
    evidence,
    status: "offered",
    createdAt: Date.now(),
  });
  const mine = new Map(steps.flatMap((step) => (step.kind === "workspace" || step.kind === "folder" ? [[step.name.toLowerCase(), step.key] as const] : [])));
  for (const old of again) {
    await ctx.db.patch(old._id, { status: "replaced" });
    // What was built on the older one stands on this one where it makes the same place.
    for (const row of before) {
      if (row.status !== "offered" || row._id === old._id || !refsOf(row.steps).some((ref) => ref.proposal === old._id)) continue;
      await ctx.db.patch(row._id, {
        steps: row.steps.map((step) => {
          if ((step.kind !== "folder" && step.kind !== "move") || !step.into || !("proposal" in step.into) || step.into.proposal !== old._id) return step;
          const { key } = step.into;
          const named = old.steps.find((each) => (each.kind === "workspace" || each.kind === "folder") && each.key === key);
          const now = named && "name" in named ? mine.get(named.name.toLowerCase()) : undefined;
          return now ? { ...step, into: { proposal: proposalId, key: now } } : step;
        }),
      });
    }
  }
  const standingNow = before.filter((row) => row.status === "offered" && !again.includes(row) && !needed.has(row._id));
  for (const old of standingNow.slice(Math.max(0, MAX_WAITING - 1 - needed.size))) await ctx.db.patch(old._id, { status: "replaced" });
  for (const old of before.slice(KEPT - 1)) await ctx.db.delete(old._id);
  return { proposalId, reason: null, places: steps.flatMap((step) => (step.kind === "workspace" || step.kind === "folder" ? [{ key: step.key, name: step.name }] : [])), leftOut };
}

/** Spectra proposes something in a conversation, here or in an outside assistant. */
export const offer = mutation({ args: offerFields, handler: (ctx, args) => offerOne(ctx, args, "chat") });

export const offerFromLook = internalMutation({ args: offerFields, handler: (ctx, args) => offerOne(ctx, args, "look") });

/**
 * What an outside assistant already knows about someone, drawn once to be added
 * in one press. A newer one takes the place of one that still waits, and one
 * put away before never stops it: it is only drawn at the first use or when
 * they ask.
 */
export const setUp = mutation({
  args: {
    grantId: v.id("assistantGrants"),
    subjects: v.array(v.object({ name: v.string(), color: v.optional(v.string()) })),
    works: v.array(v.object({ title: v.string(), goal: v.optional(v.string()), dueDay: v.optional(v.string()) })),
    dates: v.array(v.object({ title: v.string(), startAt: v.number(), allDay: v.boolean(), timezone: v.string(), task: v.boolean() })),
    facts: v.array(v.string()),
  },
  handler: async (ctx, { grantId, ...given }): Promise<{ proposalId: Id<"proposals"> | null }> => {
    const actor = await requireSpectraActor(ctx);
    const grant = await ctx.db.get(grantId);
    if (!grant || grant.ownerAccountId !== actor.accountId || grant.revokedAt) throw new Error("ASSISTANT_GRANT_ENDED: This assistant no longer has access to Spectra.");
    await ctx.db.patch(grantId, { setUpAt: grant.setUpAt ?? Date.now() });
    return { proposalId: await keepSetUp(ctx, actor, grant.assistantName, await setUpSteps(ctx, actor, given)) };
  },
});

/** One card with all of it. A newer one from the same place takes the place of one that still waits. */
async function keepSetUp(ctx: MutationCtx, actor: Actor, assistantName: string, steps: Step[]) {
  if (!steps.length) return null;
  const before = await latest(ctx, actor.accountId);
  for (const row of before) if (row.source === "setup" && row.status === "offered" && (row.assistantName ?? "ChatGPT") === assistantName) await ctx.db.patch(row._id, { status: "replaced", steps: [] });
  for (const old of before.slice(KEPT - 1)) await ctx.db.delete(old._id);
  // What Spectra found itself is remembered by name once it is turned down; what an outside assistant knew isn't kept.
  const evidence = assistantName === "Spectra" ? steps.flatMap((step) => (step.kind === "work" ? [`called:${step.title}`] : [])) : [];
  return await ctx.db.insert("proposals", { ownerAccountId: actor.accountId, schoolId: actor.schoolId, source: "setup", assistantName, steps, evidence, status: "offered", createdAt: Date.now() });
}

const vFrom = v.union(v.literal("school"), v.literal("memory"), v.literal("library"));

/**
 * What a look through something new found (contextLooks.ts, src/features/spectra/proposals/look-server.ts).
 * `make`: where it came from says it may be made at once (Setup's switch); the
 * rest is offered. Outside Setup everything is offered, one work at a time, so
 * Home never fills with cards.
 */
export const keepLook = mutation({
  args: {
    setup: v.boolean(),
    make: v.array(vFrom),
    workspaces: v.array(v.object({ name: v.string(), color: v.optional(v.string()), from: vFrom })),
    works: v.array(v.object({ title: v.string(), goal: v.string(), why: v.optional(v.string()), dueDay: v.optional(v.string()), next: v.optional(v.string()), artifactIds: v.array(v.string()), from: vFrom })),
    /** Suggestions of an earlier look that no longer fit. */
    over: v.optional(v.array(v.string())),
    /** Today where they are. */
    day: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ made: number; offered: number; /** Found, but too much waits already. */ waiting?: number }> => {
    const actor = await requireSpectraActor(ctx);
    if (!args.setup) {
      let offered = 0;
      let waiting = 0;
      // What no longer fits goes before anything new is put beside it. It wasn't turned down, so it may come back.
      const over = new Set(args.over ?? []);
      for (const row of await latest(ctx, actor.accountId)) {
        if (row.status !== "offered" || row.source !== "look") continue;
        const days = row.steps.flatMap((step) => (step.kind === "work" ? [step.dueDay] : []));
        const past = days.length > 0 && days.every((day) => day !== undefined && args.day !== undefined && day < args.day);
        if (over.has(row._id) || past) await ctx.db.patch(row._id, { status: "replaced" });
      }
      for (const { name, color } of args.workspaces.slice(0, 1)) {
        const answered = await offerOne(ctx, { make: [{ kind: "workspace", name, ...(color ? { color } : {}) }], why: "A subject of yours that has no space yet." }, "look");
        if (answered.proposalId) offered += 1;
        else if (answered.reason === "waiting") waiting += 1;
      }
      for (const { title, goal, why, dueDay, next, artifactIds } of args.works.slice(0, 2)) {
        const answered = await offerOne(ctx, { work: { title, goal, artifactIds, ...(dueDay ? { dueDay } : {}), ...(next ? { next: { text: next } } : {}) }, why: why ? (/[.!?]$/.test(why.trim()) ? why : `${why.trim()}.`) : "It came in with what is new in your Spectra." }, "look");
        if (answered.proposalId) offered += 1;
        else if (answered.reason === "waiting") waiting += 1;
      }
      return { made: 0, offered, waiting };
    }
    const at = (made: boolean) => ({
      subjects: args.workspaces.filter(({ from }) => args.make.includes(from) === made),
      works: args.works.filter(({ from }) => args.make.includes(from) === made),
      dates: [],
      facts: [],
    });
    let made = 0;
    const now = await setUpSteps(ctx, actor, at(true));
    const making = await keepSetUp(ctx, actor, "Spectra", now);
    const row = making ? await ctx.db.get(making) : null;
    if (row) {
      await accept(ctx, actor, row, {}, new Set());
      made = now.length;
    }
    // Read after those are made, so nothing made is offered too.
    const rest = await setUpSteps(ctx, actor, at(false));
    await keepSetUp(ctx, actor, "Spectra", rest);
    return { made, offered: rest.length };
  },
});

/* ------------------------------------------------------------- answering one */

async function accept(ctx: MutationCtx, actor: Actor, row: Row, choice: { leaveOut?: readonly string[]; name?: string }, seen: Set<string>): Promise<Array<{ proposalId: Id<"proposals">; title: string }>> {
  if (row.status === "accepted") return [];
  if (row.status !== "offered") throw new Error("PROPOSAL_NOT_FOUND: That proposal isn't waiting any more.");
  if (seen.has(row._id)) throw new Error("PROPOSAL_INVALID: These proposals wait for each other.");
  seen.add(row._id);
  const out = new Set(choice.leaveOut ?? []);
  if (row.source === "setup") {
    const applied = await applySetUp(ctx, actor, row, out);
    if (!applied.made.length && !Object.values(addedBy(applied)).some(Boolean)) throw new Error("PROPOSAL_EMPTY: There is nothing left to do here.");
    await ctx.db.patch(row._id, { status: "accepted", applied });
    return [];
  }
  const also: Array<{ proposalId: Id<"proposals">; title: string }> = [];
  const applied: Applied = { made: [], moved: [], renamed: [] };

  /** A real place for this one, `undefined` when there is none any more. */
  const at = async (place: Place): Promise<Id<"orgNodes"> | null | undefined> => {
    if (!place) return null;
    if ("proposal" in place) {
      const base = await ownProposal(ctx, actor, place.proposal);
      if (base?.status === "offered") also.push(...(await accept(ctx, actor, base, {}, seen)), { proposalId: base._id, title: nameOf(base) });
      return (await ctx.db.get(place.proposal))?.applied?.made.find((each) => each.key === place.key)?.nodeId;
    }
    if ("key" in place) return applied.made.find((each) => each.key === place.key)?.nodeId;
    return place.node;
  };
  const live = async (place: Place) => {
    const id = await at(place);
    if (!id) return id;
    const node = await ctx.db.get(id);
    return node && node.accountId === actor.accountId && node.deletedAt === undefined ? id : undefined;
  };

  let named = choice.name?.trim() ? tidy(choice.name, 120) : undefined;
  const nameNext = (name: string) => {
    const chosen = named ?? name;
    named = undefined;
    return chosen;
  };
  const wanted = row.steps.filter((step) => (step.kind === "workspace" || step.kind === "folder" ? !out.has(step.key) : step.kind === "move" || step.kind === "rename" ? !out.has(step.nodeId) : step.kind === "work" && step.key ? !out.has(step.key) : true));
  const into = new Map<string, { parentId: Id<"orgNodes"> | null; nodeIds: Id<"orgNodes">[] }>();
  for (const step of wanted) {
    if (step.kind === "workspace") {
      const name = nameNext(step.name);
      const there = await twin(ctx, actor, "workspace", name, null);
      const made = there ?? (await findPrimaryNode(ctx, actor.accountId, "workspace", await makeWorkspace(ctx, { title: name, ...(step.color ? { color: step.color } : {}) })));
      if (made) applied.made.push({ key: step.key, nodeId: made._id, found: Boolean(there) });
    } else if (step.kind === "folder") {
      const parentId = await live(step.into);
      if (parentId === undefined) continue;
      const name = nameNext(step.name);
      const there = await twin(ctx, actor, "folder", name, parentId);
      const made = there ?? (await makeOwnFolder(ctx, name, parentId));
      applied.made.push({ key: step.key, nodeId: made._id, found: Boolean(there) });
    } else if (step.kind === "move") {
      const node = await ctx.db.get(step.nodeId);
      // Moved, thrown away or gone since: it stays where the person put it.
      if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined || (node.parentId ?? null) !== step.from) continue;
      const parentId = await live(step.into);
      if (parentId === undefined || parentId === node._id || parentId === (node.parentId ?? null)) continue;
      const group = into.get(String(parentId)) ?? { parentId, nodeIds: [] };
      group.nodeIds.push(node._id);
      into.set(String(parentId), group);
      applied.moved.push({ nodeId: node._id, from: step.from, into: parentId });
    }
  }
  // An assistant drew it, and the card doesn't say who could open it there: nothing is shared by accepting.
  for (const { parentId, nodeIds } of into.values()) await moveOwnNodes(ctx, actor.accountId, { nodeIds, parentId, byAi: true });
  for (const step of wanted) {
    if (step.kind === "rename") {
      const node = await ctx.db.get(step.nodeId);
      if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined || node.name !== step.from) continue;
      const renamed = await renameOwnNode(ctx, actor.accountId, node._id, step.name);
      applied.renamed.push({ nodeId: node._id, from: step.from, name: renamed.name });
    } else if (step.kind === "work") {
      const workUnitId = await startUnit(
        ctx,
        { title: nameNext(step.title), goal: step.goal, links: step.artifactIds.filter((id) => !out.has(id)).map((artifactId) => ({ artifactId })), ...(step.dueDay ? { dueDay: step.dueDay } : {}), ...(step.dueTime ? { dueTime: step.dueTime } : {}) },
        `proposal:${row._id}${step.key ? `:${step.key}` : ""}`,
      );
      if (step.next) await ctx.db.patch(workUnitId, { next: step.next });
      // The conversation that had become this piece of work goes on as its chat.
      if (wanted.filter((each) => each.kind === "work").length === 1) await adoptInto(ctx, workUnitId, row.threadId);
      applied.workUnitId ??= workUnitId;
      if (step.key) applied.workUnitIds = [...(applied.workUnitIds ?? []), workUnitId];
    }
  }
  if (!applied.made.length && !applied.moved.length && !applied.renamed.length && !applied.workUnitId)
    throw new Error("PROPOSAL_EMPTY: There is nothing left to do here.");
  await ctx.db.patch(row._id, { status: "accepted", applied });
  return also;
}

/** The person's answer, with whatever they changed on the card first. Accepting one accepts what it builds on. */
export const answer = mutation({
  args: { proposalId: v.string(), accept: v.boolean(), /** Items, artifacts and new places (by key) to leave as they are. */ leaveOut: v.optional(v.array(v.string())), /** A new name for the first place it makes, or for the work. */ name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await ownProposal(ctx, actor, args.proposalId);
    if (!row) throw new Error("PROPOSAL_NOT_FOUND: That proposal isn't waiting any more.");
    if (!args.accept) {
      // What an assistant knows about someone isn't kept once they say no to it.
      if (row.status === "offered") await ctx.db.patch(row._id, { status: "declined", ...(row.source === "setup" ? { steps: [] } : {}) });
      return { proposalId: row._id, also: [], ...(await outcome(ctx, actor, row._id)) };
    }
    const also = await accept(ctx, actor, row, args, new Set());
    return { proposalId: row._id, also, ...(await outcome(ctx, actor, row._id)) };
  },
});

async function outcome(ctx: MutationCtx, actor: Actor, proposalId: Id<"proposals">) {
  const { title, status, done, setUp } = await readProposal(ctx, reader(ctx, actor), (await ctx.db.get(proposalId))!);
  return { title, status, ...(done ? { done } : {}), ...(setUp ? { setUp: true as const } : {}) };
}

/** Undo of an answer. A declined one waits again; an accepted one is taken back as far as the person hasn't built on it. */
export const undo = mutation({
  args: { proposalIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    for (const proposalId of args.proposalIds.slice(0, MAX_WAITING)) {
      const row = await ownProposal(ctx, actor, proposalId);
      if (!row || (row.status !== "declined" && row.status !== "accepted") || (row.status === "declined" && row.source === "setup")) continue;
      const { applied } = row;
      const mine = async (id: Id<"orgNodes">) => {
        const node = await ctx.db.get(id);
        return node && node.accountId === actor.accountId && node.deletedAt === undefined ? node : null;
      };
      for (const { nodeId, from, name } of applied?.renamed ?? []) if ((await mine(nodeId))?.name === name) await renameOwnNode(ctx, actor.accountId, nodeId, from);
      for (const { nodeId, from, into } of applied?.moved ?? []) {
        const node = await mine(nodeId);
        // Moved on since, or the place it came from has gone: it stays.
        if (!node || (node.parentId ?? null) !== into || (from && !(await mine(from)))) continue;
        await moveOwnNodes(ctx, actor.accountId, { nodeIds: [nodeId], parentId: from });
      }
      for (const { nodeId, found } of [...(applied?.made ?? [])].reverse()) {
        const node = found ? null : await mine(nodeId);
        if (!node) continue;
        if (node.kind === "folder") await removeEmptyFolder(ctx, actor.accountId, await requireOwnNode(ctx, nodeId, actor.accountId));
        else if (node.kind === "workspace" && !(await listChildNodes(ctx, actor.accountId, nodeId)).length) {
          const workspaceId = node.sourceId ? ctx.db.normalizeId("spectraWorkspaces", node.sourceId) : null;
          await trashNode(ctx, node);
          await purgeTrashedNodes(ctx, [(await ctx.db.get(nodeId))!]);
          if (workspaceId && (await ctx.db.get(workspaceId))) await ctx.db.patch(workspaceId, { status: "archived", updatedAt: Date.now() });
        }
      }
      if (applied?.setUp) await undoSetUp(ctx, actor, applied.setUp);
      for (const id of applied?.workUnitIds ?? (applied?.workUnitId ? [applied.workUnitId] : [])) if (await ctx.db.get(id)) await ctx.db.patch(id, { removedAt: Date.now() });
      await ctx.db.patch(row._id, { status: "offered", applied: undefined });
    }
    return null;
  },
});

/* -------------------------------------------------- what Spectra notices itself */

/** A file that a computer or an account keeps in step. */
async function syncedCopy(ctx: QueryCtx, node: OrgNode) {
  const workId = node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
  if (!workId) return null;
  return (await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local")).first())
    ?? (await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).first());
}

/** What was touched lately and is in no work yet, what lies loose, and names no engraving was found for, when it is time to look again. */
export const lookPrepare = internalQuery({
  args: { since: v.optional(v.number()) },
  handler: async (ctx, { since = 0 }) => {
    const actor = await requireSpectraActor(ctx);
    const before = await latest(ctx, actor.accountId);
    const now = Date.now();
    const due = (work: boolean, every: number) => !before.some((row) => row.source === "look" && isWork(row.steps) === work && (row.status === "offered" || row.createdAt > now - every));
    const working = due(true, LOOK_EVERY_MS) && since < now - LOOK_EVERY_MS;
    const sorting = due(false, SORT_EVERY_MS);
    if (!working && !sorting) return null;
    const units = await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId))
      .order("desc")
      .take(50);
    const held = new Set(units.flatMap((unit) => (unit.removedAt ? [] : unit.links.map((link) => String(link.artifactId)))));
    const rows = !working ? [] : await ctx.db
      .query("spectraArtifactSummaries")
      .withIndex("by_account_status_updated", (q) => q.eq("ownerAccountId", actor.accountId).eq("status", "active").gt("updatedAt", now - LATELY_MS))
      .order("desc")
      .take(40);
    // ManageBac's own tasks are touched by every sync, not by the person.
    const lately = rows
      .filter((row) => row.schoolId === actor.schoolId && row.blueprintKey !== "planner_task" && !held.has(String(row.artifactId)))
      .map((row) => ({ artifactId: row.artifactId, title: String(row.projection?.title ?? "Untitled"), type: row.blueprintKey }));

    // Those that show new things to others are named too, only so that no second one is made beside them.
    const shelves: Array<{ nodeId: Id<"orgNodes">; name: string; workspaceId: Id<"spectraWorkspaces"> }> = [];
    let general: Id<"orgNodes"> | null = null;
    const workspaces = await ctx.db
      .query("orgNodes")
      .withIndex("by_account_kind_source", (q) => q.eq("accountId", actor.accountId).eq("kind", "workspace"))
      .take(100);
    for (const node of workspaces) {
      const workspaceId = node.sourceId ? ctx.db.normalizeId("spectraWorkspaces", node.sourceId) : null;
      const workspace = workspaceId ? await ctx.db.get(workspaceId) : null;
      if (!workspace || workspace.status !== "active" || node.deletedAt !== undefined) continue;
      if (workspace.starterKey === "general") general = node._id;
      else shelves.push({ nodeId: node._id, name: node.name, workspaceId: workspace._id });
    }
    const children = !sorting ? [] : [...(await listChildNodes(ctx, actor.accountId, null, { limit: 200 })), ...(general ? await listChildNodes(ctx, actor.accountId, general, { limit: 200 }) : [])];
    // A folder is only sorted while it is new: one that has stood at the top for weeks was put there.
    const standing = children.filter((node) => (node.kind === "work" && !(node.typeKey && FIXED_TYPES.has(node.typeKey))) || (node.kind === "folder" && node.createdAt > now - LATELY_MS));
    // Looked at not long ago, and nothing came in since: the same things would say the same.
    const sameAsBefore = since > now - LOOK_EVERY_MS && !standing.some((node) => node.createdAt > since);
    const version = embeddingVersion();
    const loose = sameAsBefore ? [] : await Promise.all(standing.sort((a, b) => b.createdAt - a.createdAt).slice(0, 60).map(async (node, index) => {
      const row = node.kind === "work" && node.sourceId && index < SORT_MAX ? await ctx.db.query("semanticItems").withIndex("by_item", (q) => q.eq("itemKind", "artifact").eq("itemId", node.sourceId!)).first() : null;
      const syncs = node.kind === "folder" ? await isSynced(ctx, node) : Boolean(await syncedCopy(ctx, node));
      return { nodeId: node._id, name: node.name, ...(node.kind === "folder" ? { folder: true } : {}), ...(syncs ? { syncs: true } : {}), ...(node.sourceId ? { itemId: node.sourceId } : {}), ...(row?.centroid && row.embeddingVersion === version ? { centroid: row.centroid } : {}) };
    }));
    return { lately, loose, shelves: shelves.map(({ nodeId, name }) => ({ nodeId, name })), workspaceIds: shelves.map((shelf) => shelf.workspaceId).slice(0, 10) };
  },
});

/**
 * Spectra looks for one by itself, asking no model: once a day, a document
 * worked on lately with at least two more things about the same matter; and
 * sooner when things came in, where what lies loose belongs, by its name or by
 * what it is about (placement.ts). `since`: when this person's browser last
 * asked, so nothing new means nothing to do.
 */
export const look = action({
  args: { since: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ offered: boolean }> => {
    const seen: {
      lately: Array<{ artifactId: Id<"spectraArtifacts">; title: string; type: string }>;
      loose: Array<{ nodeId: Id<"orgNodes">; itemId?: string } & ToPlace>;
      shelves: Array<{ nodeId: Id<"orgNodes">; name: string }>;
      workspaceIds: Id<"spectraWorkspaces">[];
    } | null = await ctx.runQuery(internal.proposals.lookPrepare, args);
    if (!seen) return { offered: false };
    let offered = false;
    // Covers whose name couldn't be read when they were made.
    if (seen.workspaceIds.length) await ctx.runAction(internal.workspaceMotifs.read, { workspaceIds: seen.workspaceIds });
    const near = new Map(seen.lately.map((row) => [String(row.artifactId), row]));
    for (const lead of seen.lately.length < 3 ? [] : seen.lately.filter((row) => row.type === "document").slice(0, 2)) {
      const { results } = await ctx.runAction(api.semantic.related, { itemId: lead.artifactId, limit: 12 });
      const alike = results.filter((result) => result.kind === "artifact" && result.itemId !== lead.artifactId && result.score >= ALIKE).flatMap((result) => near.get(result.itemId) ?? []);
      if (alike.length < 2) continue;
      const answered: OfferAnswer = await ctx.runMutation(internal.proposals.offerFromLook, {
        why: "You worked on these lately, and they are about the same thing.",
        work: { title: lead.title, goal: `Finish ${lead.title}`, artifactIds: [lead.artifactId, ...alike.slice(0, 5).map((row) => row.artifactId)] },
      });
      if (answered.proposalId) {
        offered = true;
        break;
      }
    }
    if (!seen.loose.length) return { offered };

    const guesses = await guessPlaces(ctx, seen.loose, { except: seen.loose.flatMap((item) => (item.itemId ? [item.itemId] : [])), meant: SORT_MAX });
    const into = new Map<string, { name: string; like?: string; ids: string[] }>();
    guesses.forEach((guess, index) => {
      if (!guess) return;
      const group = into.get(guess.nodeId) ?? { name: guess.name, ...(guess.like ? { like: guess.like } : {}), ids: [] };
      group.ids.push(seen.loose[index]!.nodeId);
      into.set(guess.nodeId, group);
    });
    const groups = [...into].sort(([, a], [, b]) => b.ids.length - a.ids.length).slice(0, MAX_PLACES);
    // What no place fits may be a subject of its own that has none yet.
    const left = seen.loose.filter((item, index) => !guesses[index] && !item.folder);
    const subject = filingBySubject(left, seen.shelves);
    const fresh = subject && "name" in subject.into ? { name: subject.into.name, ids: subject.nodeIds.slice(0, SORT_MAX) } : null;
    // One thing out of place isn't worth a card.
    if (groups.reduce((sum, [, group]) => sum + group.ids.length, 0) + (fresh?.ids.length ?? 0) < 2) return { offered };
    const [only] = groups;
    const answered: OfferAnswer = await ctx.runMutation(internal.proposals.offerFromLook, {
      why: groups.length + (fresh ? 1 : 0) > 1 ? "These are loose in your Library. Here is where each belongs."
        : fresh ? "They aren't in a space yet, and they are all one subject."
        : only![1].like ? `They go with what is in ${only![1].name}, like ${only![1].like}.` : `They aren't in a place yet, and their names say ${only![1].name}.`,
      ...(fresh ? { make: [{ key: "subject", kind: "workspace" as const, name: fresh.name }] } : {}),
      move: [...groups.map(([node, group]) => ({ ids: group.ids.slice(0, SORT_MAX), into: node })), ...(fresh ? [{ ids: fresh.ids, into: "subject" }] : [])],
    });
    return { offered: offered || Boolean(answered.proposalId) };
  },
});
