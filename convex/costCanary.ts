import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation, internalQuery, query } from "./functions";
import { resolveActorContext } from "./identityShared";
import { COMPUTER_UPLOAD_BYTES_PER_DAY } from "../shared/sync-protocol";

/**
 * The daily cost canary. Each morning it lists the computers and accounts that
 * used ten times the median or more the day before, so a bug that makes one
 * computer ask Spectra all day is one line in the operator's console (and one
 * email, when email is set up) the first morning, not a bill at the month's end.
 *
 * Computers count their own calls and send the count with their health report
 * (Spectra for desktop 0.2.5 and later); accounts are measured by model tokens
 * (this month's so far, from aiUsageMonth: meters are log lines now, 06) and
 * by the cloud connector syncs (Notion, Google) made for them.
 */

const OUTLIER_TIMES = 10;
/** Below these, ten times the median is still nothing worth a look. */
const BRIDGE_CALLS_FLOOR = 2_000;
const MODEL_TOKENS_FLOOR = 2_000_000;
const CONNECTOR_SENDS_FLOOR = 1_000;
const LISTED = 20;
const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

function utcDay(at: number) {
  return new Date(at).toISOString().slice(0, 10);
}

/** Adds what a computer reported to its count for the day, in a row of its own. */
export async function addBridgeCalls(
  ctx: MutationCtx,
  device: { _id: Id<"bridgeDevices">; accountId: Id<"accounts"> },
  calls: number,
  now: number,
) {
  if (!Number.isFinite(calls) || calls <= 0) return;
  const day = utcDay(now);
  const quantity = Math.min(Math.round(calls), 1_000_000);
  const row = await ctx.db
    .query("bridgeDailyCalls")
    .withIndex("by_device_day", (q) => q.eq("deviceId", device._id).eq("day", day))
    .unique();
  if (row) await ctx.db.patch(row._id, { calls: row.calls + quantity });
  else await ctx.db.insert("bridgeDailyCalls", { deviceId: device._id, accountId: device.accountId, day, calls: quantity });
}

async function deviceDay(ctx: Pick<QueryCtx, "db">, deviceId: Id<"bridgeDevices">, now: number) {
  return ctx.db
    .query("bridgeDailyCalls")
    .withIndex("by_device_day", (q) => q.eq("deviceId", deviceId).eq("day", utcDay(now)))
    .unique();
}

