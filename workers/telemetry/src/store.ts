/*
 * Where points land and how they are read back.
 *
 * Deployed, points go to Analytics Engine (3 months) and a daily job writes
 * daily totals to D1 (13 months). Locally `wrangler dev` has no Analytics
 * Engine and no SQL API, so with `LOCAL_TOTALS = "1"` points are summed
 * straight into the same D1 daily table, and page samples kept as rows.
 */

import { DOUBLES, dataPoint, type Amounts, type Point } from "./usage";
import { pagePoint, quantile, type PageSample } from "./pages";

export type Env = {
  USAGE?: AnalyticsEngineDataset;
  PAGES?: AnalyticsEngineDataset;
  DB: D1Database;
  ATTRIBUTOR: DurableObjectNamespace;
  CONVEX_LOG_SECRET?: string;
  TELEMETRY_READ_SECRET?: string;
  GATEWAY_TELEMETRY_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  LOCAL_TOTALS?: string;
  /** How often one address may send page timings; Cloudflare counts. */
  PAGE_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> };
  CF_ACCOUNT_ID?: string;
  CF_ANALYTICS_TOKEN?: string;
};

export const local = (env: Env) => env.LOCAL_TOTALS === "1";

export const column = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
export const COLUMNS = DOUBLES.map(column);

export const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (value: string) => day(Date.parse(`${value}T00:00:00Z`) + DAY_MS);
const dayStart = (value: string) => `toDateTime('${value} 00:00:00')`;

/** A row of sums, as both stores return it. */
export type DailyRow = { day?: string; kind: string; person?: string; school?: string; detail?: string; source: string } & Amounts;

export async function writePoints(env: Env, points: Point[]) {
  if (!points.length) return;
  if (!local(env)) {
    for (const point of points) env.USAGE?.writeDataPoint(dataPoint(point));
    return;
  }
  const statement = env.DB.prepare(
    `INSERT INTO usage_daily (day, kind, person, school, detail, source, ${COLUMNS.join(", ")})
      VALUES (?, ?, ?, ?, ?, ?, ${COLUMNS.map(() => "?").join(", ")})
      ON CONFLICT (day, kind, person, school, detail, source) DO UPDATE SET
      ${COLUMNS.map((name) => `${name} = ${name} + excluded.${name}`).join(", ")}`,
  );
  await env.DB.batch(
    points.map((point) =>
      statement.bind(day(point.minute), point.kind, point.person, point.school, point.detail, point.source, ...DOUBLES.map((name) => point.amounts[name])),
    ),
  );
}

export async function writePage(env: Env, sample: PageSample, at: number) {
  if (!local(env)) {
    env.PAGES?.writeDataPoint(pagePoint(sample));
    return;
  }
  await env.DB.prepare(
    "INSERT INTO page_samples (day, page, device, release, load_ms, inp_ms, slow_renders, long_task_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(day(at), sample.page, sample.device, sample.release, sample.loadMs, sample.inpMs, sample.slowRenders, sample.longTaskMs)
    .run();
}

const d1Sums = () => COLUMNS.map((name) => `SUM(${name}) AS ${name}`).join(", ");
const aeSums = () => COLUMNS.map((name, index) => `SUM(_sample_interval * double${index + 1}) AS ${name}`).join(", ");
const AE_COLUMNS: Record<string, string> = { kind: "blob1", person: "blob2", school: "blob3", detail: "blob4", source: "blob5" };

export function rowOf(raw: Record<string, unknown>): DailyRow {
  const row: Record<string, unknown> = {};
  for (const key of ["day", "kind", "person", "school", "detail", "source"]) if (raw[key] !== undefined && raw[key] !== null) row[key] = String(raw[key]);
  DOUBLES.forEach((name, index) => (row[name] = Number(raw[COLUMNS[index]!] ?? 0) || 0));
  return row as DailyRow;
}

/** Analytics Engine's SQL API; deployed only. */
async function analytics(env: Env, sql: string): Promise<Record<string, unknown>[]> {
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) return [];
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
    body: `${sql} FORMAT JSON`,
  });
  if (!response.ok) throw new Error(`Analytics Engine answered ${response.status}`);
  const body = (await response.json()) as { data?: Record<string, unknown>[] };
  return body.data ?? [];
}

export type Grouping = "kind" | "day" | "person" | "detail" | "school";
const GROUPS: Record<Grouping, string[]> = {
  kind: ["kind", "source"],
  day: ["day", "kind", "source"],
  person: ["person", "kind", "source"],
  // Convex rows' detail is their feature, AI rows' their model.
  detail: ["kind", "detail", "source"],
  school: ["school", "kind", "source"],
};

