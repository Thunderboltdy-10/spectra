import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";

/*
 * Connects Spectra's server to the Bridge on the user's own computer.
 *
 * A deployed server cannot reach 127.0.0.1, and a computer at home accepts no
 * incoming connections. So both dial out to here. The Bridge keeps one control
 * socket open for its account. When the server wants a CLI session it connects
 * with a ticket for that account; the hub asks the account's newest Bridge to
 * open a pipe, and from then on passes frames both ways without reading them.
 *
 * Nothing is stored and no frame is inspected. Rooms never touch this.
 *
 * Browsers come here too, for work kept on one of their own computers when
 * the page can't reach it on 127.0.0.1 (Safari, a school policy, another
 * computer). A browser names the store it wants; the hub asks each Bridge once
 * which store it holds, so the pipe goes to the right computer. A browser's
 * store requests are limited to opening and seeing a work: the hub reads the
 * method name of those, and only those.
 */

export const AGENT_HUB_PREFIX = "/_spectra/agent-hub/";
const PROTOCOL = "spectra-agent";
/** Provider frames can carry whole documents. */
const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const PIPE_WAIT_MS = 8_000;
const PING_MS = 20_000;
/** Frames the server sends before the pipe exists. */
const MAX_WAITING_FRAMES = 64;
export const NO_BRIDGE_CLOSE = 4404;
export const PIPE_TIMEOUT_CLOSE = 4408;
/** A browser's pipes for one account; a runaway tab stops here. */
const MAX_BROWSER_PIPES = 48;
/** What a browser may ask a store for through the hub: open, start and look back at a work. */
export const BROWSER_STORE_METHODS = new Set(["summary", "get", "seed", "versions", "version"]);
const STORE_ID = /^[A-Za-z0-9_.:-]{1,120}$/;


export { signAgentHubTicket } from "../shared/agent-hub-ticket.mjs";

export function readAgentHubTicket(ticket, key, now = Date.now()) {
  const [body, signature] = String(ticket ?? "").split(".");
  if (!body || !signature || !key) return null;
  const wanted = createHmac("sha256", key).update(body).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (claims.aud !== "spectra-agent-hub" || typeof claims.sub !== "string" || !claims.sub) return null;
    return typeof claims.exp === "number" && claims.exp > now ? claims : null;
  } catch {
    return null;
  }
}

function offeredTicket(request) {
  const offered = String(request.headers["sec-websocket-protocol"] ?? "")
    .split(",")
    .map((value) => value.trim());
  return offered.find((value) => value !== PROTOCOL) ?? null;
}

function refuse(socket, status) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function forward(from, to, allow = () => true) {
  from.on("message", (data, isBinary) => {
    if (!allow(data, isBinary)) return;
    if (to.readyState === WebSocket.OPEN) to.send(data, { binary: isBinary });
  });
}

/** A browser's store request goes on only for the methods it may use; anything else is answered here. */
function browserStoreGate(browser) {
  return (data, isBinary) => {
    let request = null;
    try {
      request = isBinary ? null : JSON.parse(String(data));
    } catch {
      request = null;
    }
    if (request && typeof request.method === "string" && BROWSER_STORE_METHODS.has(request.method)) return true;
    if (browser.readyState === WebSocket.OPEN)
      browser.send(JSON.stringify({ id: request?.id ?? null, error: "This can only be done on the computer itself." }));
    return false;
  };
}

/**
 * Takes the hub's paths from the HTTP server's upgrade event and hands every
 * other upgrade to whoever was already listening.
 *
 * @param {import("node:http").Server} httpServer
 * @param {{ serverKey: string, bridgeKey: string, browserOrigins?: string[], now?: () => number, pipeWaitMs?: number }} options
 */
