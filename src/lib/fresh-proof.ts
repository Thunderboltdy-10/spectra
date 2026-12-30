import "server-only";

import { auth, clerkClient, reverificationErrorResponse } from "@clerk/nextjs/server";
import { connectorGateway } from "@/lib/connectors/gateway";

/*
 * Whether the person at this session has just shown Clerk that it is them:
 * with everything they sign in with (a second step too, for who has one), in
 * the last ten minutes. It is asked before anything that goes on working after
 * the session has ended (docs/workspace/12-code.md, "Confirm it's you"). The
 * page never says it: it is in the session's own token, and the session itself
 * is asked for at Clerk.
 */

const PROOF = "strict_mfa";

/** What Clerk says, or null. A session that began with a sign-in ticket looks proven too: only convex/signInTickets.ts tells them apart. */
export async function freshProof() {
  const { has, userId, sessionId, sessionClaims } = await auth();
  const ages = sessionClaims?.fva;
  if (!userId || !sessionId || !ages || !has({ reverification: PROOF })) return null;
  // So a session that was ended is no proof either, though its last token still holds.
  const session = await (await clerkClient()).sessions.getSession(sessionId);
  if (session.userId !== userId || session.status !== "active" || session.actor) return null;
  return { clerkId: userId, provedAt: sessionClaims.iat * 1000 - Math.max(...ages) * 60_000, sessionAt: session.createdAt };
}

/** The person has just shown that it is them. `ticketUntil`: a sign-in ticket is given out on it, good until then. */
export async function showedItIsThem(ticketUntil?: number): Promise<boolean> {
  const proof = await freshProof();
  return Boolean(proof) && (await connectorGateway<boolean>("github", { do: "shown", ...proof, ...(ticketUntil ? { ticketUntil } : {}) }));
}

/** The answer that has the page ask them (components/auth/confirm-its-you.tsx), in Clerk's own form. */
export const askForProof = () => reverificationErrorResponse(PROOF);
