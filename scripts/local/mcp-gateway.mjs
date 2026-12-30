import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, request as requestUpstream } from "node:http";
import { connect } from "node:net";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collaborationPath } from "../collaboration-proxy-path.mjs";
import { originFor, routeFor } from "../../workers/assistants/src/routes.mjs";
import { parseEnv, portsForInstance } from "./stack-config.mjs";

/*
 * The only part of a local Spectra that ChatGPT and Claude can reach:
 *
 *   node scripts/local/mcp-gateway.mjs --instance 8 [--tunnel | --tunnel-host <name>.trycloudflare.com]
 *
 * It lets through the few addresses in workers/assistants/src/routes.mjs and nothing else, so a
 * tunnel to it never exposes the app. With --tunnel it opens a temporary
 * Cloudflare address, which ends with this process. With --tunnel-host it answers
 * on one that is already open, so the gateway can restart and the address stays.
 * In production workers/assistants does this.
 */

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const option = (name) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const instance = option("instance") ?? "8";
const ports = portsForInstance(instance, process.env.SPECTRA_LOCAL_PORT_BASE ? { base: Number(process.env.SPECTRA_LOCAL_PORT_BASE) } : undefined);
const saved = parseEnv(readFileSync(resolve(root, ".spectra-local", "instances", instance, "env.local"), "utf8"));
const web = Number(saved.SPECTRA_WEB_PORT || ports.web);
const realtime = Number(saved.SPECTRA_COLLAB_PORT || ports.collaboration);
const liveData = Number(new URL(saved.NEXT_PUBLIC_CONVEX_URL).port);
const port = Number(option("port") ?? web + 10);
const gatewayKey = createHmac("sha256", saved.SPECTRA_COLLAB_TOKEN_SECRET.trim()).update("spectra-assistants:gateway:v1").digest("base64url");
const assets = resolve(root, ".spectra-local", "assistant-view", "assets");
const MAX_BODY = 512 * 1024;
/** Files a page sends: an import, a picture. */
const MAX_PAGE_BODY = 32 * 1024 * 1024;
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".png": "image/png", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json", ".zip": "application/zip" };

let tunnelHost = option("tunnel-host") ?? null;
if (tunnelHost && !/^[a-z0-9-]+\.trycloudflare\.com$/.test(tunnelHost)) throw new Error("--tunnel-host takes the name of a trycloudflare.com address.");

function refuse(response, status = 404) {
  response.writeHead(status, { "content-type": "text/plain", "cache-control": "no-store" }).end(status === 404 ? "Not found" : "Refused");
}

function sendAsset(name, request, response) {
  const file = resolve(assets, name);
  if (!TYPES[extname(name)] || !existsSync(file)) return refuse(response);
  const squeezed = /\bbr\b/.test(String(request.headers["accept-encoding"] ?? "")) && existsSync(`${file}.br`);
  response.writeHead(200, {
    "content-type": TYPES[extname(name)],
    ...(squeezed ? { "content-encoding": "br" } : {}),
    vary: "accept-encoding",
    // Names the build made carry a hash; the app's own public files don't.
    "cache-control": !/^(?:view|part|file|font|worker)-/.test(name) ? "public, max-age=3600" : "public, max-age=31536000, immutable",
    "access-control-allow-origin": "*",
    "cross-origin-resource-policy": "cross-origin",
    "x-content-type-options": "nosniff",
  });
  response.end(request.method === "HEAD" ? undefined : readFileSync(squeezed ? `${file}.br` : file));
}

/** A call also names the client, so the tool's name is read from its own place. */
function toolName(body) {
  try {
    return String(JSON.parse(body.toString("utf8")).params?.name ?? "").replace(/[^\w-]/g, "").slice(0, 60);
  } catch {
    return "";
  }
}

