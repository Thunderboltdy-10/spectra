import { createServer, request as httpRequest } from "node:http";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { createAppHosts } from "./agent-hub-apps.mjs";
import { NO_APPS_CLOSE, NO_BRIDGE_CLOSE, OLD_BRIDGE_CLOSE, PIPE_TIMEOUT_CLOSE, TICKET_OVER_CLOSE, holdFrame, installAgentHub, readAgentHubTicket, signAgentHubTicket } from "./agent-hub.mjs";

const serverKey = "s".repeat(40);
const bridgeKey = "b".repeat(40);
const soon = () => Date.now() + 60_000;
const opened = [];

async function hub(options = {}) {
  const http = createServer();
  const rooms = new WebSocketServer({ noServer: true });
  const roomUpgrades = [];
  http.on("upgrade", (request, socket, head) => {
    roomUpgrades.push(request.url);
    rooms.handleUpgrade(request, socket, head, (ws) => ws.close());
  });
  const installed = installAgentHub(http, { serverKey, bridgeKey, ...options });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const { port } = http.address();
  const url = `ws://127.0.0.1:${port}/_spectra/agent-hub`;
  opened.push(() => {
    installed.close();
    http.close();
  });
  return { url, port, installed, roomUpgrades };
}

function connect(url, ticket, headers) {
  const socket = new WebSocket(url, ticket ? ["spectra-agent", ticket] : ["spectra-agent"], { headers });
  // Ending a socket still connecting emits an error nobody is waiting for.
  socket.on("error", () => undefined);
  opened.push(() => socket.terminate());
  return socket;
}

const nextFrame = (socket) => once(socket, "message").then(([data]) => String(data));
/** The next pipe a Bridge is asked to open, past the hub's own store question. */
const nextOpen = (control, provider) => new Promise((resolve) => {
  const listen = (data) => {
    const frame = JSON.parse(String(data));
    if (frame.provider !== provider) return;
    control.off("message", listen);
    resolve(frame);
  };
  control.on("message", listen);
});
const closed = (socket) => once(socket, "close").then(([code]) => code);
const refused = (socket) =>
  new Promise((resolve) => socket.on("unexpected-response", (_request, response) => resolve(response.statusCode)));

afterEach(() => {
  for (const close of opened.splice(0)) close();
});

describe("agent hub tickets", () => {
  it("accepts its own and refuses forged, expired or other keys", async () => {
    const ticket = await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey);
    expect(readAgentHubTicket(ticket, serverKey)?.sub).toBe("acct");
    expect(readAgentHubTicket(ticket, bridgeKey)).toBeNull();
    expect(readAgentHubTicket(await signAgentHubTicket({ sub: "acct", exp: Date.now() - 1 }, serverKey), serverKey)).toBeNull();
    expect(readAgentHubTicket(`${ticket}x`, serverKey)).toBeNull();
    expect(readAgentHubTicket("nonsense", serverKey)).toBeNull();
  });
});

