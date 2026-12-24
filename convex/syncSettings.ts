import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./functions";
import { getAuthenticatedActor, getOptionalAuthenticatedActor } from "./identityShared";
import { computeEffectivePolicy, writeOverride } from "./syncPolicy";
import { recordAnswer, recordedAnswer } from "./syncDecisions";
import { applySettings, settingsFromPolicy, type DeleteAnswer, type SyncSettings } from "../shared/sync-protocol";
import { BRIDGE_EXCLUSION_CHOICES, skippedKinds, withFolderSync, withKindsIn, type SyncPolicyValues } from "../shared/sync-policy";

/*
 * Sync settings (docs/workspace/02-sync.md, "Sync settings"): the same five
 * questions for every synced folder, each with its current answer, read and
 * changed by the folder's Library node so no page knows which table holds it.
 * Where a source can't change one, the answer it has is shown with why
 * (`fixed`), never a different set of controls.
 *
 * And the first-time questions asked in place (02, "First-time questions"):
 * a delete or move inside a computer's synced folder with no recorded answer
 * waits as an approval; the Library asks once, and the answer settles every
 * waiting one of that folder and is remembered.
 */

type Reader = Pick<QueryCtx, "db">;
type SettingKey = keyof SyncSettings;

/** Read at most this many waiting questions per person, and settle this many per answer. */
export const SETTINGS_READ = { mounts: 100, waiting: 200 } as const;

/** How long a waiting approval still counts as "just happened": older ones live on the Devices page. */
const QUESTION_FRESH_MS = 24 * 60 * 60_000;

async function computerMountAt(ctx: Reader, accountId: Id<"accounts">, nodeId: Id<"orgNodes">) {
  const mounts = await ctx.db.query("bridgeMounts").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).take(SETTINGS_READ.mounts);
  return mounts.find((mount) => mount.rootOrgNodeId === nodeId && !mount.selectedFile) ?? null;
}

async function cloudMountAt(ctx: Reader, accountId: Id<"accounts">, nodeId: Id<"orgNodes">) {
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", nodeId)).take(10);
  return mounts.find((mount) => mount.accountId === accountId && mount.state !== "stopped") ?? null;
}

function policyValues(policy: SyncPolicyValues): SyncPolicyValues {
  return {
    preset: policy.preset,
    contentDirection: policy.contentDirection,
    discovery: policy.discovery,
    structure: policy.structure,
    cloudContent: policy.cloudContent,
    includeGlobs: policy.includeGlobs,
    excludeGlobs: policy.excludeGlobs,
    timing: policy.timing,
    protectedOriginal: policy.protectedOriginal,
    ...(policy.localMirrorGrantId ? { localMirrorGrantId: policy.localMirrorGrantId } : {}),
  };
}

async function computerSettings(ctx: Reader, accountId: Id<"accounts">, mount: Doc<"bridgeMounts">) {
  const scope = String(mount._id);
  const [stored, onDelete] = await Promise.all([
    computeEffectivePolicy(ctx as QueryCtx, accountId, { mount: scope }),
    recordedAnswer(ctx, accountId, [{ kind: "mount", id: scope }], "delete") as Promise<DeleteAnswer | null>,
  ]);
  const policy = withFolderSync(stored, mount);
  return { policy, settings: settingsFromPolicy(policy, onDelete), skipped: skippedKinds(policy.excludeGlobs) };
}

