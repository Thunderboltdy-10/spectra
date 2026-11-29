import { z } from "zod";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getActorForAccountId } from "./identityShared";
import { noteCaller } from "./usageLog";

/** How a Bridge proves which computer it is: the device key it was paired with. */

export async function digest(value: string) {
  const bytes = new TextEncoder().encode(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The active computer a key belongs to, or null; its owner is who the call was for (06). */
export async function activeDevice(ctx: QueryCtx | MutationCtx, credential: string) {
  const credentialHash = await digest(z.string().min(32).max(256).parse(credential));
  const device = await ctx.db.query("bridgeDevices").withIndex("by_credential_hash", (q) => q.eq("credentialHash", credentialHash)).unique();
  if (!device || device.state !== "active") return null;
  noteCaller(ctx, device.accountId);
  return device;
}

export async function requireDevice(ctx: QueryCtx | MutationCtx, credential: string) {
  const device = await activeDevice(ctx, credential);
  if (!device) throw new Error("BRIDGE_CREDENTIAL_INVALID");
  const actor = await getActorForAccountId(ctx, device.accountId);
  if (!actor) throw new Error("BRIDGE_ACCOUNT_UNAVAILABLE");
  return { device, actor };
}