describe("agent hub", () => {
  it("has a computer show its ticket again after a while, and leaves what is open alone", async () => {
    const { url } = await hub({ bridgeStaysMs: 300 });
    const ticket = await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey);
    const control = connect(`${url}/bridge`, ticket);
    await once(control, "open");
    const server = connect(`${url}/server?provider=codex`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey));
    const { open } = await nextOpen(control, "codex");
    const pipe = connect(`${url}/pipe?sid=${open}`);
    await once(pipe, "open");
    expect(await closed(control)).toBe(1012);
    server.send("still here");
    expect(await nextFrame(pipe)).toBe("still here");
    // A removed computer gets no new ticket, and its old one has run out.
    const late = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: Date.now() - 1 }, bridgeKey));
    expect(await refused(late)).toBe(401);
  });

  it("pipes the server to the account's Bridge and keeps frames sent before the pipe opened", async () => {
    const { url } = await hub();
    const control = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    await once(control, "open");
    const server = connect(`${url}/server?provider=codex`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey));
    const asked = nextOpen(control, "codex");
    await once(server, "open");
    server.send("early");
    const { open, provider } = await asked;
    expect(provider).toBe("codex");
    const pipe = connect(`${url}/pipe?sid=${open}`);
    const first = nextFrame(pipe);
    await once(pipe, "open");
    expect(await first).toBe("early");
    const reply = nextFrame(server);
    pipe.send("from the cli");
    expect(await reply).toBe("from the cli");
    const ended = closed(pipe);
    server.close();
    await ended;
  });

  it("weighs what it keeps for a Bridge that hasn't answered, not only counts it", () => {
    const ends = [];
    const ws = { close: (code) => ends.push(code) };
    const frames = [];
    holdFrame(ws, frames, Buffer.alloc(60), true, 100);
    holdFrame(ws, frames, Buffer.alloc(40), true, 100);
    expect([frames.length, ends]).toEqual([2, []]);
    holdFrame(ws, frames, Buffer.alloc(1), true, 100);
    expect([frames.length, ends]).toEqual([0, [1009]]);
    for (let n = 0; n < 65; n += 1) holdFrame(ws, frames, Buffer.alloc(0), true, 100);
    expect(ends).toEqual([1009, 1009]);
  });

  it("says so when the account has no Bridge, and never reaches another account's", async () => {
    const { url } = await hub();
    const control = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "someone-else", exp: soon() }, bridgeKey));
    await once(control, "open");
    const server = connect(`${url}/server?provider=claude`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey));
    expect(await closed(server)).toBe(NO_BRIDGE_CLOSE);
  });

  it("waits for a Bridge whose line just broke, and keeps what was said meanwhile", async () => {
    const { url } = await hub({ backSoonMs: 2_000 });
    const bridge = async () => {
      const control = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
      await once(control, "open");
      return control;
    };
    const first = await bridge();
    first.close();
    await closed(first);
    const server = connect(`${url}/server?provider=claude`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey));
    await once(server, "open");
    server.send("hello");
    const back = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    const { open: sid } = await nextOpen(back, "claude");
    const pipe = connect(`${url}/pipe?sid=${sid}`);
    expect(await nextFrame(pipe)).toBe("hello");
    pipe.send("hi");
    expect(await nextFrame(server)).toBe("hi");
  });

  it("says a Bridge is off once it has not come back", async () => {
    const { url } = await hub({ backSoonMs: 60 });
    const control = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    await once(control, "open");
    control.close();
    await closed(control);
    const ask = async () => closed(connect(`${url}/server?provider=claude`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey)));
    expect(await ask()).toBe(NO_BRIDGE_CLOSE);
    expect(await ask()).toBe(NO_BRIDGE_CLOSE);
  });

  it("gives up when the Bridge does not answer", async () => {
    const { url } = await hub({ pipeWaitMs: 30 });
    const control = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    await once(control, "open");
    const server = connect(`${url}/server?provider=codex`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey));
    expect(await closed(server)).toBe(PIPE_TIMEOUT_CLOSE);
  });

  it("refuses browsers, wrong keys, unknown pipes, and unknown providers", async () => {
    const { url } = await hub();
    const ticket = await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey);
    expect(await refused(connect(`${url}/server?provider=codex`, ticket, { Origin: "https://example.com" }))).toBe(403);
    expect(await refused(connect(`${url}/bridge`, ticket))).toBe(401);
    expect(await refused(connect(`${url}/pipe?sid=nope`))).toBe(404);
    expect(await refused(connect(`${url}/server?provider=gemini`, ticket))).toBe(400);
  });

  it("routes a browser to the computer holding its store, and lets it only open and see works", async () => {
    const appOrigin = "https://app.spectra.test";
    const { url, installed } = await hub({ browserOrigins: [appOrigin] });
    const answerProbe = async (control, storeId) => {
      const { open } = await nextOpen(control, "store");
      const pipe = connect(`${url}/pipe?sid=${open}`);
      const asked = JSON.parse(await nextFrame(pipe));
      expect(asked).toMatchObject({ method: "summary" });
      pipe.send(JSON.stringify({ id: asked.id, result: { storeId } }));
      await closed(pipe);
    };
    const laptop = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    const probedLaptop = answerProbe(laptop, "store-laptop");
    await once(laptop, "open");
    await probedLaptop;
    const desktop = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    const probedDesktop = answerProbe(desktop, "store-desktop");
    await once(desktop, "open");
    await probedDesktop;
    expect(installed.storeConnected("acct", "store-laptop")).toBe(true);

    const ticket = await signAgentHubTicket({ sub: "acct", exp: soon(), use: "browser" }, serverKey);
    const askedLaptop = nextOpen(laptop, "store");
    const browser = connect(`${url}/browser?provider=store&store=store-laptop`, ticket, { Origin: appOrigin });
    await once(browser, "open");
    const { open } = await askedLaptop;
    const pipe = connect(`${url}/pipe?sid=${open}`);
    await once(pipe, "open");
    const seen = [];
    pipe.on("message", (data) => seen.push(JSON.parse(String(data)).method));
    const refusedReply = nextFrame(browser);
    browser.send(JSON.stringify({ id: 1, method: "remove", params: { artifactId: "a" } }));
    expect(JSON.parse(await refusedReply)).toMatchObject({ id: 1, error: expect.any(String) });
    const reached = nextFrame(pipe);
    browser.send(JSON.stringify({ id: 2, method: "get", params: { artifactId: "a" } }));
    await reached;
    expect(seen).toEqual(["get"]);

    const room = connect(`${url}/browser?provider=rooms&store=store-desktop`, ticket, { Origin: appOrigin });
    const askedDesktop = nextOpen(desktop, "rooms");
    await once(room, "open");
    expect((await askedDesktop).provider).toBe("rooms");

    const away = connect(`${url}/browser?provider=store&store=store-elsewhere`, ticket, { Origin: appOrigin });
    expect(await closed(away)).toBe(NO_BRIDGE_CLOSE);
  });

  it("keeps browser and server tickets apart, and browsers to Spectra's own pages", async () => {
    const appOrigin = "https://app.spectra.test";
    const { url } = await hub({ browserOrigins: [appOrigin] });
    const serverTicket = await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey);
    const browserTicket = await signAgentHubTicket({ sub: "acct", exp: soon(), use: "browser" }, serverKey);
    const path = `${url}/browser?provider=rooms&store=store-1`;
    expect(await refused(connect(path, browserTicket, { Origin: "https://elsewhere.example" }))).toBe(403);
    expect(await refused(connect(path, browserTicket))).toBe(403);
    expect(await refused(connect(path, serverTicket, { Origin: appOrigin }))).toBe(401);
    expect(await refused(connect(`${url}/browser?provider=codex&store=store-1`, browserTicket, { Origin: appOrigin }))).toBe(400);
    expect(await refused(connect(`${url}/browser?provider=rooms`, browserTicket, { Origin: appOrigin }))).toBe(400);
    expect(await refused(connect(`${url}/server?provider=store`, browserTicket))).toBe(401);
  });

  it("lets Spectra inside an assistant in by its ticket, for as long as that ticket lasts", async () => {
    const { url } = await hub({ browserOrigins: ["https://app.spectra.test"] });
    const control = connect(`${url}/bridge`, await signAgentHubTicket({ sub: "acct", exp: soon() }, bridgeKey));
    await once(control, "open");
    const ticket = await signAgentHubTicket({ sub: "acct", exp: Date.now() + 400, use: "browser", view: true }, serverKey);
    const path = `${url}/browser?provider=rooms&store=store-1`;
    const asked = nextOpen(control, "rooms");
    const view = connect(path, ticket, { Origin: "https://view.assistant.example" });
    await once(view, "open");
    const pipe = connect(`${url}/pipe?sid=${(await asked).open}`);
    await once(pipe, "open");
    expect(await closed(view)).toBe(1012);
    expect(await refused(connect(path, ticket))).toBe(403);
    expect(await refused(connect(`${url}/server?provider=rooms`, await signAgentHubTicket({ sub: "acct", exp: soon(), use: "browser", view: true }, serverKey)))).toBe(401);
  });

  it("leaves every other upgrade to the rooms", async () => {
    const { port, roomUpgrades } = await hub();
    const room = connect(`ws://127.0.0.1:${port}/some-room`);
    await closed(room);
    expect(roomUpgrades).toEqual(["/some-room"]);
  });
});