/**
 * Sums over days from D1, plus today from Analytics Engine while today has not
 * been rolled up. Function points are left out: they repeat the Convex ones.
 * Meter points are left out too: they are amounts, not costs.
 */
export async function totals(env: Env, from: string, to: string, by: Grouping, today: string): Promise<DailyRow[]> {
  if (!DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) throw new Error("Days are YYYY-MM-DD");
  const keys = GROUPS[by];
  const school = by === "person" ? ", MAX(school) AS school" : "";
  const stored = await env.DB.prepare(
    `SELECT ${keys.join(", ")}${school}, ${d1Sums()} FROM usage_daily
      WHERE day >= ? AND day <= ? AND kind NOT IN ('function', 'meter') GROUP BY ${keys.join(", ")}`,
  )
    .bind(from, to)
    .all<Record<string, unknown>>();
  const rows = (stored.results ?? []).map(rowOf);
  if (local(env) || to < today) return rows;
  if (await env.DB.prepare("SELECT day FROM rollups WHERE day = ?").bind(today).first()) return rows;
  const live = keys.filter((key) => key !== "day");
  const select = [...(keys.includes("day") ? [`'${today}' AS day`] : []), ...live.map((key) => `${AE_COLUMNS[key]} AS ${key}`)];
  const fromLive = await analytics(
    env,
    `SELECT ${select.join(", ")}${by === "person" ? ", max(blob3) AS school" : ""}, ${aeSums()} FROM spectra_usage
      WHERE timestamp >= ${dayStart(today)} AND blob1 NOT IN ('function', 'meter') GROUP BY ${live.map((key) => AE_COLUMNS[key]).join(", ")}`,
  );
  return [...rows, ...fromLive.map(rowOf)];
}

export type FunctionRow = { path: string; calls: number; dbReadBytes: number; dbWriteBytes: number; executionMs: number; micros: number };

/** Each Convex function's sums over days, for Speed (09): D1, plus today live. */
export async function functionTotals(env: Env, from: string, to: string, today: string): Promise<FunctionRow[]> {
  if (!DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) throw new Error("Days are YYYY-MM-DD");
  const stored = await env.DB.prepare(
    `SELECT detail AS path, SUM(calls) AS calls, SUM(db_read_bytes) AS read, SUM(db_write_bytes) AS write, SUM(execution_ms) AS ms, SUM(micros) AS micros
      FROM usage_daily WHERE kind = 'function' AND day >= ? AND day <= ? GROUP BY detail`,
  )
    .bind(from, to)
    .all<Record<string, unknown>>();
  let raw = stored.results ?? [];
  if (!local(env) && to >= today && !(await env.DB.prepare("SELECT day FROM rollups WHERE day = ?").bind(today).first())) {
    const at = (name: string) => DOUBLES.indexOf(name as (typeof DOUBLES)[number]) + 1;
    raw = raw.concat(
      await analytics(
        env,
        `SELECT blob4 AS path, SUM(_sample_interval * double${at("calls")}) AS calls, SUM(_sample_interval * double${at("dbReadBytes")}) AS read,
          SUM(_sample_interval * double${at("dbWriteBytes")}) AS write, SUM(_sample_interval * double${at("executionMs")}) AS ms, SUM(_sample_interval * double${at("micros")}) AS micros
          FROM spectra_usage WHERE timestamp >= ${dayStart(today)} AND blob1 = 'function' GROUP BY blob4`,
      ),
    );
  }
  const byPath = new Map<string, FunctionRow>();
  for (const row of raw) {
    const path = String(row.path ?? "");
    const entry = byPath.get(path) ?? { path, calls: 0, dbReadBytes: 0, dbWriteBytes: 0, executionMs: 0, micros: 0 };
    entry.calls += Number(row.calls) || 0;
    entry.dbReadBytes += Number(row.read) || 0;
    entry.dbWriteBytes += Number(row.write) || 0;
    entry.executionMs += Number(row.ms) || 0;
    entry.micros += Number(row.micros) || 0;
    byPath.set(path, entry);
  }
  return [...byPath.values()];
}

export type MeterRow = { day: string; person: string; school: string; meter: string; quantity: number };

const ID_PATTERN = /^[a-z0-9]{1,64}$/;

/**
 * A school's meters by day and person, or every school's by day and school
 * (`school` null), for the usage charts (09). D1, plus today live.
 */
