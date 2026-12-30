import { describe, expect, it, vi } from "vitest";
import { Joiner, SETTLE_MS, aiLineOf, gatewayPoints, meterLineOf, parseStream, shardOf, usageLineOf, type StreamEvent } from "./usage";
import { activationCounts, meterSeries } from "./meters";
import { CONVEX_RATES, convexMicros } from "./rates";
import { featureOf } from "./features";
import { signToken, verifyStreamSignature, verifyToken } from "./token";
import { costsReport, monthsOf, speedReport } from "./costs";
import { pageSampleOf } from "./pages";
import { zeroAmounts } from "./usage";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const at = Date.UTC(2026, 10, 28, 12, 0, 30);

const execution = (requestId: string, path: string, extra: Partial<StreamEvent> = {}): StreamEvent => ({
  topic: "function_execution",
  timestamp: at,
  function: { type: "query", path, request_id: requestId },
  execution_time_ms: 12,
  usage: { database_io_read_bytes: 4_000, database_io_write_bytes: 0, network_egress_bytes: 1_000 },
  ...extra,
});

const line = (requestId: string, body: object, quoted = false): StreamEvent => {
  const text = `spectra:usage ${JSON.stringify(body)}`;
  return { topic: "console", timestamp: at, function: { request_id: requestId }, message: quoted ? `'${text}'` : text };
};

describe("the Convex log stream", () => {
  it("reads a JSON array and JSON lines", () => {
    expect(parseStream(JSON.stringify([{ topic: "console" }, { topic: "function_execution" }]))).toHaveLength(2);
    expect(parseStream(`{"topic":"console"}\n{"topic":"verification"}\nnot json`)).toHaveLength(2);
    expect(parseStream("")).toEqual([]);
  });

  it("reads usage lines as Convex inspects them", () => {
    expect(usageLineOf('spectra:usage {"p":"acc1","s":"sch1"}')).toEqual({ person: "acc1", school: "sch1" });
    expect(usageLineOf(`'spectra:usage {"p":"acc1"}'`)).toEqual({ person: "acc1" });
    expect(usageLineOf("something else")).toBeUndefined();
    expect(usageLineOf('spectra:usage {"p":5}')).toBeUndefined();
    const ai = aiLineOf('spectra:ai {"person":"acc1","model":"gpt-6-luna","source":"spectra","tokens":{"input":100,"output":20},"micros":40,"reportedMicros":38}');
    expect(ai).toMatchObject({ person: "acc1", model: "gpt-6-luna", micros: 40, tokens: { input: 100, cachedInput: 0, output: 20, reasoning: 0 } });
  });
});

