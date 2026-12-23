import "server-only";
import { randomUUID } from "node:crypto";
import { convexMutation } from "@/lib/convex-server";
import { asConnected } from "@/lib/scheduled-callback";
import { openToken, sealToken, sha256 } from "./tokens";

/*
 * Signing an assistant in: OAuth 2.1 with PKCE, public clients and dynamic
 * registration, which ChatGPT and Claude both speak. Nothing is stored until
 * the person says yes; their yes is a row in assistantGrants.
 */

export const SCOPES = ["work.read", "work.write"] as const;
export const resourceOf = (origin: string) => `${origin}/mcp`;

const HOSTS: Array<{ name: string; matches: (url: URL) => boolean }> = [
  { name: "ChatGPT", matches: (url) => url.protocol === "https:" && ["chatgpt.com", "chat.openai.com"].includes(url.hostname) },
  { name: "Claude", matches: (url) => url.protocol === "https:" && ["claude.ai", "claude.com"].includes(url.hostname) },
  { name: "Local test", matches: (url) => process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname) },
];

/** Which assistant a callback address belongs to: its name comes from where it answers, not from what it says. */
export function assistantFor(redirectUri: string) {
  try {
    const url = new URL(redirectUri);
    if (url.hash || url.username || url.password) return null;
    return HOSTS.find((host) => host.matches(url))?.name ?? null;
  } catch {
    return null;
  }
}

class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
}

type Client = { name: string; redirectUris: string[] };
export type ConnectRequest = {
  clientName: string;
  assistantName: string;
  clientHash: string;
  redirectUri: string;
  challenge: string;
  scopes: string[];
  state?: string;
  origin: string;
};
type Code = { grantId: string; codeId: string; clerkId: string; clientHash: string; redirectUri: string; challenge: string };
export type GrantToken = { grantId: string; clerkId: string };
type Refresh = GrantToken & { clientHash: string; generation: number };

const ACCESS_SECONDS = 60 * 60;
const REFRESH_SECONDS = 90 * 24 * 60 * 60;
/** The connect page runs on the app's own address, so its request is sealed for a fixed audience. */
const REQUEST_AUDIENCE = "connect";

export function protectedResource(origin: string) {
  return {
    resource: resourceOf(origin),
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Spectra",
  };
}

export function authorizationServer(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}

