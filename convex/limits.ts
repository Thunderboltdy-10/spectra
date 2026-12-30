import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./functions";
import { effectiveLimit, personStorageRow } from "./limitsShared";
import { getActiveMembership, resolveActorContext } from "./identityShared";
import { writeAuditEvent } from "./auditShared";
import { ENDED_KEEP_MS, LIMITS, NO_END, endOfDay, limitWords, winningOverride, type LimitId, type LimitScope } from "../shared/limits";

/*
 * Limits (docs/workspace/09-admin.md, "Limits"; 06, "Limits"). Two hard
 * limits, AI each month and storage, each with a default in code and
 * overrides for everyone, a school or a person, now or until a date. Every
 * check reads the three scopes through their indexes, only overrides still
 * running, and the most specific wins. An override "until Friday" ends at
 * midnight after Friday in the school's time zone, by being read past its end:
 * nothing has to run for it to stop.
 */

type Ctx = QueryCtx | MutationCtx;

const vLimit = v.union(v.literal("ai_month"), v.literal("storage"), v.literal("helpers_thread"), v.literal("helpers_project"));
const vScope = v.union(v.literal("everyone"), v.literal("school"), v.literal("person"));

/** Rebuilds every person's storage from the storage ledger, a few people at a time. */
export const backfillPersonStorage = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("accounts").paginate({ cursor: args.cursor ?? null, numItems: 10 });
    const now = Date.now();
    for (const account of page.page) {
      let bytes = 0;
      for await (const event of ctx.db.query("meterEvents").withIndex("by_account_created", (q) => q.eq("accountId", account._id)))
        if (event.category === "storage_bytes") bytes += event.quantity;
      const row = await personStorageRow(ctx, account._id);
      if (row) await ctx.db.patch(row._id, { bytes: Math.max(0, bytes), updatedAt: now });
      else if (bytes > 0) await ctx.db.insert("personStorage", { accountId: account._id, bytes, updatedAt: now });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.limits.backfillPersonStorage, { cursor: page.continueCursor });
    return { done: page.isDone };
  },
});

// ------------------------------------------------------------ superadmin

async function operator(ctx: Ctx) {
  const actor = await resolveActorContext(ctx);
  if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
  return actor;
}

async function nameOf(ctx: Ctx, accountId: Id<"accounts"> | undefined) {
  if (!accountId) return null;
  const account = await ctx.db.get(accountId);
  return account ? account.name || account.email : "Someone who has left";
}

async function describe(ctx: Ctx, row: Doc<"limitOverrides">, now: number) {
  const school = row.schoolId ? await ctx.db.get(row.schoolId) : null;
  return {
    id: row._id,
    scope: row.scope,
    limit: row.limit,
    value: row.value,
    words: limitWords(row.limit, row.value),
    schoolId: row.schoolId ?? null,
    schoolName: school?.name ?? null,
    accountId: row.accountId ?? null,
    personName: await nameOf(ctx, row.accountId),
    until: row.until ?? null,
    endedAt: row.endedAt ?? (row.endsAt <= now ? row.endsAt : null),
    setBy: await nameOf(ctx, row.setByAccountId),
    setAt: row.setAt,
  };
}

const month = (at: number) => new Date(at).toISOString().slice(0, 7);
const MONTH_ROWS = 5_000;

/**
 * The Limits tab: each limit's default, every override running or ended in
 * the last 30 days, this month's AI by person as sorted amounts (for "a $3
 * allowance would have stopped 2% of people"), and who is near or past their
 * allowance, for "Give more".
 */
export const overview = query({
  args: {},
  handler: async (ctx) => {
    await operator(ctx);
    const now = Date.now();
    const rows = await ctx.db.query("limitOverrides").withIndex("by_ends", (q) => q.gte("endsAt", now - ENDED_KEEP_MS)).take(500);
    const running = rows.filter((row) => row.endsAt > now);
    const ended = rows.filter((row) => row.endsAt <= now).sort((a, b) => b.endsAt - a.endsAt);

    const spent = await ctx.db.query("aiUsageMonth").withIndex("by_month", (q) => q.eq("month", month(now))).take(MONTH_ROWS);
    // Effective allowances in memory, from the overrides already read.
    const overrideRows = running.filter((row) => row.limit === "ai_month");
    const allowanceOf = (accountId: Id<"accounts">, schoolId: Id<"schools"> | undefined) =>
      winningOverride(
        overrideRows.filter((row) => row.scope === "everyone" || (row.scope === "school" && row.schoolId === schoolId) || (row.scope === "person" && row.accountId === accountId)),
        now,
      )?.value ?? LIMITS.ai_month.defaultValue;
    const near = spent
      .map((row) => ({ row, allowance: allowanceOf(row.accountId, row.schoolId) }))
      .filter(({ row, allowance }) => row.costMicros >= allowance * 0.8)
      .sort((a, b) => b.row.costMicros / b.allowance - a.row.costMicros / a.allowance)
      .slice(0, 20);

    return {
      defaults: (Object.keys(LIMITS) as LimitId[]).map((limit) => ({ limit, name: LIMITS[limit].name, value: LIMITS[limit].defaultValue, words: limitWords(limit, LIMITS[limit].defaultValue) })),
      running: await Promise.all(running.sort((a, b) => b.setAt - a.setAt).map((row) => describe(ctx, row, now))),
      ended: await Promise.all(ended.map((row) => describe(ctx, row, now))),
      aiSpent: spent.map((row) => row.costMicros).sort((a, b) => a - b),
      aiPartial: spent.length === MONTH_ROWS,
      near: await Promise.all(
        near.map(async ({ row, allowance }) => {
          const school = row.schoolId ? await ctx.db.get(row.schoolId) : null;
          return {
            accountId: row.accountId,
            name: await nameOf(ctx, row.accountId),
            schoolId: row.schoolId ?? null,
            schoolName: school?.name ?? null,
            spent: row.costMicros,
            allowance,
          };
        }),
      ),
    };
  },
});

