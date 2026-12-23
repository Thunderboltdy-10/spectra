import { routeFor } from "./routes.mjs";

/*
 * Spectra's public door for ChatGPT and Claude (docs/MCP.md, "The public
 * address"). The app stays closed: only what routes.mjs lists goes through,
 * with the key that tells the app it came this way. The view's own files are
 * served by Cloudflare before this runs (public/_headers).
 *
 * scripts/local/mcp-gateway.mjs is the same door for a computer in development.
 */

export interface Env {
  /** What the app knows this door by (src/features/spectra/assistants/tokens.ts). */
  GATEWAY_KEY: string;
  /** The only address this answers on, and the one every token is made for. */
  PUBLIC_ORIGIN: string;
  APP_URL: string;
  REALTIME_URL: string;
  /** Only for a local Convex, which nothing outside the computer reaches. In production the view goes to Convex itself. */
  LIVE_DATA_URL?: string;
}

type Route = { path?: string; large?: boolean; liveData?: string; realtime?: boolean; computers?: string; asset?: string };

const MAX_BODY = 512 * 1024;
/** Files a page sends: an import, a picture. */
const MAX_PAGE_BODY = 32 * 1024 * 1024;
/** Only what the routes read goes on: no cookies, no client addresses. */
const PASSED_ON = ["authorization", "content-type", "accept", "mcp-protocol-version", "mcp-session-id", "mcp-method", "mcp-name", "last-event-id", "range", "if-none-match", "idempotency-key", "x-spectra-staged-body", "x-spectra-upload-receipt", "x-spectra-bytes", "access-control-request-method", "access-control-request-headers"];

const refuse = (status = 404) =>
  new Response(status === 404 ? "Not found" : "Refused", { status, headers: { "content-type": "text/plain", "cache-control": "no-store", "access-control-allow-origin": "*" } });

const kept = (request: Request, names: string[]) => {
  const headers = new Headers();
  for (const name of names) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
};

/** The body, or null once it is longer than it may be. A sender's own count is not relied on. */
async function bodyWithin(request: Request, most: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length") ?? 0) > most) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body)
    for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > most) return null;
      chunks.push(chunk);
    }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/** Which method and tool a call was, for the log. Never what it said. */
function called(body: Uint8Array) {
  try {
    const { method, params } = JSON.parse(new TextDecoder().decode(body)) as { method?: unknown; params?: { name?: unknown } };
    const word = (value: unknown) => (typeof value === "string" ? value.replace(/[^\w/-]/g, "").slice(0, 60) : "");
    return `${word(method)} ${method === "tools/call" ? word(params?.name) : ""}`.trim();
  } catch {
    return "";
  }
}

/** A room, a computer or live data: the socket goes straight on, and this is out of the way. */
function join(request: Request, route: Route, env: Env) {
  const target = route.liveData ? env.LIVE_DATA_URL && new URL(route.liveData, env.LIVE_DATA_URL) : new URL(route.computers ?? "/", env.REALTIME_URL);
  if (!target) return refuse();
  const headers = kept(request, ["sec-websocket-protocol", "sec-websocket-extensions"]);
  headers.set("upgrade", "websocket");
  return fetch(target, { headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.origin !== env.PUBLIC_ORIGIN || !env.GATEWAY_KEY) return refuse();
    const socket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    const route = routeFor(socket ? "UPGRADE" : request.method, `${url.pathname}${url.search}`) as Route | null;
    // A file that got this far isn't one of the view's.
    if (!route || route.asset) return refuse();
    try {
      if (socket) return await join(request, route, env);
      const started = Date.now();
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await bodyWithin(request, route.large || route.liveData ? MAX_PAGE_BODY : MAX_BODY);
      if (body === null) return refuse(413);
      let target: URL;
      const headers = kept(request, PASSED_ON);
      if (route.liveData) {
        if (!env.LIVE_DATA_URL) return refuse();
        target = new URL(route.liveData, env.LIVE_DATA_URL);
        headers.delete("authorization");
        const from = request.headers.get("origin");
        if (from) headers.set("origin", from);
      } else {
        target = new URL(route.path!, env.APP_URL);
        headers.set("x-spectra-gateway-key", env.GATEWAY_KEY);
        headers.set("x-spectra-public-origin", env.PUBLIC_ORIGIN);
      }
      const answer = await fetch(target, { method: request.method, headers, body: body?.byteLength ? body : undefined, redirect: "manual", signal: request.signal });
      // Which tool, how long, what came of it. Never a body, a token or a query.
      console.log(request.method, url.pathname, url.pathname === "/mcp" && body ? called(body) : "", answer.status, `${Date.now() - started}ms`);
      const said = new Response(answer.body, answer);
      said.headers.delete("set-cookie");
      return said;
    } catch (error) {
      console.error(request.method, url.pathname, error instanceof Error ? error.message.slice(0, 200) : "failed");
      return refuse(502);
    }
  },
};
