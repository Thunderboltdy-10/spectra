import { v } from "convex/values";
import { JOB_RUNS_PER_DAY, jobsSince, loopingJobs } from "./ops";
import { canarySubject, renderCanaryEmail, type CanaryDigest } from "./canaryEmail";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation, internalQuery, query } from "./functions";
import { resolveActorContext } from "./identityShared";
import { COMPUTER_UPLOAD_BYTES_PER_DAY, COMPUTER_UPLOAD_BYTES_PER_WEEK, PERSON_SYNCS_PER_DAY } from "../shared/sync-protocol";
import { allowanceMicros } from "./aiCost";

/**
 * The daily cost canary. Each morning it lists the computers and accounts whose
 * use the day before is more than their own work explains, so a bug that makes
 * one computer ask Spectra all day is one line in the operator's console (and
 * one email) the first morning, not a bill at the month's end. A morning with
 * nothing unexpected sends nothing.
 *
 * It never compares people with each other: with a handful of students the
 * median is whoever is quietest, and the busiest real student always looked
 * like a fault. Instead:
 * - a computer gets an idle allowance plus so many calls for each file it
 *   actually moved (Spectra for desktop 0.3.0 and later say how many); one
 *   that does not say gets a flat daily ceiling;
 * - an account is listed once its month's AI reaches its allowance, or its
 *   connector syncs pass an ordinary day's (PERSON_SYNCS_PER_DAY).
 *
 * The counts ride on reports that already happen (the computer's health
 * report, the AI meter, the connector budget), so measuring costs no extra
 * calls: one small row per computer per day.
 */

/** A computer on all day with nothing to do: health reports, wake-ups, checks. */
export const IDLE_CALLS_PER_DAY = 1_500;
/** What one file sent, written or reported takes, generously. */
export const CALLS_PER_FILE = 30;
/** For computers that do not say what they moved (before 0.3.0). */
export const UNKNOWN_WORK_CALLS_PER_DAY = 10_000;
const LISTED = 20;
const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

function utcDay(at: number) {
  return new Date(at).toISOString().slice(0, 10);
}

type CallDetail = { work?: number; byPath?: Array<{ path: string; calls: number }> };

/** Adds what a computer reported to its count for the day, in a row of its own. */
export async function addBridgeCalls(
  ctx: MutationCtx,
  device: { _id: Id<"bridgeDevices">; accountId: Id<"accounts"> },
  calls: number,
  now: number,
  detail: CallDetail = {},
) {
  if (!Number.isFinite(calls) || calls <= 0) return;
  const day = utcDay(now);
  const quantity = Math.min(Math.round(calls), 1_000_000);
  const work = detail.work !== undefined && Number.isFinite(detail.work) && detail.work >= 0
    ? Math.min(Math.round(detail.work), 1_000_000)
    : undefined;
  const row = await ctx.db
    .query("bridgeDailyCalls")
    .withIndex("by_device_day", (q) => q.eq("deviceId", device._id).eq("day", day))
    .unique();
  const fields = {
    calls: (row?.calls ?? 0) + quantity,
    ...(work !== undefined ? { work: (row?.work ?? 0) + work } : {}),
    ...(detail.byPath?.length ? { callsByPath: mergeCallsByPath(row?.callsByPath ?? [], detail.byPath) } : {}),
  };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("bridgeDailyCalls", { deviceId: device._id, accountId: device.accountId, day, ...fields });
}

const PATHS_KEPT = 8;

export function mergeCallsByPath(kept: Array<{ path: string; calls: number }>, added: Array<{ path: string; calls: number }>) {
  const totals = new Map(kept.map((entry) => [entry.path, entry.calls]));
  for (const entry of added.slice(0, PATHS_KEPT)) {
    const path = entry.path.slice(0, 120);
    if (!path || !Number.isFinite(entry.calls) || entry.calls <= 0) continue;
    totals.set(path, (totals.get(path) ?? 0) + Math.min(Math.round(entry.calls), 1_000_000));
  }
  return [...totals].map(([path, calls]) => ({ path, calls }))
    .sort((left, right) => right.calls - left.calls)
    .slice(0, PATHS_KEPT);
}

async function deviceDay(ctx: Pick<QueryCtx, "db">, deviceId: Id<"bridgeDevices">, now: number) {
  return ctx.db
    .query("bridgeDailyCalls")
    .withIndex("by_device_day", (q) => q.eq("deviceId", deviceId).eq("day", utcDay(now)))
    .unique();
}

/**
 * Whether a computer waits until tomorrow with newer versions: only after a
 * heavy day in a heavy week, and never once the person let it carry on. One
 * big day by itself (a term's videos re-saved) goes through.
 */
