import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), model: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ requireAccount: async () => ({ id: "account" }) }));
vi.mock("@/lib/convex-server", () => ({ convexQuery: mocks.query, convexMutation: mocks.mutation }));
vi.mock("@/features/spectra/ai/harness/model", () => ({ callSpectraModel: mocks.model }));
import { recordProviderUsage } from "@/features/spectra/ai/run-usage";
import { POST } from "./route";

const sort = async () => {
  const response = await POST(new NextRequest("https://example.test/api/spectra/mail/sort", {
    method: "POST",
    body: JSON.stringify({ mailboxId: "box", emails: [{ id: "m1", from: "a@b.co", subject: "Trip", snippet: "Friday", receivedAt: 20 }] }),
  }));
  return response.json();
};

let left = true;
beforeEach(() => {
  vi.clearAllMocks();
  left = true;
  mocks.query.mockImplementation(async (name: string) =>
    name === "mail:sortedAlready" ? [] : { on: true, since: 10, backlogLeft: 5 });
  mocks.mutation.mockImplementation(async (name: string) => (name === "aiCost:beginSideWork" ? left : null));
  mocks.model.mockImplementation(async () => {
    recordProviderUsage({ prompt_tokens: 300, completion_tokens: 12 }, { model: "m" });
    return { text: '{"lanes":["later"]}', toolCalls: [] };
  });
});

describe("sorting mail", () => {
  it("keeps the lanes and counts the call in the person's month", async () => {
    expect(await sort()).toMatchObject({ ok: true, sorted: 1 });
    expect(mocks.mutation.mock.calls.map(([name]) => name).sort()).toEqual(["aiCost:beginSideWork", "aiCost:recordSideWork", "mail:keepDigest"]);
  });

  it("leaves new emails unsorted once the month's AI is used", async () => {
    left = false;
    expect(await sort()).toEqual({ ok: true, sorted: 0 });
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.mutation.mock.calls.map(([name]) => name)).toEqual(["aiCost:beginSideWork"]);
  });
});