/** A synced folder's Sync settings, by its Library folder. Null when the folder doesn't sync. */
export const forNode = query({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, { nodeId }) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return null;
    const node = await ctx.db.get(nodeId);
    if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined) return null;
    const computer = await computerMountAt(ctx, actor.accountId, nodeId);
    if (computer) {
      const device = await ctx.db.get(computer.deviceId);
      const { settings, skipped } = await computerSettings(ctx, actor.accountId, computer);
      return {
        kind: "computer" as const,
        mountId: String(computer._id),
        grantId: computer.grantId,
        deviceId: String(computer.deviceId),
        connectionId: null,
        rootExternalId: null,
        name: node.name,
        where: device?.name ?? "your computer",
        files: computer.fileCount,
        settings,
        fixed: {} as Partial<Record<SettingKey, string>>,
        /** Made before folders and deletes synced: it keeps the old behaviour until the person turns it on. */
        legacy: !computer.syncDeletes,
        /** The kinds of file this folder leaves on the computer. */
        skippedKinds: skipped,
      };
    }
    const cloud = await cloudMountAt(ctx, actor.accountId, nodeId);
    if (!cloud) return null;
    const connection = await ctx.db.get(cloud.connectionId);
    const notion = cloud.provider === "notion";
    const settings: SyncSettings = {
      when: "automatically",
      newFiles: cloud.followsNew ? "add" : "show-under-new",
      onDelete: "spectra-only",
      kept: "computer-and-spectra",
      moves: "only-in-spectra",
    };
    const fixed: Partial<Record<SettingKey, string>> = {
      when: `${notion ? "Notion" : "Drive"} changes come in as they happen.`,
      onDelete: `Deleting here leaves the ${notion ? "page in Notion" : "file in Drive"}.`,
      moves: `Reorganise freely: ${notion ? "pages stay where they are in Notion" : "files stay where they are in Drive"}, and keep syncing.`,
      ...(notion ? {} : { newFiles: "Drive only shares the files you picked, so new ones don't come in by themselves." }),
    };
    return {
      kind: cloud.provider,
      mountId: String(cloud._id),
      grantId: null,
      deviceId: null,
      connectionId: String(cloud.connectionId),
      rootExternalId: cloud.rootExternalId,
      name: node.name,
      where: connection?.label ?? (notion ? "Notion" : "Drive"),
      files: cloud.fileCount,
      settings,
      fixed,
      legacy: false,
      skippedKinds: [] as typeof BRIDGE_EXCLUSION_CHOICES[number]["id"][],
    };
  },
});

const settingValue = v.union(
  v.object({ key: v.literal("when"), value: v.union(v.literal("automatically"), v.literal("only-sync-now")) }),
  v.object({ key: v.literal("newFiles"), value: v.union(v.literal("add"), v.literal("show-under-new")) }),
  v.object({ key: v.literal("onDelete"), value: v.union(v.literal("both"), v.literal("spectra-only"), v.literal("ask")) }),
  v.object({ key: v.literal("kept"), value: v.union(v.literal("computer-and-spectra"), v.literal("computer-only")) }),
  v.object({ key: v.literal("moves"), value: v.union(v.literal("at-source-too"), v.literal("only-in-spectra")) }),
);

/** Change one answer. Everything else about the folder stays as stored. */
export const change = mutation({
  args: { nodeId: v.id("orgNodes"), setting: settingValue, idempotencyKey: v.string() },
  handler: async (ctx, { nodeId, setting, idempotencyKey }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const node = await ctx.db.get(nodeId);
    if (!node || node.accountId !== actor.accountId) throw new Error("NODE_NOT_FOUND");
    const computer = await computerMountAt(ctx, actor.accountId, nodeId);
    if (computer) {
      if (setting.key === "onDelete") {
        await recordAnswer(ctx, actor.accountId, { kind: "mount", id: String(computer._id) }, "delete", setting.value);
        return { changed: true };
      }
      await writeSetting(ctx, actor.accountId, computer, { [setting.key]: setting.value }, idempotencyKey);
      return { changed: true };
    }
    const cloud = await cloudMountAt(ctx, actor.accountId, nodeId);
    if (!cloud) throw new Error("SYNCED_FOLDER_NOT_FOUND");
    if (setting.key === "newFiles" && cloud.provider === "notion") {
      await ctx.db.patch(cloud._id, { followsNew: setting.value === "add", updatedAt: Date.now() });
      return { changed: true };
    }
    throw new Error("SYNC_SETTING_FIXED");
  },
});