export async function uploadsHeld(ctx: Pick<QueryCtx, "db">, deviceId: Id<"bridgeDevices">, now: number) {
  const row = await deviceDay(ctx, deviceId, now);
  if (!row || row.uploadsLifted || (row.uploadBytes ?? 0) < COMPUTER_UPLOAD_BYTES_PER_DAY) return false;
  const week = await ctx.db
    .query("bridgeDailyCalls")
    .withIndex("by_device_day", (q) => q.eq("deviceId", deviceId).gt("day", utcDay(now - 7 * DAY_MS)))
    .take(8);
  return week.reduce((sum, one) => sum + (one.uploadBytes ?? 0), 0) >= COMPUTER_UPLOAD_BYTES_PER_WEEK;
}

/** Counts bytes a computer is about to send up today. */
export async function addUploadBytes(
  ctx: MutationCtx,
  device: { _id: Id<"bridgeDevices">; accountId: Id<"accounts"> },
  bytes: number,
  now: number,
) {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  const row = await deviceDay(ctx, device._id, now);
  if (row) await ctx.db.patch(row._id, { uploadBytes: (row.uploadBytes ?? 0) + bytes });
  else await ctx.db.insert("bridgeDailyCalls", { deviceId: device._id, accountId: device.accountId, day: utcDay(now), calls: 0, uploadBytes: bytes });
}

/** Sync now: the rest goes today. */
export async function liftUploads(ctx: MutationCtx, deviceId: Id<"bridgeDevices">, now: number) {
  const row = await deviceDay(ctx, deviceId, now);
  if (row && !row.uploadsLifted && (row.uploadBytes ?? 0) >= COMPUTER_UPLOAD_BYTES_PER_DAY) await ctx.db.patch(row._id, { uploadsLifted: true });
}

/** Connector syncs this person has had in the last seven days: what decides whether automatic ones are spread out. */
export async function connectorSendsThisWeek(ctx: Pick<MutationCtx, "db">, accountId: Id<"accounts">, now: number) {
  const rows = await ctx.db
    .query("connectorDailySends")
    .withIndex("by_account_day", (q) => q.eq("accountId", accountId).gt("day", utcDay(now - 7 * DAY_MS)))
    .take(8);
  return rows.reduce((sum, row) => sum + row.sends, 0);
}

/** One cloud connector sync made for an account, counted in its row for the day. */
export async function addConnectorSend(ctx: MutationCtx, accountId: Id<"accounts">, now: number) {
  const day = utcDay(now);
  const row = await ctx.db
    .query("connectorDailySends")
    .withIndex("by_account_day", (q) => q.eq("accountId", accountId).eq("day", day))
    .unique();
  if (row) await ctx.db.patch(row._id, { sends: row.sends + 1 });
  else await ctx.db.insert("connectorDailySends", { accountId, day, sends: 1 });
}

export type CanaryLine = {
  kind: "bridge_calls" | "model_tokens" | "connector_sends" | "job_runs";
  accountId?: Id<"accounts">;
  job?: string;
  failures?: number;
  lastError?: string;
  deviceId?: Id<"bridgeDevices">;
  quantity: number;
  expected: number;
  work?: number;
  callsByPath?: Array<{ path: string; calls: number }>;
};

/** The calls a computer's own day explains. */
export function expectedCalls(work: number | undefined) {
  return work === undefined ? UNKNOWN_WORK_CALLS_PER_DAY : IDLE_CALLS_PER_DAY + CALLS_PER_FILE * work;
}

/** The computers whose calls their work does not explain, most over first. */
export function unexplainedComputers<T extends { calls: number; work?: number }>(rows: T[]) {
  return rows
    .map((row) => ({ row, expected: expectedCalls(row.work) }))
    .filter(({ row, expected }) => row.calls > expected)
    .sort((left, right) => right.row.calls / right.expected - left.row.calls / left.expected)
    .slice(0, LISTED);
}

const vJobTally = v.object({ name: v.string(), runs: v.number(), failures: v.number(), lastError: v.optional(v.string()) });

/**
 * The morning run. The day's jobs are read in queries first, a page each: a mutation that
 * read a whole day of the scheduler's table would conflict with every job
 * scheduled meanwhile, and on a busy deployment it would keep retrying.
 */
export const run = internalAction({
  args: {},
  handler: async (ctx): Promise<{ day: string; lines: number }> => {
    const now = Date.now();
    const { tallies } = await jobsSince(ctx, now - DAY_MS);
    return ctx.runMutation(internal.costCanary.record, { now, jobTallies: tallies });
  },
});

/**
 * Whether a day's lines are worth an email. An account at its AI allowance
 * stays there until the month ends, so it counts only the first time.
 */