/** What applies to one school or one person now, and why: the person's page says which override wins. */
export const forTarget = query({
  args: { schoolId: v.optional(v.id("schools")), accountId: v.optional(v.id("accounts")) },
  handler: async (ctx, args) => {
    await operator(ctx);
    const now = Date.now();
    const limits = await Promise.all(
      (Object.keys(LIMITS) as LimitId[]).map(async (limit) => {
        const effective = await effectiveLimit(ctx, { accountId: args.accountId, schoolId: args.accountId ? undefined : (args.schoolId ?? null) }, limit, now);
        return { limit, ...effective, words: limitWords(limit, effective.value) };
      }),
    );
    return { limits };
  },
});

/** Helpers that wait for a place start at once when there are more of them. */
async function makeRoomForHelpers(ctx: MutationCtx, limit: LimitId) {
  if (LIMITS[limit].unit === "count") await ctx.scheduler.runAfter(0, internal.helpers.sweep, { now: true });
}

/** Sets an override. Scope "person" names a person, "school" a school; "everyone" neither. */
export const add = mutation({
  args: {
    scope: vScope,
    limit: vLimit,
    schoolId: v.optional(v.id("schools")),
    accountId: v.optional(v.id("accounts")),
    /** The new limit: millionths of a dollar for AI, bytes for storage. */
    value: v.number(),
    /** The last day it applies, YYYY-MM-DD; none for "until changed". */
    untilDay: v.optional(v.string()),
    requestId: v.optional(v.id("schoolRequests")),
  },
  handler: async (ctx, args) => {
    const actor = await operator(ctx);
    const now = Date.now();
    if (!Number.isFinite(args.value) || args.value <= 0 || args.value > LIMITS[args.limit].defaultValue * 50_000)
      throw new Error("LIMIT_VALUE_INVALID: A limit is a positive amount.");
    let schoolId: Id<"schools"> | undefined;
    let accountId: Id<"accounts"> | undefined;
    if (args.scope === "person") {
      if (!args.accountId || !(await ctx.db.get(args.accountId))) throw new Error("LIMIT_SCOPE_INVALID: Choose a person.");
      accountId = args.accountId;
      schoolId = (await getActiveMembership(ctx, accountId))?.schoolId;
    } else if (args.scope === "school") {
      if (!args.schoolId || !(await ctx.db.get(args.schoolId))) throw new Error("LIMIT_SCOPE_INVALID: Choose a school.");
      schoolId = args.schoolId;
    }
    const school = schoolId ? await ctx.db.get(schoolId) : null;
    const until = args.untilDay ? endOfDay(args.untilDay, school?.timezone) : undefined;
    if (until === null) throw new Error("LIMIT_UNTIL_INVALID: Choose a day.");
    if (until !== undefined && until <= now) throw new Error("LIMIT_UNTIL_PAST: Choose today or a later day.");
    const id = await ctx.db.insert("limitOverrides", {
      scope: args.scope,
      limit: args.limit,
      value: Math.round(args.value),
      ...(schoolId && args.scope !== "everyone" ? { schoolId } : {}),
      ...(accountId ? { accountId } : {}),
      ...(until !== undefined ? { until } : {}),
      endsAt: until ?? NO_END,
      setByAccountId: actor.accountId,
      setAt: now,
    });
    if (args.requestId) {
      const request = await ctx.db.get(args.requestId);
      if (request && request.type === "limit" && request.status !== "resolved" && request.status !== "closed")
        await ctx.db.patch(request._id, { status: "resolved", response: `Given: ${limitWords(args.limit, args.value)}.`, respondedAt: now, updatedAt: now });
    }
    await writeAuditEvent(ctx, {
      actorAccountId: actor.accountId,
      schoolId,
      action: "limits.override.added",
      targetType: "limit_override",
      targetId: id,
      metadata: { scope: args.scope, limit: args.limit, value: Math.round(args.value), ...(until !== undefined ? { until } : {}) },
      retentionClass: "security",
    });
    await makeRoomForHelpers(ctx, args.limit);
    return { id, endsAt: until ?? null };
  },
});

