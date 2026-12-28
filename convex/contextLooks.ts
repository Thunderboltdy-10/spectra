import { v } from "convex/values";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { getOptionalAuthenticatedActor } from "./identityShared";
import { listChildNodes, workspaceIsClass } from "./orgTreeShared";
import { schoolSetupForAccount } from "./schoolSyncShared";
import { requireSpectraActor } from "./spectraShared";
import { LOOKS_A_DAY, LOOK_APART_MS, LOOK_REASONS, type LookContext, type LookReason } from "../shared/context-look";

/*
 * When something new comes in (docs/product/PROPOSALS.md): what a look reads
 * from the account, and whether it is time for one. The look itself is one
 * small model call on the server (src/features/spectra/proposals/look-server.ts).
 */

const ARTIFACTS = 60;
/** Counting stops here: past it a workspace is simply a full one. */
const COUNTED = 40;
/** One look at a time: two tabs hear of the same news together. */
const RUNNING_MS = 60_000;

const vReason = v.union(...LOOK_REASONS.map((reason) => v.literal(reason)));

/** Whether to look now. A look nobody asked for waits its turn, and a day has only a few. */
export const claim = mutation({
  args: { reason: vReason, day: v.string() },
  handler: async (ctx, args): Promise<{ go: boolean; /** Worth asking again after this long. */ waitMs?: number }> => {
    const actor = await requireSpectraActor(ctx);
    const reason: LookReason = args.reason;
    const row = await ctx.db.query("contextLooks").withIndex("by_owner", (q) => q.eq("ownerAccountId", actor.accountId)).unique();
    const now = Date.now();
    const since = row ? now - row.at : Infinity;
    const count = row?.day === args.day ? row.count : 0;
    const apart = reason === "setup" ? RUNNING_MS : LOOK_APART_MS;
    if (since < apart) return { go: false, waitMs: apart - since };
    if (reason !== "setup" && count >= LOOKS_A_DAY) return { go: false };
    if (row) await ctx.db.patch(row._id, { at: now });
    else await ctx.db.insert("contextLooks", { ownerAccountId: actor.accountId, at: now, day: args.day.slice(0, 10), count: 0 });
    return { go: true };
  },
});

/** What a look is about to read, as a mark. The same as last time, there is nothing to look for and it doesn't count. */
export const begin = mutation({
  args: { reason: vReason, day: v.string(), mark: v.string() },
  handler: async (ctx, args): Promise<{ fresh: boolean }> => {
    const actor = await requireSpectraActor(ctx);
    const row = await ctx.db.query("contextLooks").withIndex("by_owner", (q) => q.eq("ownerAccountId", actor.accountId)).unique();
    if (!row || row.mark === args.mark) return { fresh: false };
    const day = args.day.slice(0, 10);
    const count = row.day === day ? row.count : 0;
    await ctx.db.patch(row._id, { mark: args.mark.slice(0, 64), day, count: args.reason === "setup" ? count : count + 1 });
    return { fresh: true };
  },
});

/** What is there already, so a look finds only what is missing. */
export const prepare = query({
  args: {},
  handler: async (ctx): Promise<Pick<LookContext, "workspaces" | "works" | "declined" | "artifacts">> => {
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
      ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(60),
      ctx.db.query("proposals").withIndex("by_owner_created", (q) => q.eq("ownerAccountId", actor.accountId)).order("desc").take(40),
      ctx.db.query("spectraArtifactSummaries").withIndex("by_account_status_updated", (q) => q.eq("ownerAccountId", actor.accountId).eq("status", "active")).order("desc").take(ARTIFACTS * 2),
    ]);
    // A card put away keeps only what it was called (proposals.ts, `keepSetUp`).
    const titlesOf = (status: "offered" | "declined") =>
      offered.filter((row) => row.status === status).flatMap((row) => [
        ...row.steps.flatMap((step) => (step.kind === "work" ? [step.title] : [])),
        ...(row.source === "setup" && !row.steps.length ? row.evidence.flatMap((each) => (each.startsWith("called:") ? [each.slice(7)] : [])) : []),
      ]);
    return {
      workspaces,
      // Taken away counts as turned down: it doesn't come back as a new idea.
      works: [...units.filter((unit) => !unit.removedAt).map((unit) => unit.title), ...titlesOf("offered")],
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
