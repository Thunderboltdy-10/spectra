import { v } from "convex/values";
import { mutation, query } from "./functions";
import { resolveActorContext } from "./identityShared";

/*
 * Dashboards read Cloudflare, not Convex (09, "Where the data lives"):
 * Convex only signs a short-lived read token, and names the few people a page
 * shows. Viewing a dashboard costs no other Convex reads.
 *
 * A superadmin's token reads everything; a school admin's reads that school's
 * usage meters only (workers/telemetry/src/token.ts).
 */

const TOKEN_MS = 10 * 60_000;
const NAMES_AT_ONCE = 60;

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type ReadScope = "superadmin" | `school:${string}`;

/** The same format the Worker checks (workers/telemetry/src/token.ts). */
export async function signReadToken(secret: string, exp: number, scope: ReadScope = "superadmin") {
  const payload = base64url(encoder.encode(JSON.stringify({ scope, exp })));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return `${payload}.${base64url(signature)}`;
}

/** A mutation, so the token's expiry comes from the clock at the call. It writes nothing. */
export const readToken = mutation({
  args: {
    /** A school's usage: its admins, or a platform operator. */
    schoolId: v.optional(v.id("schools")),
    operatorSessionId: v.optional(v.id("operatorSchoolSessions")),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActorContext(ctx, args.operatorSessionId);
    let scope: ReadScope;
    if (args.schoolId) {
      const admin = actor.membership?.schoolId === args.schoolId && actor.membership.role === "school_admin";
      if (!admin && !actor.platformOperator)
        throw new Error("AUTH_USAGE_VIEW_REQUIRED: School administrator access is required.");
      scope = `school:${args.schoolId}`;
    } else {
      if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
      scope = "superadmin";
    }
    const url = process.env.TELEMETRY_URL?.trim().replace(/\/$/, "");
    const secret = process.env.TELEMETRY_READ_SECRET?.trim();
    if (!url || !secret) return null;
    const expiresAt = Date.now() + TOKEN_MS;
    return { url, token: await signReadToken(secret, expiresAt, scope), expiresAt };
  },
});

/** Names for the people a Costs page lists; never what they made. */
export const people = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await resolveActorContext(ctx);
    if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
    const named: Array<{ id: string; name: string }> = [];
    for (const raw of args.ids.slice(0, NAMES_AT_ONCE)) {
      const id = ctx.db.normalizeId("accounts", raw);
      const account = id ? await ctx.db.get(id) : null;
      if (account) named.push({ id: raw, name: account.name || account.email });
    }
    return named;
  },
});

export const schools = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await resolveActorContext(ctx);
    if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
    const named: Array<{ id: string; name: string }> = [];
    for (const raw of args.ids.slice(0, NAMES_AT_ONCE)) {
      const id = ctx.db.normalizeId("schools", raw);
      const school = id ? await ctx.db.get(id) : null;
      if (school) named.push({ id: raw, name: school.name });
    }
    return named;
  },
});
