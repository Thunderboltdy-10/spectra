/*
 * The telemetry Worker's pure part (docs/workspace/06-data.md, "Convex"):
 * reading Convex's log stream, joining each call to the usage line that names
 * its person, pricing it, and summing per person and minute. No Workers APIs
 * here, so it is tested in Node.
 */

import { convexMicros, gatewayMicros } from "./rates";
import { featureOf } from "./features";

/** One Convex log stream event, as far as this Worker reads it. */
export type StreamEvent = {
  topic?: string;
  timestamp?: number;
  function?: { type?: string; path?: string; cached?: boolean; request_id?: string };
  message?: string;
  execution_time_ms?: number;
  run_reason?: string;
  usage?: {
    database_io_read_bytes?: number;
    database_io_write_bytes?: number;
    network_egress_bytes?: number;
    action_memory_used_mb?: number;
  };
  egress_bytes?: number;
};

/** The body is a JSON array; JSON lines are read too. */
export function parseStream(text: string): StreamEvent[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as unknown;
    return Array.isArray(parsed) ? (parsed.filter((item) => item && typeof item === "object") as StreamEvent[]) : [];
  }
  return trimmed.split(/\r?\n/).flatMap((line) => {
    try {
      const parsed = JSON.parse(line) as unknown;
      return parsed && typeof parsed === "object" ? [parsed as StreamEvent] : [];
    } catch {
      return [];
    }
  });
}

export const USAGE_LINE = "spectra:usage ";
export const AI_LINE = "spectra:ai ";
export const METER_LINE = "spectra:meter ";

