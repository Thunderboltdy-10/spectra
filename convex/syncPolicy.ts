import { isOneNoteFormat as isOneNoteNativeFormat, isSyncableNativeFormat } from "../shared/native-formats";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./functions";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthenticatedActor, getOptionalAuthenticatedActor } from "./identityShared";
import {
  addNewBridgeExclusionDefaults,
  isUnchosenWriteback,
  NEVER_WRITES_KEY,
  ownGlobCount,
  resolveEffectivePolicy,
  type EffectiveSyncPolicy,
  type ScopedSyncPolicy,
  type SyncPolicyScopeKind,
} from "../shared/sync-policy";

export { POLICY_PRESETS } from "../shared/sync-policy";
export type { EffectiveSyncPolicy } from "../shared/sync-policy";

const scopeKind = v.union(
  v.literal("account"),
  v.literal("mount"),
  v.literal("workspace"),
  v.literal("folder"),
  v.literal("item"),
);
const recordedActorKind = v.optional(
  v.union(v.literal("user"), v.literal("ai")),
);
const preset = v.union(
  v.literal("spectra"),
  v.literal("device"),
  v.literal("both"),
  v.literal("linked"),
);
const policyValues = {
  preset,
  contentDirection: v.union(
    v.literal("local-to-spectra"),
    v.literal("spectra-to-local"),
    v.literal("bidirectional"),
    v.literal("manual"),
  ),
  discovery: v.union(v.literal("auto"), v.literal("ask"), v.literal("explicit")),
  structure: v.union(
    v.literal("independent"),
    v.literal("mirror-to-disk"),
    v.literal("mirror-from-disk"),
    v.literal("mirror-both"),
    v.literal("ask"),
  ),
  cloudContent: v.union(
    v.literal("full"),
    v.literal("metadata-only"),
    v.literal("none"),
  ),
  localMirrorGrantId: v.optional(v.string()),
  includeGlobs: v.array(v.string()),
  excludeGlobs: v.array(v.string()),
  timing: v.union(
    v.literal("continuous"),
    v.literal("on-save-open"),
    v.literal("manual"),
  ),
  protectedOriginal: v.boolean(),
};
const policyPatch = {
  preset: v.optional(policyValues.preset),
  contentDirection: v.optional(policyValues.contentDirection),
  discovery: v.optional(policyValues.discovery),
  structure: v.optional(policyValues.structure),
  cloudContent: v.optional(policyValues.cloudContent),
  localMirrorGrantId: v.optional(v.union(v.string(), v.null())),
  includeGlobs: v.optional(v.array(v.string())),
  excludeGlobs: v.optional(v.array(v.string())),
  timing: v.optional(policyValues.timing),
  protectedOriginal: v.optional(v.boolean()),
};

function policySnapshot(policy: {
  preset: string;
  contentDirection: string;
  discovery: string;
  structure: string;
  cloudContent: string;
  localMirrorGrantId?: string;
  includeGlobs: string[];
  excludeGlobs: string[];
  timing: string;
  protectedOriginal: boolean;
} | null) {
  if (!policy) return undefined;
  return {
    preset: policy.preset,
    contentDirection: policy.contentDirection,
    discovery: policy.discovery,
    structure: policy.structure,
    cloudContent: policy.cloudContent,
    localMirrorGrantId: policy.localMirrorGrantId,
    includeGlobs: policy.includeGlobs,
    excludeGlobs: policy.excludeGlobs,
    timing: policy.timing,
    protectedOriginal: policy.protectedOriginal,
  };
}

export async function computeEffectivePolicy(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  scopes: Partial<Record<SyncPolicyScopeKind, string>>,
): Promise<EffectiveSyncPolicy> {
  const requested = { ...scopes, account: scopes.account ?? String(accountId) };
  const policies: ScopedSyncPolicy[] = [];
  const policyRows = await Promise.all(
    (Object.entries(requested) as Array<
      [SyncPolicyScopeKind, string | undefined]
    >)
      .filter((entry): entry is [SyncPolicyScopeKind, string] => Boolean(entry[1]))
      .map(([kind, scopeId]) =>
        ctx.db
          .query("syncPolicies")
          .withIndex("by_account_scope", (q) =>
            q.eq("accountId", accountId).eq("scopeKind", kind).eq("scopeId", scopeId),
          )
          .unique(),
      ),
  );
  for (const policy of policyRows) {
    if (!policy) continue;
    const {
      _id: _id,
      _creationTime: _creationTime,
      accountId: _accountId,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      hasNewExclusionDefaults,
      ...values
    } = policy;
    policies.push({ ...values, excludeGlobs: hasNewExclusionDefaults ? values.excludeGlobs : addNewBridgeExclusionDefaults(values.excludeGlobs) });
  }
  if (policies.some(isUnchosenWriteback)) {
    const never = await ctx.db
      .query("syncPolicyChanges")
      .withIndex("by_account_key", (q) =>
        q.eq("accountId", accountId).gte("idempotencyKey", NEVER_WRITES_KEY).lt("idempotencyKey", `${NEVER_WRITES_KEY}~`),
      )
      .first();
    if (!never)
      for (const policy of policies)
        if (isUnchosenWriteback(policy)) Object.assign(policy, { preset: "both", contentDirection: "bidirectional" });
  }
  return resolveEffectivePolicy(requested, policies);
}