async function unexpected(ctx: Pick<QueryCtx, "db">, day: string, lines: CanaryLine[]) {
  if (lines.some((line) => line.kind !== "model_tokens")) return true;
  if (!lines.length) return false;
  const earlier = await ctx.db
    .query("costCanaryReports")
    .withIndex("by_day", (q) => q.gte("day", `${day.slice(0, 7)}-01`).lt("day", day))
    .take(31);
  const told = new Set(earlier.flatMap((report) => report.lines.filter((line) => line.kind === "model_tokens").map((line) => line.accountId)));
  return lines.some((line) => !told.has(line.accountId));
}

export const record = internalMutation({
  args: { now: v.number(), jobTallies: v.array(vJobTally) },
  handler: async (ctx, args) => {
    const now = args.now;
    const day = utcDay(now - DAY_MS);
    const [calls, months, sends] = await Promise.all([
      ctx.db.query("bridgeDailyCalls").withIndex("by_day", (q) => q.eq("day", day)).take(5_000),
      ctx.db.query("aiUsageMonth").withIndex("by_month", (q) => q.eq("month", day.slice(0, 7))).take(10_000),
      ctx.db.query("connectorDailySends").withIndex("by_day", (q) => q.eq("day", day)).take(5_000),
    ]);
    const computers = unexplainedComputers(calls);
    const jobTallies = args.jobTallies;
    // Only the month's biggest spenders can have reached an allowance.
    const spenders = [...months].sort((left, right) => right.costMicros - left.costMicros).slice(0, 50);
    const model: CanaryLine[] = [];
    for (const row of spenders) {
      if (row.costMicros <= 0) break;
      const allowance = await allowanceMicros(ctx, row.accountId, row.schoolId);
      if (row.costMicros >= allowance) model.push({ kind: "model_tokens", accountId: row.accountId, quantity: row.costMicros, expected: allowance });
    }
    const lines: CanaryLine[] = [
      ...computers.map(({ row, expected }) => ({
        kind: "bridge_calls" as const,
        accountId: row.accountId,
        deviceId: row.deviceId,
        quantity: row.calls,
        expected,
        ...(row.work !== undefined ? { work: row.work } : {}),
        ...(row.callsByPath ? { callsByPath: row.callsByPath } : {}),
      })),
      ...model.slice(0, LISTED),
      ...sends
        .filter((row) => row.sends >= PERSON_SYNCS_PER_DAY)
        .sort((left, right) => right.sends - left.sends)
        .slice(0, LISTED)
        .map((row) => ({ kind: "connector_sends" as const, accountId: row.accountId, quantity: row.sends, expected: PERSON_SYNCS_PER_DAY })),
      // Background jobs that ran like a loop or kept failing over the last day.
      ...loopingJobs(jobTallies)
        .slice(0, LISTED)
        .map((tally) => ({
          kind: "job_runs" as const,
          job: tally.name,
          quantity: tally.runs,
          expected: JOB_RUNS_PER_DAY,
          failures: tally.failures,
          ...(tally.lastError ? { lastError: tally.lastError } : {}),
        })),
    ];
    const existing = await ctx.db.query("costCanaryReports").withIndex("by_day", (q) => q.eq("day", day)).unique();
    const jobs = jobTallies.slice(0, 8).map(({ name, runs, failures }) => ({ name, runs, failures }));
    const report = { day, lines, computers: calls.length, accounts: months.length, jobs, createdAt: now };
    if (existing) await ctx.db.replace(existing._id, report);
    else await ctx.db.insert("costCanaryReports", report);

    // Old counts and reports go; a month is enough to see a trend.
    const before = utcDay(now - KEEP_DAYS * DAY_MS);
    for (const row of await ctx.db.query("bridgeDailyCalls").withIndex("by_day", (q) => q.lt("day", before)).take(500))
      await ctx.db.delete(row._id);
    for (const row of await ctx.db.query("connectorDailySends").withIndex("by_day", (q) => q.lt("day", before)).take(500))
      await ctx.db.delete(row._id);
    for (const row of await ctx.db.query("costCanaryReports").withIndex("by_day", (q) => q.lt("day", before)).take(50))
      await ctx.db.delete(row._id);

    // Only a morning with something new to look at sends an email; a quiet one is in Superadmin.
    if (await unexpected(ctx, day, lines)) await ctx.scheduler.runAfter(0, internal.costCanary.email, { day });
    return { day, lines: lines.length };
  },
});

export const reportFor = query({
  args: {},
  handler: async (ctx) => {
    const actor = await resolveActorContext(ctx).catch(() => null);
    if (!actor?.platformOperator) return null;
    const report = await ctx.db.query("costCanaryReports").withIndex("by_day").order("desc").first();
    if (!report) return { day: null, lines: [], computers: 0, accounts: 0 };
    const lines = await Promise.all(
      report.lines.map(async (line) => {
        const [account, device] = await Promise.all([
          line.accountId ? ctx.db.get(line.accountId) : null,
          line.deviceId ? ctx.db.get(line.deviceId) : null,
        ]);
        return {
          ...line,
          account: line.job ? `Background job ${line.job}` : account?.email ?? account?.name ?? "Unknown account",
          device: device ? `${device.name} (${device.appVersion})` : null,
        };
      }),
    );
    return { day: report.day, lines, computers: report.computers, accounts: report.accounts };
  },
});

