import "server-only";
import { randomUUID } from "node:crypto";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { appSessionToken, asConnected, liveDataToken } from "@/lib/scheduled-callback";
import { collaborationSessionInput, issueCollaborationSession } from "@/lib/collaboration-session";
import { signAgentHubTicket } from "../../../../shared/agent-hub-ticket.mjs";
import type { LiveToken, RoomSession, ViewSession } from "./contract";
import { openToken, sealToken, sha256, type TokenKind } from "./tokens";
import { readRecord } from "./work";

/*
 * How Spectra inside an assistant becomes the person: it asks its host for a
 * ticket, which passes through the host and may be kept in its transcript, and
 * swaps it here for a session it holds only in memory. The ticket works once,
 * for a minute, and only with the secret the view made up.
 *
 * The session opens Spectra as that person and nothing wider. Every use of it
 * reads the grant again, so ending the connection closes what is open.
 */

type Bound = { grantId: string; clerkId: string };
type Ticket = Bound & { ticketId: string; challenge: string; expiresAt: number };

const TICKET_SECONDS = 60;
const VIEW_SECONDS = 15 * 60;
/** How long live data may outlast a connection that ended. */
const LIVE_SECONDS = 120;

export const sealTicket = (origin: string, { grantId, clerkId }: Bound, challenge: string) =>
  sealToken(
    "ticket",
    origin,
    { grantId, clerkId, challenge, ticketId: randomUUID(), expiresAt: Date.now() + TICKET_SECONDS * 1_000 } satisfies Ticket,
    TICKET_SECONDS,
  );

const ended = () => new Error("ASSISTANT_VIEW_ENDED: Open this again from the chat.");

async function opened<T extends object>(kind: TokenKind, origin: string, token: unknown) {
  const claims = await openToken<T>(kind, origin, token);
  if (!claims) throw ended();
  return claims;
}

const sealView = (origin: string, { grantId, clerkId }: Bound) => sealToken("view", origin, { grantId, clerkId } satisfies Bound, VIEW_SECONDS);

const grantHolds = (grantId: string) => convexQuery<object, { accountId: string; displayName: string; assistantName: string }>("assistantGrants:current", { grantId });

const liveToken = async (origin: string, view: Bound): Promise<LiveToken> => ({
  token: await liveDataToken(view.clerkId, LIVE_SECONDS),
  session: await sealView(origin, view),
  expiresInMs: VIEW_SECONDS * 1_000,
});

export async function startView(origin: string, body: Record<string, unknown>): Promise<ViewSession> {
  const ticket = await opened<Ticket>("ticket", origin, body.ticket);
  if (typeof body.secret !== "string" || sha256(body.secret) !== ticket.challenge) throw ended();
  return asConnected(ticket.clerkId, async () => {
    const fresh = await convexMutation<object, boolean>("assistantGrants:spendTicket", {
      grantId: ticket.grantId,
      ticketId: ticket.ticketId,
      expiresAt: ticket.expiresAt,
    });
    if (!fresh) throw ended();
    const [viewer, live] = await Promise.all([grantHolds(ticket.grantId), liveToken(origin, ticket)]);
    return { ...live, grantId: ticket.grantId, viewer: { accountId: viewer.accountId, displayName: viewer.displayName, assistantName: viewer.assistantName } };
  });
}

/** Live data for as long as the grant holds, asked for again every couple of minutes. */
export async function renewView(origin: string, session: string): Promise<LiveToken> {
  const view = await opened<Bound>("view", origin, session);
  return asConnected(view.clerkId, async () => {
    await grantHolds(view.grantId);
    return liveToken(origin, view);
  });
}

/** The same room session Spectra's own editor gets. */
export async function joinRoom(origin: string, session: string, body: Record<string, unknown>): Promise<RoomSession> {
  const view = await opened<Bound>("view", origin, session);
  const input = collaborationSessionInput(body);
  return asConnected(view.clerkId, async () => {
    await grantHolds(view.grantId);
    const [actor, record] = await Promise.all([
      convexQuery<object, { accountId: string; schoolId: string; name: string }>("identity:me", {}),
      readRecord(input.artifactId),
    ]);
    return issueCollaborationSession({
      actor,
      artifact: record,
      partitionKey: input.partitionKey,
      clientId: input.clientId,
      schemaVersion: input.schemaVersion,
      url: `${origin.replace(/^http/, "ws")}/_spectra/realtime`,
      grantId: view.grantId,
    });
  });
}

