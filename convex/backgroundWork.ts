import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation, mutation } from "./functions";
import { accountAway, noteHere } from "./awayShared";
import { vWorkKind } from "./backgroundWorkSchema";
import { APP_UNAVAILABLE, derivedKey, hostRefusedDelay, postSigned } from "./executionScheduler";
import { getActiveMembership, getAuthenticatedAccount } from "./identityShared";
import { lessonsBetween } from "./lessonsShared";
import { platformStopped } from "./platformStop";
import { noteRan } from "./ran";
import { schoolSetupForAccount } from "./schoolSetupShared";
import {
  beforeTheyCome,
  ENOUGH_DAYS,
  MAIL_ENOUGH,
  RETRY_AFTER_MS,
  RUN_LEASE_MS,
  RUNS_A_DAY,
  SAME_VISIT_MS,
  SETTLE_AT_MOST_MS,
  SETTLE_MS,
  SOON_MS,
  STARTS_A_DAY,
  WRITING_SETTLE_MS,
  withOpening,
  type WorkKind,
} from "../shared/background-work";
import { readTimeZone, zonedParts } from "../shared/zoned-time";

/*
 * What Spectra does for someone by itself (docs/workspace/06-data.md,
 * "Background work"): the brief, working ahead, suggestions and mail share
 * this one queue, a row for each person and kind.
 *
 *   something changed → noteNews → the burst settles → start → dispatch
 *   → /api/spectra/background, as the person → finish
 *
 * Nothing runs without news. One run at a time for each kind; news that comes
 * while it works makes it run once more. Before asking the AI a run says what
 * it read (`spend`), and the same as last time asks nothing. News of mail and
 * the calendar is patient: it waits until they open Spectra, until enough of
 * it is there, or until shortly before they usually come.
 */

type Ctx = Pick<MutationCtx, "db" | "scheduler">;
type Row = Doc<"backgroundWork">;

/** What each kind is called where the person reads what ran by itself. */
const WORK_SAYS: Record<WorkKind, { title: string; did: string }> = {
  brief: { title: "Your brief for the day", did: "Read your calendar and what is due, and wrote the brief on Home." },
  prepare: { title: "Working ahead in your works", did: "Read the works whose material changed, to have suggested edits ready." },
  look: { title: "Looking for something to suggest", did: "Read what came in lately, to see whether a work or a space was worth offering." },
  mail: { title: "Going through new mail", did: "Read the new emails, sorted them and wrote replies ready to look at." },
  finished: { title: "Looking over what you finished", did: "Read a work you finished and summed up what you did in it." },
};

const DAY_MS = 86_400_000;
/** A run held up by the platform's switch is looked at again after this. */
const HELD_MS = 30 * 60_000;
/** A due time that moves by less than this isn't worth a write. */
const SAME_TIME_MS = 5_000;
const SWEEP = 50;
const GONE_KEPT = 30;
/** A phone and a computer opened together are one opening. */
const OPENED_GAP_MS = 60_000;

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

const rowOf = (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, kind: WorkKind) =>
  ctx.db.query("backgroundWork").withIndex("by_account_kind", (q) => q.eq("accountId", accountId).eq("kind", kind)).unique();