export async function meters(env: Env, from: string, to: string, school: string | null, today: string, person: string | null = null): Promise<MeterRow[]> {
  if (!DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) throw new Error("Days are YYYY-MM-DD");
  if (school !== null && !ID_PATTERN.test(school)) throw new Error("A school id is letters and digits");
  // One person is read inside their school only.
  if (person !== null && (school === null || !ID_PATTERN.test(person))) throw new Error("A person is read within a school");
  const who = school === null ? "'' AS person, school" : "person, school";
  const group = school === null ? "day, school, meter" : "day, person, school, meter";
  // Live editing is the gateway's bytes (06): its points read as the collaboration meter.
  const stored = await env.DB.prepare(
    `SELECT day, ${who}, CASE WHEN kind = 'gateway' THEN 'collaboration_bytes' ELSE detail END AS meter,
      SUM(CASE WHEN kind = 'gateway' THEN gateway_bytes ELSE quantity END) AS quantity FROM usage_daily
      WHERE kind IN ('meter', 'gateway') AND day >= ? AND day <= ?${school === null ? "" : " AND school = ?"}${person === null ? "" : " AND person = ?"} GROUP BY ${group}`,
  )
    .bind(...(school === null ? [from, to] : person === null ? [from, to, school] : [from, to, school, person]))
    .all<Record<string, unknown>>();
  const rowOfMeter = (raw: Record<string, unknown>): MeterRow => ({
    day: String(raw.day ?? today),
    person: String(raw.person ?? ""),
    school: String(raw.school ?? ""),
    meter: String(raw.meter ?? ""),
    quantity: Number(raw.quantity ?? 0) || 0,
  });
  const rows = (stored.results ?? []).map(rowOfMeter);
  if (local(env) || to < today) return rows;
  if (await env.DB.prepare("SELECT day FROM rollups WHERE day = ?").bind(today).first()) return rows;
  const quantityAt = DOUBLES.indexOf("quantity") + 1;
  const bytesAt = DOUBLES.indexOf("gatewayBytes") + 1;
  const live = await analytics(
    env,
    `SELECT '${today}' AS day, ${school === null ? "'' AS person" : "blob2 AS person"}, blob3 AS school,
      if(blob1 = 'gateway', 'collaboration_bytes', blob4) AS meter,
      SUM(_sample_interval * if(blob1 = 'gateway', double${bytesAt}, double${quantityAt})) AS quantity FROM spectra_usage
      WHERE timestamp >= ${dayStart(today)} AND blob1 IN ('meter', 'gateway')${school === null ? "" : ` AND blob3 = '${school}'`}${person === null ? "" : ` AND blob2 = '${person}'`}
      GROUP BY ${school === null ? "school, meter" : "person, school, meter"}`,
  );
  return [...rows, ...live.map(rowOfMeter)];
}

/** The daily job: a day's points into D1. */
export async function rollUp(env: Env, target: string, now: number) {
  if (local(env)) return { rows: 0 };
  const rows = await analytics(
    env,
    `SELECT blob1 AS kind, blob2 AS person, blob3 AS school, blob4 AS detail, blob5 AS source, ${aeSums()}
      FROM spectra_usage WHERE timestamp >= ${dayStart(target)} AND timestamp < ${dayStart(nextDay(target))}
      GROUP BY blob1, blob2, blob3, blob4, blob5`,
  );
  const insert = env.DB.prepare(
    `INSERT OR REPLACE INTO usage_daily (day, kind, person, school, detail, source, ${COLUMNS.join(", ")})
      VALUES (?, ?, ?, ?, ?, ?, ${COLUMNS.map(() => "?").join(", ")})`,
  );
  const statements = rows.map((raw) => {
    const row = rowOf(raw);
    return insert.bind(target, row.kind, row.person ?? "", row.school ?? "", row.detail ?? "", row.source, ...DOUBLES.map((name) => row[name]));
  });
  for (let start = 0; start < statements.length; start += 500) await env.DB.batch(statements.slice(start, start + 500));
  const pages = await analytics(
    env,
    `SELECT blob1 AS page, blob2 AS device, SUM(_sample_interval) AS views,
      quantileExactWeighted(0.5)(double1, _sample_interval) AS load_p50, quantileExactWeighted(0.95)(double1, _sample_interval) AS load_p95,
      quantileExactWeighted(0.5)(double2, _sample_interval) AS inp_p50, quantileExactWeighted(0.95)(double2, _sample_interval) AS inp_p95,
      SUM(_sample_interval * double3) AS slow_renders
      FROM spectra_pages WHERE timestamp >= ${dayStart(target)} AND timestamp < ${dayStart(nextDay(target))} GROUP BY blob1, blob2`,
  );
  const page = env.DB.prepare(
    "INSERT OR REPLACE INTO pages_daily (day, page, device, views, load_p50, load_p95, inp_p50, inp_p95, slow_renders) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  if (pages.length)
    await env.DB.batch(
      pages.map((row) =>
        page.bind(
          target,
          String(row.page),
          String(row.device),
          Number(row.views) || 0,
          Number(row.load_p50) || 0,
          Number(row.load_p95) || 0,
          Number(row.inp_p50) || 0,
          Number(row.inp_p95) || 0,
          Number(row.slow_renders) || 0,
        ),
      ),
    );
  await env.DB.prepare("INSERT OR REPLACE INTO rollups (day, finished_at, rows) VALUES (?, ?, ?)").bind(target, now, rows.length).run();
  return { rows: rows.length };
}

/** Daily totals are kept 13 months; local samples 3. */
export async function expire(env: Env, now: number) {
  const keep = day(now - 396 * DAY_MS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM usage_daily WHERE day < ?").bind(keep),
    env.DB.prepare("DELETE FROM pages_daily WHERE day < ?").bind(keep),
    env.DB.prepare("DELETE FROM rollups WHERE day < ?").bind(keep),
    env.DB.prepare("DELETE FROM page_samples WHERE day < ?").bind(day(now - 92 * DAY_MS)),
  ]);
}

