/*
 * What ChatGPT and Claude may reach, for this Worker and for the gateway of a
 * computer in development (scripts/local/mcp-gateway.mjs). Anything not listed here is a 404,
 * whatever the app behind it serves.
 */

const API = "/api/assistants";
const EXACT = {
  "/mcp": { methods: ["GET", "POST", "DELETE", "OPTIONS"], path: `${API}/mcp` },
  "/oauth/register": { methods: ["POST", "OPTIONS"], path: `${API}/oauth/register` },
  "/oauth/token": { methods: ["POST", "OPTIONS"], path: `${API}/oauth/token` },
  "/oauth/authorize": { methods: ["GET"], path: `${API}/oauth/authorize`, query: true },
  "/.well-known/oauth-protected-resource": { methods: ["GET", "OPTIONS"], path: `${API}/oauth/resource` },
  "/.well-known/oauth-protected-resource/mcp": { methods: ["GET", "OPTIONS"], path: `${API}/oauth/resource` },
  "/.well-known/oauth-authorization-server": { methods: ["GET", "OPTIONS"], path: `${API}/oauth/metadata` },
  "/.well-known/oauth-authorization-server/mcp": { methods: ["GET", "OPTIONS"], path: `${API}/oauth/metadata` },
  "/view/session": { methods: ["POST", "OPTIONS"], path: `${API}/view/session` },
  "/view/token": { methods: ["POST", "OPTIONS"], path: `${API}/view/token` },
  "/view/room": { methods: ["POST", "OPTIONS"], path: `${API}/view/room` },
};
/** Spectra's own API, asked by its pages inside an assistant. The app decides which parts are open. */
const PAGE_API = /^\/view\/api(\/[\w./~-]*)?$/;
const PAGE_API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
/** Live data and files, as any browser signed in to Spectra reaches them. Nothing else of the database's own API. */
const LIVE_DATA = /^\/_spectra\/convex(\/api\/[\w.-]+\/sync)$/;
const LIVE_FILE = /^\/_spectra\/convex(\/api\/storage\/[\w-]+)$/;
/** One question to the database without the open connection, with the page's own token (data/direct-reads.ts). */
const LIVE_QUESTION = "/_spectra/convex/api/query";
const ASSET = /^\/view\/assets\/([\w-][\w.-]*)$/;

export function routeFor(method, address) {
  const [path, query] = String(address ?? "/").split("?");
  if (path.includes("..")) return null;
  if (method === "UPGRADE") {
    const live = LIVE_DATA.exec(path);
    if (live) return { liveData: live[1] };
    // Works kept on the person's own computers. The hub checks the ticket; its other doors stay closed here.
    if (path === "/_spectra/agent-hub/browser") return { computers: query ? `${path}?${query}` : path };
    return path === "/_spectra/realtime" || path === "/_spectra/realtime/" ? { realtime: true } : null;
  }
  const file = LIVE_FILE.exec(path);
  if (file) return ["GET", "POST", "OPTIONS"].includes(method) ? { liveData: query ? `${file[1]}?${query}` : file[1] } : null;
  if (path === LIVE_QUESTION) return ["POST", "OPTIONS"].includes(method) ? { liveData: "/api/query", signedIn: true } : null;
  if (PAGE_API.test(path)) return PAGE_API_METHODS.includes(method) ? { path: `/api/assistants${path}${query ? `?${query}` : ""}`, large: true } : null;
  const asset = ASSET.exec(path);
  if (asset) return (method === "GET" || method === "HEAD") && !asset[1].includes("..") ? { asset: asset[1] } : null;
  const route = Object.hasOwn(EXACT, path) ? EXACT[path] : null;
  if (!route?.methods.includes(method)) return null;
  return { path: route.query && query ? `${route.path}?${query}` : route.path };
}

/** The public address a request came to: ours on this computer or the tunnel's, never one a client makes up. */
export function originFor(host, port, tunnelHost) {
  if (tunnelHost && host === tunnelHost) return `https://${tunnelHost}`;
  if (host === `localhost:${port}` || host === `127.0.0.1:${port}`) return `http://${host}`;
  return null;
}