describe("joining calls to people", () => {
  it("prices a call and gives it to the person its line names, once it settles", () => {
    const joiner = new Joiner();
    joiner.ingest([execution("r1", "orgTree:children"), line("r1", { p: "acc1", s: "sch1" })], at);
    expect(joiner.flush(at)).toEqual([]);
    const points = joiner.flush(at + SETTLE_MS);
    const person = points.find((point) => point.kind === "convex")!;
    expect(person).toMatchObject({ person: "acc1", school: "sch1", detail: "library", minute: Date.UTC(2026, 10, 28, 12, 0) });
    expect(person.amounts.calls).toBe(1);
    expect(person.amounts.dbReadBytes).toBe(4_000);
    expect(person.amounts.micros).toBeCloseTo((CONVEX_RATES.perCall + 4_000 * CONVEX_RATES.perDbByte + 1_000 * CONVEX_RATES.perEgressByte) * 1e6);
    expect(points.find((point) => point.kind === "function")).toMatchObject({ detail: "orgTree:children", person: "" });
    expect(joiner.pending).toBe(0);
  });

  it("takes the most specific line of a request: an action's nested query names the person", () => {
    const joiner = new Joiner();
    joiner.ingest(
      [
        line("r2", { p: "unresolved" }),
        execution("r2", "spectraRuns:start", { function: { type: "action", path: "spectraRuns:start", request_id: "r2" }, usage: { action_memory_used_mb: 128 } }),
        line("r2", { p: "acc2", s: "sch2" }),
        execution("r2", "spectraRuns:context"),
      ],
      at,
    );
    const points = joiner.flush(at + SETTLE_MS).filter((point) => point.kind === "convex");
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ person: "acc2", school: "sch2", detail: "ai_chat" });
    expect(points[0]!.amounts.calls).toBe(2);
    expect(points[0]!.amounts.actionMbMs).toBe(128 * 12);
  });

  it("counts system work as Spectra, cached queries apart, and the rest as unattributed", () => {
    const joiner = new Joiner();
    joiner.ingest(
      [
        execution("r3", "sweeper:pass", { run_reason: "scheduler" }),
        execution("r4", "orgTree:children", { function: { type: "query", path: "orgTree:children", cached: true, request_id: "r4" } }),
        execution("r5", "orgTree:children"),
        execution("r6", "POST /notion", { function: { type: "http_action", path: "POST /notion", request_id: "r6" } }),
      ],
      at,
    );
    const people = joiner
      .flush(at, { force: true })
      .filter((point) => point.kind === "convex")
      .map((point) => point.person)
      .sort();
    expect(people).toEqual(["cached", "spectra", "spectra", "unattributed"]);
  });

  it("keeps AI lines as their own points", () => {
    const joiner = new Joiner();
    joiner.ingest(
      [{ topic: "console", timestamp: at, function: { request_id: "r7" }, message: 'spectra:ai {"person":"acc1","model":"m","source":"own_subscription","tokens":{"input":10},"micros":5}' }],
      at,
    );
    expect(joiner.flush(at)).toEqual([expect.objectContaining({ kind: "ai", source: "own_subscription", person: "acc1" })]);
  });

  it("keeps meter lines as points for the usage charts", () => {
    const joiner = new Joiner();
    joiner.ingest(
      [{ topic: "console", timestamp: at, function: { request_id: "r8" }, message: `'spectra:meter {"p":"acc1","s":"sch1","c":"storage_bytes","q":-400}'` }],
      at,
    );
    expect(joiner.flush(at)).toEqual([
      expect.objectContaining({ kind: "meter", person: "acc1", school: "sch1", detail: "storage_bytes", amounts: expect.objectContaining({ quantity: -400, micros: 0 }) }),
    ]);
    // Only storage goes down; unknown meters and empty amounts are dropped.
    expect(meterLineOf('spectra:meter {"p":"acc1","c":"model_input_tokens","q":-5}')).toBeUndefined();
    expect(meterLineOf('spectra:meter {"p":"acc1","c":"secret_meter","q":5}')).toBeUndefined();
    // First-run milestones pass as activation_ lines; odd names do not.
    expect(meterLineOf('spectra:meter {"p":"acc1","c":"activation_first_add","q":1}')).toEqual({ person: "acc1", meter: "activation_first_add", quantity: 1 });
    expect(meterLineOf('spectra:meter {"p":"acc1","c":"activation_DROP table","q":1}')).toBeUndefined();
    expect(meterLineOf('spectra:meter {"c":"render_milliseconds","q":5}')).toEqual({ person: "school", meter: "render_milliseconds", quantity: 5 });
  });

  it("survives a restart from its saved state", () => {
    const joiner = new Joiner();
    joiner.ingest([execution("r8", "orgTree:children"), line("r8", { p: "acc1" })], at);
    const restored = Joiner.restore(JSON.parse(JSON.stringify(joiner.state())));
    expect(restored.flush(at + SETTLE_MS).find((point) => point.kind === "convex")?.person).toBe("acc1");
  });

  it("sends every event of a request to one shard", () => {
    expect(shardOf("abc", 8)).toBe(shardOf("abc", 8));
    expect(new Set(Array.from({ length: 200 }, (_, index) => shardOf(`request-${index}`, 8))).size).toBe(8);
  });
});

describe("prices", () => {
  it("prices Convex at its overage rates", () => {
    expect(convexMicros({ calls: 1_000_000, dbReadBytes: 0, dbWriteBytes: 0, actionMbMs: 0, egressBytes: 0 })).toBeCloseTo(2_000_000);
    expect(convexMicros({ calls: 0, dbReadBytes: 1e9, dbWriteBytes: 0, actionMbMs: 0, egressBytes: 0 })).toBeCloseTo(200_000);
    expect(convexMicros({ calls: 0, dbReadBytes: 0, dbWriteBytes: 0, actionMbMs: 1024 * 3_600_000, egressBytes: 0 })).toBeCloseTo(300_000);
  });

  it("names features by module", () => {
    expect(featureOf("collaboration:persist")).toBe("editing");
    expect(featureOf("cloudSync:pull")).toBe("sync");
    expect(featureOf("POST /notion/webhook")).toBe("other");
    expect(featureOf("sweeper:pass")).toBe("platform");
  });

  it("prices the gateway's bytes", () => {
    const [point] = gatewayPoints([{ person: "acc1", minute: at, bytes: 1e9, roomMs: 60_000 }]);
    expect(point).toMatchObject({ kind: "gateway", person: "acc1", minute: Date.UTC(2026, 10, 28, 12, 0) });
    expect(point!.amounts.micros).toBeCloseTo(20_000);
    expect(gatewayPoints("nope")).toEqual([]);
  });
});

