// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlaceRoom, type PlaceChange } from "../place-room";

class Socket {
  static OPEN = 1;
  static all: Socket[] = [];
  readyState = 1;
  sent: unknown[] = [];
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor(readonly url: string, readonly protocols: string[]) {
    Socket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  hear(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

let given: unknown;
const ben = { id: "b", account: "ben", name: "Ben" };
const settle = () => vi.advanceTimersByTimeAsync(60);

beforeEach(() => {
  vi.useFakeTimers();
  Socket.all = [];
  given = { room: "folder:f1", url: "ws://x/places", ticket: "t1" };
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => given })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function joined(heard: PlaceChange[] = []) {
  const room = new PlaceRoom("folder:f1", (change) => heard.push(change));
  await settle();
  return { room, socket: Socket.all.at(-1)! };
}

it("says nothing while alone, and everything to whoever comes", async () => {
  const { room, socket } = await joined();
  expect(socket.protocols).toEqual(["spectra-places", "t1"]);
  socket.hear({ t: "here", people: [] });
  room.say({ on: ["work:n1"], x: 0, y: 0 });
  room.sayAi("run", { on: ["work:n2"], x: 0, y: 0 });
  await settle();
  expect(socket.sent).toEqual([]);
  socket.hear({ t: "in", person: ben });
  await settle();
  expect(socket.sent).toEqual([{ f: { on: ["work:n1"], x: 0, y: 0 } }, { ai: "run", f: { on: ["work:n2"], x: 0, y: 0 } }]);
  room.sayAi("run", null);
  await settle();
  expect(socket.sent.at(-1)).toEqual({ ai: "run", f: null });
});

it("keeps what the others are at", async () => {
  const heard: PlaceChange[] = [];
  const { room, socket } = await joined(heard);
  socket.hear({ t: "here", people: [ben] });
  socket.hear({ t: "is", id: "b", f: { on: ["work:n1"], x: 1, y: 1 } });
  socket.hear({ t: "is", id: "b", ai: "run", f: { on: ["work:n2"], x: 1, y: 1 } });
  expect(room.people.get("b")).toMatchObject({ f: { on: ["work:n1"] } });
  expect(heard.map((change) => change.kind)).toEqual(["all", "person", "ai"]);
  socket.hear({ t: "out", id: "b" });
  expect(room.people.size).toBe(0);
});

it("brings a new ticket when asked, and lets go of everyone once there is none", async () => {
  const heard: PlaceChange[] = [];
  const { room, socket } = await joined(heard);
  socket.hear({ t: "here", people: [ben] });
  given = { room: "folder:f1", url: "ws://x/places", ticket: "t2" };
  socket.hear({ t: "again" });
  await vi.advanceTimersByTimeAsync(5);
  expect(socket.sent).toContainEqual({ ticket: "t2" });
  given = { room: null };
  socket.hear({ t: "again" });
  await vi.advanceTimersByTimeAsync(5);
  expect(room.people.size).toBe(0);
  expect(heard.at(-1)).toEqual({ kind: "all" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(Socket.all).toHaveLength(1);
});

it("comes back by itself when the connection is lost, but not where it may not", async () => {
  const { socket } = await joined();
  socket.hear({ t: "here", people: [] });
  socket.onclose?.({ code: 1006 });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(Socket.all).toHaveLength(2);
  given = { room: null };
  Socket.all[1]!.onclose?.({ code: 4003 });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(Socket.all).toHaveLength(2);
});
