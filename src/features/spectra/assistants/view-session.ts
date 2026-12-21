import "server-only";
import { randomUUID } from "node:crypto";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { asOwner } from "@/lib/scheduled-callback";
import { collaborationSessionInput, issueCollaborationSession } from "@/lib/collaboration-session";
import type { RoomSession, ViewSession } from "./contract";
import { openToken, sealToken, sha256, type TokenKind } from "./tokens";
import { reachableArtifact, readRecord } from "./work";

/*
 * How the view inside an assistant becomes the person: it asks its host for a
 * ticket, which passes through the host and may be kept in its transcript, and
 * swaps it here for a session it holds only in memory. The ticket works once,
 * for a minute, for one document, and only with the secret the view made up.
 */

type Bound = { grantId: string; clerkId: string; artifactId: string };
type Ticket = Bound & { ticketId: string; challenge: string; expiresAt: number };

const TICKET_SECONDS = 60;
const VIEW_SECONDS = 15 * 60;

export const sealTicket = (origin: string, bound: Bound, challenge: string) =>
  sealToken(
    "ticket",
    origin,
    { ...bound, challenge, ticketId: randomUUID(), expiresAt: Date.now() + TICKET_SECONDS * 1_000 } satisfies Ticket,
    TICKET_SECONDS,
  );

const ended = () => new Error("ASSISTANT_VIEW_ENDED: Open this again from the chat.");

async function opened<T extends object>(kind: TokenKind, origin: string, token: unknown) {
  const claims = await openToken<T>(kind, origin, token);
  if (!claims) throw ended();
  return claims;
}

const sealView = (origin: string, { grantId, clerkId, artifactId }: Bound) =>
  sealToken("view", origin, { grantId, clerkId, artifactId } satisfies Bound, VIEW_SECONDS);

export async function startView(origin: string, body: Record<string, unknown>): Promise<ViewSession> {
  const ticket = await opened<Ticket>("ticket", origin, body.ticket);
  if (typeof body.secret !== "string" || sha256(body.secret) !== ticket.challenge) throw ended();
  return asOwner(ticket.clerkId, async () => {
    const fresh = await convexMutation<object, boolean>("assistantGrants:spendTicket", {
      grantId: ticket.grantId,
      ticketId: ticket.ticketId,
      expiresAt: ticket.expiresAt,
    });
    if (!fresh) throw ended();
    const [viewer, { link }, record] = await Promise.all([
      convexQuery<object, { accountId: string; displayName: string }>("assistantGrants:current", { grantId: ticket.grantId }),
      reachableArtifact(ticket.artifactId),
      readRecord(ticket.artifactId),
    ]);
    return {
      session: await sealView(origin, ticket),
      expiresInMs: VIEW_SECONDS * 1_000,
      viewer: { accountId: viewer.accountId, displayName: viewer.displayName },
      artifact: record,
      canEdit: link.canEdit,
    };
  });
}

/** The same room session Spectra's own editor gets, for the one document this view is of. */
export async function joinRoom(origin: string, session: string, body: Record<string, unknown>): Promise<RoomSession> {
  const view = await opened<Bound>("view", origin, session);
  const input = collaborationSessionInput(body);
  if (input.artifactId !== view.artifactId) throw new Error("COLLABORATION_SESSION_FORBIDDEN: This view is of another document.");
  return asOwner(view.clerkId, async () => {
    await convexQuery("assistantGrants:current", { grantId: view.grantId });
    await reachableArtifact(view.artifactId);
    const [actor, record] = await Promise.all([
      convexQuery<object, { accountId: string; schoolId: string; name: string }>("identity:me", {}),
      readRecord(view.artifactId),
    ]);
    // A work kept on a computer is reached through that computer, which this view cannot do.
    if (record.storageHome === "device") throw new Error("COLLABORATION_SESSION_FORBIDDEN: This one is kept on a computer. Open it in Spectra.");
    const room = await issueCollaborationSession({
      actor,
      artifact: record,
      partitionKey: input.partitionKey,
      clientId: input.clientId,
      schemaVersion: input.schemaVersion,
      url: `${origin.replace(/^http/, "ws")}/_spectra/realtime`,
      grantId: view.grantId,
    });
    return { ...room, session: await sealView(origin, view) };
  });
}