async function writeSetting(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  mount: Doc<"bridgeMounts">,
  change: Partial<Omit<SyncSettings, "onDelete">>,
  idempotencyKey: string,
) {
  const policy = withFolderSync(await computeEffectivePolicy(ctx, accountId, { mount: String(mount._id) }), mount);
  await writeOverride(ctx, accountId, {
    scopeKind: "mount",
    scopeId: String(mount._id),
    idempotencyKey,
    values: policyValues(applySettings(policy, change)),
  });
}

const kindValue = v.union(...BRIDGE_EXCLUSION_CHOICES.map(({ id }) => v.literal(id)));

/**
 * "Add PDFs and images too", or a skipped kind's "Add them anyway": those
 * kinds come into this folder from now on. Everything else stays as stored.
 */
export const bringKindsIn = mutation({
  args: { nodeId: v.id("orgNodes"), kinds: v.array(kindValue), idempotencyKey: v.string() },
  handler: async (ctx, { nodeId, kinds, idempotencyKey }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    if (kinds.length === 0 || kinds.length > BRIDGE_EXCLUSION_CHOICES.length) throw new Error("SYNC_KINDS_INVALID");
    const computer = await computerMountAt(ctx, actor.accountId, nodeId);
    if (!computer) throw new Error("SYNCED_FOLDER_NOT_FOUND");
    const policy = withFolderSync(await computeEffectivePolicy(ctx, actor.accountId, { mount: String(computer._id) }), computer);
    const excludeGlobs = withKindsIn(policy.excludeGlobs, kinds);
    if (excludeGlobs.length === policy.excludeGlobs.length) return { changed: false };
    await writeOverride(ctx, actor.accountId, {
      scopeKind: "mount",
      scopeId: String(computer._id),
      idempotencyKey,
      values: policyValues({ ...policy, excludeGlobs }),
    });
    return { changed: true };
  },
});

/**
 * "Sync folders and deletes too": a folder made before this keeps today's
 * behaviour until its owner turns this on (10-sequence.md, Phase 3 rollout).
 */
export const turnOnNewSync = mutation({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, { nodeId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const computer = await computerMountAt(ctx, actor.accountId, nodeId);
    if (!computer) throw new Error("SYNCED_FOLDER_NOT_FOUND");
    await ctx.db.patch(computer._id, { syncDeletes: true, updatedAt: Date.now() });
    // A rule of its own (kinds of file, when to sync) kept the old answer for moves: folders follow from now on.
    const policy = await computeEffectivePolicy(ctx, actor.accountId, { mount: String(computer._id) });
    if (policy.source.kind === "mount" && policy.structure === "independent")
      await writeSetting(ctx, actor.accountId, computer, { moves: "at-source-too" }, `folders:${computer._id}:${Date.now()}`);
    return { on: true };
  },
});

/* ------------------------------------------------------------ first-time questions */

type Question = {
  mountId: string;
  nodeId: string | null;
  operation: "delete" | "move";
  folder: string;
  where: string;
  count: number;
  /** The first one's name, for "Delete “Essay” on Ana's laptop too?". */
  first: string;
  at: number;
};

const nameOf = (path: string) => path.split("/").pop() || path;