/** Whether a computer has sent its day's bytes and the person hasn't let it carry on. */
export async function uploadsHeld(ctx: Pick<QueryCtx, "db">, deviceId: Id<"bridgeDevices">, now: number) {
  const row = await deviceDay(ctx, deviceId, now);
  return Boolean(row && !row.uploadsLifted && (row.uploadBytes ?? 0) >= COMPUTER_UPLOAD_BYTES_PER_DAY);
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

/** One cloud connector sync made for an account, counted in its row for the day. */
/** Connector syncs this person has had today: the person's daily budget reads it. */
export async function connectorSendsToday(ctx: Pick<MutationCtx, "db">, accountId: Id<"accounts">, now: number) {
  const row = await ctx.db
    .query("connectorDailySends")
    .withIndex("by_account_day", (q) => q.eq("accountId", accountId).eq("day", utcDay(now)))
    .unique();
  return row?.sends ?? 0;
}

export async function addConnectorSend(ctx: MutationCtx, accountId: Id<"accounts">, now: number) {
  const day = utcDay(now);
  const row = await ctx.db
    .query("connectorDailySends")
    .withIndex("by_account_day", (q) => q.eq("accountId", accountId).eq("day", day))
    .unique();
  if (row) await ctx.db.patch(row._id, { sends: row.sends + 1 });
  else await ctx.db.insert("connectorDailySends", { accountId, day, sends: 1 });
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export type CanaryLine = {
  kind: "bridge_calls" | "model_tokens" | "connector_sends";
  accountId: Id<"accounts">;
  deviceId?: Id<"bridgeDevices">;
  quantity: number;
  median: number;
};

export function outliers<T extends { quantity: number }>(rows: T[], floor: number) {
  const typical = median(rows.map((row) => row.quantity));
  return {
    median: typical,
    rows: rows
      .filter((row) => row.quantity >= floor && row.quantity >= typical * OUTLIER_TIMES)
      .sort((left, right) => right.quantity - left.quantity)
      .slice(0, LISTED),
  };
}

export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const day = utcDay(now - DAY_MS);
    const [calls, months, sends] = await Promise.all([
      ctx.db.query("bridgeDailyCalls").withIndex("by_day", (q) => q.eq("day", day)).take(5_000),
      ctx.db.query("aiUsageMonth").withIndex("by_month", (q) => q.eq("month", day.slice(0, 7))).take(10_000),
      ctx.db.query("connectorDailySends").withIndex("by_day", (q) => q.eq("day", day)).take(5_000),
    ]);
    const bridge = outliers(calls.map((row) => ({ ...row, quantity: row.calls })), BRIDGE_CALLS_FLOOR);
    const tokens = new Map<Id<"accounts">, number>();
    for (const row of months)
      tokens.set(row.accountId, row.tokens.input + row.tokens.cachedInput + row.tokens.output + row.tokens.reasoning);
    const model = outliers([...tokens].map(([accountId, quantity]) => ({ accountId, quantity })), MODEL_TOKENS_FLOOR);
    const connectors = outliers(sends.map((row) => ({ accountId: row.accountId, quantity: row.sends })), CONNECTOR_SENDS_FLOOR);
    const lines: CanaryLine[] = [
      ...bridge.rows.map((row) => ({ kind: "bridge_calls" as const, accountId: row.accountId, deviceId: row.deviceId, quantity: row.quantity, median: bridge.median })),
      ...model.rows.map((row) => ({ kind: "model_tokens" as const, accountId: row.accountId, quantity: row.quantity, median: model.median })),
      ...connectors.rows.map((row) => ({ kind: "connector_sends" as const, accountId: row.accountId, quantity: row.quantity, median: connectors.median })),
    ];
    const existing = await ctx.db.query("costCanaryReports").withIndex("by_day", (q) => q.eq("day", day)).unique();
    const report = { day, lines, computers: calls.length, accounts: tokens.size, createdAt: now };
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

    if (lines.length) await ctx.scheduler.runAfter(0, internal.costCanary.email, { day });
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
          ctx.db.get(line.accountId),
          line.deviceId ? ctx.db.get(line.deviceId) : null,
        ]);
        return {
          ...line,
          account: account?.email ?? account?.name ?? "Unknown account",
          device: device ? `${device.name} (${device.appVersion})` : null,
        };
      }),
    );
    return { day: report.day, lines, computers: report.computers, accounts: report.accounts };
  },
});

/** The lines of a day's report, named, for the email. */
export const linesForEmail = internalQuery({
  args: { day: v.string() },
  handler: async (ctx, args) => {
    const report = await ctx.db.query("costCanaryReports").withIndex("by_day", (q) => q.eq("day", args.day)).unique();
    if (!report) return [];
    return Promise.all(
      report.lines.map(async (line) => {
        const [account, device] = await Promise.all([ctx.db.get(line.accountId), line.deviceId ? ctx.db.get(line.deviceId) : null]);
        const who = account?.email ?? account?.name ?? "Unknown account";
        return { kind: line.kind, quantity: line.quantity, median: line.median, who: device ? `${who}, ${device.name} (${device.appVersion})` : who };
      }),
    );
  },
});

function describe(line: { kind: CanaryLine["kind"]; quantity: number; median: number }) {
  const what = line.kind === "bridge_calls" ? "calls from one computer"
    : line.kind === "connector_sends" ? "Notion and Google syncs" : "model tokens";
  return `${line.quantity.toLocaleString("en")} ${what} (median ${Math.round(line.median).toLocaleString("en")})`;
}

export const email = internalAction({
  args: { day: v.string() },
  handler: async (ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.INVITE_FROM_EMAIL;
    const to = (process.env.SUPER_ADMIN_EMAILS ?? "").split(",").map((email) => email.trim()).find(Boolean);
    if (!apiKey || !from || !to) return null;
    const lines = await ctx.runQuery(internal.costCanary.linesForEmail, { day: args.day });
    if (!lines.length) return null;
    const items = lines.map((line) => `<li>${escape(line.who)}: ${escape(describe(line))}</li>`).join("");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `Spectra cost canary: ${lines.length} to look at on ${args.day}`,
        html: `<p>These used ten times the median or more on ${args.day}. Superadmin lists them too.</p><ul>${items}</ul>`,
      }),
    });
    if (!response.ok) console.error("[cost canary] Resend error:", await response.text());
    return null;
  },
});

function escape(text: string) {
  return text.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
}