describe("one computer of the person, for its code", () => {
  const page = "http://localhost:3000";
  const bridge = async (url, device, afar = true, sub = "acct") => {
    const control = connect(`${url}/bridge${afar ? "?afar=1" : ""}`, await signAgentHubTicket({ sub, device, exp: soon() }, bridgeKey));
    await once(control, "open");
    return control;
  };
  const browser = (extra = {}) => signAgentHubTicket({ sub: "acct", exp: soon(), use: "browser", ...extra }, serverKey);

  it("goes to the computer that is named, says why when it can't, and never reaches another account's", async () => {
    const { url } = await hub({ browserOrigins: [page] });
    const [pc] = [await bridge(url, "pc"), await bridge(url, "laptop"), await bridge(url, "old", false), await bridge(url, "bens", true, "ben")];
    const asked = nextOpen(pc, "code");
    const line = connect(`${url}/browser?provider=code&computer=pc`, await browser(), { Origin: page });
    const pipe = connect(`${url}/pipe?sid=${(await asked).open}`);
    await once(pipe, "open");
    pipe.send('{"is":"hello"}');
    expect(await nextFrame(line)).toBe('{"is":"hello"}');
    for (const [computer, code] of [["gone", NO_BRIDGE_CLOSE], ["bens", NO_BRIDGE_CLOSE], ["old", OLD_BRIDGE_CLOSE]])
      expect(await closed(connect(`${url}/browser?provider=code&computer=${computer}`, await browser(), { Origin: page }))).toBe(code);
    // Without an address for apps, none is shown.
    expect(await closed(connect(`${url}/browser?provider=app&computer=pc&project=p`, await browser(), { Origin: page }))).toBe(NO_APPS_CLOSE);
  });

  it("takes what the server has for one computer to that one or to none", async () => {
    const { url } = await hub({ browserOrigins: [page], backSoonMs: 200 });
    const [pc, laptop] = [await bridge(url, "pc"), await bridge(url, "laptop")];
    const server = async (query) => connect(`${url}/server?provider=${query}`, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey));
    // Another of the same person's answers for one that is away, but never where only that one will do.
    const instead = Promise.race([nextOpen(pc, "store"), nextOpen(laptop, "store")]);
    await server("store&computer=away");
    expect((await instead).open).toBeTruthy();
    const nobody = [];
    for (const control of [pc, laptop]) control.on("message", (data) => nobody.push(JSON.parse(String(data)).provider));
    expect(await closed(await server("store-at&computer=away"))).toBe(NO_BRIDGE_CLOSE);
    expect(nobody.filter((provider) => provider === "store")).toEqual([]);
    const asked = nextOpen(pc, "store");
    await server("store-at&computer=pc");
    expect((await asked).open).toBeTruthy();
    expect(await refused(await server("store-at"))).toBe(400);
    expect(await refused(connect(`${url}/browser?provider=store-at&computer=pc`, await browser(), { Origin: page }))).toBe(400);
  });

  it("isn't for other pages, the server's own tickets, or Spectra inside an assistant", async () => {
    const { url } = await hub({ browserOrigins: [page] });
    await bridge(url, "pc");
    const at = `${url}/browser?provider=terminal&computer=pc`;
    expect(await refused(connect(at, await browser(), { Origin: "https://evil.example" }))).toBe(403);
    expect(await refused(connect(at, await browser()))).toBe(403);
    expect(await refused(connect(at, await signAgentHubTicket({ sub: "acct", exp: soon() }, serverKey), { Origin: page }))).toBe(401);
    expect(await refused(connect(at, await browser({ view: true }), { Origin: page }))).toBe(401);
    expect(await refused(connect(`${url}/browser?provider=terminal`, await browser(), { Origin: page }))).toBe(400);
  });

  it("ends when the ticket does, unless the page shows a newer one of the same person", async () => {
    const { url } = await hub({ browserOrigins: [page] });
    const pc = await bridge(url, "pc");
    const open = async () => {
      const asked = nextOpen(pc, "code");
      const line = connect(`${url}/browser?provider=code&computer=pc`, await browser({ exp: Date.now() + 500 }), { Origin: page });
      const pipe = connect(`${url}/pipe?sid=${(await asked).open}`);
      await once(pipe, "open");
      return { line, pipe };
    };
    const left = await open();
    left.line.send(JSON.stringify({ ticket: await signAgentHubTicket({ sub: "ben", exp: soon(), use: "browser" }, serverKey) }));
    expect(await closed(left.line)).toBe(TICKET_OVER_CLOSE);
    const kept = await open();
    const heard = nextFrame(kept.pipe);
    kept.line.send(JSON.stringify({ ticket: await browser() }));
    await new Promise((resolve) => setTimeout(resolve, 700));
    kept.line.send('{"id":1}');
    // The ticket itself never reaches the computer.
    expect(await heard).toBe('{"id":1}');
  });
});

