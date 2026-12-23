import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  requireActor: vi.fn(),
  convexQuery: vi.fn(),
}));
vi.mock("@/lib/auth-server", () => ({ requireActor: mocks.requireActor }));
vi.mock("@/lib/convex-server", () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: vi.fn(),
}));
import { GET } from "./route";

describe("Calendar GET continuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireActor.mockResolvedValue({ accountId: "student" });
    mocks.convexQuery.mockResolvedValue({ tag: "1.student.7", overview: { items: [] } });
  });
  it("forwards each cursor with its range and target through the authenticated route", async () => {
    const params = new URLSearchParams({
      from: "1000",
      to: "2000",
      limit: "2",
      targetTitle: "Essay",
      cursor: "visible",
      unscheduledCursor: "tasks",
      plannerCursor: "plans",
      partialCursor: "partial",
      migrationCursor: "migration",
      targetCursor: "title",
    });
    const response = await GET(
      new NextRequest(`https://example.test/api/spectra/calendar?${params}`),
    );
    expect(response.status).toBe(200);
    expect(mocks.requireActor).toHaveBeenCalledOnce();
    expect(mocks.convexQuery).toHaveBeenCalledWith("calendar:overviewSince", {
      from: 1000,
      to: 2000,
      limit: 2,
      targetTitle: "Essay",
      cursor: "visible",
      unscheduledCursor: "tasks",
      plannerCursor: "plans",
      partialCursor: "partial",
      migrationCursor: "migration",
      targetCursor: "title",
    });
  });

  it("lets the browser keep its copy, and answers 304 while that copy still holds", async () => {
    const url = "https://example.test/api/spectra/calendar?from=1000&to=2000";
    const first = await GET(new NextRequest(url));
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    expect(await first.json()).toEqual({ data: { items: [] } });
    const etag = first.headers.get("etag")!;

    mocks.convexQuery.mockResolvedValue({ tag: "1.student.7", overview: null });
    const again = await GET(new NextRequest(url, { headers: { "if-none-match": etag } }));
    expect(mocks.convexQuery).toHaveBeenLastCalledWith("calendar:overviewSince", { from: 1000, to: 2000, known: "1.student.7" });
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    expect(await again.text()).toBe("");
  });

  it("asks for the whole calendar when the copy came from another release", async () => {
    await GET(new NextRequest("https://example.test/api/spectra/calendar?from=1000&to=2000", { headers: { "if-none-match": 'W/"older/1.student.7"' } }));
    expect(mocks.convexQuery).toHaveBeenLastCalledWith("calendar:overviewSince", { from: 1000, to: 2000 });
  });
});
