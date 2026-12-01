import { v } from "convex/values";
import { mutation, query } from "./functions";
import { getAuthenticatedAccount, getAuthenticatedActor } from "./identityShared";
import { logMeter } from "./usageLog";
import { isMilestone } from "../shared/first-run";

/*
 * First run (docs/workspace/08-first-run.md). `status` answers, in a handful
 * of single-row reads, what the person has gained so far, so the Finish setup
 * card and New for you cards follow what is true rather than what was
 * clicked. `reach` counts a milestone once as a telemetry line: nothing is
 * stored, and only the count per milestone ever leaves the Worker.
 */

const OWNED_PLACES = 12;
const LEADER_SENT_LOOK = 8;

export const status = query({
  args: {},
  handler: async (ctx) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const [device, connections] = await Promise.all([
      ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", account._id).eq("state", "active")).first(),
      ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", account._id)).take(12),
    ]);
    const providers: Partial<Record<"google" | "microsoft" | "notion", string>> = {};
    for (const connection of connections)
      if (connection.state === "active" && !providers[connection.provider as keyof typeof providers]) providers[connection.provider as keyof typeof providers] = connection._id;
    const actor = await getAuthenticatedActor(ctx);
    let shared = false;
    let leads: { workspaceId: string; title: string; sent: boolean; assigned: boolean } | null = null;
    if (actor) {
      shared = Boolean(await ctx.db.query("sentCopyRecipients").withIndex("by_account_sent", (q) => q.eq("accountId", actor.accountId)).first());
      // A leader is the owner of a place someone else is in (11): the first one found is enough.
      const owned = await ctx.db
        .query("spectraWorkspaces")
        .withIndex("by_account_status", (q) => q.eq("ownerAccountId", actor.accountId).eq("status", "active"))
        .take(OWNED_PLACES);
      for (const workspace of owned) {
        const grants = await ctx.db
          .query("accessGrants")
          .withIndex("by_resource", (q) => q.eq("resourceType", "workspace").eq("resourceId", workspace._id))
          .take(2);
        if (grants.some((grant) => grant.principalId !== actor.accountId)) {
          leads = { workspaceId: workspace._id, title: workspace.title, sent: false, assigned: false };
          break;
        }
      }
      if (leads) {
        // The leader's own Finish setup items: something sent to a class, and an assignment set.
        const [sent, assignment] = await Promise.all([
          ctx.db.query("sentCopies").withIndex("by_sender_sent", (q) => q.eq("senderAccountId", actor.accountId)).order("desc").take(LEADER_SENT_LOOK),
          ctx.db.query("assignments").withIndex("by_creator_created", (q) => q.eq("creatorAccountId", actor.accountId)).first(),
        ]);
        leads.sent = sent.some((copy) => copy.workspaceId !== undefined);
        leads.assigned = Boolean(assignment);
      }
    }
    return {
      desktop: device ? { platform: device.platform, name: device.name } : null,
      providers,
      school: Boolean(actor),
      shared,
      leads,
    };
  },
});

/** A first-time milestone, counted once per person by the client that noticed it. */
export const reach = mutation({
  args: { milestone: v.string() },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account || !isMilestone(args.milestone)) return null;
    const actor = await getAuthenticatedActor(ctx);
    logMeter({ person: account._id, ...(actor ? { school: actor.schoolId } : {}), meter: `activation_${args.milestone}`, quantity: 1 });
    return null;
  },
});