/** Payload bytes may enter Spectra only when the effective policy for the
 * exact work permits full cloud content. Call this at both upload issuance and
 * commit time so a policy change cannot race an already-issued URL. */
export async function assertPayloadWriteAllowed(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  workId: Id<"spectraArtifacts">,
  mountId?: Id<"bridgeMounts">,
) {
  const policy = await computeEffectivePolicy(ctx, accountId, {
    account: String(accountId),
    mount: mountId ? String(mountId) : undefined,
    item: String(workId),
  });
  const nativeFormat = policy.cloudContent === "metadata-only" ? (await ctx.db.get(workId))?.nativeFormat : undefined;
  // "Read, don't change" used to stop an Office file or a OneNote page from being read too.
  if (policy.preset === "linked" && isSyncableNativeFormat(nativeFormat)) return policy;
  // A OneNote page is read only when someone opens it in Spectra (never by a
  // storage choice), and that read is how the page is shown.
  if (isOneNoteNativeFormat(nativeFormat)) return policy;
  if (policy.cloudContent !== "full")
    throw new Error(
      policy.cloudContent === "none"
        ? "CLOUD_CONTENT_DISABLED"
        : "CLOUD_CONTENT_METADATA_ONLY",
    );
  return policy;
}

/** The folder a work's file is in, so its own choice counts wherever the work is asked about. */
async function workMount(ctx: QueryCtx, accountId: Id<"accounts">, itemId: string) {
  const workId = ctx.db.normalizeId("spectraArtifacts", itemId);
  if (!workId) return undefined;
  const local = await ctx.db
    .query("workReplicas")
    .withIndex("by_work_kind_account", (q) => q.eq("workId", workId).eq("kind", "local").eq("accountId", accountId))
    .filter((q) => q.neq(q.field("state"), "unavailable"))
    .first();
  return local?.mountId ? String(local.mountId) : undefined;
}

export const effective = query({
  args: { mountId: v.optional(v.string()), workspaceId: v.optional(v.string()), folderId: v.optional(v.string()), itemId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return null;
    const mountId = args.mountId ?? (args.itemId ? await workMount(ctx, actor.accountId, args.itemId) : undefined);
    return computeEffectivePolicy(ctx, actor.accountId, { account: String(actor.accountId), mount: mountId, workspace: args.workspaceId, folder: args.folderId, item: args.itemId });
  },
});

const policyValuesObject = v.object(policyValues);
type PolicyValues = Infer<typeof policyValuesObject>;
type ScopeKind = Infer<typeof scopeKind>;

async function changeFor(ctx: MutationCtx, accountId: Id<"accounts">, idempotencyKey: string) {
  return await ctx.db
    .query("syncPolicyChanges")
    .withIndex("by_account_key", (q) => q.eq("accountId", accountId).eq("idempotencyKey", idempotencyKey))
    .unique();
}

async function policyAt(ctx: MutationCtx, accountId: Id<"accounts">, kind: ScopeKind, scopeId: string) {
  return await ctx.db
    .query("syncPolicies")
    .withIndex("by_account_scope", (q) => q.eq("accountId", accountId).eq("scopeKind", kind).eq("scopeId", scopeId))
    .unique();
}

/** The same thing under a new id (a folder on a computer set up again) keeps the rule it had. */
export async function copyOverride(ctx: MutationCtx, accountId: Id<"accounts">, kind: ScopeKind, from: string, to: string) {
  const own = await policyAt(ctx, accountId, kind, from);
  if (!own || (await policyAt(ctx, accountId, kind, to))) return;
  const { _id: _id, _creationTime: _creationTime, ...values } = own;
  const now = Date.now();
  await ctx.db.insert("syncPolicies", { ...values, scopeId: to, createdAt: now, updatedAt: now });
}

