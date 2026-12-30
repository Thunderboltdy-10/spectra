import { v } from "convex/values";
import { mutation, query } from "./functions";
import { getAuthenticatedActor, getAuthenticatedIdentity, isPlatformOperatorEmail, resolveActorContext } from "./identityShared";
import { writeAuditEvent } from "./auditShared";
import { landingKey } from "../shared/landing-key";
import type { QueryCtx } from "./_generated/server";

/**
 * Walkthrough requests from the landing page's close. Only the site's own
 * server writes them (the contact route, after its guards, with the bridge
 * key), one per email address: a second request from the same address is
 * not stored again. The platform team reads them in the superadmin.
 *
 * People who sign in to Spectra with no school to join land here too
 * (`recordSignIn`), so the team can write to them or invite them to a school.
 */
const status = v.union(v.literal("new"), v.literal("answered"), v.literal("closed"));

async function operator(ctx: QueryCtx) {
  const actor = await resolveActorContext(ctx);
  if (!actor.platformOperator)
    throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
  return actor;
}

/** The same length and every character equal, read in full whatever the answer. */
function sameKey(given: string, expected: string) {
  let difference = given.length ^ expected.length;
  for (let index = 0; index < expected.length; index += 1)
    difference |= (given.charCodeAt(index % Math.max(1, given.length)) || 0) ^ expected.charCodeAt(index);
  return difference === 0;
}

async function requireSite(key: string) {
  const serverKey = process.env.SPECTRA_SECRET_BRIDGE_KEY;
  if (!serverKey || serverKey.length < 32)
    throw new Error("LANDING_REQUESTS_CONFIG_MISSING: The site's server key is not configured.");
  if (!sameKey(key, await landingKey(serverKey)))
    throw new Error("AUTH_SERVER_REQUIRED: Only the site's server can send requests.");
}

/** Letters to schools the site sends in a day, whoever asks. */
export const INVITES_PER_DAY = 200;

/**
 * Whether a visitor's letter may go to this address (a keyed hash of it): one
 * each, and so many a day. Taking the place comes before the email, so two
 * presses at once send one; `giveBackInvite` returns it when the email fails.
 */
export const takeInvite = mutation({
  args: { key: v.string(), address: v.string() },
  handler: async (ctx, args) => {
    await requireSite(args.key);
    const now = Date.now();
    const earlier = await ctx.db.query("landingInvites").withIndex("by_address", (q) => q.eq("address", args.address)).first();
    if (earlier) return { status: "already" as const };
    const today = await ctx.db.query("landingInvites").withIndex("by_sent", (q) => q.gt("sentAt", now - 24 * 60 * 60_000)).take(INVITES_PER_DAY);
    if (today.length >= INVITES_PER_DAY) return { status: "full" as const };
    await ctx.db.insert("landingInvites", { address: args.address.slice(0, 128), sentAt: now });
    return { status: "send" as const };
  },
});

