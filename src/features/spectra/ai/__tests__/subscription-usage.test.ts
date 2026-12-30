// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetUsage, keptUsage, measureUsage, usageSaidAt } from "../subscription-usage";

const later = Date.now() + 3_600_000;
const says = (provider: string, percent: number) =>
  new Response(JSON.stringify({ [provider]: { state: "ready", plan: "pro", models: [], usage: { fiveHour: { usedPercent: percent, resetsAt: later } } } }));

beforeEach(() => {
  window.localStorage.clear();
  forgetUsage();
});
afterEach(() => vi.unstubAllGlobals());

it("shows the last numbers after a reload, before any are read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => says("claude", 12)));
  await measureUsage("claude");
  forgetUsage();
  expect(keptUsage("claude", { plan: "pro" })?.fiveHour?.usedPercent).toBe(12);
  expect(keptUsage("claude", { plan: "max" })).toBeUndefined();
  expect(keptUsage("claude", undefined, later + 1)?.fiveHour).toBeUndefined();
});

it("shows what that computer keeps at once, and the new numbers when they come", async () => {
  const entry = (percent: number, usageAt: number) => ({ claude: { state: "ready", plan: "pro", models: [], usageAt, usage: { fiveHour: { usedPercent: percent }, windows: [{ span: "week", family: "opus", usedPercent: 70, resetsAt: later }] } } });
  let answer!: (response: Response) => void;
  const fetch = vi.fn((url: string) => (url.includes("seen=7") ? new Promise<Response>((resolve) => { answer = resolve; }) : Promise.resolve(new Response(JSON.stringify({ ...entry(12, Date.now() - 3_600_000), at: 7, more: true })))));
  vi.stubGlobal("fetch", fetch);
  const measured = measureUsage("claude");
  await vi.waitFor(() => expect(keptUsage("claude", undefined)?.fiveHour?.usedPercent).toBe(12));
  expect(usageSaidAt("claude")).toBeGreaterThan(0);
  expect(keptUsage("claude", undefined)?.windows).toHaveLength(1);
  await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
  answer(new Response(JSON.stringify({ ...entry(31, Date.now()), at: 8 })));
  await measured;
  expect(keptUsage("claude", undefined)?.fiveHour?.usedPercent).toBe(31);
  expect(usageSaidAt("claude")).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("asks each subscription by itself, once a minute however many places show it", async () => {
  const fetch = vi.fn(async (url: string) => says(url.includes("codex") ? "codex" : "claude", 5));
  vi.stubGlobal("fetch", fetch);
  await Promise.all([measureUsage("codex"), measureUsage("codex"), measureUsage("claude")]);
  await measureUsage("codex");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/spectra/agent-runtime?usage=1&runtime=codex", "/api/spectra/agent-runtime?usage=1&runtime=claude"]);
});
