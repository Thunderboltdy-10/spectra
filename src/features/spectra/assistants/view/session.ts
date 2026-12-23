import { VIEW_SESSION_TOOL, type LiveToken, type RoomSession, type ViewSession } from "../contract";
import { app, PUBLIC_ORIGIN } from "./host";

/*
 * The view's own short sign-in. The host carries a ticket that is useless
 * without the secret made here, and what it buys lives in this module's
 * memory: never in storage, an address, or anything the assistant can read.
 */

export type Viewer = ViewSession["viewer"] & { grantId: string };
type Open = { session: string; endsAt: number; token: string; tokenEndsAt: number; viewer: Viewer };

let open: Open | null = null;
let onEnded: (sentence: string) => void = () => undefined;

const networkFetch = window.fetch.bind(window);
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sentenceOf = (message: string) => message.replace(/^[A-Z][A-Z0-9_]+: /, "");

export class ViewEnded extends Error {}
/** A lost connection, which the app's own retries wait out. It must be a TypeError, as fetch's own is. */
const unreachable = () => new TypeError("Spectra couldn't be reached.");

async function post<T>(path: string, body: unknown, session?: string): Promise<T> {
  const response = await networkFetch(`${PUBLIC_ORIGIN}${path}`, {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) },
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.ok && answer) return answer;
  if (response.status === 429 || response.status >= 500) throw unreachable();
  const sentence = sentenceOf(answer?.error ?? "Spectra couldn't open this.");
  throw response.status === 401 || response.status === 403 ? new ViewEnded(sentence) : new Error(sentence);
}

const tokenEnds = (token: string) => {
  const claims = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { exp: number };
  return claims.exp * 1_000;
};
const kept = ({ token, session, expiresInMs }: LiveToken) => ({ token, session, tokenEndsAt: tokenEnds(token), endsAt: Date.now() + expiresInMs });

async function signIn(): Promise<Viewer> {
  const secret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
  const result = await app.callServerTool({ name: VIEW_SESSION_TOOL, arguments: { challenge } });
  const ticket = (result.structuredContent as { ticket?: string } | undefined)?.ticket;
  if (result.isError || !ticket) {
    const text = result.content?.find((part) => part.type === "text");
    throw new ViewEnded(text?.type === "text" ? text.text : "Spectra isn't connected any more.");
  }
  const view = await post<ViewSession>("/view/session", { ticket, secret });
  open = { ...kept(view), viewer: { ...view.viewer, grantId: view.grantId } };
  return open.viewer;
}

let signing: Promise<Viewer> | null = null;
/** Becomes the person, once however many parts ask. */
export function openView() {
  if (open && open.endsAt > Date.now() + 30_000) return Promise.resolve(open.viewer);
  signing ??= signIn().finally(() => {
    signing = null;
  });
  return signing;
}

export const viewer = () => open?.viewer ?? null;
export const closeView = () => {
  open = null;
};
export const whenEnded = (tell: (sentence: string) => void) => {
  onEnded = tell;
};
/** The connection is over: forget the sign-in and say so. */
export function endView(sentence: string) {
  closeView();
  onEnded(sentence);
}

/** Runs with a session that holds. One that lapsed while the computer slept is asked for again, once, and access is checked anew. */
async function signedIn<T>(run: (session: string) => Promise<T>): Promise<T> {
  try {
    await openView();
    try {
      return await run(open!.session);
    } catch (error) {
      if (!(error instanceof ViewEnded)) throw error;
      closeView();
      await openView();
      return await run(open!.session);
    }
  } catch (error) {
    if (error instanceof ViewEnded) endView(error.message);
    throw error;
  }
}

let renewing: Promise<string | null> | null = null;
/** Live data as the person. Null once the connection is over. */
export function liveToken(fresh = false): Promise<string | null> {
  if (!fresh && open && open.tokenEndsAt > Date.now() + 30_000) return Promise.resolve(open.token);
  renewing ??= signedIn(async (session) => {
    const next = await post<LiveToken>("/view/token", {}, session);
    if (open) open = { ...open, ...kept(next) };
    return next.token as string | null;
  })
    .catch((error: unknown) => {
      if (error instanceof ViewEnded) return null;
      throw error;
    })
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

const refusal = (code: string, message: string, status = 403) => Response.json({ ok: false, error: { code, message, status } }, { status });

/** The editor's request for its live room. */
async function roomFor(body: string): Promise<Response> {
  try {
    return Response.json(await signedIn((session) => post<RoomSession>("/view/room", JSON.parse(body), session)));
  } catch (error) {
    if (!(error instanceof ViewEnded)) throw error;
    return Response.json({ error: `COLLABORATION_SESSION_FORBIDDEN: ${error.message}` }, { status: 403 });
  }
}

/** One of Spectra's own requests, through the gateway as the person. */
export async function askSpectra(path: string, request: Request): Promise<Response> {
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const send = async (session: string) => {
    const headers = new Headers(request.headers);
    headers.set("authorization", `Bearer ${session}`);
    const answer = await networkFetch(`${PUBLIC_ORIGIN}/view/api${path}`, { method: request.method, headers, body, credentials: "omit", signal: request.signal });
    if (answer.status === 401 || answer.status === 403) {
      const said = (await answer.clone().json().catch(() => null)) as { error?: unknown } | null;
      if (typeof said?.error === "string" && /^ASSISTANT_(?:VIEW|GRANT)_/.test(said.error)) throw new ViewEnded(sentenceOf(said.error));
    }
    return answer;
  };
  try {
    return await signedIn(send);
  } catch (error) {
    if (error instanceof ViewEnded) return refusal("ASSISTANT_VIEW_ENDED", error.message);
    throw error;
  }
}

export { networkFetch, refusal, roomFor };
