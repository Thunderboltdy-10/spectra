/*
 * Spectra's telemetry Worker (docs/workspace/06-data.md, "What it costs,
 * measured"). Usage, costs and timings live here, in Cloudflare, not in Convex.
 *
 *   POST /convex   Convex's log stream (signed): calls joined to their person
 *   POST /pages    sampled page timings from the app
 *   POST /gateway  the collaboration gateway's sums per person and minute
 *   GET  /costs    the Costs tab's numbers, with a read token from Convex
 *   GET  /meters   a school's usage meters by day and person (or every school's)
 *   GET  /activation  how many people reached each first-run milestone
 *   GET  /page-timings  page timings, with a read token
 *   POST /bills    a month's bill for a service, with a read token
 *
 * A daily job rolls yesterday's points into D1 and drops what is past 13 months.
 */

import { DurableObject } from "cloudflare:workers";
import { Joiner, gatewayPoints, parseStream, shardOf, type JoinerState, type Point, type StreamEvent } from "./usage";
import { pageSampleOf } from "./pages";
import { costsReport, monthsOf, speedReport } from "./costs";
import { activationCounts, meterSeries } from "./meters";
import { bills, day, expire, functionTotals, local, meters, pageTimings, rollUp, saveBill, totals, writePage, writePoints, type Env } from "./store";
import { sameSecret, verifyStreamSignature, verifyToken, type TokenScope } from "./token";

const SHARDS = 8;
/** Analytics Engine takes at most 250 points per invocation. */
const POINTS_PER_ALARM = 240;
const ALARM_MS = 30_000;
const MAX_BODY = 4_000_000;
/** A page sends a few numbers, and anyone can call that route. */
const MAX_PAGE_BODY = 10_000;
const DAY_MS = 86_400_000;

/** One shard of the join: every event of a request reaches the same one. */
export class Attributor extends DurableObject<Env> {
  private joiner = new Joiner();
  private queued: Point[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // An evicted shard picks up what it was holding.
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<JoinerState & { queued?: Point[] }>("state");
      if (saved) {
        this.joiner = Joiner.restore(saved);
        this.queued = saved.queued ?? [];
      }
    });
  }

  private async save() {
    await this.ctx.storage.put("state", { ...this.joiner.state(), queued: this.queued });
  }

  async ingest(events: StreamEvent[]) {
    this.joiner.ingest(events, Date.now());
    await this.save();
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + ALARM_MS);
  }

  async alarm() {
    this.queued.push(...this.joiner.flush(Date.now()));
    const batch = this.queued.splice(0, POINTS_PER_ALARM);
    await writePoints(this.env, batch);
    await this.save();
    if (this.queued.length) await this.ctx.storage.setAlarm(Date.now() + 1_000);
    else if (this.joiner.pending) await this.ctx.storage.setAlarm(Date.now() + ALARM_MS);
  }
}

