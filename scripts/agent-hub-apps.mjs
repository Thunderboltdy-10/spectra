import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocketServer } from "ws";
import { messageLimits } from "./socket-guard.mjs";

/*
 * An address for a project's running app, for its own person on another
 * device. The app runs on their computer; what a browser asks at the address
 * goes down one line to that computer, which answers from that app's port and
 * nothing else (bridge-core/src/code/afar_app.rs).
 *
 * The app is somebody's code, so it never shares a site with Spectra: `at` is
 * a domain of its own, and each opening gets a name there nobody can guess.
 * The name alone opens nothing: Spectra's page gets a key that works once and
 * leaves a cookie. All of it ends with the ticket of the page that opened it.
 *
 * In an address the key opens a tab of its own only. A frame is handed it by the
 * Spectra page around it, which gives it to the frame it opened itself: a visual
 * somebody shared could otherwise lead its own frame to its maker's app, with
 * what it shows in the address.
 */

const HEAD = 1;
const BYTES = 2;
const END = 3;
const STOP = 4;
const WORDS = 5;
const DATA = 6;
const TAKEN = 7;

const COOKIE = "__Host-spectra-app";
const OWN = "/__spectra/";
const PIECE = 64 * 1024;
const MOST_SENT = 32 * 1024 * 1024;
const OPEN = 200;
/** For one person. The oldest that no page holds any more makes room. */
const APPS_EACH = 8;
const NAME = /^[a-z0-9]{40}$/;

const made = () => randomBytes(32).toString("base64url");
const same = (a, b) => {
  const [one, other] = [Buffer.from(String(a ?? "")), Buffer.from(String(b ?? ""))];
  return one.length === other.length && timingSafeEqual(one, other);
};
const siteOf = (host) => host.split(".").slice(-2).join(".");

const page = (title, detail, script = "") => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center}p{margin:0;opacity:.7}h1{font-size:18px;margin:0 0 4px}</style><h1>${title}</h1><p>${detail}</p>${script}</html>`;

/** Asks the Spectra page around it for the key, and takes it from nobody else. */
const handed = (spectra) => `<script>
const spectra = ${JSON.stringify(spectra).replace(/</g, "\\u003c")};
addEventListener("message", async (event) => {
  if (event.source !== parent || parent === window || !spectra.includes(event.origin) || typeof event.data?.spectraKey !== "string") return;
  const { ok } = await fetch("${OWN}open", { method: "POST", body: event.data.spectraKey });
  if (ok) location.replace("${OWN}in");
  else document.querySelector("h1").textContent = "Open the app again in Spectra";
});
for (const at of spectra) try { parent.postMessage({ spectraApp: "key" }, at) } catch {}
</script>`;

/** What a browser gets for a page the app sent: only Spectra may show it inside itself. */
export function shownHeaders(headers, spectra) {
  const kept = headers.filter(([name]) => !["x-frame-options", "content-security-policy", "content-security-policy-report-only"].includes(name.toLowerCase()));
  for (const [name, value] of headers) {
    if (name.toLowerCase() !== "content-security-policy") continue;
    const rest = value.split(";").map((part) => part.trim()).filter((part) => part && !/^frame-ancestors\b/i.test(part)).join("; ");
    if (rest) kept.push([name, rest]);
  }
  kept.push(["content-security-policy", `frame-ancestors ${spectra.join(" ") || "'none'"}`], ["x-robots-tag", "noindex"]);
  if (!headers.some(([name]) => name.toLowerCase() === "referrer-policy")) kept.push(["referrer-policy", "same-origin"]);
  return kept;
}

/** The app's cookies without the one that is ours. */
const withoutOurs = (cookie) => cookie.split(";").map((one) => one.trim()).filter((one) => one && !one.startsWith(`${COOKIE}=`)).join("; ");
const ours = (request) => String(request.headers.cookie ?? "").split(";").map((one) => one.trim()).find((one) => one.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

function askedHeaders(request) {
  const headers = [];
  for (let at = 0; at < request.rawHeaders.length; at += 2) {
    const [name, value] = [request.rawHeaders[at], request.rawHeaders[at + 1]];
    if (name.toLowerCase() !== "cookie") headers.push([name, value]);
    else if (withoutOurs(value)) headers.push([name, withoutOurs(value)]);
  }
  return headers;
}

/**
 * @param {import("node:http").Server} httpServer
 * @param {{ at?: string, spectra: string[] }} options `at`: where the names are made, like `https://apps.example`. Without it no app gets an address.
 */
