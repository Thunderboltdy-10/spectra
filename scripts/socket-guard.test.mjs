import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { WebSocketServer } from "ws";
import { afterEach, expect, it } from "vitest";
import { guardUnreadSockets, messageLimits } from "./socket-guard.mjs";

const open = [];
afterEach(() => open.splice(0).forEach((end) => end()));

async function line(limits, reading = {}) {
  const http = createServer();
  // Rooms are read by a copy of the library from before it held answers to pings back by itself: 0 is as that one does.
  const wss = new WebSocketServer({ server: http, maxPendingAutoPongs: 0, ...reading });
  if (limits) guardUnreadSockets(http, limits);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const joined = once(wss, "connection");
  const client = connect(http.address().port, "127.0.0.1");
  client.on("error", () => undefined);
  client.write(`GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n\r\n`);
  const [ws] = await joined;
  ws.on("error", () => undefined);
  open.push(() => (client.destroy(), ws.terminate(), wss.close(), http.close()));
  return { client, ws };
}

/** Pings of 125 bytes, masked with nothing, sent by somebody who never reads the answers. */
const ping = Buffer.concat([Buffer.from([0x89, 0x80 | 125, 0, 0, 0, 0]), Buffer.alloc(125)]);
const flood = Buffer.concat(Array.from({ length: 500 }, () => ping));

async function sendPings(client, ws, rounds) {
  client.pause();
  for (let n = 0; n < rounds && ws.readyState === 1 && !client.destroyed; n += 1) {
    if (!client.write(flood)) await Promise.race([once(client, "drain").catch(() => undefined), new Promise((go) => setTimeout(go, 50))]);
  }
}

it("ends a line that pings on and on without reading the answers", async () => {
  const { client, ws } = await line({ maxWrites: 2_000 });
  await sendPings(client, ws, 400);
  await expect.poll(() => ws.readyState, { timeout: 5_000 }).toBe(3);
}, 20_000);

it("weighs what waits as well", async () => {
  const { client, ws } = await line({ maxBytes: 1_000_000 });
  client.pause();
  for (let n = 0; n < 40 && ws.readyState === 1; n += 1) ws.send(Buffer.alloc(1_000_000));
  await expect.poll(() => ws.readyState, { timeout: 5_000 }).toBe(3);
}, 20_000);

it("ends a message sent in more pieces than one of its size needs", async () => {
  const reading = messageLimits(1024 * 1024);
  const { client, ws } = await line(null, reading);
  const piece = (first) => Buffer.from([first ? 0x02 : 0x00, 0x80 | 1, 0, 0, 0, 0, 1]);
  client.write(Buffer.concat(Array.from({ length: reading.maxFragments }, (_, n) => piece(n === 0))));
  await new Promise((go) => setTimeout(go, 100));
  expect(ws.readyState).toBe(1);
  client.write(Buffer.concat([piece(false), piece(false)]));
  await expect.poll(() => ws.readyState, { timeout: 5_000 }).toBeGreaterThan(1);
  // The largest frame here, in the 64 KB pieces a browser sends, fits.
  expect(messageLimits(64 * 1024 * 1024).maxFragments).toBeGreaterThanOrEqual(1024);
}, 20_000);

it("leaves a line that reads alone, however much goes over it", async () => {
  const { client, ws } = await line({ maxWrites: 2_000 });
  let read = 0;
  client.on("data", (data) => (read += data.length));
  for (let n = 0; n < 40; n += 1) {
    client.write(flood);
    await new Promise((go) => setTimeout(go, 5));
  }
  await expect.poll(() => read, { timeout: 5_000 }).toBeGreaterThanOrEqual(20_000 * 127);
  expect(ws.readyState).toBe(1);
}, 20_000);

it("is on the gateway, before its paths are taken, and in what is deployed", () => {
  const gateway = readFileSync("scripts/collaboration-gateway.mjs", "utf8");
  for (const name of ["collaboration-gateway", "agent-hub", "run-relay"]) expect(readFileSync(`scripts/${name}.mjs`, "utf8")).toContain("...messageLimits(");
  expect(gateway.indexOf("guardUnreadSockets(server.httpServer)")).toBeGreaterThan(0);
  expect(readFileSync("deploy/collaboration-gateway/Dockerfile", "utf8")).toContain("scripts/socket-guard.mjs");
});
