import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { resolveActorContext } from "./identityShared";
import { writeAuditEvent } from "./auditShared";
import { platformStopped } from "./platformControls";

/**
 * Whether Spectra holds a computer's syncing, and why:
 * - "stopped": the platform's background stop is on. Nothing is claimed or
 *   sent; changes wait on the computer and go when it resumes.
 * - "update": this Spectra for desktop is older than the minimum, or a version
 *   the Spectra team blocked. It keeps its window and tray and stops syncing
 *   until it updates, so a bad release is stopped everywhere in a minute.
 */
export type BridgeHold = "stopped" | "update";

export const BRIDGE_UPDATE_REQUIRED =
  "BRIDGE_UPDATE_REQUIRED: Update Spectra for desktop to keep syncing.";

const POLICY_KEY = "bridge";

async function releasePolicy(ctx: QueryCtx | MutationCtx) {
  return ctx.db
    .query("bridgeReleasePolicy")
    .withIndex("by_key", (q) => q.eq("key", POLICY_KEY))
    .unique();
}

/** Numeric parts of "0.2.3" or "0.2.3-dev"; anything after the numbers is ignored. */
function versionParts(version: string) {
  return (version.match(/^\d+(?:\.\d+)*/)?.[0] ?? "0").split(".").map(Number);
}

export function versionBelow(version: string, minimum: string) {
  const left = versionParts(version);
  const right = versionParts(minimum);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

export function holdForVersion(
  appVersion: string,
  policy: { minimumVersion?: string; blockedVersions: string[] } | null,
): BridgeHold | null {
  if (!policy) return null;
  if (policy.blockedVersions.includes(appVersion.trim())) return "update";
  if (policy.minimumVersion && versionBelow(appVersion, policy.minimumVersion)) return "update";
  return null;
}

export async function bridgeHold(
  ctx: QueryCtx | MutationCtx,
  device: Pick<Doc<"bridgeDevices">, "appVersion">,
): Promise<BridgeHold | null> {
  const [stopped, policy] = await Promise.all([
    platformStopped(ctx, "background"),
    releasePolicy(ctx),
  ]);
  // An old or bad version is told to update even while everything is stopped.
  return holdForVersion(device.appVersion, policy) ?? (stopped ? "stopped" : null);
}

/** Sending what changed on the computer is refused only to a version told to update. */
export async function assertBridgeMaySend(
  ctx: QueryCtx | MutationCtx,
  device: Pick<Doc<"bridgeDevices">, "appVersion">,
) {
  if (holdForVersion(device.appVersion, await releasePolicy(ctx)) === "update")
    throw new Error(BRIDGE_UPDATE_REQUIRED);
}

/**
 * "Last seen" moves at most this often from sync calls. Each write to the
 * device row re-runs that computer's work signal and every Devices page that
 * lists it; the health report every 15 minutes keeps it honest on its own.
 */
export const DEVICE_SEEN_EVERY_MS = 5 * 60_000;

export async function touchDevice(
  ctx: MutationCtx,
  device: Pick<Doc<"bridgeDevices">, "_id" | "lastSeenAt">,
  now = Date.now(),
) {
  if (now - (device.lastSeenAt ?? 0) < DEVICE_SEEN_EVERY_MS) return;
  await ctx.db.patch(device._id, { lastSeenAt: now });
}

const VERSION = /^\d+(\.\d+){1,3}([-+][0-9A-Za-z.-]{1,30})?$/;

/** The release policy, for the operator console. */
export const releasePolicyView = query({
  args: {},
  handler: async (ctx) => {
    const actor = await resolveActorContext(ctx).catch(() => null);
    if (!actor?.platformOperator) return null;
    const policy = await releasePolicy(ctx);
    return {
      minimumVersion: policy?.minimumVersion ?? null,
      blockedVersions: policy?.blockedVersions ?? [],
      updatedAt: policy?.updatedAt ?? null,
    };
  },
});

export const setReleasePolicy = mutation({
  args: { minimumVersion: v.optional(v.string()), blockedVersions: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await resolveActorContext(ctx);
    if (!actor.platformOperator)
      throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
    const minimumVersion = args.minimumVersion?.trim() || undefined;
    const blockedVersions = [...new Set(args.blockedVersions.map((version) => version.trim()).filter(Boolean))].slice(0, 50);
    for (const version of [...(minimumVersion ? [minimumVersion] : []), ...blockedVersions])
      if (!VERSION.test(version)) throw new Error(`VERSION_INVALID: "${version}" is not a version like 0.2.3.`);
    const now = Date.now();
    const next = { minimumVersion, blockedVersions, updatedByAccountId: actor.accountId, updatedAt: now };
    const existing = await releasePolicy(ctx);
    if (existing) await ctx.db.patch(existing._id, next);
    else await ctx.db.insert("bridgeReleasePolicy", { key: POLICY_KEY, ...next });
    await writeAuditEvent(ctx, {
      actorAccountId: actor.accountId,
      action: "platform.bridge_release_policy.updated",
      targetType: "platform",
      targetId: POLICY_KEY,
      metadata: { minimumVersion: minimumVersion ?? "none", blockedVersions: blockedVersions.join(", ") || "none" },
      retentionClass: "security",
    });
    return null;
  },
});
