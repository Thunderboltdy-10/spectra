import { afterEach, describe, expect, it, vi } from "vitest";

const connectorGateway = vi.fn();
vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway }));

const get = async (file: string) => (await import("../route")).GET(new Request("http://localhost/feed"), { params: Promise.resolve({ file }) });
const FILE = `${"a".repeat(32)}.ics`;

afterEach(() => connectorGateway.mockReset());

describe("the calendar other apps subscribe to", () => {
  it("says to come back later when Spectra can't answer, so the subscription isn't dropped", async () => {
    connectorGateway.mockRejectedValue(new Error("down"));
    const response = await get(FILE);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("900");
  });

  it("is not found only when the link is gone or was never one", async () => {
    connectorGateway.mockResolvedValue(null);
    expect((await get(FILE)).status).toBe(404);
    expect((await get("short.ics")).status).toBe(404);
    expect(connectorGateway).toHaveBeenCalledOnce();
  });

  it("answers the events as a calendar file", async () => {
    connectorGateway.mockResolvedValue([{ id: "one", title: "Lab report", startAt: 0, endAt: 3_600_000, allDay: false, updatedAt: 0 }]);
    const response = await get(FILE);
    expect(response.headers.get("content-type")).toContain("text/calendar");
    expect(await response.text()).toContain("Lab report");
  });
});
