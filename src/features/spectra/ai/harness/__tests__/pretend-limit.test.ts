import { afterEach, expect, it, vi } from "vitest";
import type { ModelTurn } from "../types";
import { LimitReachedError } from "../types";
import { pretendingLimits } from "../pretend-limit";
import type { ChainedCaller } from "../who-answers";

/* The switch that pretends a limit, for a developer's own computer. */

const haiku = { maker: "claude" as const, name: "Haiku 5.5", family: "haiku" };
const limit = { in: ["c"], of: ["haiku"], until: Date.now() + 60_000 };
const input = (said: string[]) => ({ signal: new AbortController().signal, onText: (delta: string) => said.push(delta), onRetry: () => {} }) as unknown as Parameters<ChainedCaller>[0];
const writes: ChainedCaller = async ({ onText, signal }) => {
  for (const word of ["Water ", "moves ", "through."]) {
    if (signal.aborted) throw signal.reason;
    onText(word);
  }
  return { text: "Water moves through.", toolCalls: [] } as unknown as ModelTurn;
};
afterEach(() => vi.unstubAllEnvs());

it("refuses at once, or after some words, and stops its program there", async () => {
  const said: string[] = [];
  const stop = vi.fn(async () => {});
  await expect(pretendingLimits(haiku, writes, "c", stop, () => limit)(input(said))).rejects.toBeInstanceOf(LimitReachedError);
  expect(said).toEqual([]);
  await expect(pretendingLimits(haiku, writes, "c", stop, () => ({ ...limit, after: 8 }))(input(said))).rejects.toMatchObject({ until: limit.until, whole: false });
  expect(said.join("")).toBe("Water mo");
  expect(stop).toHaveBeenCalledTimes(1);
});

it("leaves another family alone, and is nothing at all in production", async () => {
  const said: string[] = [];
  await pretendingLimits({ ...haiku, family: "opus" }, writes, "c", async () => {}, () => limit)(input(said));
  await pretendingLimits(haiku, writes, "another", async () => {}, () => limit)(input(said));
  expect(said.join("")).toBe("Water moves through.Water moves through.");
  vi.stubEnv("NODE_ENV", "production");
  expect(pretendingLimits(haiku, writes, "c", async () => {}, () => limit)).toBe(writes);
});