/** Set a scope's own policy, recording the change once per idempotency key. */
export async function writeOverride(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  args: { scopeKind: ScopeKind; scopeId: string; values: PolicyValues; idempotencyKey: string; actorKind?: "user" | "ai" },
) {
  const scopeId = args.scopeId.trim();
  if (!scopeId || scopeId.length > 200) throw new Error("SYNC_POLICY_SCOPE_INVALID");
  if (args.scopeKind === "account" && scopeId !== String(accountId))
    throw new Error("SYNC_POLICY_ACCOUNT_SCOPE_INVALID");
  const idempotencyKey = args.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 200)
    throw new Error("SYNC_POLICY_IDEMPOTENCY_KEY_INVALID");
  const existingChange = await changeFor(ctx, accountId, idempotencyKey);
  if (existingChange) return { changed: false, changeId: existingChange._id };
  const existing = await policyAt(ctx, accountId, args.scopeKind, scopeId);
  const now = Date.now();
  const next = {
    ...args.values,
    hasNewExclusionDefaults: true,
    includeGlobs: [...new Set(args.values.includeGlobs.map((glob) => glob.trim()).filter(Boolean))],
    excludeGlobs: [...new Set(args.values.excludeGlobs.map((glob) => glob.trim()).filter(Boolean))],
  };
  if (next.includeGlobs.length > 100 || ownGlobCount(next.excludeGlobs) > 100)
    throw new Error("SYNC_POLICY_FILTER_LIMIT");
  const policyId = existing
    ? (await ctx.db.patch(existing._id, { ...next, updatedAt: now }), existing._id)
    : await ctx.db.insert("syncPolicies", {
        accountId,
        scopeKind: args.scopeKind,
        scopeId,
        ...next,
        createdAt: now,
        updatedAt: now,
      });
  const changeId = await ctx.db.insert("syncPolicyChanges", {
    accountId,
    scopeKind: args.scopeKind,
    scopeId,
    action: "override",
    before: policySnapshot(existing),
    after: policySnapshot(next),
    actorKind: args.actorKind === "ai" ? "ai" : "user",
    idempotencyKey,
    createdAt: now,
  });
  return { changed: true, policyId, changeId };
}

/** Drop a scope's own policy so it follows the one above it again. */
async function removeOverride(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  args: { scopeKind: ScopeKind; scopeId: string; idempotencyKey: string; actorKind?: "user" | "ai" },
) {
  if (args.scopeKind === "account") throw new Error("SYNC_POLICY_ACCOUNT_CANNOT_REVERT");
  const scopeId = args.scopeId.trim();
  const idempotencyKey = args.idempotencyKey.trim();
  if (!scopeId || !idempotencyKey) throw new Error("SYNC_POLICY_REVERT_INVALID");
  const existingChange = await changeFor(ctx, accountId, idempotencyKey);
  if (existingChange) return { changed: false, changeId: existingChange._id };
  const existing = await policyAt(ctx, accountId, args.scopeKind, scopeId);
  const now = Date.now();
  if (existing) await ctx.db.delete(existing._id);
  const changeId = await ctx.db.insert("syncPolicyChanges", {
    accountId,
    scopeKind: args.scopeKind,
    scopeId,
    action: "revert",
    before: policySnapshot(existing),
    actorKind: args.actorKind === "ai" ? "ai" : "user",
    idempotencyKey,
    createdAt: now,
  });
  return { changed: Boolean(existing), changeId };
}

export const override = mutation({
  args: {
    scopeKind,
    scopeId: v.string(),
    values: policyValuesObject,
    idempotencyKey: v.string(),
    actorKind: recordedActorKind,
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    return await writeOverride(ctx, actor.accountId, args);
  },
});

/**
 * Whether files added later to one synced folder come into Spectra by
 * themselves: "on", "off", or "follow" the account's choice again. Everything
 * else about the folder's policy stays as it is.
 */
