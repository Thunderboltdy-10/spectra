/*
 * What the narrow MCP gateway lets through. Anything not listed here is a 404,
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
  "/view/room": { methods: ["POST", "OPTIONS"], path: `${API}/view/room` },
};
const ASSET = /^\/view\/assets\/([\w-][\w.-]*)$/;

export function routeFor(method, address) {
  const [path, query] = String(address ?? "/").split("?");
  if (method === "UPGRADE") return path === "/_spectra/realtime" || path === "/_spectra/realtime/" ? { realtime: true } : null;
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