export type PageRow = { page: string; device: string; views: number; loadP50: number; loadP95: number; inpP50: number; inpP95: number; slowRenders: number };

/** Page timings over days: daily rows deployed, samples locally. */
export async function pageTimings(env: Env, from: string, to: string): Promise<PageRow[]> {
  if (!local(env)) {
    const result = await env.DB.prepare(
      `SELECT page, device, SUM(views) AS views, MAX(load_p50) AS load_p50, MAX(load_p95) AS load_p95, MAX(inp_p50) AS inp_p50,
        MAX(inp_p95) AS inp_p95, SUM(slow_renders) AS slow_renders FROM pages_daily WHERE day >= ? AND day <= ? GROUP BY page, device`,
    )
      .bind(from, to)
      .all<Record<string, number | string>>();
    return (result.results ?? []).map((row) => ({
      page: String(row.page),
      device: String(row.device),
      views: Number(row.views),
      loadP50: Number(row.load_p50),
      loadP95: Number(row.load_p95),
      inpP50: Number(row.inp_p50),
      inpP95: Number(row.inp_p95),
      slowRenders: Number(row.slow_renders),
    }));
  }
  const result = await env.DB.prepare("SELECT page, device, load_ms, inp_ms, slow_renders FROM page_samples WHERE day >= ? AND day <= ? LIMIT 50000")
    .bind(from, to)
    .all<{ page: string; device: string; load_ms: number; inp_ms: number; slow_renders: number }>();
  const groups = new Map<string, { page: string; device: string; load: number[]; inp: number[]; slow: number }>();
  for (const row of result.results ?? []) {
    const key = `${row.page}\u0000${row.device}`;
    const group = groups.get(key) ?? { page: row.page, device: row.device, load: [], inp: [], slow: 0 };
    group.load.push(row.load_ms);
    group.inp.push(row.inp_ms);
    group.slow += row.slow_renders;
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const load = group.load.sort((a, b) => a - b);
    const inp = group.inp.sort((a, b) => a - b);
    return {
      page: group.page,
      device: group.device,
      views: load.length,
      loadP50: quantile(load, 0.5),
      loadP95: quantile(load, 0.95),
      inpP50: quantile(inp, 0.5),
      inpP95: quantile(inp, 0.95),
      slowRenders: group.slow,
    };
  });
}

export type Bill = { month: string; service: string; micros: number; enteredAt: number };

export async function bills(env: Env, months: string[]): Promise<Bill[]> {
  if (!months.length) return [];
  const result = await env.DB.prepare(`SELECT month, service, micros, entered_at FROM bills WHERE month IN (${months.map(() => "?").join(", ")})`)
    .bind(...months)
    .all<{ month: string; service: string; micros: number; entered_at: number }>();
  return (result.results ?? []).map((row) => ({ month: row.month, service: row.service, micros: row.micros, enteredAt: row.entered_at }));
}

export async function saveBill(env: Env, bill: Bill) {
  await env.DB.prepare("INSERT OR REPLACE INTO bills (month, service, micros, entered_at) VALUES (?, ?, ?, ?)")
    .bind(bill.month, bill.service, bill.micros, bill.enteredAt)
    .run();
}