/** Sets when it runs. A later time keeps the wake-up there is, which looks again when it comes; an earlier one replaces it. */
async function setDue(ctx: Ctx, row: Row, dueAt: number, patch: Partial<Row> = {}): Promise<void> {
  const now = Date.now();
  const keeps = row.state === "waiting" && row.jobId !== undefined && (row.dueAt ?? 0) <= dueAt;
  if (!keeps && row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
  const jobId = keeps ? row.jobId : await ctx.scheduler.runAt(Math.max(dueAt, now), internal.backgroundWork.start, { id: row._id });
  await ctx.db.patch(row._id, { ...patch, state: "waiting", dueAt, jobId, updatedAt: now });
}

/** School's last lesson on a coming day, for someone Spectra doesn't know the habits of yet. */
async function schoolEnds(ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, now: number, timeZone: string) {
  const membership = await getActiveMembership(ctx as QueryCtx, accountId);
  if (!membership) return "15:30";
  const lessons = await lessonsBetween(ctx as QueryCtx, membership.schoolId, accountId, now, now + 5 * DAY_MS).catch(() => []);
  const last = lessons.reduce((latest, lesson) => {
    const { hour, minute } = zonedParts(lesson.endAt, timeZone);
    return Math.max(latest, hour * 60 + minute);
  }, 0);
  return last ? `${String(Math.floor(last / 60)).padStart(2, "0")}:${String(last % 60).padStart(2, "0")}` : "15:30";
}

const openingsOf = (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) =>
  ctx.db.query("openings").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();

const briefScheduleOf = (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) =>
  ctx.db.query("briefSchedules").withIndex("by_account", (q) => q.eq("accountId", accountId)).first();

/** Where they live, as far as Spectra has seen. */
export async function timeZoneOf(ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) {
  return readTimeZone((await openingsOf(ctx, accountId))?.timeZone ?? (await briefScheduleOf(ctx, accountId))?.timeZone);
}

/** Shortly before they usually open Spectra. */
export async function usualTime(ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, now: number) {
  const [opened, brief] = await Promise.all([openingsOf(ctx, accountId), briefScheduleOf(ctx, accountId)]);
  const timeZone = readTimeZone(opened?.timeZone ?? brief?.timeZone);
  const days = opened?.days ?? [];
  const ends = days.length >= ENOUGH_DAYS ? "15:30" : await schoolEnds(ctx, accountId, now, timeZone);
  return beforeTheyCome(days, now, timeZone, { wake: brief?.wakeTime ?? "07:00", schoolEnds: ends });
}

/** Opening Spectra brings mail and calendars in; what comes in this soon after it doesn't wait. */
const JUST_CAME_MS = 3 * 60_000;
const justCame = async (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, now: number) => {
  const at = (await openingsOf(ctx, accountId))?.at;
  return at !== undefined && now - at < JUST_CAME_MS;
};

/** They opened Mail or the Calendar inside Spectra: as good as opening it. */
export async function noteLooking(ctx: Pick<MutationCtx, "db" | "scheduler">, accountId: Id<"accounts">): Promise<void> {
  const now = Date.now();
  const row = await openingsOf(ctx, accountId);
  if (row && now - row.at > OPENED_GAP_MS) await ctx.db.patch(row._id, { at: now });
  await wake(ctx, accountId, now);
}

/** What rested or waited for them runs now. */
async function wake(ctx: Ctx, accountId: Id<"accounts">, now: number) {
  const work = await ctx.db.query("backgroundWork").withIndex("by_account_kind", (q) => q.eq("accountId", accountId)).take(8);
  for (const each of work) if (each.state === "resting" || (each.state === "waiting" && each.patient)) await setDue(ctx, each, now, { patient: undefined, since: now });
}

export type News = {
  /** Mail and calendar: worth thinking about when they are about to come. */
  patient?: boolean;
  /** Unread emails that came with it. */
  unread?: number;
  /** How much quiet ends this burst. */
  settleMs?: number;
  /** Goes on being put off while the news goes on: something is still being written. */
  untilQuiet?: boolean;
  /** What was taken off the calendar or finished, by name. */
  gone?: string[];
};

/**
 * Something this kind of work reads has changed. Cheap enough for any write
 * that knows it: a row read, and a write only when the time really moves.
 * Never call it for what the same work makes, or it would start itself.
 */
export async function noteNews(ctx: Ctx, accountId: Id<"accounts">, kind: WorkKind, news: News = {}): Promise<void> {
  const now = Date.now();
  const settled = now + (news.settleMs ?? SETTLE_MS);
  let row = await rowOf(ctx, accountId, kind);
  if (!row) {
    const id = await ctx.db.insert("backgroundWork", { accountId, kind, state: "idle", day: utcDay(now), runs: 0, starts: 0, updatedAt: now });
    row = (await ctx.db.get(id))!;
  }
  const gone = (news.gone ?? []).map((title) => title.trim().slice(0, 120)).filter((title) => title && !row!.gone?.includes(title));
  if (gone.length) {
    row = { ...row, gone: [...(row.gone ?? []), ...gone].slice(-GONE_KEPT) };
    await ctx.db.patch(row._id, { gone: row.gone });
  }
  const unread = (row.unread ?? 0) + (news.unread ?? 0);
  // They only just opened Spectra: what comes in with that is for now, not for the next time.
  const patient = Boolean(news.patient) && unread < MAIL_ENOUGH && !(await justCame(ctx, accountId, now));
  const counted = news.unread ? { unread } : {};
  if (row.state === "running") {
    const waits = patient && (row.again?.patient ?? true);
    if (row.again && row.again.patient === waits && Math.abs(row.again.dueAt - settled) < SAME_TIME_MS && !news.unread) return;
    await ctx.db.patch(row._id, { again: { dueAt: settled, patient: waits }, ...counted, updatedAt: now });
    return;
  }
  // Nobody is there to see it: it rests until they come back, however much more comes.
  if (row.state === "resting") return;
  if (await accountAway(ctx, accountId, now)) {
    if (row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
    await ctx.db.patch(row._id, { state: "resting", dueAt: undefined, jobId: undefined, ...counted, updatedAt: now });
    return;
  }
  const waiting = row.state === "waiting";
  // It failed and is about to be tried again, with this in it.
  if (waiting && row.failures) {
    if (news.unread) await ctx.db.patch(row._id, counted);
    return;
  }
  // Something that doesn't wait is on its way already, and reads this too.
  if (patient && waiting && !row.patient) {
    if (news.unread) await ctx.db.patch(row._id, counted);
    return;
  }
  if (patient) {
    if (!waiting) await setDue(ctx, row, await usualTime(ctx, accountId, now), { since: now, patient: true, failures: undefined, ...counted });
    else if (news.unread) await ctx.db.patch(row._id, counted);
    return;
  }
  const since = waiting && !row.patient ? (row.since ?? now) : now;
  const dueAt = news.untilQuiet ? settled : Math.min(settled, since + SETTLE_AT_MOST_MS);
  if (waiting && !row.patient && Math.abs((row.dueAt ?? 0) - dueAt) < SAME_TIME_MS) return;
  await setDue(ctx, row, dueAt, { since, patient: undefined, failures: undefined, ...counted });
}

/** Kinds that are places on the calendar, not something to work ahead on or to make a work of. */
const DATED = new Set(["planner_task", "timetable", "syllabus"]);

/** An artifact came or changed (orgNodeMutation.ts sees every save): suggestions look at new ones, and works are worked ahead on once the writing stops. */
export async function noteArtifactNews(ctx: Ctx, before: Doc<"spectraArtifacts"> | null, after: Doc<"spectraArtifacts"> | null): Promise<void> {
  if (!after || after.status !== "active" || DATED.has(after.blueprintKey)) return;
  if (!before) await noteNews(ctx, after.ownerAccountId, "look");
  // An artifact kept on a computer changes there; Convex sees the edit as its stamp.
  const edited = !before || before.contentHash !== after.contentHash || (after.storageHome === "device" && after.updatedAt > before.updatedAt + 1);
  if (edited) await noteNews(ctx, after.ownerAccountId, "prepare", { settleMs: WRITING_SETTLE_MS, untilQuiet: true });
}

/** The calendar changed at these times. It waits for them, unless it is about the next day. */
export async function noteCalendarNews(ctx: Ctx, accountId: Id<"accounts">, times: ReadonlyArray<number | undefined>, gone: string[] = []): Promise<void> {
  const now = Date.now();
  const soon = times.some((at) => at !== undefined && at > now && at - now <= SOON_MS);
  await noteNews(ctx, accountId, "look", { patient: !soon, ...(gone.length ? { gone } : {}) });
}

/** One of Spectra's own calendar items came, moved or went. Lessons and work blocks say nothing about what there is to do. */
export async function noteItemNews(ctx: Ctx, before: Doc<"calendarItems"> | null, after: Doc<"calendarItems"> | null): Promise<void> {
  const item = after ?? before;
  if (!item || item.kind === "scheduled_work_block" || (item.kind === "official_event" && !item.allDay)) return;
  if (before && after && before.title === after.title && before.startAt === after.startAt && before.status === after.status) return;
  const gone = before?.status === "active" && after?.status !== "active" ? [before.title] : [];
  await noteCalendarNews(ctx, item.ownerAccountId, [before?.startAt, after?.startAt], gone);
}

/** What counts for today; a new day starts from nothing. */
const today = (row: Row, now: number) => {
  const day = utcDay(now);
  return row.day === day ? { day, runs: row.runs, starts: row.starts, stopped: row.stopped } : { day, runs: 0, starts: 0, stopped: undefined };
};

/** Too many in one day is a loop: it stops until the next one, and the log says so. */
async function stopForToday(ctx: Ctx, row: Row, counts: ReturnType<typeof today>, now: number) {
  console.warn("[spectra.background.stopped]", JSON.stringify({ kind: row.kind, accountId: row.accountId, runs: counts.runs, starts: counts.starts, day: counts.day }));
  await setDue(ctx, { ...row, state: "idle" }, (Math.floor(now / DAY_MS) + 1) * DAY_MS + 5 * 60_000, { ...counts, stopped: true, lease: undefined, leaseUntil: undefined });
}

/** Its time came: claims the run and hands it to the app. Only one can, so two wake-ups run it once. */
export const start = internalMutation({
  args: { id: v.id("backgroundWork") },
  handler: async (ctx, { id }): Promise<string | null> => {
    const row = await ctx.db.get(id);
    if (!row || row.state !== "waiting") return null;
    const now = Date.now();
    if ((row.dueAt ?? 0) > now + 500) {
      // More came in since this wake-up was set.
      await setDue(ctx, { ...row, jobId: undefined }, row.dueAt!);
      return null;
    }
    const account = await ctx.db.get(row.accountId);
    if (!account || account.status !== "active") {
      await ctx.db.delete(id);
      return null;
    }
    if ((await platformStopped(ctx, "background")) || (await platformStopped(ctx, "ai"))) {
      await setDue(ctx, { ...row, jobId: undefined }, now + HELD_MS);
      return null;
    }
    if (await accountAway(ctx, row.accountId, now)) {
      await ctx.db.patch(id, { state: "resting", dueAt: undefined, jobId: undefined, updatedAt: now });
      return null;
    }
    // Setup goes through everything itself, at its end. Someone who never finished it is past it after two days.
    const setup = await schoolSetupForAccount(ctx, row.accountId);
    if (row.kind !== "brief" && !setup.setupComplete && now < (setup.establishedAt ?? 0)) {
      // Asked again when they next open Spectra, or once those days are over; not in between.
      await setDue(ctx, { ...row, jobId: undefined }, Math.ceil(setup.establishedAt!), { patient: true });
      return null;
    }
    const counts = today(row, now);
    if (counts.runs >= RUNS_A_DAY || counts.starts >= STARTS_A_DAY) {
      await stopForToday(ctx, { ...row, jobId: undefined }, counts, now);
      return null;
    }
    const lease = crypto.randomUUID();
    await ctx.db.patch(id, {
      ...counts, starts: counts.starts + 1, stopped: undefined, state: "running", lease, leaseUntil: now + RUN_LEASE_MS, counted: undefined,
      dueAt: undefined, jobId: undefined, since: undefined, patient: undefined, unread: undefined, again: undefined, updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.backgroundWork.dispatch, { id, lease, kind: row.kind, clerkId: account.clerkId, timeZone: await timeZoneOf(ctx, row.accountId) });
    return lease;
  },
});

/** Runs it in the app, as the person, and writes down how it went. */
export const dispatch = internalAction({
  args: { id: v.id("backgroundWork"), lease: v.string(), kind: vWorkKind, clerkId: v.string(), timeZone: v.string() },
  handler: async (ctx, { id, lease, ...job }): Promise<void> => {
    try {
      const response = await postSigned("/api/spectra/background", { ...job, lease }, derivedKey("SPECTRA_COLLAB_BRIDGE_KEY", "spectra-event-callback:v1"), "spectra-scheduler");
      const { mark } = (await response.json().catch(() => ({}))) as { mark?: unknown };
      await ctx.runMutation(internal.backgroundWork.finish, { id, lease, ...(typeof mark === "string" ? { mark } : {}) });
    } catch (error) {
      await ctx.runMutation(internal.backgroundWork.finish, { id, lease, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
    }
  },
});

/** The run ended. One that failed is tried again a few times; news that came meanwhile gets a run of its own. */
export const finish = internalMutation({
  args: { id: v.id("backgroundWork"), lease: v.string(), mark: v.optional(v.string()), error: v.optional(v.string()) },
  handler: async (ctx, { id, lease, mark, error }): Promise<null> => {
    const row = await ctx.db.get(id);
    if (!row || row.state !== "running" || row.lease !== lease) return null;
    const now = Date.now();
    const rested = { ...row, state: "idle" as const, jobId: undefined };
    const ended = { lease: undefined, leaseUntil: undefined, again: undefined, ranAt: now };
    // Listed in Settings when it asked the AI or went wrong; one that found nothing new did nothing.
    if (row.counted || error !== undefined)
      await noteRan(ctx, row.accountId, {
        key: `background:${id}:${lease}`,
        kind: "background",
        title: WORK_SAYS[row.kind].title,
        ok: error === undefined,
        ...(row.leaseUntil ? { ms: Math.max(0, now - (row.leaseUntil - RUN_LEASE_MS)) } : {}),
        ...(error === undefined ? { out: WORK_SAYS[row.kind].did } : { error: "It didn't finish this time." }),
      });
    if (error !== undefined) {
      // Nothing ran when the app turned it away, so that uses up no try; it waits longer each time instead.
      const refusedSince = error.includes(APP_UNAVAILABLE) ? (row.refusedSince ?? now) : undefined;
      const failures = (row.failures ?? 0) + (refusedSince === undefined ? 1 : 0);
      console.warn("[spectra.background.failed]", JSON.stringify({ kind: row.kind, failures, error: error.slice(0, 160) }));
      const wait = refusedSince === undefined ? RETRY_AFTER_MS[failures - 1] : hostRefusedDelay(refusedSince, now);
      if (wait !== undefined) await setDue(ctx, rested, now + wait, { ...ended, failures, refusedSince, lastError: error });
      else await ctx.db.patch(id, { ...ended, state: "idle", failures: undefined, refusedSince: undefined, lastError: error, updatedAt: now });
      return null;
    }
    // What came meanwhile may be among them, so they stay for the run after it.
    const done = { ...ended, failures: undefined, refusedSince: undefined, lastError: undefined, ...(row.again ? {} : { gone: undefined }), ...(mark ? { mark: mark.slice(0, 80) } : {}) };
    if (!row.again) {
      await ctx.db.patch(id, { ...done, state: "idle", updatedAt: now });
      return null;
    }
    const enough = (row.unread ?? 0) >= MAIL_ENOUGH;
    const patient = row.again.patient && !enough;
    await setDue(ctx, rested, patient ? await usualTime(ctx, row.accountId, now) : Math.max(row.again.dueAt, now), { ...done, since: now, patient: patient || undefined });
    return null;
  },
});

async function meOrThrow(ctx: MutationCtx) {
  const account = await getAuthenticatedAccount(ctx);
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account;
}

/**
 * Just before a run asks the AI, with what it has read as a mark. The same as
 * last time asks nothing; past the day's number it stops. Only a run the queue
 * started can ask, so nothing else spends here.
 */
export const spend = mutation({
  args: { kind: vWorkKind, lease: v.string(), mark: v.optional(v.string()) },
  handler: async (ctx, { kind, lease, mark }): Promise<{ go: boolean }> => {
    const account = await meOrThrow(ctx);
    const row = await rowOf(ctx, account._id, kind);
    if (!row || row.state !== "running" || row.lease !== lease) return { go: false };
    if (mark && row.mark === mark.slice(0, 80)) return { go: false };
    // One run, however many works or emails it goes through.
    if (row.counted) return { go: true };
    const now = Date.now();
    const counts = today(row, now);
    if (counts.runs >= RUNS_A_DAY) {
      console.warn("[spectra.background.stopped]", JSON.stringify({ kind, accountId: account._id, runs: counts.runs, starts: counts.starts, day: counts.day }));
      await ctx.db.patch(row._id, { stopped: true });
      return { go: false };
    }
    await ctx.db.patch(row._id, { ...counts, runs: counts.runs + 1, counted: true, updatedAt: now });
    return { go: true };
  },
});

/** Something only a page knows came in: an import it ran, a passport it saved. */
export const news = mutation({
  args: { kind: v.union(v.literal("look"), v.literal("prepare")) },
  handler: async (ctx, { kind }): Promise<null> => {
    const account = await meOrThrow(ctx);
    await noteNews(ctx, account._id, kind);
    return null;
  },
});

/**
 * They opened Spectra, or came back to it. What rested or waited for them runs
 * at once, and the half hour is kept, so next time it can be ready before them.
 */
export const opened = mutation({
  args: { timeZone: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const now = Date.now();
    const timeZone = readTimeZone(args.timeZone);
    const row = await openingsOf(ctx, account._id);
    if (row && now - row.at < OPENED_GAP_MS && row.timeZone === timeZone) return null;
    await noteHere(ctx, account, now);
    const activity = await ctx.db.query("accountActivity").withIndex("by_account", (q) => q.eq("accountId", account._id)).unique();
    const last = Math.max(row?.at ?? 0, activity?.seenAt ?? 0);
    const days = now - last >= SAME_VISIT_MS ? withOpening(row?.days ?? [], now, timeZone) : (row?.days ?? []);
    if (row) await ctx.db.patch(row._id, { days, at: now, timeZone });
    else await ctx.db.insert("openings", { accountId: account._id, days, at: now, timeZone });
    await wake(ctx, account._id, now);
    if (await ctx.db.query("schedules").withIndex("by_account", (q) => q.eq("accountId", account._id)).first())
      await ctx.scheduler.runAfter(0, internal.schedules.cameBack, { accountId: account._id, timeZone, visit: now - last >= SAME_VISIT_MS });
    if (await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", account._id)).first())
      await ctx.scheduler.runAfter(0, internal.mailStore.cameBack, { accountId: account._id });
    if (await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", account._id)).first())
      await ctx.scheduler.runAfter(0, internal.calendarWatch.cameBack, { accountId: account._id });
    return null;
  },
});

/** Whether a wake-up was lost or a run never came back (heartbeat.ts); never narrower than what `sweep` reads. */
export async function backgroundDue(ctx: Pick<QueryCtx, "db">, now: number) {
  const [late, lost] = await Promise.all([
    ctx.db.query("backgroundWork").withIndex("by_state_due", (q) => q.eq("state", "waiting").lte("dueAt", now - 60_000)).first(),
    ctx.db.query("backgroundWork").withIndex("by_state_lease", (q) => q.eq("state", "running").lte("leaseUntil", now)).first(),
  ]);
  return Boolean(late ?? lost);
}

/** The heartbeat job: starts what is late, and ends a run that never answered. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ late: number; lost: number }> => {
    const now = Date.now();
    const late = await ctx.db.query("backgroundWork").withIndex("by_state_due", (q) => q.eq("state", "waiting").lte("dueAt", now - 60_000)).take(SWEEP);
    for (const row of late) await ctx.scheduler.runAfter(0, internal.backgroundWork.start, { id: row._id });
    const lost = await ctx.db.query("backgroundWork").withIndex("by_state_lease", (q) => q.eq("state", "running").lte("leaseUntil", now)).take(SWEEP);
    for (const row of lost) await ctx.scheduler.runAfter(0, internal.backgroundWork.finish, { id: row._id, lease: row.lease ?? "", error: "LOST: The run never came back." });
    return { late: late.length, lost: lost.length };
  },
});