/** Everything the email shows, from the day's report and counts. */
export const digest = internalQuery({
  args: { day: v.string() },
  handler: async (ctx, args): Promise<CanaryDigest | null> => {
    const report = await ctx.db.query("costCanaryReports").withIndex("by_day", (q) => q.eq("day", args.day)).unique();
    if (!report) return null;
    const lines = await Promise.all(
      report.lines.map(async (line) => {
        const [account, device] = await Promise.all([line.accountId ? ctx.db.get(line.accountId) : null, line.deviceId ? ctx.db.get(line.deviceId) : null]);
        const who = line.job ? `Background job ${line.job}` : account?.email ?? account?.name ?? "Unknown account";
        return { who: device ? `${who}, ${device.name} (${device.appVersion})` : who, text: describe(line), kind: line.kind };
      }),
    );
    const end = Date.parse(`${args.day}T00:00:00Z`);
    const days = [];
    let reportRows: Doc<"bridgeDailyCalls">[] = [];
    for (let back = 13; back >= 0; back -= 1) {
      const day = utcDay(end - back * DAY_MS);
      const rows = await ctx.db.query("bridgeDailyCalls").withIndex("by_day", (q) => q.eq("day", day)).take(5_000);
      if (back === 0) reportRows = rows;
      days.push({ day, calls: rows.reduce((sum, row) => sum + row.calls, 0), computers: rows.length });
    }
    const busiest = [...reportRows].sort((left, right) => right.calls - left.calls).slice(0, 6);
    const computers = await Promise.all(
      busiest.map(async (row) => {
        const device = await ctx.db.get(row.deviceId);
        return { name: device?.name ?? "A computer", calls: row.calls, expected: expectedCalls(row.work) };
      }),
    );
    const months = await ctx.db.query("aiUsageMonth").withIndex("by_month", (q) => q.eq("month", args.day.slice(0, 7))).take(10_000);
    const sends = await ctx.db.query("connectorDailySends").withIndex("by_day", (q) => q.eq("day", args.day)).take(5_000);
    return {
      day: args.day,
      lines,
      days,
      computers,
      jobs: report.jobs ?? [],
      aiMonthMicros: months.reduce((sum, row) => sum + row.costMicros, 0),
      connectorSends: sends.reduce((sum, row) => sum + row.sends, 0),
      jobsFlagged: report.lines.filter((line) => line.kind === "job_runs").length,
      adminUrl: `${(process.env.SPECTRA_APP_URL ?? "https://spectra.ink").replace(/\/$/, "")}/superadmin?tab=costs`,
    };
  },
});

type Described = Pick<CanaryLine, "kind" | "quantity" | "work" | "callsByPath" | "failures" | "lastError"> & { expected?: number; median?: number };

export function describe(line: Described) {
  const n = (value: number) => Math.round(value).toLocaleString("en");
  if (line.median !== undefined && line.expected === undefined)
    return `${n(line.quantity)} (median ${n(line.median)})`;
  const expected = line.expected ?? 0;
  if (line.kind === "model_tokens")
    return `used ${Math.round((line.quantity / Math.max(1, expected)) * 100)}% of this month's AI allowance`;
  if (line.kind === "job_runs") {
    const failures = line.failures ? `, ${n(line.failures)} failed${line.lastError ? ` (last: ${line.lastError})` : ""}` : "";
    return `ran ${n(line.quantity)} times in a day${failures}`;
  }
  if (line.kind === "connector_sends")
    return `${n(line.quantity)} Notion and Google syncs, the whole daily budget`;
  const top = line.callsByPath?.slice(0, 3).map((entry) => `${entry.path} ${n(entry.calls)}`).join(", ");
  const work = line.work === undefined
    ? `more than the ${n(expected)} a day allowed when the computer does not say what it moved`
    : `for ${n(line.work)} files moved, where ${n(expected)} would explain them`;
  return `${n(line.quantity)} calls ${work}${top ? `. Most: ${top}` : ""}`;
}

export const email = internalAction({
  args: { day: v.string() },
  handler: async (ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.INVITE_FROM_EMAIL;
    const to = (process.env.SUPER_ADMIN_EMAILS ?? "").split(",").map((email) => email.trim()).find(Boolean);
    if (!apiKey || !from || !to) return null;
    const digest = await ctx.runQuery(internal.costCanary.digest, { day: args.day });
    if (!digest) return null;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: canarySubject(digest), html: renderCanaryEmail(digest) }),
    });
    if (!response.ok) console.error("[cost canary] Resend error:", await response.text());
    return null;
  },
});