export const setFolderNewFiles = mutation({
  args: {
    mountId: v.id("bridgeMounts"),
    newFiles: v.union(v.literal("on"), v.literal("off"), v.literal("follow")),
    idempotencyKey: v.string(),
    actorKind: recordedActorKind,
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const mount = await ctx.db.get(args.mountId);
    if (!mount || mount.accountId !== actor.accountId || mount.state === "revoked") throw new Error("MOUNT_NOT_FOUND");
    const scopeId = String(mount._id);
    if (args.newFiles === "follow")
      return await removeOverride(ctx, actor.accountId, { scopeKind: "mount", scopeId, idempotencyKey: args.idempotencyKey, actorKind: args.actorKind });
    const policy = await computeEffectivePolicy(ctx, actor.accountId, { mount: scopeId });
    const on = args.newFiles === "on";
    return await writeOverride(ctx, actor.accountId, {
      scopeKind: "mount",
      scopeId,
      idempotencyKey: args.idempotencyKey,
      actorKind: args.actorKind,
      values: {
        preset: policy.preset,
        contentDirection: policy.contentDirection,
        cloudContent: policy.cloudContent,
        includeGlobs: policy.includeGlobs,
        excludeGlobs: policy.excludeGlobs,
        timing: policy.timing,
        protectedOriginal: policy.protectedOriginal,
        ...(policy.localMirrorGrantId ? { localMirrorGrantId: policy.localMirrorGrantId } : {}),
        discovery: on ? "auto" : "explicit",
        structure: on ? "mirror-both" : "independent",
      },
    });
  },
});

export const overrideAccount = mutation({
  args: {
    values: policyValuesObject,
    idempotencyKey: v.string(),
    actorKind: recordedActorKind,
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const scopeId = String(actor.accountId);
    const existingChange = await ctx.db.query("syncPolicyChanges").withIndex("by_account_key", (q) => q.eq("accountId", actor.accountId).eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existingChange) return { changed: false, changeId: existingChange._id };
    const existing = await ctx.db.query("syncPolicies").withIndex("by_account_scope", (q) => q.eq("accountId", actor.accountId).eq("scopeKind", "account").eq("scopeId", scopeId)).unique();
    const now = Date.now();
    const next = { ...args.values, hasNewExclusionDefaults: true, includeGlobs: [...new Set(args.values.includeGlobs.map((glob) => glob.trim()).filter(Boolean))], excludeGlobs: [...new Set(args.values.excludeGlobs.map((glob) => glob.trim()).filter(Boolean))] };
    const policyId = existing
      ? (await ctx.db.patch(existing._id, { ...next, updatedAt: now }), existing._id)
      : await ctx.db.insert("syncPolicies", { accountId: actor.accountId, scopeKind: "account", scopeId, ...next, createdAt: now, updatedAt: now });
    const changeId = await ctx.db.insert("syncPolicyChanges", { accountId: actor.accountId, scopeKind: "account", scopeId, action: "override", before: policySnapshot(existing), after: policySnapshot(next), actorKind: args.actorKind === "ai" ? "ai" : "user", idempotencyKey: args.idempotencyKey, createdAt: now });
    // What was edited while files were left alone reaches them now.
    if (next.contentDirection === "bidirectional" && existing?.contentDirection !== "bidirectional") {
      const devices = await ctx.db.query("bridgeDevices")
        .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
        .take(10);
      for (const device of devices) await ctx.scheduler.runAfter(0, internal.fileCatchUp.run, { deviceId: device._id });
    }
    return { changed: true, policyId, changeId };
  },
});

/** Apply a partial item policy without widening it to the account scope. The
 * current effective value is resolved per item so inherited folder/workspace
 * policy is preserved before the requested fields are overlaid. */
export const patchItems = mutation({
  args: {
    itemIds: v.array(v.string()),
    patch: v.object(policyPatch),
    idempotencyKey: v.string(),
    actorKind: recordedActorKind,
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const itemIds = [...new Set(args.itemIds.map((id) => id.trim()).filter(Boolean))];
    if (itemIds.length === 0 || itemIds.length > 100) throw new Error("SYNC_POLICY_TARGETS_INVALID");
    const rootKey = args.idempotencyKey.trim();
    if (!rootKey || rootKey.length > 160) throw new Error("SYNC_POLICY_IDEMPOTENCY_KEY_INVALID");
    const results = [];
    for (const itemId of itemIds) {
      const key = `${rootKey}:${itemId}`.slice(0, 200);
      const duplicate = await ctx.db.query("syncPolicyChanges").withIndex("by_account_key", (q) =>
        q.eq("accountId", actor.accountId).eq("idempotencyKey", key),
      ).unique();
      if (duplicate) {
        results.push({ itemId, changed: false, changeId: duplicate._id });
        continue;
      }
      const effective = await computeEffectivePolicy(ctx, actor.accountId, { item: itemId });
      const existing = await ctx.db.query("syncPolicies").withIndex("by_account_scope", (q) =>
        q.eq("accountId", actor.accountId).eq("scopeKind", "item").eq("scopeId", itemId),
      ).unique();
      const next = {
        ...effective,
        ...args.patch,
        hasNewExclusionDefaults: true,
        localMirrorGrantId: args.patch.localMirrorGrantId === null
          ? undefined
          : (args.patch.localMirrorGrantId ?? effective.localMirrorGrantId),
        includeGlobs: [...new Set((args.patch.includeGlobs ?? effective.includeGlobs).map((glob) => glob.trim()).filter(Boolean))],
        excludeGlobs: [...new Set((args.patch.excludeGlobs ?? effective.excludeGlobs).map((glob) => glob.trim()).filter(Boolean))],
      };
      if (next.includeGlobs.length > 100 || ownGlobCount(next.excludeGlobs) > 100)
        throw new Error("SYNC_POLICY_FILTER_LIMIT");
      const now = Date.now();
      const policyId = existing
        ? (await ctx.db.patch(existing._id, { ...next, updatedAt: now }), existing._id)
        : await ctx.db.insert("syncPolicies", { accountId: actor.accountId, scopeKind: "item", scopeId: itemId, ...next, createdAt: now, updatedAt: now });
      const changeId = await ctx.db.insert("syncPolicyChanges", {
        accountId: actor.accountId,
        scopeKind: "item",
        scopeId: itemId,
        action: "override",
        before: policySnapshot(existing),
        after: policySnapshot(next),
        actorKind: args.actorKind === "ai" ? "ai" : "user",
        idempotencyKey: key,
        createdAt: now,
      });
      results.push({ itemId, changed: true, policyId, changeId });
    }
    return { changed: results.filter((result) => result.changed).length, results };
  },
});

