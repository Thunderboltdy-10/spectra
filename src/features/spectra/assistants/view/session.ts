import { VIEW_SESSION_TOOL, type RoomSession, type ViewPayload, type ViewSession } from "../contract";
import { app, PUBLIC_ORIGIN } from "./host";

/*
 * The view's own short sign-in. The host carries a ticket that is useless
 * without the secret made here, and the session it buys lives in this module's
 * memory: never in storage, an address, or anything the assistant can read.
 */

type Open = { artifactId: string; session: string; endsAt: number };
let open: Open | null = null;
let onEnded: (sentence: string) => void = () => undefined;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export class ViewEnded extends Error {}

async function post<T>(path: string, body: unknown, session?: string): Promise<T> {
  const response = await networkFetch(`${PUBLIC_ORIGIN}${path}`, {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) },
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.ok && answer) return answer;
  const sentence = (answer?.error ?? "Spectra couldn't be reached.").replace(/^[A-Z][A-Z0-9_]+: /, "");
  throw response.status === 401 || response.status === 403 ? new ViewEnded(sentence) : new Error(sentence);
}

export async function openView(target: { artifactId?: string; workUnitId?: string }) {
  const secret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
  const result = await app.callServerTool({ name: VIEW_SESSION_TOOL, arguments: { ...target, challenge } });
  const said = result.structuredContent as { ticket?: string; payload?: ViewPayload } | undefined;
  if (result.isError || !said?.ticket || said.payload?.view !== "document") {
    const text = result.content?.find((part) => part.type === "text");
    throw new ViewEnded(text?.type === "text" ? text.text : "That can't be opened any more.");
  }
  const view = await post<ViewSession>("/view/session", { ticket: said.ticket, secret });
  open = { artifactId: said.payload.document.artifactId, session: view.session, endsAt: Date.now() + view.expiresInMs };
  return { payload: said.payload, view };
}

export const closeView = () => {
  open = null;
};
export const whenEnded = (tell: (sentence: string) => void) => {
  onEnded = tell;
};

/** The editor's request for its live room, answered with this view's session. */
async function roomFor(body: string): Promise<Response> {
  const input = JSON.parse(body) as { artifactId?: string };
  if (!open || input.artifactId !== open.artifactId) return Response.json({ error: "COLLABORATION_SESSION_FORBIDDEN: This view is of another document." }, { status: 403 });
  const current = open;
  try {
    // After a long sleep the session has lapsed: ask the host for a new ticket, which checks access again.
    if (current.endsAt < Date.now() + 30_000) await openView({ artifactId: current.artifactId });
    const room = await post<RoomSession>("/view/room", input, open?.session);
    if (open) open = { ...open, session: room.session, endsAt: Date.now() + 15 * 60_000 };
    return Response.json(room);
  } catch (error) {
    if (!(error instanceof ViewEnded)) throw error;
    closeView();
    onEnded(error.message);
    return Response.json({ error: `COLLABORATION_SESSION_FORBIDDEN: ${error.message}` }, { status: 403 });
  }
}

const networkFetch = window.fetch.bind(window);

/** Spectra's own addresses don't exist in here: the room is answered above, the rest says so at once. */
window.fetch = (input, init) => {
  const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!address.startsWith("/")) return networkFetch(input, init);
  if (address === "/api/spectra/collaboration/token" && typeof init?.body === "string") return roomFor(init.body);
  return Promise.resolve(Response.json({ ok: false, error: { code: "NOT_IN_THIS_VIEW", message: "Open this in Spectra to do that.", status: 403 } }, { status: 403 }));
};
