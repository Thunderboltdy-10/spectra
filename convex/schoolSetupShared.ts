import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getActorForAccountId } from "./identityShared";

type Ctx = QueryCtx | MutationCtx;

export const LOGIN_SYNC_SETUP_VERSION = 3;
/** Long enough that a brief can't land in the middle of someone's first setup. */
const ESTABLISHED_AFTER_MS = 48 * 60 * 60 * 1_000;

/**
 * The same durable gate drives onboarding and the first morning brief. It
 * never reads the clock: a query that does is not served from cache. Callers
 * compare `establishedAt` with their own time (a query with the day it is
 * given, a mutation with now, the browser with its clock).
 */
export async function schoolSetupForAccount(ctx: Ctx, accountId: Id<"accounts">) {
  const actor = await getActorForAccountId(ctx, accountId);
  const preferences = await ctx.db.query("accountPreferences").withIndex("by_account_scope_key", (q) => q.eq("accountId", accountId).eq("scope", "account").eq("scopeKey", "account")).unique();
  // Setup finished, or at its last screen, which waits for the first brief so Home opens with it.
  const integrations = preferences?.values?.integrations;
  const setupComplete = integrations?.setupStatus === "done" || integrations?.setupStep === "finish";
  const account = await ctx.db.get(accountId);
  const establishedAt = account ? account._creationTime + ESTABLISHED_AFTER_MS : null;
  const base = { accountId, setupComplete, establishedAt, schoolAdmin: actor?.schoolRole === "school_admin", completedAt: null as number | null, integrationId: null as Id<"schoolIntegrations"> | null };
  if (!actor) return { ...base, phase: "no_school" as const };
  const integration = await ctx.db.query("schoolIntegrations").withIndex("by_school_provider", (q) => q.eq("schoolId", actor.schoolId).eq("provider", "managebac")).unique();
  if (!integration || !["connected", "degraded"].includes(integration.status)) return { ...base, phase: "awaiting_connection" as const };
  const attempt = await ctx.db.query("schoolSyncBootstraps").withIndex("by_account_integration", (q) => q.eq("accountId", accountId).eq("integrationId", integration._id)).unique();
  const current = attempt?.setupVersion === LOGIN_SYNC_SETUP_VERSION;
  const connected = { ...base, integrationId: integration._id };
  if (current && attempt.classSelectionConfirmedAt !== undefined && attempt.completedAt !== undefined)
    return { ...connected, phase: "ready" as const, completedAt: attempt.completedAt };
  if (current && attempt.classSelectionConfirmedAt !== undefined) return { ...connected, phase: "syncing" as const };
  if (current && attempt.classesListedAt !== undefined) return { ...connected, phase: "choose_classes" as const };
  return { ...connected, phase: "loading_classes" as const };
}