describe("signatures", () => {
  it("accepts Convex's signed body and nothing else", async () => {
    const secret = "stream-secret";
    const body = '[{"topic":"verification"}]';
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const hex = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    expect(await verifyStreamSignature(secret, body, `sha256=${hex}`)).toBe(true);
    expect(await verifyStreamSignature(secret, `${body} `, `sha256=${hex}`)).toBe(false);
    expect(await verifyStreamSignature(secret, body, hex)).toBe(false);
  });

  it("checks read tokens and their expiry", async () => {
    const token = await signToken("read-secret", "superadmin", at + 60_000);
    expect(await verifyToken("read-secret", token, at)).toBe("superadmin");
    expect(await verifyToken("read-secret", token, at + 60_001)).toBeNull();
    expect(await verifyToken("other-secret", token, at)).toBeNull();
    expect(await verifyToken("read-secret", `${token}x`, at)).toBeNull();
  });
});

describe("the Costs report", () => {
  const row = (kind: string, source: string, micros: number, extra: object = {}) => ({ ...zeroAmounts(), kind, source, micros, calls: 1, ...extra });

  it("splits services, keeps own subscriptions apart and lists people by cost", () => {
    const report = costsReport({
      from: "2026-11-01",
      to: "2026-11-28",
      byKind: [row("convex", "spectra", 100), row("ai", "spectra", 900), row("ai", "own_subscription", 500), row("gateway", "spectra", 10)],
      byPerson: [
        row("convex", "spectra", 60, { person: "acc1", school: "sch1" }),
        row("ai", "spectra", 900, { person: "acc1", school: "sch1" }),
        row("ai", "own_subscription", 500, { person: "acc2" }),
        row("convex", "spectra", 40, { person: "spectra" }),
      ],
      byDay: [row("convex", "spectra", 100, { day: "2026-11-28" })],
      bills: [],
      measuredFrom: "2026-11-27",
    });
    expect(report.services.map((service) => service.service).sort()).toEqual(["ai", "ai_own", "convex", "fly"]);
    expect(report.people[0]).toMatchObject({ person: "acc1", micros: 960, byService: { convex: 60, ai: 900 } });
    expect(report.people[1]).toMatchObject({ person: "acc2", micros: 0, byService: { ai_own: 500 } });
    expect(report.callers).toEqual([{ caller: "spectra", micros: 40, calls: 1 }]);
    expect(report.days).toEqual([{ day: "2026-11-28", byService: { convex: 100 } }]);
  });

  it("splits by feature, model and school, keeps own subscriptions apart, and lists everyone's cost without who", () => {
    const report = costsReport({
      from: "2026-11-01",
      to: "2026-11-28",
      byKind: [],
      byPerson: [
        row("convex", "spectra", 60, { person: "acc1", school: "sch1" }),
        row("ai", "spectra", 900, { person: "acc1", school: "sch1" }),
        row("convex", "spectra", 20, { person: "acc3", school: "sch1" }),
        row("ai", "own_subscription", 500, { person: "acc2", school: "sch2" }),
      ],
      byDay: [],
      byDetail: [
        row("convex", "spectra", 50, { detail: "library" }),
        row("convex", "spectra", 30, { detail: "sync" }),
        row("ai", "spectra", 900, { detail: "gpt-6-luna", inputTokens: 1_000 }),
        row("ai", "own_subscription", 500, { detail: "claude-5", inputTokens: 700 }),
        row("gateway", "spectra", 10, { detail: "rooms" }),
      ],
      bySchool: [row("convex", "spectra", 80, { school: "sch1" }), row("ai", "spectra", 900, { school: "sch1" }), row("ai", "own_subscription", 500, { school: "sch2" })],
      bills: [],
      measuredFrom: "2026-11-01",
    });
    expect(report.features.map((entry) => [entry.feature, entry.micros])).toEqual([["ai", 900], ["library", 50], ["sync", 30], ["live_editing", 10]]);
    expect(report.models.map((entry) => [entry.model, entry.source])).toEqual([["gpt-6-luna", "spectra"], ["claude-5", "own_subscription"]]);
    // Own subscriptions never enter Spectra's cost by school.
    expect(report.schools).toEqual([{ school: "sch1", micros: 980, people: 2 }]);
    expect(report.perPerson).toEqual([20, 960]);
    expect(report.own).toEqual({ people: 1, micros: 500 });
  });

  it("ranks functions by calls, bytes and time per call", () => {
    const fn = (path: string, calls: number, bytes: number, ms: number) => ({ path, calls, dbReadBytes: bytes, dbWriteBytes: 0, executionMs: ms, micros: calls });
    const speed = speedReport([fn("orgTree:children", 900, 10, 900), fn("mail:list", 30, 9_000, 3_000), fn("rare:thing", 2, 0, 5_000)]);
    expect(speed.mostCalls[0]?.path).toBe("orgTree:children");
    expect(speed.mostBytes[0]?.path).toBe("mail:list");
    expect(speed.slowest.map((row) => row.path)).toEqual(["mail:list", "orgTree:children"]);
    expect(speed.slowest[0]?.msPerCall).toBe(100);
  });

  it("lists the months a range touches", () => {
    expect(monthsOf("2026-11-20", "2027-01-03")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});

describe("the usage charts", () => {
  it("split a school's days by person, and rank schools by AI for the platform", () => {
    const school = meterSeries({
      from: "2026-11-01",
      to: "2026-11-30",
      measuredFrom: "2026-11-29",
      rows: [
        { day: "2026-11-29", person: "acc1", school: "sch1", meter: "model_input_tokens", quantity: 30 },
        { day: "2026-11-29", person: "acc2", school: "sch1", meter: "model_input_tokens", quantity: 10 },
        { day: "2026-11-30", person: "school", school: "sch1", meter: "render_milliseconds", quantity: 900 },
      ],
    });
    expect(school.totals).toEqual({ model_input_tokens: 40, render_milliseconds: 900 });
    expect(school.series[0]).toEqual({ day: "2026-11-29", values: { model_input_tokens: 40 }, parts: { model_input_tokens: { acc1: 30, acc2: 10 } } });
    // A meter nothing measured is absent, so it reads "Not measured yet".
    expect(school.totals.bandwidth_bytes).toBeUndefined();

    const platform = meterSeries({
      from: "2026-11-01",
      to: "2026-11-30",
      measuredFrom: null,
      rows: [
        { day: "2026-11-29", person: "", school: "sch1", meter: "model_output_tokens", quantity: 5 },
        { day: "2026-11-29", person: "", school: "sch2", meter: "model_input_tokens", quantity: 50 },
      ],
    });
    expect(platform.bySchool).toEqual([{ school: "sch2", tokens: 50 }, { school: "sch1", tokens: 5 }]);
    // Split by school, one level down from everyone.
    expect(platform.series[0]?.parts).toEqual({ model_output_tokens: { sch1: 5 }, model_input_tokens: { sch2: 50 } });
  });

  it("count people per first-run milestone, apart from usage", () => {
    const rows = [
      { day: "2026-11-29", person: "acc1", school: "sch1", meter: "activation_first_add", quantity: 1 },
      { day: "2026-11-30", person: "acc2", school: "sch1", meter: "activation_first_add", quantity: 1 },
      { day: "2026-11-30", person: "acc2", school: "sch1", meter: "activation_setup_finished", quantity: 1 },
      { day: "2026-11-30", person: "acc2", school: "sch1", meter: "model_input_tokens", quantity: 9 },
    ];
    expect(activationCounts(rows)).toEqual({ first_add: 2, setup_finished: 1 });
    expect(meterSeries({ from: "2026-11-01", to: "2026-11-30", measuredFrom: null, rows }).totals).toEqual({ model_input_tokens: 9 });
  });

  it("read with a token scoped to one school", async () => {
    const token = await signToken("read-secret", "school:k57abc", at + 60_000);
    expect(await verifyToken("read-secret", token, at)).toBe("school:k57abc");
    const odd = await signToken("read-secret", "school:../../x" as "school:x", at + 60_000);
    expect(await verifyToken("read-secret", odd, at)).toBeNull();
  });
});

describe("page samples", () => {
  it("takes only route names and clamps numbers", () => {
    expect(pageSampleOf({ page: "/library/:id", device: "low", loadMs: 1234.4, inpMs: -3, release: "abc123" })).toMatchObject({ page: "/library/:id", loadMs: 1234, inpMs: 0 });
    expect(pageSampleOf({ page: "/Library/My Essay", device: "low" })).toBeNull();
    expect(pageSampleOf({ page: "/library", device: "fast" })).toBeNull();
  });

  it("stops an address that floods it, before anything is written", async () => {
    const { default: worker } = await import("./index");
    const asked: string[] = [];
    const env = { PAGE_LIMIT: { limit: async ({ key }: { key: string }) => (asked.push(key), { success: false }) } };
    const reply = await worker.fetch(
      new Request("https://telemetry.test/pages", { method: "POST", headers: { "CF-Connecting-IP": "192.0.2.7" }, body: JSON.stringify({ page: "/library", device: "low", loadMs: 1 }) }),
      env as never,
    );
    expect(reply.status).toBe(429);
    expect(asked).toEqual(["192.0.2.7"]);
  });

  it("refuses a body far bigger than a sample before reading it as one", async () => {
    const sample = { page: "/library", device: "low", loadMs: 1, padding: "x".repeat(20_000) };
    const { default: worker } = await import("./index");
    const reply = await worker.fetch(new Request("https://telemetry.test/pages", { method: "POST", body: JSON.stringify(sample) }), {} as never);
    expect(reply.status).toBe(400);
  });
});
