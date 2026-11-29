import { describe, expect, it, vi } from "vitest";
import { createCollaborationMeter } from "./collaboration-meter.mjs";
import { gatewayPoints } from "../workers/telemetry/src/usage";

const SECRET = "a-gateway-secret-of-thirty-two-chars";

function meterAt(start) {
  let clock = start;
  const fetch = vi.fn(async () => new Response(null, { status: 204 }));
  const meter = createCollaborationMeter({ url: "http://127.0.0.1:8790/", secret: SECRET, fetch, now: () => clock, log: () => undefined });
  return { meter, fetch, tick: (ms) => (clock += ms) };
}

describe("the gateway's usage", () => {
  it("sums bytes and room time per person and minute, in the Worker's shape", async () => {
    const start = Date.UTC(2026, 10, 29, 9, 0, 30);
    const { meter, fetch, tick } = meterAt(start);
    const connection = { context: { accountId: "acc1", schoolId: "sch1" } };
    meter.opened(connection);
    meter.bytes(connection.context, 120);
    tick(45_000); // into 09:01
    meter.bytes(connection.context, 30);
    meter.closed(connection);
    expect(meter.openRooms).toBe(0);
    expect(await meter.flush(true)).toBe(2);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8790/gateway");
    expect(init.headers.Authorization).toBe(`Bearer ${SECRET}`);
    const rows = JSON.parse(init.body);
    expect(rows).toEqual([
      { person: "acc1", school: "sch1", minute: Date.UTC(2026, 10, 29, 9, 0), bytes: 120, roomMs: 30_000 },
      { person: "acc1", school: "sch1", minute: Date.UTC(2026, 10, 29, 9, 1), bytes: 30, roomMs: 15_000 },
    ]);
    // The Worker reads every row back.
    expect(gatewayPoints(rows).map((point) => point.amounts.gatewayBytes)).toEqual([120, 30]);
  });

  it("keeps the current minute until it ends, and counts an open room's time as it goes", async () => {
    const { meter, fetch, tick } = meterAt(Date.UTC(2026, 10, 29, 9, 0, 0));
    const connection = { context: { accountId: "acc1" } };
    meter.opened(connection);
    tick(20_000);
    expect(await meter.flush()).toBe(0);
    tick(50_000);
    expect(await meter.flush()).toBe(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual([
      { person: "acc1", minute: Date.UTC(2026, 10, 29, 9, 0), bytes: 0, roomMs: 60_000 },
    ]);
  });

  it("does nothing where no Worker is set, and drops a failed send", async () => {
    const quiet = createCollaborationMeter({ url: "", secret: SECRET, fetch: vi.fn() });
    quiet.bytes({ accountId: "acc1" }, 10);
    expect(await quiet.flush(true)).toBe(0);

    const failing = createCollaborationMeter({
      url: "http://127.0.0.1:8790", secret: SECRET, log: () => undefined,
      fetch: vi.fn(async () => { throw new Error("fetch failed"); }),
    });
    failing.bytes({ accountId: "acc1" }, 10);
    expect(await failing.flush(true)).toBe(1);
    expect(await failing.flush(true)).toBe(0);
  });
});