/** Ends an override now; it stays in "Ended" for 30 days. */
export const end = mutation({
  args: { overrideId: v.id("limitOverrides") },
  handler: async (ctx, args) => {
    const actor = await operator(ctx);
    const row = await ctx.db.get(args.overrideId);
    const now = Date.now();
    if (!row || row.endsAt <= now) return { ended: false };
    await ctx.db.patch(row._id, { endsAt: now, endedAt: now, endedByAccountId: actor.accountId });
    await writeAuditEvent(ctx, {
      actorAccountId: actor.accountId,
      schoolId: row.schoolId,
      action: "limits.override.ended",
      targetType: "limit_override",
      targetId: row._id,
      metadata: { scope: row.scope, limit: row.limit },
      retentionClass: "security",
    });
    await makeRoomForHelpers(ctx, row.limit);
    return { ended: true };
  },
});

// ------------------------------------------------------------ school admin

async function schoolAdmin(ctx: Ctx, operatorSessionId?: Id<"operatorSchoolSessions">) {
  const actor = await resolveActorContext(ctx, operatorSessionId);
  const school = actor.operatorSession ? actor.operationalSchool : actor.membership?.role === "school_admin" ? actor.membershipSchool : null;
  if (!school) throw new Error("AUTH_SCHOOL_ADMIN_REQUIRED: School administrator access is required.");
  return { actor, school };
}

/** The school admin sees the school's AI and storage read-only, and the people given more. Never what anyone used them for. */
export const school = query({
  args: { operatorSessionId: v.optional(v.id("operatorSchoolSessions")) },
  handler: async (ctx, args) => {
    const { school } = await schoolAdmin(ctx, args.operatorSessionId);
    const now = Date.now();
    const limits = await Promise.all(
      (["ai_month", "storage"] as const).map(async (limit) => {
        const effective = await effectiveLimit(ctx, { schoolId: school._id }, limit, now);
        const people = await ctx.db
          .query("limitOverrides")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id).eq("scope", "person").eq("limit", limit).gt("endsAt", now))
          .take(50);
        return {
          limit,
          name: LIMITS[limit].name,
          words: limitWords(limit, effective.value),
          source: effective.source,
          endsAt: effective.endsAt ?? null,
          people: await Promise.all(people.map(async (row) => ({ name: await nameOf(ctx, row.accountId), words: limitWords(limit, row.value), endsAt: row.endsAt === NO_END ? null : row.endsAt }))),
        };
      }),
    );
    const asked = await ctx.db
      .query("schoolRequests")
      .withIndex("by_school_status", (q) => q.eq("schoolId", school._id).eq("status", "open"))
      .take(100);
    return { limits, asked: asked.filter((row) => row.type === "limit").map((row) => ({ limit: row.limitAsk?.limit ?? null, at: row.createdAt })) };
  },
});

/** "Ask for more": a request to the superadmin, for the school or one person in it. */
export const askForMore = mutation({
  args: {
    limit: v.union(v.literal("ai_month"), v.literal("storage")),
    accountId: v.optional(v.id("accounts")),
    why: v.optional(v.string()),
    operatorSessionId: v.optional(v.id("operatorSchoolSessions")),
  },
  handler: async (ctx, args) => {
    const { actor, school } = await schoolAdmin(ctx, args.operatorSessionId);
    if (args.accountId) {
      const membership = await getActiveMembership(ctx, args.accountId);
      if (membership?.schoolId !== school._id) throw new Error("LIMIT_SCOPE_INVALID: That person isn't in this school.");
    }
    const now = Date.now();
    const who = args.accountId ? await nameOf(ctx, args.accountId) : school.name;
    const requestId = await ctx.db.insert("schoolRequests", {
      schoolId: school._id,
      requestedByAccountId: actor.accountId,
      type: "limit",
      limitAsk: { limit: args.limit, ...(args.accountId ? { accountId: args.accountId } : {}) },
      subject: `More ${args.limit === "ai_month" ? "AI" : "storage"} for ${who}`,
      detail: (args.why ?? "").trim().slice(0, 2_000),
      priority: "normal",
      status: "open",
      createdAt: now,
      updatedAt: now,
    });
    await writeAuditEvent(ctx, {
      actorAccountId: actor.accountId,
      schoolId: school._id,
      operatorSessionId: actor.operatorSession?._id,
      action: "limits.more_asked",
      targetType: "school_request",
      targetId: requestId,
      metadata: { limit: args.limit, person: Boolean(args.accountId) },
    });
    return { requestId };
  },
});

export type { LimitScope };