describe("a running app's own address", () => {
  const page = "http://localhost:3000";
  /** A computer whose app answers with what it was asked. */
  const open = async (options = {}) => {
    const made = await hub({ browserOrigins: [page], ...options });
    const port = made.port;
    return { ...made, port };
  };
  const frame = (id, kind, rest = "") => {
    const head = Buffer.alloc(5);
    head.writeUInt32BE(id);
    head[4] = kind;
    return Buffer.concat([head, Buffer.from(rest)]);
  };
  const ask = (method, port, address, headers, words) => new Promise((resolve, reject) => {
    const url = new URL(address);
    httpRequest({ method, host: "127.0.0.1", port, path: url.pathname + url.search, headers: { host: url.host, ...headers } }, (response) => {
      let body = "";
      response.on("data", (piece) => (body += piece));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on("error", reject).end(words);
  });
  const get = (port, address, headers = {}) => ask("GET", port, address, headers);
  const post = (port, address, words, headers = {}) => ask("POST", port, address, headers, words);

  it("opens once with its key, answers only who opened it, and is gone with the page", async () => {
    const { url, port, installed } = await open({ appsAt: "http://localhost:4999" });
    const control = connect(`${url}/bridge?afar=1`, await signAgentHubTicket({ sub: "acct", device: "pc", exp: soon() }, bridgeKey));
    await once(control, "open");
    const asked = nextOpen(control, "app");
    const line = connect(`${url}/browser?provider=app&computer=pc&project=p1&pass=word`, await signAgentHubTicket({ sub: "acct", exp: Date.now() + 1_500, use: "browser" }, serverKey), { Origin: page });
    const told = nextFrame(line);
    const { open: sid, project, pass } = await asked;
    // The computer decides by the word it gave this device.
    expect([project, pass]).toEqual(["p1", "word"]);
    const pipe = connect(`${url}/pipe?sid=${sid}`);
    await once(pipe, "open");
    const heads = [];
    pipe.on("message", (data, isBinary) => {
      if (!isBinary) return;
      const [id, kind] = [data.readUInt32BE(0), data[4]];
      if (kind !== 1) return;
      heads.push(JSON.parse(data.subarray(5).toString()));
      pipe.send(frame(id, 1, JSON.stringify({ status: 200, headers: [["content-type", "text/html"], ["x-frame-options", "DENY"], ["content-security-policy", "frame-ancestors 'none'; img-src *"]] })));
      pipe.send(frame(id, 2, "hello"));
      pipe.send(frame(id, 3));
    });
    pipe.send(JSON.stringify({ is: "app", path: "/start?x=1" }));
    const { address, key } = JSON.parse(await told);
    expect(address).not.toContain(key);
    const own = new URL(address).origin;
    // The name alone is worth nothing.
    expect((await get(port, `${own}/`)).status).toBe(403);
    const tab = { "sec-fetch-dest": "document" };
    expect((await get(port, `${own}/__spectra/open?key=wrong`, tab)).status).toBe(403);
    // In a frame an address with the key opens nothing: a shared visual could lead its frame there. It asks the page around it.
    for (const headers of [{ "sec-fetch-dest": "iframe" }, {}]) {
      const framed = await get(port, `${address}?key=${key}`, headers);
      expect(framed.headers["set-cookie"]).toBeUndefined();
      expect(framed.body).toContain(`const spectra = ["${page}"]`);
      expect(framed.body).not.toContain(key);
    }
    for (const [origin, given] of [["https://evil.example", key], [own, "wrong"]]) {
      const no = await post(port, address, given, { origin });
      expect(no.status).not.toBe(204);
      expect(no.headers["set-cookie"]).toBeUndefined();
    }
    const entered = await post(port, address, key, { origin: own });
    expect(entered.status).toBe(204);
    const [cookie] = entered.headers["set-cookie"][0].split(";");
    expect(entered.headers["set-cookie"][0]).toMatch(/HttpOnly.*Partitioned/);
    // A key opens it once.
    expect((await post(port, address, key, { origin: own })).status).toBe(403);
    expect((await get(port, `${address}?key=${key}`, tab)).status).toBe(403);
    // A tab of its own gets another, in its address.
    const again = nextFrame(line);
    line.send('{"again":true}');
    const another = JSON.parse(await again).key;
    expect((await get(port, `${address}?key=${another}`, tab)).status).toBe(302);
    expect((await get(port, `${own}/__spectra/in`, { cookie })).headers.location).toBe("/start?x=1");
    expect((await get(port, `${own}/__spectra/in`)).body).toContain("own-tab");
    const seen = await get(port, `${own}/a?b=1`, { cookie: `mine=1; ${cookie}` });
    expect(seen).toMatchObject({ status: 200, body: "hello" });
    expect(seen.headers["x-frame-options"]).toBeUndefined();
    expect(seen.headers["content-security-policy"]).toBe(`img-src *, frame-ancestors ${page}`);
    expect(heads[0].path).toBe("/a?b=1");
    // Our cookie stays with us; the app gets its own.
    expect(heads[0].headers.find(([name]) => name.toLowerCase() === "cookie")).toEqual(["cookie", "mine=1"]);
    // Another site's page can't act with the person's cookie.
    expect((await get(port, `${own}/a`, { cookie, origin: "https://evil.example" })).status).toBe(403);
    expect((await get(port, `http://${"a".repeat(40)}.localhost:4999/`, { cookie })).status).toBe(404);
    line.close();
    await closed(pipe);
    expect((await get(port, `${own}/a`, { cookie })).status).toBe(404);
    expect(installed.bridgeConnected("acct")).toBe(true);
  });

  it("never gives one on Spectra's own site, or without a certificate", async () => {
    for (const [at, spectra] of [["https://apps.spectra.example", "https://spectra.example"], ["http://apps.example", "https://spectra.example"], ["nonsense", page]])
      expect(createAppHosts(createServer(), { at, spectra: [spectra] }), at).toBeNull();
    expect(createAppHosts(createServer(), { at: "https://other.example", spectra: ["https://spectra.test"] })).not.toBeNull();
  });
});