const server = createServer((request, response) => {
  const origin = originFor(request.headers.host, port, tunnelHost);
  const route = origin && routeFor(request.method, request.url);
  if (!route) return refuse(response);
  if (route.asset) return sendAsset(route.asset, request, response);
  const chunks = [];
  let size = 0;
  request.on("data", (chunk) => {
    size += chunk.length;
    if (size > (route.large || route.liveData ? MAX_PAGE_BODY : MAX_BODY)) {
      refuse(response, 413);
      request.destroy();
    } else chunks.push(chunk);
  });
  request.on("end", () => {
    if (response.writableEnded) return;
    const body = Buffer.concat(chunks);
    const started = Date.now();
    // Only what the routes read goes on: no cookies, no client addresses.
    const headers = { host: `localhost:${web}`, "x-spectra-gateway-key": gatewayKey, "x-spectra-public-origin": origin };
    for (const name of ["authorization", "content-type", "accept", "mcp-protocol-version", "mcp-session-id", "mcp-method", "mcp-name", "last-event-id", "range", "if-none-match", "idempotency-key", "x-spectra-staged-body", "x-spectra-upload-receipt", "x-spectra-bytes"])
      if (request.headers[name]) headers[name] = request.headers[name];
    if (route.liveData) for (const name of ["x-spectra-gateway-key", "x-spectra-public-origin", ...(route.signedIn ? [] : ["authorization"])]) delete headers[name];
    if (route.liveData && request.headers.origin) headers.origin = request.headers.origin;
    if (request.headers["access-control-request-method"]) headers["access-control-request-method"] = request.headers["access-control-request-method"];
    if (request.headers["access-control-request-headers"]) headers["access-control-request-headers"] = request.headers["access-control-request-headers"];
    if (body.length) headers["content-length"] = body.length;
    const upstream = requestUpstream({ hostname: route.liveData ? "127.0.0.1" : "localhost", port: route.liveData ? liveData : web, method: request.method, path: route.liveData ?? route.path, headers }, (answer) => {
      const { connection: _connection, "transfer-encoding": _encoding, "set-cookie": _cookies, ...rest } = answer.headers;
      response.writeHead(answer.statusCode ?? 502, rest);
      answer.pipe(response);
      // Which tool, how long, what came of it. Never a body, a token or a query.
      const method = body.length ? /"method"\s*:\s*"([\w/]+)"/.exec(body.toString("utf8", 0, 4_000))?.[1] : "";
      const tool = method === "tools/call" ? toolName(body) : "";
      const agent = String(request.headers["user-agent"] ?? "").slice(0, 60);
      answer.on("end", () => console.log(new Date().toISOString(), request.method, request.url.split("?")[0], method ?? "", tool ?? "", answer.statusCode, `${Date.now() - started}ms`, agent));
    });
    // A page may be waiting on an answer that is being written.
    upstream.setTimeout(route.large ? 300_000 : 60_000, () => upstream.destroy());
    upstream.on("error", () => (response.headersSent ? response.end() : refuse(response, 502)));
    response.on("close", () => upstream.destroy());
    upstream.end(body);
  });
});

server.on("upgrade", (request, socket, head) => {
  const origin = originFor(request.headers.host, port, tunnelHost);
  const route = origin && routeFor("UPGRADE", request.url);
  if (!route) return socket.destroy();
  const target = route.liveData ? { port: liveData, path: route.liveData } : { port: realtime, path: route.computers ?? collaborationPath(request.url) };
  console.log(new Date().toISOString(), "WS open", route.liveData ? "live data" : route.computers ? "computer" : "room", "origin", request.headers.origin ?? "none");
  socket.setTimeout(0);
  const upstream = connect({ host: "127.0.0.1", port: target.port }, () => {
    const lines = Object.entries(request.headers)
      .filter(([name]) => /^(upgrade|connection|sec-websocket-[\w-]+)$/.test(name))
      .map(([name, value]) => `${name}: ${value}`);
    upstream.write(`GET ${target.path} HTTP/1.1\r\nHost: 127.0.0.1:${target.port}\r\n${lines.join("\r\n")}\r\n\r\n`);
    if (head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
  socket.on("close", () => upstream.destroy());
});

server.listen(port, "127.0.0.1", () => {
  console.log(`MCP on this computer: http://localhost:${port}/mcp`);
  if (!process.argv.includes("--tunnel")) return;
  const cloudflared = process.env.CLOUDFLARED ?? resolve(root, ".spectra-local", "bin", "cloudflared.exe");
  const tunnel = spawn(cloudflared, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  tunnel.on("error", (error) => {
    console.error(`cloudflared didn't start: ${error.message}`);
    process.exit(1);
  });
  tunnel.stderr.on("data", (chunk) => {
    const found = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/.exec(String(chunk));
    if (!found || tunnelHost) return;
    tunnelHost = found[1];
    console.log(`MCP address for ChatGPT and Claude: https://${tunnelHost}/mcp`);
  });
  tunnel.on("exit", () => {
    console.error("The tunnel closed.");
    process.exit(1);
  });
  for (const signal of ["SIGINT", "SIGTERM", "exit"]) process.once(signal, () => (tunnel.kill(), signal === "exit" || process.exit(0)));
});
