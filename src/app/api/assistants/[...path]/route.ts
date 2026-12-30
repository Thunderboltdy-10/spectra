import { convexQuery } from "@/lib/convex-server";
import { readConvexError } from "../../../../../shared/convex-error.mjs";
import { asConnected } from "@/lib/scheduled-callback";
import { serveMcp, type Caller } from "@/features/spectra/assistants/mcp";
import {
  authorizationServer,
  authorizeRequest,
  exchangeToken,
  OAuthError,
  protectedResource,
  registerClient,
  resourceOf,
  type GrantToken,
} from "@/features/spectra/assistants/oauth";
import { assistantsOn, cameThrough } from "@/features/spectra/assistants/open-to";
import { gatewayKeyMatches, openToken } from "@/features/spectra/assistants/tokens";
import { askSpectra, joinRoom, renewView, startView } from "@/features/spectra/assistants/view-session";

export const dynamic = "force-dynamic";
// As long as the longest of the requests it passes on (askSpectra).
export const maxDuration = 300;

/*
 * Everything ChatGPT and Claude may reach (docs/MCP.md, "The public address").
 * Off unless SPECTRA_MCP_ENABLED=1, and answers only the narrow door in front
 * of it, which knows the public address and lets no other path through:
 * workers/assistants in production, scripts/local/mcp-gateway.mjs on a computer.
 */

const OPEN = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, content-type, range, if-none-match, idempotency-key, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id, x-spectra-staged-body, x-spectra-upload-receipt, x-spectra-bytes",
  "Access-Control-Expose-Headers":
    "www-authenticate, mcp-session-id, content-disposition, content-range, etag, x-request-id, x-spectra-asset-id, x-spectra-bytes, x-spectra-error, x-spectra-saved-version, x-spectra-upload-receipt",
  "Access-Control-Max-Age": "600",
  "Cache-Control": "no-store",
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...OPEN, ...headers } });
const bearer = (request: Request) => /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";

async function mcp(request: Request, origin: string) {
  const unauthorized = (error?: string) =>
    json({ error: error ?? "unauthorized" }, 401, {
      "WWW-Authenticate": `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="work.read work.write"`,
    });
  const sent = bearer(request);
  if (!sent) return unauthorized();
  const token = await openToken<GrantToken>("access", resourceOf(origin), sent);
  if (!token) return unauthorized("invalid_token");
  try {
    return await asConnected(token.clerkId, async () => {
      const grant = await convexQuery<object, { assistantName: string; scopes: string[]; timeZone?: string; setUp: Caller["setUp"] }>("assistantGrants:current", { grantId: token.grantId });
      const caller: Caller = { ...token, assistantName: grant.assistantName, scopes: grant.scopes, origin, timeZone: grant.timeZone ?? "UTC", setUp: grant.setUp };
      return withOpenHeaders(await serveMcp(request, caller));
    });
  } catch (error) {
    // The grant ended, or the person signed out of Spectra everywhere.
    if (/ASSISTANT_GRANT_ENDED|no active session/.test(String(error))) return unauthorized("invalid_token");
    throw error;
  }
}

const withOpenHeaders = (response: Response) => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(OPEN)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
};

async function handle(request: Request, path: string, origin: string): Promise<Response> {
  if (path === "mcp") return mcp(request, origin);
  // Everything Spectra's own pages ask of its API, from inside an assistant.
  if (path === "view/api" || path.startsWith("view/api/")) return withOpenHeaders(await askSpectra(origin, bearer(request), path.slice("view/api/".length), request));
  if (request.method === "GET") {
    if (path === "oauth/resource") return json(protectedResource(origin));
    if (path === "oauth/metadata") return json(authorizationServer(origin));
    if (path === "oauth/authorize") {
      const sealed = await authorizeRequest(origin, new URL(request.url).searchParams);
      const page = new URL("/connect-assistant", process.env.SPECTRA_APP_URL ?? "http://localhost:3000");
      page.searchParams.set("request", sealed);
      return new Response(null, { status: 302, headers: { Location: page.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
  }
  if (request.method === "POST") {
    if (path === "oauth/register") return json(await registerClient(origin, await request.json().catch(() => null)), 201);
    if (path === "oauth/token") return json(await exchangeToken(origin, new URLSearchParams(await request.text())));
    if (path === "view/session") return json(await startView(origin, (await request.json()) as Record<string, unknown>));
    if (path === "view/token") return json(await renewView(origin, bearer(request)));
    if (path === "view/room") return json(await joinRoom(origin, bearer(request), (await request.json()) as Record<string, unknown>));
  }
  return json({ error: "not_found" }, 404);
}

async function route(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const missing = () => new Response("Not found", { status: 404 });
  if (!assistantsOn()) return missing();
  if (!gatewayKeyMatches(request.headers.get("x-spectra-gateway-key"))) return missing();
  const origin = request.headers.get("x-spectra-public-origin") ?? "";
  if (!cameThrough(origin)) return missing();
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: OPEN });
  const path = (await params).path.join("/");
  try {
    return await handle(request, path, origin);
  } catch (error) {
    if (error instanceof OAuthError) return json({ error: error.code, error_description: error.message }, error.status);
    const said = readConvexError(error).message;
    // Signed out of Spectra everywhere: the view closes, and opens again once they are back.
    if (/no active session/.test(said)) return json({ error: "ASSISTANT_VIEW_ENDED: Sign in to Spectra, then open this again." }, 403);
    const [, code, sentence] = /^([A-Z][A-Z0-9_]+): ([^\n]+)/.exec(said) ?? [];
    if (code) return json({ error: `${code}: ${sentence}` }, /ENDED|FORBIDDEN|NOT_AVAILABLE|SCOPE|READ_ONLY/.test(code) ? 403 : 400);
    console.error("[assistants]", path, error instanceof Error ? error.message.slice(0, 300) : "failed");
    return json({ error: "Spectra couldn't do that just now." }, 500);
  }
}

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE, route as OPTIONS };
