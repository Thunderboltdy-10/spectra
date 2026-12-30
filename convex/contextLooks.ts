import { v } from "convex/values";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { getOptionalAuthenticatedActor } from "./identityShared";
import { listChildNodes, workspaceIsClass } from "./orgTreeShared";
import { schoolSetupForAccount } from "./schoolSetupShared";
import { requireSpectraActor } from "./spectraShared";
import { LOOK_REASONS, type LookContext } from "../shared/context-look";

/*
 * When something new comes in (docs/product/PROPOSALS.md): what a look reads
 * from the account, and what the last one read. The look itself is one
 * small model call on the server (src/features/spectra/proposals/look-server.ts).
 */

const ARTIFACTS = 60;
/** Counting stops here: past it a workspace is simply a full one. */
const COUNTED = 40;
/** One look at a time: two tabs hear of the same news together. */
const RUNNING_MS = 60_000;

const rowOf = (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) => ctx.db.query("contextLooks").withIndex("by_owner", (q) => q.eq("ownerAccountId", accountId)).unique();

const vReason = v.union(...LOOK_REASONS.map((reason) => v.literal(reason)));

/** Whether Setup may look now. Two tabs at its end look once; every other look has the queue's one run at a time (backgroundWork.ts). */
export const claim = mutation({
  args: { reason: vReason, day: v.string() },
  handler: async (ctx, args): Promise<{ go: boolean; /** Worth asking again after this long. */ waitMs?: number }> => {
    const actor = await requireSpectraActor(ctx);
    const row = await rowOf(ctx, actor.accountId);
    const now = Date.now();
    const since = row ? now - row.at : Infinity;
    if (since < RUNNING_MS) return { go: false, waitMs: RUNNING_MS - since };
    if (row) await ctx.db.patch(row._id, { at: now });
    else await ctx.db.insert("contextLooks", { ownerAccountId: actor.accountId, at: now, day: args.day.slice(0, 10), count: 0 });
    return { go: true };
  },
});

/** Whether what a look is about to read, as a mark, is any different from what the last one read to its end. */
export const fresh = query({
  args: { mark: v.string() },
  handler: async (ctx, { mark }): Promise<boolean> => {
    const actor = await requireSpectraActor(ctx);
    return (await rowOf(ctx, actor.accountId))?.mark !== mark.slice(0, 64);
  },
});

/** A look came to its end. Only then does what it read count as looked through: one that failed is done again. */
export const looked = mutation({
  args: { mark: v.string(), day: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const actor = await requireSpectraActor(ctx);
    const row = await rowOf(ctx, actor.accountId);
    const day = args.day.slice(0, 10);
    const kept = { mark: args.mark.slice(0, 64), at: Date.now(), day, count: (row?.day === day ? row.count : 0) + 1 };
    if (row) await ctx.db.patch(row._id, kept);
    else await ctx.db.insert("contextLooks", { ownerAccountId: actor.accountId, ...kept });
    return null;
  },
});

/** What is there already, so a look finds only what is missing. */
export const prepare = query({
  args: {},
  handler: async (ctx): Promise<Pick<LookContext, "workspaces" | "works" | "declined" | "waiting" | "gone" | "artifacts">> => {
    const actor = await requireSpectraActor(ctx);
    const nodes = await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", actor.accountId).eq("kind", "workspace")).take(60);
    const places = new Map<string, string>();
    const workspaces: LookContext["workspaces"] = [];
    for (const node of nodes) {
      const id = node.deletedAt === undefined && node.sourceId ? ctx.db.normalizeId("spectraWorkspaces", node.sourceId) : null;
      const workspace = id ? await ctx.db.get(id) : null;
      if (workspace?.status !== "active") continue;
      const inside = await listChildNodes(ctx, actor.accountId, node._id, { limit: COUNTED });
      for (const child of inside) if (child.sourceId) places.set(child.sourceId, node.name);
      workspaces.push({ name: node.name, holds: inside.length, isClass: workspaceIsClass(workspace) });
    }
    const [units, offered, rows] = await Promise.all([
      ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(60).then((rows) => rows.filter((unit) => !unit.code)),
      ctx.db.query("proposals").withIndex("by_owner_created", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(40),
      ctx.db.query("spectraArtifactSummaries").withIndex("by_account_status_updated", (q) => q.eq("ownerAccountId", actor.accountId).eq("status", "active")).order("desc").take(ARTIFACTS * 2),
    ]);
    // A card put away keeps only what it was called (proposals.ts, `keepSetUp`).
    const titlesOf = (status: "offered" | "declined") =>
      offered.filter((row) => row.status === status).flatMap((row) => [
        ...row.steps.flatMap((step) => (step.kind === "work" ? [step.title] : [])),
        ...(row.source === "setup" && !row.steps.length ? row.evidence.flatMap((each) => (each.startsWith("called:") ? [each.slice(7)] : [])) : []),
      ]);
    const queued = await ctx.db.query("backgroundWork").withIndex("by_account_kind", (q) => q.eq("accountId", actor.accountId).eq("kind", "look")).unique();
    return {
      workspaces,
      ...(queued?.gone?.length ? { gone: queued.gone } : {}),
      // Taken away counts as turned down: it doesn't come back as a new idea.
      works: [...units.filter((unit) => !unit.removedAt).map((unit) => unit.title), ...titlesOf("offered")],
      waiting: offered
        .filter((row) => row.status === "offered" && row.source === "look")
        .flatMap((row) => row.steps.flatMap((step) => (step.kind === "work" ? [{ id: String(row._id), title: step.title, ...(step.dueDay ? { due: step.dueDay } : {}) }] : []))),
      declined: [...titlesOf("declined"), ...units.filter((unit) => unit.removedAt).map((unit) => unit.title)],
      artifacts: rows
        .filter((row) => row.schoolId === actor.schoolId && row.blueprintKey !== "planner_task" && row.blueprintKey !== "timetable")
        .slice(0, ARTIFACTS)
        .map((row) => ({
          id: String(row.artifactId),
          title: String(row.projection?.title ?? "Untitled"),
          type: row.blueprintKey,
          ...(places.has(String(row.artifactId)) ? { place: places.get(String(row.artifactId))! } : {}),
          changed: new Date(row.updatedAt).toISOString().slice(0, 10),
        })),
    };
  },
});

/** What Setup waits for before it goes to Home (docs/workspace/08-first-run.md): the school's first sync, and folders being gone through. */
export const arriving = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return null;
    const [{ phase }, mounts] = await Promise.all([
      schoolSetupForAccount(ctx, actor.accountId),
      ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(20),
    ]);
    return {
      school: phase === "ready" ? ("here" as const) : phase === "loading_classes" || phase === "syncing" ? ("coming" as const) : ("none" as const),
      folders: mounts.some((mount) => mount.state === "active" && mount.walk && !mount.walk.rescan && !mount.walkError),
    };
  },
});