/** What's waiting for a first-time answer, one question per folder and kind, newest first. */
export const questions = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return [];
    const waiting = await ctx.db.query("bridgeFsRequests")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "approval-required"))
      .take(SETTINGS_READ.waiting);
    // Folders deleted or moved in the Library wait the same way (bridgeFolders.ts).
    const folderOps = await ctx.db.query("bridgeFolderOps")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "approval-required"))
      .take(SETTINGS_READ.waiting);
    const since = Date.now() - QUESTION_FRESH_MS;
    const groups = new Map<string, Question>();
    const mounts = new Map<string, { label: string; where: string; nodeId: string | null } | null>();
    const asked = [
      ...waiting.filter((request) => request.direction === "spectra-to-disk").map((request) => ({
        mountId: request.mountId, createdAt: request.createdAt, sourceRelativePath: request.sourceRelativePath, operation: request.kind === "delete" ? "delete" as const : "move" as const,
      })),
      ...folderOps.map((op) => ({ mountId: op.mountId, createdAt: op.createdAt, sourceRelativePath: op.path, operation: op.kind === "trash" ? "delete" as const : "move" as const })),
    ];
    for (const request of asked) {
      if (request.createdAt < since || !request.mountId) continue;
      const operation = request.operation;
      const mountKey = String(request.mountId);
      if (!mounts.has(mountKey)) {
        const mount = await ctx.db.get(request.mountId);
        const device = mount ? await ctx.db.get(mount.deviceId) : null;
        mounts.set(mountKey, mount && mount.state === "active" ? { label: mount.rootLabel, where: device?.name ?? "your computer", nodeId: mount.rootOrgNodeId ? String(mount.rootOrgNodeId) : null } : null);
      }
      const mount = mounts.get(mountKey);
      if (!mount) continue;
      const key = `${mountKey}:${operation}`;
      const group = groups.get(key);
      if (group) {
        group.count += 1;
        if (request.createdAt > group.at) group.at = request.createdAt;
      } else {
        groups.set(key, { mountId: mountKey, nodeId: mount.nodeId, operation, folder: mount.label, where: mount.where, count: 1, first: nameOf(request.sourceRelativePath), at: request.createdAt });
      }
    }
    return [...groups.values()].sort((a, b) => b.at - a.at);
  },
});

/**
 * The person answered: every waiting one of that folder and kind goes the way
 * they chose, and the answer is kept for the folder (its Sync settings show it).
 */
export const answerQuestion = mutation({
  args: {
    mountId: v.id("bridgeMounts"),
    question: v.union(
      v.object({ operation: v.literal("delete"), answer: v.union(v.literal("both"), v.literal("spectra-only")) }),
      v.object({ operation: v.literal("move"), answer: v.union(v.literal("at-source-too"), v.literal("only-in-spectra")) }),
    ),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, { mountId, question, idempotencyKey }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const mount = await ctx.db.get(mountId);
    if (!mount || mount.accountId !== actor.accountId || mount.state !== "active") throw new Error("MOUNT_NOT_FOUND");
    const propagate = question.answer === "both" || question.answer === "at-source-too";
    if (question.operation === "delete") await recordAnswer(ctx, actor.accountId, { kind: "mount", id: String(mount._id) }, "delete", question.answer);
    else await writeSetting(ctx, actor.accountId, mount, { moves: question.answer }, idempotencyKey);
    const waiting = await ctx.db.query("bridgeFsRequests")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "approval-required"))
      .take(SETTINGS_READ.waiting);
    const now = Date.now();
    let settled = 0;
    for (const request of waiting) {
      if (request.mountId !== mount._id || request.direction !== "spectra-to-disk") continue;
      if ((request.kind === "delete") !== (question.operation === "delete")) continue;
      await ctx.db.patch(request._id, {
        state: propagate ? "pending" : "ignored",
        explanation: question.operation === "delete"
          ? propagate ? "Going to the Recycle Bin on the computer too, as you chose for this folder." : "Removed from Spectra only. The file stays on the computer."
          : propagate ? "Moving on the computer too, as you chose for this folder." : "Moved in Spectra only. It stays synced.",
        updatedAt: now,
      });
      settled += 1;
    }
    const folderOps = await ctx.db.query("bridgeFolderOps")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "approval-required"))
      .take(SETTINGS_READ.waiting);
    for (const op of folderOps) {
      if (op.mountId !== mount._id || (op.kind === "trash") !== (question.operation === "delete")) continue;
      await ctx.db.patch(op._id, { state: propagate ? "pending" : "dropped", retryAt: now, updatedAt: now });
      settled += 1;
    }
    return { settled };
  },
});
