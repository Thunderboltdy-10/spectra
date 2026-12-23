import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderEvent } from "../../../shared/provider-events";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(readonly ctx: unknown, readonly env: unknown) {}
  },
}));

import { Gatherer, type Env } from "./index";

/** A Durable Object's storage, as far as the gatherer uses it. */
function storage() {
  const kept = new Map<string, unknown>();
  let alarm: number | null = null;
  return {
    get: async (key: string) => structuredClone(kept.get(key)),
    put: async (key: string, value: unknown) => void kept.set(key, structuredClone(value)),
    getAlarm: async () => alarm,
    setAlarm: async (at: number) => void (alarm = at),
    /** The runtime clears an alarm before it runs it. */
    ring() { alarm = null; },
  };
}

const ping = (resource: string) => ({ key: "drive:one", provider: "google", ability: "files", resource, at: 1 }) as unknown as ProviderEvent;

function gatherer() {
  const store = storage();
  const object = new Gatherer({ storage: store } as unknown as DurableObjectState, { EVENTS_KEY: "test-key", CONVEX_SITE_URL: "https://convex.test", LOCAL: "0" } as unknown as Env);
  const ring = async () => { store.ring(); await object.alarm(); };
  return { object, store, ring };
}

const sent: string[][] = [];
const convex = vi.fn<(resources: string[]) => Promise<Response>>();

beforeEach(() => {
  sent.length = 0;
  convex.mockReset();
  convex.mockImplementation(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const resources = (JSON.parse(String(init.body)) as { events: { resource: string }[] }).events.map((event) => event.resource);
    sent.push(resources);
    return convex(resources);
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("gathering a connection's pings", () => {
  it("sends one batch for a window, then nothing more", async () => {
    const { object, store, ring } = gatherer();
    await object.add([ping("a")]);
    await object.add([ping("a"), ping("b")]);
    await ring();
    expect(sent).toEqual([["a", "b"]]);
    expect(await store.getAlarm()).toBeNull();
    await ring();
    expect(sent).toHaveLength(1);
  });

  it("keeps a ping that lands while the batch is on its way", async () => {
    const { object, store, ring } = gatherer();
    await object.add([ping("a")]);
    convex.mockImplementationOnce(async () => {
      await object.add([ping("b")]);
      return Response.json({ ok: true });
    });
    await ring();
    expect(await store.getAlarm()).not.toBeNull();
    await ring();
    expect(sent).toEqual([["a"], ["b"]]);
  });

  it("tries a refused batch again with what came since, and stops after five tries", async () => {
    const { object, store, ring } = gatherer();
    await object.add([ping("a")]);
    convex.mockImplementationOnce(async () => {
      await object.add([ping("b")]);
      return new Response(null, { status: 503 });
    });
    convex.mockImplementation(async () => new Response(null, { status: 503 }));
    for (let turn = 0; turn < 5; turn++) await ring();
    expect(sent).toEqual([["a"], ["a", "b"], ["a", "b"], ["a", "b"], ["a", "b"]]);
    await ring();
    expect(sent).toHaveLength(5);
    // The next ping starts afresh.
    convex.mockImplementation(async () => Response.json({ ok: true }));
    await object.add([ping("c")]);
    await ring();
    expect(sent.at(-1)).toEqual(["c"]);
    expect(await store.get("held")).toMatchObject({ events: [], tries: 0 });
  });

  it("sends again what a stopped object had on its way", async () => {
    const { object, store, ring } = gatherer();
    await store.put("held", { events: [], pings: 0, tries: 0, sending: [ping("a")] });
    await object.add([ping("b")]);
    await ring();
    expect(sent).toEqual([["a", "b"]]);
  });
});
