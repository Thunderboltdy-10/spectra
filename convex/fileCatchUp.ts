import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./functions";
import { computeEffectivePolicy } from "./syncPolicy";
import { enqueueNativeOutbox, retryParked } from "./nativeOutbox";
import { retryFirstWrite } from "./firstWrite";
import { policyAllowsTrigger, type SyncTrigger } from "../shared/sync-policy";

const FILES_AT_ONCE = 20;
export const CATCH_UP_EVERY_MS = 24 * 60 * 60_000;

/**
 * Files on a computer that are older than Spectra's copy, or whose last save
 * failed, are sent again: saving to files was off when they were edited, or a
 * save never landed. So is whatever the outbox parked for this computer. Indexed and bounded, so asking often costs little.
 */
/** `trigger` is "manual" for Sync now; the daily pass is "watch" and skips files set to sync only when asked. */
export async function catchUpFiles(ctx: MutationCtx, deviceId: Id<"bridgeDevices">, trigger: SyncTrigger = "watch") {
  const waiting: Doc<"workReplicas">[] = [];
  for (const state of ["behind", "error"] as const)
    waiting.push(...await ctx.db.query("workReplicas")
      .withIndex("by_device_state", (q) => q.eq("deviceId", deviceId).eq("state", state))
      .order("desc")
      .take(FILES_AT_ONCE));
  const device = await ctx.db.get(deviceId);
  let sent = device ? await retryParked(ctx, device, FILES_AT_ONCE) : 0;
  for (const replica of waiting) {
    if (sent >= FILES_AT_ONCE) break;
    if (replica.kind !== "local" || replica.protectedOriginal) continue;
    const policy = await computeEffectivePolicy(ctx, replica.accountId, {
      account: String(replica.accountId),
      ...(replica.mountId ? { mount: String(replica.mountId) } : {}),
      item: String(replica.workId),
    });
    if (policy.contentDirection !== "bidirectional" && policy.contentDirection !== "spectra-to-local") continue;
    if (!policyAllowsTrigger(policy.timing, trigger)) continue;
    if (!await retryFirstWrite(ctx, replica)) await enqueueNativeOutbox(ctx, replica.workId, "materialize");
    sent += 1;
  }
  return sent;
}

export const run = internalMutation({
  args: { deviceId: v.id("bridgeDevices") },
  handler: (ctx, { deviceId }) => catchUpFiles(ctx, deviceId, "watch"),
});
