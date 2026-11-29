import { expect, it } from "vitest";
import * as Y from "yjs";
import { readRoomClose, roomCloseReason, sharesRooms, withSharedRooms } from "../shared/collaboration-room-close.mjs";

it("carries a room's close code inside the reason", () => {
  expect(readRoomClose(roomCloseReason(4403, "Access or permissions changed"))).toEqual({ code: 4403, reason: "Access or permissions changed" });
  expect(readRoomClose(roomCloseReason(4409, "a:b:c"))).toEqual({ code: 4409, reason: "a:b:c" });
  expect(readRoomClose("provider_initiated")).toBeNull();
  expect(readRoomClose(undefined)).toBeNull();
  expect(withSharedRooms("wss://rooms.example/collab")).toBe("wss://rooms.example/collab?rooms=1");
  expect(withSharedRooms("wss://rooms.example/?a=1")).toBe("wss://rooms.example/?a=1&rooms=1");
  expect(sharesRooms("/?rooms=1")).toBe(true);
  expect(sharesRooms("/")).toBe(false);
});

it("closes one room on a shared socket and keeps the others, then reopens it on the same socket", async () => {
  const { Server } = await import("@hocuspocus/server");
  const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import("@hocuspocus/provider");
  const { default: WebSocket } = await import("ws");
  let auths = 0;
  const connections = new Map();
  const server = new Server({
    port: 0, address: "127.0.0.1", quiet: true, stopOnSignals: false,
    async onAuthenticate() { auths += 1; return {}; },
    async connected({ connection, documentName }) { connections.set(documentName, connection); },
  });
  await server.listen();
  const url = withSharedRooms(`ws://127.0.0.1:${server.httpServer.address().port}`);
  const socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: WebSocket, autoConnect: false });
  const closes = { one: [], two: [] };
  const open = name => {
    const document = new Y.Doc();
    const provider = new HocuspocusProvider({ websocketProvider: socket, name, document, token: "t",
      onClose: ({ event }) => closes[name].push(readRoomClose(event.reason)) });
    provider.attach();
    return { document, provider };
  };
  const one = open("one");
  const two = open("two");
  try {
    await socket.connect();
    await expect.poll(() => one.provider.synced && two.provider.synced, { timeout: 10_000 }).toBe(true);
    expect(server.hocuspocus.getConnectionsCount()).toBe(1);

    // The gateway's room-level close: only room one hears it.
    const connection = connections.get("one");
    expect(sharesRooms(connection.request.url)).toBe(true);
    connection.close({ code: 4403, reason: roomCloseReason(4403, "Access or permissions changed") });
    await expect.poll(() => closes.one.at(-1), { timeout: 10_000 }).toEqual({ code: 4403, reason: "Access or permissions changed" });
    expect(closes.two).toEqual([]);
    two.document.getText("body").insert(0, "still here");
    await expect.poll(() => server.hocuspocus.documents.get("two")?.getText("body").toString(), { timeout: 10_000 }).toBe("still here");

    // Reopen room one on the same socket with a fresh token.
    const before = auths;
    await one.provider.onOpen(socket.receivedOnOpenPayload);
    await expect.poll(() => auths, { timeout: 10_000 }).toBe(before + 1);
    one.document.getText("body").insert(0, "back");
    await expect.poll(() => server.hocuspocus.documents.get("one")?.getText("body").toString(), { timeout: 10_000 }).toBe("back");

    // A room that steps off and on again (a level change) re-authenticates
    // without touching the other room.
    let confirmed = false;
    closes.one.length = 0;
    one.provider.detach();
    one.provider.onClose();
    socket.configuration.providerMap.set(one.provider.effectiveName, one.provider);
    one.provider.configuration.onClose = ({ event }) => { confirmed = event.reason === "provider_initiated"; };
    await expect.poll(() => confirmed, { timeout: 10_000 }).toBe(true);
    one.provider.attach();
    await expect.poll(() => auths, { timeout: 10_000 }).toBe(before + 2);
    one.document.getText("body").insert(0, "again ");
    await expect.poll(() => server.hocuspocus.documents.get("one")?.getText("body").toString(), { timeout: 10_000 }).toBe("again back");
    expect(server.hocuspocus.getConnectionsCount()).toBe(1);
    expect(closes.two).toEqual([]);
  } finally {
    one.provider.destroy(); two.provider.destroy(); socket.destroy();
    one.document.destroy(); two.document.destroy();
    await server.destroy();
  }
}, 30_000);
