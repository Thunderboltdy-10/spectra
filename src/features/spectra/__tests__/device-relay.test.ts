// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccountStorageScope } from "@/lib/account-storage";
import { persistBridgeSession } from "../bridge/client";
import { enterDeviceRoom, isRelayedWork } from "../bridge/device-works";
import { forgetRelay, relayStoreCall } from "../bridge/device-relay";

/*
 * A work kept on another of the person's computers, or on this one when the
 * page can't reach it, opens through the hub when that computer is on. This
 * computer stays first whenever it answers for the right store.
 */

const seed = { typeKey: "document", title: "Essay", tags: [], schemaVersion: 4, content: { blocks: [] } };

/** The hub and the Bridge behind it, for one store. */
class FakeHubSocket extends EventTarget {
  static opened: Array<{ url: string; protocols: string[]; methods: string[] }> = [];
  static store = "store-home";
  readyState = 0;
  record: { url: string; protocols: string[]; methods: string[] };
  constructor(url: string, protocols: string[]) {
    super();
    this.record = { url, protocols, methods: [] };
    FakeHubSocket.opened.push(this.record);
    const reachable = url.includes(`store=${FakeHubSocket.store}`);
    setTimeout(() => {
      this.readyState = reachable ? 1 : 3;
      this.dispatchEvent(new Event(reachable ? "open" : "close"));
    }, 0);
  }
  send(text: string) {
    const request = JSON.parse(text) as { id: number; method: string };
    this.record.methods.push(request.method);
    const result = request.method === "summary" ? { storeId: FakeHubSocket.store } : request.method === "get" ? null : { ok: true };
    setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id: request.id, result }) })), 0);
  }
  close() {
    this.readyState = 3;
  }
}

function network({ localStore, relay = true }: { localStore: string | null; relay?: boolean }) {
  vi.stubGlobal("WebSocket", Object.assign(FakeHubSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/api/spectra/collaboration/relay"))
      return relay
        ? { ok: true, status: 200, json: async () => ({ url: "wss://hub.test/_spectra/agent-hub/browser", ticket: "ticket-1", expiresInMs: 300_000 }) }
        : { ok: false, status: 409, json: async () => ({}) };
    if (!localStore) throw new TypeError("Failed to fetch");
    const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
    const result = body.method === "summary" ? { storeId: localStore, works: 1, changedSinceBackup: 0, bytes: 0, lastBackupAt: null } : { artifactId: "w" };
    return { ok: true, status: 200, json: async () => ({ result }) };
  }));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  bindAccountStorageScope("deployment/account-A");
  persistBridgeSession("session-A");
  FakeHubSocket.opened = [];
  forgetRelay();
});
afterEach(() => vi.unstubAllGlobals());

it("opens a work kept on another computer through the hub, seeding it there first", async () => {
  network({ localStore: "store-laptop" });
  const session = await enterDeviceRoom("w-away", { token: "", url: "ws://127.0.0.1:1/v1/rooms", device: { storeId: "store-home", storageSeeded: false, seed } });
  expect(session).toMatchObject({ token: "relay", relay: { storeId: "store-home" }, url: "wss://hub.test/_spectra/agent-hub/browser?provider=rooms&store=store-home" });
  expect(FakeHubSocket.opened[0]).toMatchObject({ protocols: ["spectra-agent", "ticket-1"], methods: ["summary", "get", "seed"] });
  expect(isRelayedWork("w-away")).toBe(true);
});

it("reaches the store through the hub when the page can't reach this computer, and still never seeds a lost work", async () => {
  network({ localStore: null });
  FakeHubSocket.store = "store-here";
  const session = await enterDeviceRoom("w-here", { token: "", device: { storeId: "store-here", storageSeeded: true, seed: { ...seed } } })
    .catch((error: Error) => error);
  // The store said it doesn't hold this seeded work: that is a lost work, never a reason to seed.
  expect(session).toBeInstanceOf(Error);
  expect((session as Error).message).toMatch(/^COLLABORATION_DEVICE_MISSING/);
  FakeHubSocket.store = "store-home";
});

it("stays on this computer when it answers for the work's store", async () => {
  network({ localStore: "store-home" });
  const session = await enterDeviceRoom("w-local", { token: "", device: { storeId: "store-home", storageSeeded: true, seed } });
  expect(session.token).toBe("session-A");
  expect(session.relay).toBeUndefined();
  expect(FakeHubSocket.opened).toHaveLength(0);
});

it("does not open a store using a ticket that arrived after an account change", async () => {
  network({ localStore: null });
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { respond = resolve; });
  vi.stubGlobal("fetch", vi.fn(() => pending));
  const result = relayStoreCall("store-home", "summary");
  const refused = expect(result).rejects.toThrow("DEVICE_RELAY_UNAVAILABLE");
  bindAccountStorageScope("deployment/account-B");
  respond(new Response(JSON.stringify({ url: "wss://hub.test/browser", ticket: "old-account", expiresInMs: 300_000 })));
  await refused;
  expect(FakeHubSocket.opened).toHaveLength(0);
});

it("says where the work is when the hub can't reach that computer either", async () => {
  network({ localStore: "store-laptop" });
  await expect(enterDeviceRoom("w-off", { token: "", device: { storeId: "store-off", storageSeeded: true, seed } }))
    .rejects.toThrow(/^COLLABORATION_DEVICE_ELSEWHERE/);
  network({ localStore: "store-laptop", relay: false });
  forgetRelay();
  await expect(enterDeviceRoom("w-off", { token: "", device: { storeId: "store-home", storageSeeded: true, seed } }))
    .rejects.toThrow(/^COLLABORATION_DEVICE_ELSEWHERE/);
});