export function installAgentHub(httpServer, { serverKey, bridgeKey, browserOrigins = [], now = () => Date.now(), pipeWaitMs = PIPE_WAIT_MS }) {
  const origins = new Set(browserOrigins.map((origin) => origin.trim().replace(/\/$/, "")).filter(Boolean));
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_FRAME_BYTES,
    handleProtocols: (protocols) => (protocols.has(PROTOCOL) ? PROTOCOL : false),
  });
  /** @type {Map<string, Set<WebSocket>>} */
  const bridges = new Map();
  /** The store each Bridge holds, once it has said. */
  const storeOf = new WeakMap();
  /** @type {Map<string, number>} */
  const browserPipes = new Map();
  /** @type {Map<string, { server: WebSocket | null, waiting: Array<[unknown, boolean]>, timer: ReturnType<typeof setTimeout>, hold?: Function, gate?: Function, probe?: WebSocket }>} */
  const pending = new Map();

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, PING_MS);
  heartbeat.unref?.();

  const accept = (request, socket, head, then) =>
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.isAlive = true;
      ws.on("pong", () => {
        ws.isAlive = true;
      });
      ws.on("error", () => ws.terminate());
      then(ws);
    });

  /** Asks a Bridge which store it holds: one small request when it connects. Older Bridges just don't say. */
  const probe = (bridge) => {
    const sid = randomBytes(24).toString("base64url");
    pending.set(sid, {
      server: null,
      waiting: [],
      probe: bridge,
      timer: setTimeout(() => pending.delete(sid), pipeWaitMs),
    });
    bridge.send(JSON.stringify({ open: sid, provider: "store" }));
  };

  const onBridge = (ws, accountId) => {
    const set = bridges.get(accountId) ?? new Set();
    set.add(ws);
    bridges.set(accountId, set);
    ws.on("close", () => {
      set.delete(ws);
      if (!set.size && bridges.get(accountId) === set) bridges.delete(accountId);
    });
    probe(ws);
  };

  /** The account's Bridge for this store; without a store, or before Bridges have said, the newest one. */
  const bridgeFor = (accountId, store) => {
    const open = [...(bridges.get(accountId) ?? [])].filter((ws) => ws.readyState === WebSocket.OPEN);
    if (!store) return open.at(-1);
    const exact = open.filter((ws) => storeOf.get(ws) === store).at(-1);
    return exact ?? open.filter((ws) => !storeOf.has(ws)).at(-1);
  };

  const onServer = (ws, accountId, provider, { store, browser = false } = {}) => {
    const bridge = bridgeFor(accountId, store);
    if (!bridge) {
      ws.close(NO_BRIDGE_CLOSE, "The Bridge is not connected");
      return;
    }
    const sid = randomBytes(24).toString("base64url");
    const session = {
      server: ws,
      waiting: [],
      timer: setTimeout(() => {
        pending.delete(sid);
        ws.close(PIPE_TIMEOUT_CLOSE, "The Bridge did not answer");
      }, pipeWaitMs),
      ...(browser && provider === "store" ? { gate: browserStoreGate(ws) } : {}),
    };
    pending.set(sid, session);
    const hold = (data, isBinary) => {
      if (session.gate && !session.gate(data, isBinary)) return;
      if (session.waiting.length >= MAX_WAITING_FRAMES) ws.close(1009, "Too many frames before the Bridge answered");
      else session.waiting.push([data, isBinary]);
    };
    ws.on("message", hold);
    session.hold = hold;
    ws.on("close", () => {
      if (!pending.delete(sid)) return;
      clearTimeout(session.timer);
    });
    bridge.send(JSON.stringify({ open: sid, provider }));
  };

  const onProbe = (ws, session) => {
    ws.once("message", (data) => {
      try {
        const reply = JSON.parse(String(data));
        const store = reply?.result?.storeId;
        if (typeof store === "string" && STORE_ID.test(store)) storeOf.set(session.probe, store);
      } catch {
        // A Bridge that can't say keeps serving by being the newest.
      }
      ws.close();
    });
    ws.send(JSON.stringify({ id: "hub", method: "summary", params: {} }));
  };

  const onPipe = (ws, sid) => {
    const session = pending.get(sid);
    if (!session) {
      ws.close(PIPE_TIMEOUT_CLOSE, "That session has gone");
      return;
    }
    pending.delete(sid);
    clearTimeout(session.timer);
    if (session.probe) return onProbe(ws, session);
    const { server, waiting, hold, gate } = session;
    server.off("message", hold);
    for (const [data, isBinary] of waiting) ws.send(data, { binary: isBinary });
    forward(server, ws, gate);
    forward(ws, server);
    server.on("close", () => ws.close());
    ws.on("close", () => {
      if (server.readyState === WebSocket.OPEN) server.close();
    });
  };

  const onBrowser = (ws, accountId, provider, store) => {
    const open = browserPipes.get(accountId) ?? 0;
    if (open >= MAX_BROWSER_PIPES) {
      ws.close(1013, "Too many connections to this computer");
      return;
    }
    browserPipes.set(accountId, open + 1);
    ws.on("close", () => {
      const left = (browserPipes.get(accountId) ?? 1) - 1;
      if (left > 0) browserPipes.set(accountId, left);
      else browserPipes.delete(accountId);
    });
    onServer(ws, accountId, provider, { store, browser: true });
  };

  const handle = (request, socket, head) => {
    const url = new URL(request.url, "http://hub");
    const role = url.pathname.slice(AGENT_HUB_PREFIX.length);
    const origin = request.headers.origin;
    if (role === "browser") {
      const claims = readAgentHubTicket(offeredTicket(request), serverKey, now());
      // Only Spectra's own pages, with a ticket made for a browser. Inside ChatGPT or Claude
      // the page has an address of theirs, so there the ticket itself says so.
      const inAssistant = claims?.use === "browser" && claims.view === true;
      if (!inAssistant && (!origin || !origins.has(origin))) return refuse(socket, "403 Forbidden");
      const provider = url.searchParams.get("provider");
      const store = url.searchParams.get("store");
      if (!["rooms", "store"].includes(provider) || !store || !STORE_ID.test(store)) return refuse(socket, "400 Bad Request");
      if (!claims || claims.use !== "browser") return refuse(socket, "401 Unauthorized");
      return accept(request, socket, head, (ws) => {
        if (inAssistant) {
          // The next ticket is only given while the connection holds, so ending it closes this too.
          const over = setTimeout(() => ws.close(1012, "Ask again"), claims.exp - now());
          ws.on("close", () => clearTimeout(over));
        }
        onBrowser(ws, claims.sub, provider, store);
      });
    }
    // Browsers always send an Origin. Only the Bridge and the server belong past here.
    if (origin) return refuse(socket, "403 Forbidden");
    if (role === "pipe") {
      // The session id was given only to the account's own Bridge.
      const sid = url.searchParams.get("sid");
      if (!sid || !pending.has(sid)) return refuse(socket, "404 Not Found");
      return accept(request, socket, head, (ws) => onPipe(ws, sid));
    }
    if (role === "bridge") {
      const claims = readAgentHubTicket(offeredTicket(request), bridgeKey, now());
      if (!claims) return refuse(socket, "401 Unauthorized");
      return accept(request, socket, head, (ws) => onBridge(ws, claims.sub));
    }
    if (role === "server") {
      const provider = url.searchParams.get("provider");
      if (!["codex", "claude", "rooms", "store"].includes(provider)) return refuse(socket, "400 Bad Request");
      const claims = readAgentHubTicket(offeredTicket(request), serverKey, now());
      // A browser's ticket opens only what a browser may open.
      if (!claims || claims.use !== undefined) return refuse(socket, "401 Unauthorized");
      const store = url.searchParams.get("store");
      return accept(request, socket, head, (ws) =>
        onServer(ws, claims.sub, provider, store && STORE_ID.test(store) ? { store } : {}));
    }
    return refuse(socket, "404 Not Found");
  };

  const others = httpServer.listeners("upgrade").slice();
  httpServer.removeAllListeners("upgrade");
  httpServer.on("upgrade", (request, socket, head) => {
    if (request.url?.startsWith(AGENT_HUB_PREFIX)) return handle(request, socket, head);
    for (const listener of others) listener.call(httpServer, request, socket, head);
  });

  return {
    bridgeConnected: (accountId) => bridges.has(accountId),
    /** Whether the computer holding this store is on, as far as the hub knows. */
    storeConnected: (accountId, store) => [...(bridges.get(accountId) ?? [])].some((ws) => storeOf.get(ws) === store),
    close() {
      clearInterval(heartbeat);
      for (const socket of wss.clients) socket.close(1012, "Restarting");
      wss.close();
    },
  };
}