export function createAppHosts(httpServer, { at, spectra }) {
  let base;
  try {
    base = at?.trim() ? new URL(at.trim()) : null;
  } catch {
    base = null;
  }
  if (!base || !["https:", "http:"].includes(base.protocol)) return null;
  // On Spectra's own site an app could reach its cookies.
  if (spectra.some((origin) => siteOf(new URL(origin).hostname) === siteOf(base.hostname)) && base.hostname !== "localhost") {
    console.error("[agent-hub] SPECTRA_APPS_ORIGIN shares a site with Spectra, so running apps get no address.");
    return null;
  }
  const secure = base.protocol === "https:";
  if (!secure && base.hostname !== "localhost") return null;
  /** @type {Map<string, any>} */
  const shown = new Map();
  const sockets = new WebSocketServer({ noServer: true, ...messageLimits(16 * 1024 * 1024) });

  /** The name a request is for, when it is on the apps' domain at all. */
  const named = (request) => {
    const host = String(request.headers.host ?? "").toLowerCase();
    return host.endsWith(`.${base.host}`) ? host.slice(0, -base.host.length - 1) : null;
  };
  const appOf = (name) => (NAME.test(name) ? shown.get(name) : undefined);
  const holds = (app, request) => same(ours(request), app.cookie);
  /** Another site's page can't act here with the person's cookie. */
  const fromElsewhere = (app, request) => request.headers.origin !== undefined && request.headers.origin !== app.origin;

  const say = (response, status, title, detail, script) => {
    response.writeHead(status, {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer",
      "content-security-policy": `frame-ancestors ${spectra.join(" ") || "'none'"}`,
    });
    response.end(page(title, detail, script));
  };
  const go = (response, to, headers = {}) => {
    response.writeHead(302, { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", ...headers });
    response.end();
  };

  function send(app, id, kind, rest = Buffer.alloc(0), sent) {
    if (app.pipe.readyState !== 1) return sent?.();
    const head = Buffer.alloc(5);
    head.writeUInt32BE(id);
    head[4] = kind;
    app.pipe.send(Buffer.concat([head, rest]), { binary: true }, sent);
  }

  const taken = (app, id, bytes) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(bytes);
    send(app, id, TAKEN, count);
  };

  const begin = (app, request, one, extra) => {
    const id = (app.next = (app.next % 0xffff_ffff) + 1);
    app.open.set(id, one);
    send(app, id, HEAD, Buffer.from(JSON.stringify({ method: request.method, path: request.url, headers: askedHeaders(request), ...extra })));
    return id;
  };

  const answer = (app, request, response) => {
    if (app.open.size >= OPEN) return say(response, 503, "Too much at once", "Try again in a moment.");
    let begun = false;
    const id = begin(app, request, {
      take(kind, rest) {
        if (kind === HEAD) {
          const said = JSON.parse(rest.toString("utf8"));
          begun = true;
          // Several cookies are several lines.
          response.writeHead(said.status, shownHeaders(said.headers, spectra).flat());
          response.flushHeaders();
        } else if (kind === BYTES) response.write(rest, () => taken(app, id, rest.length));
        else if (kind === END) this.end();
        else if (kind === STOP) this.stop();
      },
      end() { app.open.delete(id); response.end(); },
      stop() {
        app.open.delete(id);
        if (begun) response.destroy();
        else say(response, 502, "The app didn’t answer", "It may still be starting. Reload in a moment.");
      },
    });
    let sent = 0;
    request.on("data", (bytes) => {
      sent += bytes.length;
      if (sent > MOST_SENT) return void request.destroy();
      request.pause();
      for (let at = 0; at < bytes.length; at += PIECE) send(app, id, BYTES, bytes.subarray(at, at + PIECE), at + PIECE >= bytes.length ? () => request.resume() : undefined);
    });
    request.on("end", () => send(app, id, END));
    response.on("close", () => { if (app.open.delete(id)) send(app, id, STOP); });
  };

  const onRequest = (request, response) => {
    const name = named(request);
    if (name === null) return false;
    response.on("error", () => undefined);
    const app = appOf(name);
    if (!app) return say(response, 404, "This is closed", "Open the app again in Spectra."), true;
    const url = new URL(request.url, app.origin);
    if (url.pathname.startsWith(OWN)) {
      const opens = (given) => {
        const key = [...app.keys].find((one) => same(one, given));
        return key ? app.keys.delete(key) : false;
      };
      const kept = { "set-cookie": `${COOKIE}=${app.cookie}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned` };
      if (url.pathname === `${OWN}open` && request.method === "POST" && request.headers.origin === app.origin) {
        let given = "";
        request.on("data", (bytes) => { given = (given + bytes).slice(0, 200); });
        request.on("end", () => {
          const right = opens(given);
          response.writeHead(right ? 204 : 403, { "cache-control": "no-store", ...(right ? kept : {}) });
          response.end();
        });
        return true;
      }
      if (request.method !== "GET") return say(response, 405, "This is closed", "Open the app again in Spectra."), true;
      if (url.pathname === `${OWN}open`) {
        if (request.headers["sec-fetch-dest"] !== "document") return say(response, 200, "Opening the app", "It comes from your computer.", handed(spectra)), true;
        if (!opens(url.searchParams.get("key"))) return say(response, 403, "This link was used already", "Open the app again in Spectra."), true;
        return go(response, `${OWN}in`, kept), true;
      }
      if (holds(app, request)) return go(response, app.path), true;
      // A browser that keeps no cookie for a page inside another one: Spectra offers a tab of its own.
      const tell = `<script>for (const at of ${JSON.stringify(spectra).replace(/</g, "\\u003c")}) try { parent.postMessage({ spectraApp: "own-tab" }, at) } catch {}</script>`;
      return say(response, 403, "Open it in its own tab", "This browser doesn’t show the app inside Spectra.", tell), true;
    }
    if (!holds(app, request) || fromElsewhere(app, request)) return say(response, 403, "This is closed", "Open the app again in Spectra."), true;
    answer(app, request, response);
    return true;
  };

  const refuse = (socket, status) => { socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`); socket.destroy(); };

  const upgrade = (request, socket, head) => {
    const name = named(request);
    if (name === null) return false;
    const app = appOf(name);
    socket.on("error", () => socket.destroy());
    if (!app || !holds(app, request) || request.headers.origin !== app.origin || app.open.size >= OPEN) return refuse(socket, "403 Forbidden"), true;
    const id = begin(app, request, {
      take(kind, rest) {
        if (kind === HEAD) {
          const { protocol } = JSON.parse(rest.toString("utf8"));
          this.ws = null;
          // The app has said which of the page's protocols it takes; the browser hears the same.
          if (protocol) request.headers["sec-websocket-protocol"] = protocol;
          else delete request.headers["sec-websocket-protocol"];
          sockets.handleUpgrade(request, socket, head, (ws) => {
            this.ws = ws;
            ws.on("error", () => ws.terminate());
            ws.on("message", (data, isBinary) => send(app, id, isBinary ? DATA : WORDS, data));
            ws.on("close", () => { if (app.open.delete(id)) send(app, id, STOP); });
          });
        } else if (kind === WORDS || kind === DATA) this.ws?.send(kind === WORDS ? rest.toString("utf8") : rest, { binary: kind === DATA }, () => taken(app, id, rest.length));
        else if (kind === END || kind === STOP) this.stop();
      },
      stop() {
        app.open.delete(id);
        if (this.ws) this.ws.close();
        else refuse(socket, "502 Bad Gateway");
      },
    }, { socket: true });
    socket.on("close", () => { if (app.open.delete(id)) send(app, id, STOP); });
    return true;
  };

  const others = httpServer.listeners("request").slice();
  httpServer.removeAllListeners("request");
  httpServer.on("request", (request, response) => {
    if (onRequest(request, response)) return;
    for (const listener of others) listener.call(httpServer, request, response);
  });

  /** An address for what `pipe` leads to, told to `page` and good until the time its ticket has. */
  const show = (pipe, { page: holder, account, until }) => {
    let app = null;
    let over;
    const close = () => {
      clearTimeout(over);
      if (app) {
        shown.delete(app.name);
        for (const one of [...app.open.values()]) one.stop();
      }
      pipe.close();
      if (holder.readyState === 1) holder.close();
    };
    const renew = (next) => {
      until = next;
      clearTimeout(over);
      over = setTimeout(close, Math.max(0, until - Date.now()));
      over.unref?.();
    };
    /** A key opens it once: in Spectra's page, or in a tab. */
    const again = () => {
      if (!app) return;
      const key = made();
      app.keys.add(key);
      if (app.keys.size > 4) app.keys.delete(app.keys.values().next().value);
      if (holder.readyState === 1) holder.send(JSON.stringify({ is: "app", address: `${app.origin}${OWN}open`, key }));
    };
    renew(until);
    pipe.on("close", close);
    pipe.on("message", (data, isBinary) => {
      try {
        if (!isBinary) {
          const said = JSON.parse(String(data));
          if (said.is !== "app" || app) {
            if (holder.readyState === 1) holder.send(JSON.stringify({ is: "no", said: String(said.said ?? "").slice(0, 300) }));
            return close();
          }
          const name = [...randomBytes(40)].map((byte) => "abcdefghijklmnopqrstuvwxyz012345"[byte % 32]).join("");
          app = { name, account, pipe, holder, origin: `${base.protocol}//${name}.${base.host}`, path: String(said.path ?? "/"), cookie: made(), keys: new Set(), open: new Map(), next: 0, close };
          const left = [...shown.values()].filter((one) => one.account === account);
          if (left.length >= APPS_EACH) (left.find((one) => one.holder.readyState !== 1) ?? left[0]).close();
          shown.set(name, app);
          return again();
        }
        if (!app || data.length < 5) return;
        app.open.get(data.readUInt32BE(0))?.take(data[4], data.subarray(5));
      } catch {
        // Not something this hub knows; the line is no use then.
        close();
      }
    });
    return { renew, again };
  };

  return { show, upgrade, close() { for (const app of [...shown.values()]) app.close(); sockets.close(); } };
}
