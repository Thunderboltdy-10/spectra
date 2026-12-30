// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ asked: [] as unknown[], session: null as string | null, deviceId: "here", away: false, there: [] as unknown[] }));
vi.mock("../../../bridge/client", () => ({ loadBridgeSession: () => world.session, loadBridgeStatusCache: () => ({ deviceId: world.deviceId }) }));
vi.mock("../../../bridge/availability", () => ({ bridgeIsAway: () => false }));
vi.mock("../protocol", () => {
  class CodeAway extends Error {}
  return {
    CodeAway,
    askCode: async (what: string, input: object, options: { computer?: string | null }) => {
      world.asked.push([what, input, options.computer]);
      if (options.computer === null && world.away) throw new CodeAway("away");
      return {};
    },
  };
});
vi.mock("../afar/computers", () => ({ computer: (id: string) => ({ line: { ask: async (asked: object) => void world.there.push([id, asked]) } }) }));

import { fingerprint } from "../../go-ahead";
import { noteLetIn, withGoAhead } from "../../say";

const convex = (project: { computerId: string; leave?: boolean } | null) => ({ query: vi.fn(async () => project) }) as never;

beforeEach(() => {
  Object.assign(world, { asked: [], there: [], session: null, away: false });
  localStorage.clear();
});

describe("what a page says for a project", () => {
  it("is told to the computer first, by its fingerprint, and sent with the word", async () => {
    const body = await withGoAhead(convex({ computerId: "pc" }), { action: "run", threadId: "t", prompt: "Hi" });
    expect(body.goAhead).toMatchObject({ computer: "pc" });
    expect(world.asked).toEqual([["go-ahead", { id: await fingerprint(body.goAhead!.word) }, "pc"]]);
  });

  it("goes straight to Spectra for desktop on the computer itself, and through the hub when that isn't open", async () => {
    world.session = "session";
    await withGoAhead(convex({ computerId: "here" }), { action: "steer", runId: "r" });
    expect(world.asked.map((each) => (each as unknown[])[2])).toEqual([null]);
    world.away = true;
    await withGoAhead(convex({ computerId: "here" }), { action: "steer", runId: "r" });
    expect(world.asked.map((each) => (each as unknown[])[2])).toEqual([null, null, "here"]);
  });

  it("needs nothing for a plain no", async () => {
    const no = { action: "answer", runId: "r", answer: { kind: "approval", allowed: false } };
    expect(await withGoAhead(convex({ computerId: "pc" }), no)).toBe(no);
    expect((await withGoAhead(convex({ computerId: "pc" }), { ...no, text: "Do this instead" })).goAhead).toBeDefined();
    const card = (key: string) => ({ action: "answer", runId: "r", answer: { kind: "question", choiceKey: key } });
    expect((await withGoAhead(convex({ computerId: "pc", leave: true }), card("deny"))).goAhead).toBeUndefined();
    expect((await withGoAhead(convex({ computerId: "pc", leave: true }), card("allow"))).goAhead).toBeDefined();
    expect((await withGoAhead(convex({ computerId: "pc", leave: false }), card("deny"))).goAhead).toBeDefined();
  });
});

describe("what a page says in any other chat", () => {
  it("is mentioned only where the person's computer is known to this device", async () => {
    const body = { action: "run", threadId: "t" };
    expect(await withGoAhead(convex(null), body)).toBe(body);
    noteLetIn("pc", true);
    const said = await withGoAhead(convex(null), body);
    expect(said.goAhead).toEqual({ word: said.goAhead!.word });
    await vi.waitFor(() => expect(world.there).toHaveLength(1));
    expect(world.there).toEqual([["pc", { do: "go-ahead", id: await fingerprint(said.goAhead!.word) }]]);
    noteLetIn("pc", false);
    expect(await withGoAhead(convex(null), body)).toBe(body);
  });
});
