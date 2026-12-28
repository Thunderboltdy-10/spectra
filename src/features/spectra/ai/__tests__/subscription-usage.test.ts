// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetUsage, keptUsage, measureUsage } from "../subscription-usage";

const later = Date.now() + 3_600_000;
const says = (provider: string, percent: number) =>
  new Response(JSON.stringify({ [provider]: { state: "ready", account: "me", plan: "pro", models: [], usage: { fiveHour: { usedPercent: percent, resetsAt: later } } } }));

beforeEach(() => {
  window.localStorage.clear();
  forgetUsage();
});
afterEach(() => vi.unstubAllGlobals());

it("shows the last numbers after a reload, before any are read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => says("claude", 12)));
  await measureUsage("claude");
  forgetUsage();
  expect(keptUsage("claude", { account: "me", plan: "pro" })?.fiveHour?.usedPercent).toBe(12);
  expect(keptUsage("claude", { account: "someone else", plan: "pro" })).toBeUndefined();
  expect(keptUsage("claude", undefined, later + 1)?.fiveHour).toBeUndefined();
});

it("asks each subscription by itself, once a minute however many places show it", async () => {
  const fetch = vi.fn(async (url: string) => says(url.includes("codex") ? "codex" : "claude", 5));
  vi.stubGlobal("fetch", fetch);
  await Promise.all([measureUsage("codex"), measureUsage("codex"), measureUsage("claude")]);
  await measureUsage("codex");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/spectra/agent-runtime?usage=1&runtime=codex", "/api/spectra/agent-runtime?usage=1&runtime=claude"]);
});
