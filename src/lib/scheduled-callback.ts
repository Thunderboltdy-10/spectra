import "server-only";
import { createClerkClient } from "@clerk/backend";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { withWorkerConvexToken } from "@/lib/convex-worker-context";
import { LOOKING_TEMPLATE, looksOnly } from "../../shared/looking-only";

/*
 * Work Convex schedules and Next runs: the callback is signed with a key
 * derived from SPECTRA_COLLAB_BRIDGE_KEY (convex/executionScheduler.ts), and
 * the work then acts as its owner with a short-lived session token. Used by
 * scheduled runs and the morning brief.
 */

export function verifyScheduledCallback(request: Request, rawBody: string, purpose = "spectra-event-callback:v1") {
  const base = process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim();
  if (!base || base.length < 32) return false;
  const key = createHmac("sha256", base).update(purpose).digest("base64url");
  const timestampText = request.headers.get("x-spectra-scheduler-timestamp") ?? "";
  const signature = request.headers.get("x-spectra-scheduler-signature") ?? "";
  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 30_000) return false;
  const digest = createHash("sha256").update(rawBody).digest("base64url");
  const expected = createHmac("sha256", key).update(`${timestamp}.${digest}`).digest();
  const received = Buffer.from(signature, "base64url");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/*
 * Scheduled workers act as the owner, with a short-lived session token. The owner's session, remembered per worker process. A worker still asks
 * Clerk for a fresh token every time (Clerk refuses one for a session that
 * ended), so remembering the session only skips the lookup: one round trip
 * less before a resumed or follow-up run starts.
 */
const ownerSessions = new Map<string, string>();

type Clerk = ReturnType<typeof createClerkClient>;

function clerkClient() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) throw new Error("Scheduled execution authentication is unavailable.");
  return createClerkClient({ secretKey });
}

const signingIn = new Map<string, Promise<string | null>>();

/*
 * A new session for someone who connected an assistant and is no longer
 * signed in anywhere: a sign-in token made here and spent here at once. Clerk
 * refuses it for a blocked account or one with a second step to pass. Needs
 * the Native API turned on in Clerk (docs/LAUNCH.md).
 */
function signInAs(clerk: Clerk, userId: string) {
  const under = signingIn.get(userId);
  if (under) return under;
  const started = (async () => {
    const host = atob((process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "").split("_")[2] ?? "").replace(/\$$/, "");
    if (!host) return null;
    const { token } = await clerk.signInTokens.createSignInToken({ userId, expiresInSeconds: 60 });
    const answer = await fetch(`https://${host}/v1/client/sign_ins?_is_native=1`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ strategy: "ticket", ticket: token }),
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await answer.json().catch(() => null)) as { response?: { status?: string; created_session_id?: string } } | null;
    return body?.response?.status === "complete" ? (body.response.created_session_id ?? null) : null;
  })()
    .catch(() => null)
    .finally(() => signingIn.delete(userId));
  signingIn.set(userId, started);
  return started;
}

async function mintFor(clerk: Clerk, actorClerkId: string, mint: (sessionId: string) => Promise<{ jwt: string }>, signIn = false) {
  const known = ownerSessions.get(actorClerkId);
  if (known) {
    const token = await mint(known).catch(() => null);
    if (token?.jwt) return token.jwt;
    ownerSessions.delete(actorClerkId);
  }
  const sessions = await clerk.sessions.getSessionList({ userId: actorClerkId, status: "active", limit: 10 });
  const session = sessions.data.sort((left, right) => right.lastActiveAt - left.lastActiveAt)[0]?.id ?? (signIn ? await signInAs(clerk, actorClerkId) : null);
  if (!session) throw new Error("The owner has no active session for this scheduled run.");
  const token = await mint(session);
  ownerSessions.set(actorClerkId, session);
  if (ownerSessions.size > 500) ownerSessions.delete(ownerSessions.keys().next().value!);
  return token.jwt;
}

export async function asOwner<T>(actorClerkId: string, task: () => Promise<T>, { signIn = false }: { signIn?: boolean } = {}) {
  const clerk = clerkClient();
  const token = await mintFor(clerk, actorClerkId, (sessionId) => clerk.sessions.getToken(sessionId, "convex", 1_800), signIn);
  return withWorkerConvexToken(token, task);
}

/** As the person who connected an assistant. The connection holds until they end it, signed in to Spectra or not; the caller checks its grant. */
export const asConnected = <T>(actorClerkId: string, task: () => Promise<T>) => asOwner(actorClerkId, task, { signIn: true });

const looksOnlyToken = (token: string) => {
  try {
    return looksOnly(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as object);
  } catch {
    return false;
  }
};

/**
 * The person's own live-data token, for Spectra open inside an assistant. Short, so ending the connection ends it.
 * With `looking`, one that may only read (shared/looking-only.ts). It comes from a Clerk template of its own
 * (scripts/ops/clerk-read-template.mjs), and without that template there is none rather than one that may do more.
 */
export async function liveDataToken(actorClerkId: string, seconds: number, { looking = false }: { looking?: boolean } = {}) {
  const clerk = clerkClient();
  const mint = (template: string) => mintFor(clerk, actorClerkId, (sessionId) => clerk.sessions.getToken(sessionId, template, seconds), true);
  if (!looking) return mint("convex");
  const token = await mint(LOOKING_TEMPLATE).catch((error: unknown) => {
    if (/no active session/.test(String(error))) throw error;
    console.error("[assistants] no token that only reads", String(error).slice(0, 200));
    return "";
  });
  if (!looksOnlyToken(token)) throw new Error("ASSISTANT_NOT_AVAILABLE: Spectra can't open here with a connection that only reads. Open Spectra itself, or connect again and allow changes.");
  return token;
}

/** The person's own sign-in for one of our routes. It stays on this server. */
export function appSessionToken(actorClerkId: string) {
  const clerk = clerkClient();
  return mintFor(clerk, actorClerkId, (sessionId) => clerk.sessions.getToken(sessionId), true);
}
