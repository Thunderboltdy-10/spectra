import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Talk } from "@/features/spectra/ai/harness/talk";
import type { ThreadHistory } from "./environment";
import { talkPort } from "./talk";

/* Which kept talk a run goes on from (docs/ai/HARNESS.md, "The kept talk"). */

const kept = vi.hoisted(() => ({ talk: null as unknown, asked: 0 }));
vi.mock("@/features/spectra/ai/harness/talk-store", () => ({
  openTalk: async () => {
    kept.asked += 1;
    return { talk: kept.talk, save: async () => undefined };
  },
}));

const MINUTE = 60_000;
const said = (role: "user" | "assistant", content: string, runId: string, ago: number) => ({ role, content, runId, createdAt: Date.now() - ago });
const history = (ago: number) => Promise.resolve({ messages: [], unfolded: [said("user", "a", "r1", ago), said("assistant", "b", "r1", ago), said("user", "c", "r2", ago), said("assistant", "d", "r2", ago)] } as unknown as ThreadHistory);
const talk = (run: string, tokens: number): Talk => ({ run, under: "u", steps: [], tokens });
const start = { actorClerkId: "me", threadId: "t", runId: "r3", mode: "start" as const };

beforeEach(() => {
  kept.asked = 0;
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
});
afterEach(() => vi.unstubAllEnvs());

it("goes on with what was said since, whoever answered", async () => {
  kept.talk = talk("r1", 5_000);
  expect(await talkPort(start, history(MINUTE))).toMatchObject({ kept: { run: "r1" }, since: [{ role: "user", content: "c" }, { role: "assistant", content: "d" }] });
  // The run it heard last was taken back: the thread's own words are the truth.
  kept.talk = talk("gone", 5_000);
  expect(await talkPort(start, history(MINUTE))).toMatchObject({ since: null });
});

it("begins a long one anew once nothing of it is cached", async () => {
  kept.talk = talk("r2", 150_000);
  expect(await talkPort(start, history(MINUTE))).toMatchObject({ kept: { run: "r2" } });
  expect(await talkPort(start, history(10 * MINUTE))).toMatchObject({ kept: null });
  kept.talk = talk("r2", 50_000);
  expect(await talkPort(start, history(10 * MINUTE))).toMatchObject({ kept: { run: "r2" } });
});

it("a run that goes on uses it only when it is in it", async () => {
  kept.talk = talk("r3", 5_000);
  expect(await talkPort({ ...start, mode: "resume" }, history(MINUTE))).toMatchObject({ kept: { run: "r3" }, since: null });
  kept.talk = talk("r2", 5_000);
  expect(await talkPort({ ...start, mode: "resume" }, history(MINUTE))).toMatchObject({ kept: null });
});

it("reads nothing without the first model", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  expect(await talkPort(start, history(MINUTE))).toBeUndefined();
  expect(kept.asked).toBe(0);
});