function cors(env: Env, request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  // Running locally, every local instance's app may read and send.
  const localApp = local(env) && /^http:\/\/localhost:\d{2,5}$/.test(origin);
  if (!origin || !(allowed.includes(origin) || localApp)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const json = (body: unknown, status: number, headers: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

async function readBody(request: Request, max = MAX_BODY) {
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > max) return null;
  const text = await request.text();
  return text.length > max ? null : text;
}

async function scopeOf(env: Env, request: Request): Promise<TokenScope | null> {
  const header = request.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !env.TELEMETRY_READ_SECRET) return null;
  return verifyToken(env.TELEMETRY_READ_SECRET, token, Date.now());
}

async function convexStream(env: Env, request: Request) {
  const body = await readBody(request);
  if (body === null) return new Response("Too large", { status: 413 });
  if (!env.CONVEX_LOG_SECRET || !(await verifyStreamSignature(env.CONVEX_LOG_SECRET, body, request.headers.get("x-webhook-signature"))))
    return new Response("Unsigned", { status: 401 });
  const events = parseStream(body);
  // Convex recommends refusing old batches as replays.
  const first = events[0]?.timestamp;
  if (typeof first === "number" && Math.abs(Date.now() - first) > 60 * 60_000) return new Response("Stale", { status: 400 });
  const shards = new Map<number, StreamEvent[]>();
  for (const event of events) {
    const requestId = event.function?.request_id;
    if (!requestId || (event.topic !== "console" && event.topic !== "function_execution")) continue;
    const shard = shardOf(requestId, SHARDS);
    shards.set(shard, [...(shards.get(shard) ?? []), event]);
  }
  await Promise.all(
    [...shards].map(([shard, batch]) => {
      const stub = env.ATTRIBUTOR.get(env.ATTRIBUTOR.idFromName(`shard-${shard}`)) as unknown as { ingest(events: StreamEvent[]): Promise<void> };
      return stub.ingest(batch);
    }),
  );
  return new Response(null, { status: 204 });
}

function range(url: URL, now: number) {
  const today = day(now);
  const to = url.searchParams.get("to") ?? today;
  const from = url.searchParams.get("from") ?? `${today.slice(0, 7)}-01`;
  return { from, to: to > today ? today : to, today };
}

async function costs(env: Env, url: URL, headers: Record<string, string>) {
  const now = Date.now();
  const { from, to, today } = range(url, now);
  const [byKind, byPerson, byDay, byDetail, bySchool, monthBills, first] = await Promise.all([
    totals(env, from, to, "kind", today),
    totals(env, from, to, "person", today),
    totals(env, from, to, "day", today),
    totals(env, from, to, "detail", today),
    totals(env, from, to, "school", today),
    bills(env, monthsOf(from, to)),
    env.DB.prepare("SELECT MIN(day) AS day FROM usage_daily").first<{ day: string | null }>(),
  ]);
  return json(costsReport({ from, to, byKind, byPerson, byDay, byDetail, bySchool, bills: monthBills, measuredFrom: first?.day ?? null }), 200, headers);
}

const SERVICES = new Set(["convex", "ai", "fly", "workers", "vercel", "r2", "resend"]);

async function bill(env: Env, request: Request, headers: Record<string, string>) {
  const body = (await request.json().catch(() => null)) as { month?: unknown; service?: unknown; dollars?: unknown } | null;
  const month = typeof body?.month === "string" && /^\d{4}-\d{2}$/.test(body.month) ? body.month : null;
  const service = typeof body?.service === "string" && SERVICES.has(body.service) ? body.service : null;
  const dollars = typeof body?.dollars === "number" && Number.isFinite(body.dollars) && body.dollars >= 0 && body.dollars < 10_000_000 ? body.dollars : null;
  if (!month || !service || dollars === null) return json({ error: "A month, a service and an amount are needed." }, 400, headers);
  await saveBill(env, { month, service, micros: Math.round(dollars * 1_000_000), enteredAt: Date.now() });
  return json({ ok: true }, 200, headers);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const headers = cors(env, request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      if (request.method === "POST" && url.pathname === "/convex") return await convexStream(env, request);
      if (request.method === "POST" && url.pathname === "/pages") {
        // Open to anyone, so a flood stops here. A whole school behind one address stays far below it.
        const from = await env.PAGE_LIMIT?.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
        if (from && !from.success) return new Response(null, { status: 429, headers });
        const body = await readBody(request, MAX_PAGE_BODY);
        const sample = body ? pageSampleOf(JSON.parse(body)) : null;
        if (!sample) return new Response(null, { status: 400, headers });
        await writePage(env, sample, Date.now());
        return new Response(null, { status: 204, headers });
      }
      if (request.method === "POST" && url.pathname === "/gateway") {
        const header = request.headers.get("Authorization") ?? "";
        if (!env.GATEWAY_TELEMETRY_SECRET || !sameSecret(header, `Bearer ${env.GATEWAY_TELEMETRY_SECRET}`)) return new Response("Unsigned", { status: 401 });
        const body = await readBody(request);
        await writePoints(env, body ? gatewayPoints(JSON.parse(body)) : []);
        return new Response(null, { status: 204 });
      }
      if (request.method === "GET" && url.pathname === "/activation") {
        const scope = await scopeOf(env, request);
        const school = url.searchParams.get("school") ?? "";
        if (!scope || (scope !== "superadmin" && scope !== `school:${school}`)) return json({ error: "Sign in again to see usage." }, 401, headers);
        const { from, to, today } = range(url, Date.now());
        return json({ from, to, reached: activationCounts(await meters(env, from, to, school || null, today)) }, 200, headers);
      }
      if (request.method === "GET" && url.pathname === "/meters") {
        const scope = await scopeOf(env, request);
        const school = url.searchParams.get("school") ?? "";
        // A school's token reads that school only; every school is the superadmin's.
        if (!scope || (scope !== "superadmin" && scope !== `school:${school}`)) return json({ error: "Sign in again to see usage." }, 401, headers);
        const { from, to, today } = range(url, Date.now());
        const person = url.searchParams.get("person") || null;
        const first = await env.DB.prepare("SELECT MIN(day) AS day FROM usage_daily WHERE kind IN ('meter', 'gateway')").first<{ day: string | null }>();
        return json(meterSeries({ from, to, rows: await meters(env, from, to, school || null, today, person), measuredFrom: first?.day ?? null }), 200, headers);
      }
      if (url.pathname === "/costs" || url.pathname === "/page-timings" || url.pathname === "/bills" || url.pathname === "/speed") {
        if ((await scopeOf(env, request)) !== "superadmin") return json({ error: "Sign in again to see costs." }, 401, headers);
        if (request.method === "GET" && url.pathname === "/costs") return await costs(env, url, headers);
        if (request.method === "GET" && url.pathname === "/page-timings") {
          const { from, to } = range(url, Date.now());
          return json({ from, to, pages: await pageTimings(env, from, to) }, 200, headers);
        }
        if (request.method === "POST" && url.pathname === "/bills") return await bill(env, request, headers);
        if (request.method === "GET" && url.pathname === "/speed") {
          const { from, to, today } = range(url, Date.now());
          const [functions, pages, rooms] = await Promise.all([
            functionTotals(env, from, to, today),
            pageTimings(env, from, to),
            totals(env, from, to, "kind", today),
          ]);
          return json({ from, to, ...speedReport(functions), pages, rooms: rooms.filter((row) => row.kind === "gateway").reduce((sum, row) => ({ roomMs: sum.roomMs + row.roomMs, bytes: sum.bytes + row.gatewayBytes, micros: sum.micros + row.micros }), { roomMs: 0, bytes: 0, micros: 0 }) }, 200, headers);
        }
      }
      if (url.pathname === "/health") return json({ ok: true, local: local(env) }, 200, headers);
      return new Response("Not found", { status: 404, headers });
    } catch (error) {
      console.error(error);
      return json({ error: "The telemetry Worker failed; try again." }, 500, headers);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env) {
    const now = Date.now();
    const yesterday = day(now - DAY_MS);
    const done = await env.DB.prepare("SELECT day FROM rollups WHERE day >= ?").bind(day(now - 3 * DAY_MS)).all<{ day: string }>();
    const rolled = new Set((done.results ?? []).map((row) => row.day));
    // A missed night is caught up the next one.
    for (const target of [day(now - 2 * DAY_MS), yesterday]) if (!rolled.has(target)) await rollUp(env, target, now);
    await expire(env, now);
  },
};