export const giveBackInvite = mutation({
  args: { key: v.string(), address: v.string() },
  handler: async (ctx, args) => {
    await requireSite(args.key);
    const row = await ctx.db.query("landingInvites").withIndex("by_address", (q) => q.eq("address", args.address)).first();
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

export const submit = mutation({
  args: {
    key: v.string(),
    email: v.string(),
    name: v.string(),
    school: v.string(),
    role: v.string(),
    message: v.string(),
    usesManageBac: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requireSite(args.key);
    const email = args.email.trim().toLowerCase().slice(0, 320);
    const earlier = await ctx.db
      .query("landingRequests")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (earlier) return { status: "already" as const };
    const now = Date.now();
    await ctx.db.insert("landingRequests", {
      email,
      name: args.name.slice(0, 200),
      school: args.school.slice(0, 300),
      role: args.role.slice(0, 100),
      message: args.message.slice(0, 2000),
      usesManageBac: args.usesManageBac,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
    return { status: "sent" as const };
  },
});

const SIGN_IN_REFRESH_MS = 6 * 60 * 60_000;

/**
 * The signed-in person has no school: refused for want of an invitation, or
 * an account whose school membership ended. Their verified address and name
 * come from the session, never from the caller. Called on its own after the
 * refusal, so the refusal's rollback does not take this row with it.
 */
export const recordSignIn = mutation({
  args: { name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity.email || identity.emailVerified !== true) return { status: "skipped" as const };
    const email = identity.email.trim().toLowerCase().slice(0, 320);
    if (!email.includes("@") || isPlatformOperatorEmail(email)) return { status: "skipped" as const };
    if (await getAuthenticatedActor(ctx)) return { status: "skipped" as const };
    const now = Date.now();
    const earlier = await ctx.db
      .query("landingRequests")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (earlier) {
      // Asked again after it was answered or closed: it is open once more.
      // Otherwise only the time moves, a few times a day at most.
      const reopened = earlier.source === "sign_in" && earlier.status !== "new" && now - earlier.updatedAt > 7 * 24 * 60 * 60_000;
      if (reopened || now - (earlier.signedInAt ?? 0) > SIGN_IN_REFRESH_MS)
        await ctx.db.patch(earlier._id, { signedInAt: now, ...(reopened ? { status: "new" as const, updatedAt: now } : {}) });
      return { status: "already" as const };
    }
    const name = (args.name ?? identity.name ?? identity.givenName ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
    await ctx.db.insert("landingRequests", {
      email,
      name,
      school: "",
      role: "",
      message: "",
      usesManageBac: false,
      source: "sign_in",
      signedInAt: now,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
    return { status: "recorded" as const };
  },
});

/**
 * The school a person with no school says they are from, so the platform team
 * can add them to it. Their address comes from the session; saying it again
 * puts the request back among the open ones.
 */
export const setMySchool = mutation({
  args: { school: v.string() },
  handler: async (ctx, args) => {
    const identity = await getAuthenticatedIdentity(ctx);
    if (!identity.email || identity.emailVerified !== true)
      throw new Error("AUTH_EMAIL_UNVERIFIED: Confirm your email first.");
    const school = args.school.trim().replace(/\s+/g, " ").slice(0, 300);
    if (!school) throw new Error("SCHOOL_NAME_REQUIRED: Write your school's name.");
    if (await getAuthenticatedActor(ctx)) return { status: "skipped" as const };
    const email = identity.email.trim().toLowerCase().slice(0, 320);
    const now = Date.now();
    const earlier = await ctx.db
      .query("landingRequests")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (earlier) {
      await ctx.db.patch(earlier._id, { school, status: "new", updatedAt: now, signedInAt: now });
      return { status: "saved" as const };
    }
    await ctx.db.insert("landingRequests", {
      email,
      name: (identity.name ?? identity.givenName ?? "").trim().replace(/\s+/g, " ").slice(0, 200),
      school,
      role: "",
      message: "",
      usesManageBac: false,
      source: "sign_in",
      signedInAt: now,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
    return { status: "saved" as const };
  },
});

/** The school this person last said they are from, for their own waiting page. */
export const mySchool = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getAuthenticatedIdentity(ctx);
    const email = identity.email?.trim().toLowerCase();
    if (!email) return null;
    const row = await ctx.db
      .query("landingRequests")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    return row?.school || null;
  },
});

export const list = query({
  args: { open: v.boolean() },
  handler: async (ctx, args) => {
    await operator(ctx);
    const statuses = args.open ? (["new"] as const) : (["answered", "closed"] as const);
    const rows = (
      await Promise.all(
        statuses.map((which) =>
          ctx.db
            .query("landingRequests")
            .withIndex("by_status_created", (q) => q.eq("status", which))
            .order("desc")
            .take(150),
        ),
      )
    )
      .flat()
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, 150);
    return rows.map((row) => ({
      requestId: row._id,
      email: row.email,
      name: row.name,
      school: row.school,
      role: row.role,
      message: row.message,
      usesManageBac: row.usesManageBac,
      source: row.source ?? ("landing" as const),
      signedInAt: row.signedInAt,
      status: row.status,
      createdAt: row.createdAt,
    }));
  },
});

export const setStatus = mutation({
  args: { requestId: v.id("landingRequests"), status },
  handler: async (ctx, args) => {
    const actor = await operator(ctx);
    const row = await ctx.db.get(args.requestId);
    if (!row) throw new Error("LANDING_REQUEST_NOT_FOUND: This request no longer exists.");
    await ctx.db.patch(row._id, { status: args.status, updatedAt: Date.now() });
    await writeAuditEvent(ctx, {
      actorAccountId: actor.accountId,
      action: "landing_request.status.changed",
      targetType: "landing_request",
      targetId: row._id,
      metadata: { status: args.status },
    });
    return { requestId: row._id, status: args.status };
  },
});