/** The parts of Spectra's own API the pages inside an assistant use. Administration, computers' sign-in and connecting assistants stay out. */
const OPEN_ROUTES = new Set([
  "",
  "agents",
  "analytics",
  "assets",
  "brief",
  "calendar",
  "connectors",
  "content",
  "imports",
  "lenses",
  "mail",
  "managebac",
  "native",
  "quiz",
  "resources",
  "run",
  "runtime",
  "staged",
]);
const CLOSED_PATHS = ["native/outbox", "connectors/sync"];
const PASSED_ON = /^(?:accept|content-type|range|if-none-match|idempotency-key|x-spectra-(?!gateway|public|scheduler|worker)[a-z-]+)$/;
const DROPPED = /^(?:set-cookie|content-encoding|content-length|transfer-encoding|connection|x-clerk-.*|x-middleware-.*|access-control-.*)$/;

export const viewRouteOpen = (path: string) =>
  OPEN_ROUTES.has(path.split("/")[0] ?? "") && !path.split("/").includes("..") && !CLOSED_PATHS.some((closed) => path === closed || path.startsWith(`${closed}/`));

const COMPUTER_SECONDS = 5 * 60;

/** A way to the works kept on the person's own computers, which a page inside an assistant can't reach by itself. */
async function computerTicket(origin: string) {
  const secret = process.env.SPECTRA_COLLAB_TOKEN_SECRET?.trim();
  if (!secret || !process.env.SPECTRA_AGENT_HUB_URL?.trim())
    throw new Error("DEVICE_RELAY_UNAVAILABLE: This Spectra can't reach your computers from here.");
  const { accountId } = await convexQuery<object, { accountId: string }>("identity:me", {});
  const ticket = await signAgentHubTicket({ sub: String(accountId), exp: Date.now() + COMPUTER_SECONDS * 1_000, use: "browser", view: true }, secret);
  return Response.json({ url: `${origin.replace(/^http/, "ws")}/_spectra/agent-hub/browser`, ticket, expiresInMs: COMPUTER_SECONDS * 1_000 });
}

/** What a page only looks at in the parts that stay closed: who the person is to their school, and which of their own AI plans answer. */
const onlyRead = (path: string, request: Request) =>
  request.method === "GET" && (path === "agent-runtime" || (path === "administration" && new URL(request.url).search === "?action=identity"));

/** One of the page's own requests, sent on to Spectra as the person. Their sign-in never leaves this server. */
export async function askSpectra(origin: string, session: string, path: string, request: Request): Promise<Response> {
  const view = await opened<Bound>("view", origin, session);
  if (path === "collaboration/relay" && request.method === "POST")
    return asConnected(view.clerkId, async () => {
      await grantHolds(view.grantId);
      return computerTicket(origin);
    });
  if (!viewRouteOpen(path) && !onlyRead(path, request)) throw new Error("ASSISTANT_NOT_AVAILABLE: Open this in Spectra to do that.");
  await asConnected(view.clerkId, () => grantHolds(view.grantId));
  const from = new URL(request.url);
  const headers = new Headers({ authorization: `Bearer ${await appSessionToken(view.clerkId)}` });
  request.headers.forEach((value, name) => {
    if (PASSED_ON.test(name)) headers.set(name, value);
  });
  const answer = await fetch(new URL(`/api/spectra${path ? `/${path}` : ""}${from.search}`, from.origin), {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer(),
    redirect: "manual",
    cache: "no-store",
    signal: request.signal,
  });
  const kept = new Headers();
  answer.headers.forEach((value, name) => {
    if (!DROPPED.test(name)) kept.set(name, value);
  });
  return new Response(answer.body, { status: answer.status, headers: kept });
}