/** Convex sends a console message as an inspected value: maybe quoted, maybe escaped. */
function lineBody(message: string, prefix: string): unknown {
  let text = message.trim();
  if ((text.startsWith("'") && text.endsWith("'")) || (text.startsWith('"') && text.endsWith('"'))) {
    text = text.slice(1, -1).replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  const at = text.indexOf(prefix);
  if (at < 0) return undefined;
  try {
    return JSON.parse(text.slice(at + prefix.length)) as unknown;
  } catch {
    return undefined;
  }
}

const safe = (value: unknown, max = 64) => (typeof value === "string" && value.length <= max ? value : undefined);
const amount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

export function usageLineOf(message: string | undefined): { person: string; school?: string } | undefined {
  if (!message?.includes(USAGE_LINE.trim())) return undefined;
  const body = lineBody(message, USAGE_LINE) as { p?: unknown; s?: unknown } | undefined;
  const person = safe(body?.p);
  if (!person) return undefined;
  const school = safe(body?.s);
  return school ? { person, school } : { person };
}

export type AiLine = {
  person: string;
  school?: string;
  model: string;
  source: "spectra" | "own_subscription";
  tokens: { input: number; cachedInput: number; output: number; reasoning: number };
  micros: number;
  reportedMicros: number;
};

export function aiLineOf(message: string | undefined): AiLine | undefined {
  if (!message?.includes(AI_LINE.trim())) return undefined;
  const body = lineBody(message, AI_LINE) as Record<string, unknown> | undefined;
  const person = safe(body?.person);
  if (!body || !person) return undefined;
  const tokens = (body.tokens ?? {}) as Record<string, unknown>;
  const school = safe(body.school);
  return {
    person,
    ...(school ? { school } : {}),
    model: safe(body.model, 120) ?? "unknown",
    source: body.source === "own_subscription" ? "own_subscription" : "spectra",
    tokens: { input: amount(tokens.input), cachedInput: amount(tokens.cachedInput), output: amount(tokens.output), reasoning: amount(tokens.reasoning) },
    micros: amount(body.micros),
    reportedMicros: amount(body.reportedMicros),
  };
}

/** What Convex meters (06): files kept, files sent, previews, live editing, AI tokens. */
export const METERS = ["storage_bytes", "bandwidth_bytes", "model_input_tokens", "model_output_tokens", "render_milliseconds", "collaboration_bytes"] as const;
/**
 * First-run milestones (08, "Activation, counted"): one line per person the
 * first time they reach each, so a sum is how many people got there.
 */
export const ACTIVATION = /^activation_[a-z0-9_]{1,48}$/;
export type MeterName = (typeof METERS)[number] | `activation_${string}`;
export type MeterLine = { person: string; school?: string; meter: MeterName; quantity: number };

export function meterLineOf(message: string | undefined): MeterLine | undefined {
  if (!message?.includes(METER_LINE.trim())) return undefined;
  const body = lineBody(message, METER_LINE) as { p?: unknown; s?: unknown; c?: unknown; q?: unknown } | undefined;
  const meter: MeterName | undefined =
    METERS.find((name) => name === body?.c) ?? (typeof body?.c === "string" && ACTIVATION.test(body.c) ? (body.c as MeterName) : undefined);
  const quantity = typeof body?.q === "number" && Number.isFinite(body.q) ? body.q : undefined;
  if (!body || !meter || quantity === undefined || quantity === 0) return undefined;
  // Storage goes down when files are removed; every other meter only counts up.
  if (quantity < 0 && meter !== "storage_bytes") return undefined;
  const school = safe(body.s);
  return { person: safe(body.p) ?? "school", ...(school ? { school } : {}), meter, quantity };
}

/**
 * A request's lines can disagree (an action knows no one; the query it runs
 * names the person). The most specific wins.
 */
export function callerRank(person: string) {
  if (person === "signed-out") return 0;
  if (person === "unresolved") return 1;
  if (person === "spectra") return 2;
  return 3;
}

/**
 * The positions of one data point's numbers, shared by writer and rollup.
 * Every point keeps raw amounts and the dollars at that day's rates (06).
 */
export const DOUBLES = [
  "calls",
  "dbReadBytes",
  "dbWriteBytes",
  "actionMbMs",
  "egressBytes",
  "executionMs",
  "micros",
  "inputTokens",
  "cachedInputTokens",
  "outputTokens",
  "reasoningTokens",
  "reportedMicros",
  "roomMs",
  "gatewayBytes",
  "quantity",
] as const;
export type Measure = (typeof DOUBLES)[number];
export type Amounts = Record<Measure, number>;
export const zeroAmounts = (): Amounts => Object.fromEntries(DOUBLES.map((name) => [name, 0])) as Amounts;

/**
 * What a point is about. `convex` points are per person and feature; `function`
 * points per Convex function, for the Speed tab; `ai` points per person and
 * model; `gateway` per person; `meter` per person, school and meter.
 */
export type Kind = "convex" | "function" | "ai" | "gateway" | "meter";

export type Point = {
  kind: Kind;
  minute: number;
  person: string;
  school: string;
  /** The feature, function path or model. */
  detail: string;
  /** "spectra" or "own_subscription"; Convex and gateway work is always Spectra's. */
  source: string;
  amounts: Amounts;
};

/** As Analytics Engine stores it: blobs and doubles in fixed positions. */
export function dataPoint(point: Point) {
  return {
    indexes: [point.person.slice(0, 96)],
    blobs: [point.kind, point.person, point.school, point.detail.slice(0, 200), point.source, String(point.minute)],
    doubles: DOUBLES.map((name) => point.amounts[name]),
  };
}

type Execution = {
  requestId: string;
  at: number;
  arrivedAt: number;
  path: string;
  type: string;
  cached: boolean;
  runReason?: string;
  amounts: Amounts;
};

/** How long an execution waits for the line that names its person. */
export const SETTLE_MS = 60_000;
/** How long a request's person is remembered for late executions. */
const REMEMBER_MS = 10 * 60_000;

const minuteOf = (at: number) => Math.floor(at / 60_000) * 60_000;

/**
 * Joins executions to usage lines by request id and sums them by minute.
 * One instance lives in each Durable Object shard; time is passed in.
 */
export type JoinerState = {
  callers: Array<[string, { person: string; school?: string; at: number }]>;
  waiting: Execution[];
  direct: Point[];
};

export class Joiner {
  private callers = new Map<string, { person: string; school?: string; at: number }>();
  private waiting: Execution[] = [];
  private direct: Point[] = [];

  state(): JoinerState {
    return { callers: [...this.callers], waiting: this.waiting, direct: this.direct };
  }

  static restore(state: JoinerState) {
    const joiner = new Joiner();
    joiner.callers = new Map(state.callers ?? []);
    joiner.waiting = state.waiting ?? [];
    joiner.direct = state.direct ?? [];
    return joiner;
  }

  get pending() {
    return this.waiting.length + this.direct.length;
  }

  ingest(events: StreamEvent[], now: number) {
    for (const event of events) {
      const requestId = event.function?.request_id;
      if (event.topic === "console") {
        const ai = aiLineOf(event.message);
        if (ai) {
          this.direct.push(aiPoint(ai, event.timestamp ?? now));
          continue;
        }
        const meter = meterLineOf(event.message);
        if (meter) {
          this.direct.push(meterPoint(meter, event.timestamp ?? now));
          continue;
        }
        const line = usageLineOf(event.message);
        if (!line || !requestId) continue;
        const known = this.callers.get(requestId);
        if (!known || callerRank(line.person) > callerRank(known.person))
          this.callers.set(requestId, { ...line, school: line.school ?? known?.school, at: now });
        else if (known.person === line.person && !known.school && line.school) known.school = line.school;
        continue;
      }
      if (event.topic === "function_execution" && requestId) {
        const usage = event.usage ?? {};
        const ms = amount(event.execution_time_ms);
        const isAction = event.function?.type === "action" || event.function?.type === "http_action";
        const raw = {
          ...zeroAmounts(),
          calls: 1,
          dbReadBytes: amount(usage.database_io_read_bytes),
          dbWriteBytes: amount(usage.database_io_write_bytes),
          actionMbMs: isAction ? amount(usage.action_memory_used_mb) * ms : 0,
          egressBytes: amount(usage.network_egress_bytes),
          executionMs: ms,
        };
        this.waiting.push({
          requestId,
          at: event.timestamp ?? now,
          arrivedAt: now,
          path: safe(event.function?.path, 200) ?? "unknown",
          type: event.function?.type ?? "unknown",
          cached: event.function?.cached === true,
          runReason: event.run_reason,
          amounts: { ...raw, micros: convexMicros(raw) },
        });
      }
    }
  }

  /** Who an execution was for once it has waited for its line. */
  private callerOf(execution: Execution) {
    const known = this.callers.get(execution.requestId);
    if (known) return { person: known.person, school: known.school ?? "" };
    // A cached query runs no code, so it writes no line.
    if (execution.cached) return { person: "cached", school: "" };
    if (execution.type === "http_action" || execution.runReason === "cron" || execution.runReason === "scheduler")
      return { person: "spectra", school: "" };
    return { person: "unattributed", school: "" };
  }

  /** The sums of every execution that has settled, and the direct points. */
  flush(now: number, { force = false } = {}): Point[] {
    const settled = force ? this.waiting : this.waiting.filter((execution) => execution.arrivedAt <= now - SETTLE_MS);
    this.waiting = force ? [] : this.waiting.filter((execution) => execution.arrivedAt > now - SETTLE_MS);
    const sums = new Map<string, Point>();
    const add = (point: Omit<Point, "amounts">, amounts: Amounts) => {
      const key = [point.kind, point.minute, point.person, point.school, point.detail, point.source].join("\u0000");
      const sum = sums.get(key) ?? { ...point, amounts: zeroAmounts() };
      for (const name of DOUBLES) sum.amounts[name] += amounts[name];
      sums.set(key, sum);
    };
    for (const execution of settled) {
      const { person, school } = this.callerOf(execution);
      const minute = minuteOf(execution.at);
      add({ kind: "convex", minute, person, school, detail: featureOf(execution.path), source: "spectra" }, execution.amounts);
      add({ kind: "function", minute, person: "", school: "", detail: execution.path, source: "spectra" }, execution.amounts);
    }
    for (const [requestId, caller] of this.callers) if (caller.at <= now - REMEMBER_MS) this.callers.delete(requestId);
    const direct = this.direct;
    this.direct = [];
    return [...sums.values(), ...direct];
  }
}

export function aiPoint(line: AiLine, at: number): Point {
  return {
    kind: "ai",
    minute: minuteOf(at),
    person: line.person,
    school: line.school ?? "",
    detail: line.model,
    source: line.source,
    amounts: {
      ...zeroAmounts(),
      calls: 1,
      micros: line.micros,
      inputTokens: line.tokens.input,
      cachedInputTokens: line.tokens.cachedInput,
      outputTokens: line.tokens.output,
      reasoningTokens: line.tokens.reasoning,
      reportedMicros: line.reportedMicros,
    },
  };
}

export function meterPoint(line: MeterLine, at: number): Point {
  return {
    kind: "meter",
    minute: minuteOf(at),
    person: line.person,
    school: line.school ?? "",
    detail: line.meter,
    source: "spectra",
    amounts: { ...zeroAmounts(), quantity: line.quantity },
  };
}

/** The gateway's sums per person and minute (06, "Everything else"). */
export type GatewaySum = { person: string; school?: string; minute: number; bytes: number; roomMs: number };

export function gatewayPoints(body: unknown): Point[] {
  if (!Array.isArray(body)) return [];
  return body.slice(0, 500).flatMap((raw) => {
    const row = raw as Partial<GatewaySum>;
    const person = safe(row.person);
    if (!person || typeof row.minute !== "number") return [];
    const amounts = { ...zeroAmounts(), gatewayBytes: amount(row.bytes), roomMs: amount(row.roomMs) };
    amounts.micros = gatewayMicros(amounts);
    return [{ kind: "gateway" as const, minute: minuteOf(row.minute), person, school: safe(row.school) ?? "", detail: "rooms", source: "spectra", amounts }];
  });
}

/** Points a shard owns: a request's events all go to one shard. */
export function shardOf(requestId: string, shards: number) {
  let hash = 0;
  for (let index = 0; index < requestId.length; index++) hash = (hash * 31 + requestId.charCodeAt(index)) | 0;
  return Math.abs(hash) % shards;
}
