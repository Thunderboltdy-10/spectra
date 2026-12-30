import type { MutationCtx, QueryCtx } from "./_generated/server";

/*
 * Reading the platform emergency stop (platformControls.ts sets it). On its
 * own, so what the write triggers use can ask without importing them.
 */

export type PlatformScope = "ai" | "background";

export async function control(ctx: QueryCtx | MutationCtx, which: PlatformScope) {
  return ctx.db
    .query("platformControls")
    .withIndex("by_scope", (q) => q.eq("scope", which))
    .unique();
}

export async function platformStopped(ctx: QueryCtx | MutationCtx, which: PlatformScope) {
  return (await control(ctx, which))?.stopped === true;
}
