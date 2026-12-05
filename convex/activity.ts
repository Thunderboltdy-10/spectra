import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./functions";
import { getActiveMembership, getAuthenticatedAccount, resolveActorContext, type IdentityCtx } from "./identityShared";
import {
  ACTIVITY_DAYS,
  ACTIVITY_NOW_MS,
  activityDay,
  activityOn,
  beatActivity,
  dayAreas,
  dayMinutes,
  packDay,
  areaBit,
  summariseActivity,
} from "../shared/activity";
import { SCHOOL_SYNC_IDLE_AFTER_MS } from "../shared/school-sync-rest";

/*
 * Whether people are here. An open page that is being used says so every few
 * minutes: one read and one write of one small row, which nothing subscribes
 * to. The platform's operator reads the rows as counts; nobody's work is
 * looked at to make them.
 */

const DAY_MS = 86_400_000;
/** Two pages saying so together count once. */
const BEAT_GAP_MS = 2 * 60_000;
/** The account row is read by every open page, so it moves rarely. */
const ACCOUNT_SEEN_EVERY_MS = 12 * 60 * 60_000;

export const beat = mutation({
  args: { areas: v.number() },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const now = Date.now();
    const row = await ctx.db
      .query("accountActivity")
      .withIndex("by_account", (q) => q.eq("accountId", account._id))
      .unique();
    if (row && now - row.seenAt < BEAT_GAP_MS) {
      const next = beatActivity(row, args.areas, now);
      if (row.day === next.day && dayAreas(row.days[0] ?? 0) === dayAreas(next.days[0]!)) return null;
    }
    if (now - (account.lastSeenAt ?? 0) > ACCOUNT_SEEN_EVERY_MS) {
      await ctx.db.patch(account._id, { lastSeenAt: now });
      // Back after a while away: school syncs that rested start again now.
      if (now - (account.lastSeenAt ?? 0) > SCHOOL_SYNC_IDLE_AFTER_MS)
        await ctx.scheduler.runAfter(0, internal.managebac.resumeRestedSyncs, { accountId: account._id });
    }
    if (!row) {
      const membership = await getActiveMembership(ctx, account._id);
      await ctx.db.insert("accountActivity", {
        accountId: account._id,
        schoolId: membership?.schoolId,
        ...beatActivity(await earlierActivity(ctx, account._id, now), args.areas, now),
      });
      return null;
    }
    const next = beatActivity(row, args.areas, now);
    const schoolId = next.day === row.day ? row.schoolId : (await getActiveMembership(ctx, account._id))?.schoolId;
    await ctx.db.patch(row._id, { ...next, schoolId });
    return null;
  },
});

/** The days before counting began, from the legacy usage meters (no longer written, 06): once per person. */
async function earlierActivity(ctx: IdentityCtx, accountId: Id<"accounts">, now: number) {
  const meters = await ctx.db
    .query("usageMeters")
    .withIndex("by_account_day", (q) =>
      q.eq("accountId", accountId).gte("day", new Date(now - (ACTIVITY_DAYS - 1) * DAY_MS).toISOString().slice(0, 10)),
    )
    .take(1_000);
  if (!meters.length) return null;
  const day = activityDay(now);
  const days = Array.from({ length: ACTIVITY_DAYS }, () => 0);
  for (const meter of meters) {
    const back = day - activityDay(Date.parse(`${meter.day}T00:00:00Z`));
    if (back < 0 || back >= ACTIVITY_DAYS) continue;
    const asked = meter.category === "model_input_tokens" || meter.category === "model_output_tokens";
    days[back] = packDay(Math.max(1, dayMinutes(days[back]!)), dayAreas(days[back]!) | (asked ? areaBit("ask") : 0));
  }
  return { seenAt: 0, day, days };
}

async function platformOperator(ctx: IdentityCtx) {
  const actor = await resolveActorContext(ctx);
  if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
}

const SCHOOLS = 500;

async function activeMembers(ctx: IdentityCtx, schoolId: Id<"schools">) {
  return ctx.db
    .query("schoolMemberships")
    .withIndex("by_school_status", (q) => q.eq("schoolId", schoolId).eq("status", "active"))
    .collect();
}

/** Every active school's activity as counts. Read when asked for, never subscribed to. */
export const platform = query({
  args: {},
  handler: async (ctx) => {
    await platformOperator(ctx);
    const now = Date.now();
    const schools = await ctx.db
      .query("schools")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .take(SCHOOLS);
    const rows = new Map<string, Doc<"accountActivity">>();
    for (const row of await ctx.db.query("accountActivity").take(12_000)) rows.set(row.accountId, row);
    return {
      computedAt: now,
      day: activityDay(now),
      schools: await Promise.all(
        schools.map(async (school) => {
          const [members, invitations] = await Promise.all([
            activeMembers(ctx, school._id),
            ctx.db
              .query("membershipInvitations")
              .withIndex("by_school_status", (q) => q.eq("schoolId", school._id).eq("status", "pending"))
              .take(1_000),
          ]);
          return {
            schoolId: school._id,
            name: school.name,
            ...summariseActivity(
              members.map((member) => ({
                role: member.role,
                joinedAt: member.joinedAt ?? member.createdAt,
                row: rows.get(member.accountId) ?? null,
              })),
              invitations.filter((invitation) => invitation.expiresAt > now).length,
              now,
            ),
          };
        }),
      ),
    };
  },
});

/** Who is here this minute, by school: reads only the rows of people who are. */
export const here = query({
  args: {},
  handler: async (ctx) => {
    await platformOperator(ctx);
    const rows = await ctx.db
      .query("accountActivity")
      .withIndex("by_seen", (q) => q.gte("seenAt", Date.now() - ACTIVITY_NOW_MS))
      .take(4_000);
    const schools: Record<string, number> = {};
    for (const row of rows) if (row.schoolId) schools[row.schoolId] = (schools[row.schoolId] ?? 0) + 1;
    return { schools };
  },
});

/** The people at one school (or at every school): who they are and whether they come, nothing more. */
export const people = query({
  args: { schoolId: v.optional(v.id("schools")) },
  handler: async (ctx, args) => {
    await platformOperator(ctx);
    const now = Date.now();
    const day = activityDay(now);
    const schools = args.schoolId
      ? [await ctx.db.get(args.schoolId)].filter((school): school is Doc<"schools"> => Boolean(school))
      : await ctx.db
          .query("schools")
          .withIndex("by_status", (q) => q.eq("status", "active"))
          .take(SCHOOLS);
    const list = await Promise.all(
      schools.map(async (school) =>
        Promise.all(
          (await activeMembers(ctx, school._id)).map(async (membership) => {
            const [account, row] = await Promise.all([
              ctx.db.get(membership.accountId),
              ctx.db
                .query("accountActivity")
                .withIndex("by_account", (q) => q.eq("accountId", membership.accountId))
                .unique(),
            ]);
            if (!account || account.status !== "active") return null;
            return {
              accountId: account._id,
              name: account.name,
              email: account.email,
              role: membership.role,
              schoolId: school._id,
              schoolName: school.name,
              seenAt: row?.seenAt || undefined,
              // The AI apps they said they use, from their passport.
              aiApps: account.aiApps?.length ? account.aiApps : undefined,
              // Four weeks of minutes, oldest first, for one school only.
              days: args.schoolId ? (row ? activityOn(row, day).slice(0, 28).map(dayMinutes).reverse() : []) : undefined,
            };
          }),
        ),
      ),
    );
    return {
      computedAt: now,
      people: list.flat().filter((person): person is NonNullable<typeof person> => Boolean(person)),
    };
  },
});