export async function registerClient(origin: string, body: unknown) {
  const input = (body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
  const redirectUris = Array.isArray(input.redirect_uris) ? input.redirect_uris.filter((uri): uri is string => typeof uri === "string") : [];
  if (!redirectUris.length || redirectUris.length > 5 || redirectUris.some((uri) => uri.length > 400 || !assistantFor(uri)))
    throw new OAuthError("invalid_redirect_uri", "Spectra only connects to ChatGPT and Claude.");
  const name = (typeof input.client_name === "string" ? input.client_name.trim() : "").slice(0, 80) || assistantFor(redirectUris[0]!)!;
  return {
    client_id: await sealToken("client", origin, { name, redirectUris } satisfies Client, 365 * 24 * 60 * 60),
    client_name: name,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/** Checks the assistant's request and seals it for the page where the person decides. */
export async function authorizeRequest(origin: string, params: URLSearchParams) {
  const clientId = params.get("client_id") ?? "";
  const client = await openToken<Client>("client", origin, clientId);
  const redirectUri = params.get("redirect_uri") ?? "";
  // Until both check out there is nowhere safe to send an error back to.
  if (!client || !client.redirectUris.includes(redirectUri)) throw new OAuthError("invalid_client", "Remove the Spectra connection and add it again.");
  if (params.get("response_type") !== "code") throw new OAuthError("unsupported_response_type", "Spectra needs response_type=code.");
  const challenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !/^[\w-]{43}$/.test(challenge))
    throw new OAuthError("invalid_request", "Spectra needs an S256 code challenge.");
  const resource = params.get("resource");
  if (resource && resource.replace(/\/$/, "") !== resourceOf(origin)) throw new OAuthError("invalid_target", "That address isn't this Spectra.");
  const asked = (params.get("scope") ?? "").split(/\s+/).filter(Boolean);
  const scopes = asked.length ? SCOPES.filter((scope) => asked.includes(scope)) : [...SCOPES];
  if (!scopes.includes("work.read")) scopes.unshift("work.read");
  const state = params.get("state") ?? undefined;
  if (state && state.length > 2_000) throw new OAuthError("invalid_request", "The state is too long.");
  return sealToken(
    "request",
    REQUEST_AUDIENCE,
    { clientName: client.name, assistantName: assistantFor(redirectUri)!, clientHash: sha256(clientId), redirectUri, challenge, scopes, state, origin } satisfies ConnectRequest,
    10 * 60,
  );
}

/** `exp` is when it stops counting, in seconds. */
export const readConnectRequest = (request: unknown) => openToken<ConnectRequest & { exp: number }>("request", REQUEST_AUDIENCE, request);

function callback(request: ConnectRequest, answer: Record<string, string>) {
  const url = new URL(request.redirectUri);
  for (const [key, value] of Object.entries(answer)) url.searchParams.set(key, value);
  if (request.state) url.searchParams.set("state", request.state);
  url.searchParams.set("iss", request.origin);
  return url.toString();
}

export const declineAddress = (request: ConnectRequest) => callback(request, { error: "access_denied" });

/** The person said yes, signed in as themselves: the grant, and the address that hands the assistant its code. */
export async function approve(request: ConnectRequest, clerkId: string, canEdit: boolean) {
  const codeId = randomUUID();
  const grantId = await convexMutation<object, string>("assistantGrants:create", {
    clientName: request.clientName,
    assistantName: request.assistantName,
    scopes: canEdit ? request.scopes : request.scopes.filter((scope) => scope !== "work.write"),
    codeId,
  });
  const code = await sealToken(
    "code",
    request.origin,
    { grantId, codeId, clerkId, clientHash: request.clientHash, redirectUri: request.redirectUri, challenge: request.challenge } satisfies Code,
    60,
  );
  return callback(request, { code });
}

async function tokensFor(origin: string, grant: GrantToken & { clientHash: string }, generation: number, scopes: string[]) {
  const { grantId, clerkId, clientHash } = grant;
  return {
    access_token: await sealToken("access", resourceOf(origin), { grantId, clerkId } satisfies GrantToken, ACCESS_SECONDS),
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: await sealToken("refresh", origin, { grantId, clerkId, clientHash, generation } satisfies Refresh, REFRESH_SECONDS),
    scope: scopes.join(" "),
  };
}

export async function exchangeToken(origin: string, form: URLSearchParams) {
  const refused = () => new OAuthError("invalid_grant", "Connect Spectra again.");
  const clientHash = sha256(form.get("client_id") ?? "");
  type Answer = { ok: false } | { ok: true; generation: number; scopes: string[] };
  const ask = async (clerkId: string, name: string, args: object) => {
    const answer = await asConnected(clerkId, () => convexMutation<object, Answer>(name, args)).catch((error: unknown) => {
      if (String(error).includes("ASSISTANT_GRANT_ENDED")) throw refused();
      throw error;
    });
    if (!answer.ok) throw refused();
    return answer;
  };
  if (form.get("grant_type") === "authorization_code") {
    const code = await openToken<Code>("code", origin, form.get("code"));
    if (!code || code.clientHash !== clientHash || code.redirectUri !== form.get("redirect_uri") || sha256(form.get("code_verifier") ?? "") !== code.challenge)
      throw refused();
    const answer = await ask(code.clerkId, "assistantGrants:redeemCode", { grantId: code.grantId, codeId: code.codeId });
    return tokensFor(origin, code, answer.generation, answer.scopes);
  }
  if (form.get("grant_type") === "refresh_token") {
    const refresh = await openToken<Refresh>("refresh", origin, form.get("refresh_token"));
    if (!refresh || refresh.clientHash !== clientHash) throw refused();
    const answer = await ask(refresh.clerkId, "assistantGrants:refresh", { grantId: refresh.grantId, generation: refresh.generation });
    return tokensFor(origin, refresh, answer.generation, answer.scopes);
  }
  throw new OAuthError("unsupported_grant_type", "Spectra takes authorization_code and refresh_token.");
}

export { OAuthError };