export const revert = mutation({
  args: {
    scopeKind,
    scopeId: v.string(),
    idempotencyKey: v.string(),
    actorKind: recordedActorKind,
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    return await removeOverride(ctx, actor.accountId, args);
  },
});

const TIMING_ADOPTION_PAGE = 100;
const TIMING_ADOPTION_KEY = "migration:adopt-effective-timing";

/**
 * Before "When to sync" was enforced, every link ran continuously whatever its
 * stored timing said. Enforcing it must not change anything silently
 * (docs/workspace/02), so each stored choice that differs from what ran is
 * first rewritten to "continuous", with the old value kept in
 * `syncPolicyChanges` (actor "migration") so it can be put back for 30 days.
 *
 * Run once per deployment, before the enforcing version takes traffic:
 *   npx convex run syncPolicy:adoptEffectiveTiming '{}'
 * It pages itself through the scheduler and returns counts before and after.
 */
export const adoptEffectiveTiming = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), scanned: v.optional(v.number()), changed: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("syncPolicies").paginate({ cursor: args.cursor ?? null, numItems: TIMING_ADOPTION_PAGE });
    const now = Date.now();
    let changed = args.changed ?? 0;
    for (const policy of page.page) {
      if (policy.timing === "continuous") continue;
      await ctx.db.patch(policy._id, { timing: "continuous", updatedAt: now });
      await ctx.db.insert("syncPolicyChanges", {
        accountId: policy.accountId,
        scopeKind: policy.scopeKind,
        scopeId: policy.scopeId,
        action: "override",
        before: { timing: policy.timing },
        after: { timing: "continuous" },
        actorKind: "migration",
        idempotencyKey: `${TIMING_ADOPTION_KEY}:${String(policy._id)}`,
        createdAt: now,
      });
      changed += 1;
    }
    const scanned = (args.scanned ?? 0) + page.page.length;
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.syncPolicy.adoptEffectiveTiming, { cursor: page.continueCursor, scanned, changed });
    else console.log(JSON.stringify({ migration: TIMING_ADOPTION_KEY, scanned, changed }));
    return { done: page.isDone, scanned, changed };
  },
});

/** Puts back the timings `adoptEffectiveTiming` rewrote, from its saved list. */
export const undoEffectiveTimingAdoption = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, args) => {
    const changes = await ctx.db
      .query("syncPolicyChanges")
      .withIndex("by_account_key", (q) =>
        q.eq("accountId", args.accountId).gte("idempotencyKey", TIMING_ADOPTION_KEY).lt("idempotencyKey", `${TIMING_ADOPTION_KEY}~`),
      )
      .take(500);
    let restored = 0;
    for (const change of changes) {
      const before = (change.before as { timing?: "continuous" | "on-save-open" | "manual" } | undefined)?.timing;
      if (!before) continue;
      const policy = await ctx.db
        .query("syncPolicies")
        .withIndex("by_account_scope", (q) => q.eq("accountId", change.accountId).eq("scopeKind", change.scopeKind).eq("scopeId", change.scopeId))
        .unique();
      if (policy?.timing !== "continuous") continue;
      await ctx.db.patch(policy._id, { timing: before, updatedAt: Date.now() });
      restored += 1;
    }
    return { restored };
  },
});
