import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), model: vi.fn() }));
vi.mock("@/lib/convex-server", () => ({ convexQuery: mocks.query, convexMutation: mocks.mutation }));
vi.mock("../../ai/harness/model", () => ({ callSpectraModel: mocks.model }));
import { ProviderUnavailableError } from "../../ai/harness/types";
import { writeMorningBrief } from "../brief-server";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockImplementation(async (name: string) => (name === "mailStore:recent" ? [] : null));
  mocks.mutation.mockResolvedValue(true);
});

const write = () => writeMorningBrief({ day: "2026-12-10", timeZone: "Europe/Madrid", signal: new AbortController().signal });
const saved = () => mocks.mutation.mock.calls.filter(([name]) => name === "dailyBriefs:save");

it("writes the plain brief after one try when no route reaches the model", async () => {
  mocks.model.mockRejectedValue(new ProviderUnavailableError("down"));
  expect(await write()).toBe(true);
  // The caller already tried every route: a second round would only repeat them.
  expect(mocks.model).toHaveBeenCalledTimes(1);
  expect(saved()).toHaveLength(1);
  expect(saved()[0]![1]).not.toHaveProperty("failed");
});

it("asks once more after an answer it couldn't read, and no further", async () => {
  mocks.model.mockResolvedValue({ text: "not json", toolCalls: [] });
  await write();
  expect(mocks.model.mock.calls.length).toBeLessThanOrEqual(2);
  expect(saved()).toHaveLength(1);
});
