"use client";

import { requestSpectra } from "../data/request";
import { accountStorageRevision } from "@/lib/account-storage-scope";

/*
 * Work kept on one of the person's computers, reached through the hub when
 * this page can't reach that computer itself: Safari, a school policy that
 * blocks 127.0.0.1, or another computer that is on at home. The Bridge there
 * already answers the hub for the server; the browser rides the same pipe with
 * a ticket of its own. Loopback stays first whenever it answers.
 */

const PROTOCOL = "spectra-agent";
export const RELAY_PROTOCOL = PROTOCOL;
/** A ticket is asked for again when less than this is left on it. */
const RENEW_BEFORE_MS = 90_000;
/** After the route says there is no hub, don't ask again for a while. */
const UNAVAILABLE_FOR_MS = 60_000;
const CALL_TIMEOUT_MS = 15_000;
/** A store connection nobody used for this long is closed. */
const IDLE_MS = 30_000;

type Ticket = { url: string; ticket: string; expiresAt: number; revision: string | undefined };

let current: Ticket | null = null;
let asking: Promise<Ticket | null> | null = null;
let unavailableUntil = 0;

async function askForTicket(): Promise<Ticket | null> {
  const revision = accountStorageRevision();
  const response = await requestSpectra("/api/spectra/collaboration/relay", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (revision !== accountStorageRevision()) return null;
  if (!response.ok) {
    unavailableUntil = Date.now() + UNAVAILABLE_FOR_MS;
    return null;
  }
  const body = (await response.json()) as { url?: string; ticket?: string; expiresInMs?: number };
  if (typeof body.url !== "string" || typeof body.ticket !== "string" || typeof body.expiresInMs !== "number") return null;
  return { url: body.url, ticket: body.ticket, expiresAt: Date.now() + body.expiresInMs, revision };
}

function renew() {
  if (asking) return asking;
  const attempt = askForTicket()
    .then((ticket) => {
      if (!ticket || ticket.revision !== accountStorageRevision()) return null;
      current = ticket;
      return current;
    })
    .catch(() => null)
    .finally(() => { if (asking === attempt) asking = null; });
  asking = attempt;
  return attempt;
}

/** A ticket for the hub, from cache while it has time left. */
export async function relayTicket(): Promise<Ticket | null> {
  const revision = accountStorageRevision();
  if (current && (current.revision !== revision || current.expiresAt <= Date.now())) current = null;
  if (current) {
    if (current.expiresAt - Date.now() < RENEW_BEFORE_MS) void renew();
    return current;
  }
  if (Date.now() < unavailableUntil) return null;
  return renew();
}

/** One with at least this much left, or null when there is no way to the hub now. */
export async function freshRelayTicket(leftMs = 60_000): Promise<Ticket | null> {
  const ticket = await relayTicket();
  return ticket && ticket.expiresAt - Date.now() < leftMs ? renew() : ticket;
}

/** The address of one computer of the person's, for its code (`code/projects/afar`). */
export function computerLineUrl(ticket: Ticket, provider: "code" | "terminal" | "app", computer: string, app?: { project: string; pass: string }) {
  return `${ticket.url}?provider=${provider}&computer=${encodeURIComponent(computer)}${app ? `&project=${encodeURIComponent(app.project)}&pass=${encodeURIComponent(app.pass)}` : ""}`;
}

const FRESH_EVERY_MS = 45_000;

/** Such a line lasts as long as its ticket. This shows newer ones, for as long as the person is signed in. */
export function keepTicketFresh(socket: WebSocket) {
  let shown = current?.ticket;
  const timer = setInterval(() => {
    void freshRelayTicket(150_000).then((ticket) => {
      if (!ticket || ticket.ticket === shown || socket.readyState !== WebSocket.OPEN) return;
      shown = ticket.ticket;
      socket.send(JSON.stringify({ ticket: ticket.ticket }));
    });
  }, FRESH_EVERY_MS);
  return () => clearInterval(timer);
}

function relayAddress(ticket: Ticket, provider: "rooms" | "store", storeId: string) {
  return `${ticket.url}?provider=${provider}&store=${encodeURIComponent(storeId)}`;
}

type Waiting = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
type StoreLine = { socket: WebSocket; ready: Promise<void>; waiting: Map<number, Waiting>; idle?: ReturnType<typeof setTimeout> };

const lines = new Map<string, StoreLine>();
let nextId = 1;

function closeLine(storeId: string, line: StoreLine, reason: string) {
  if (lines.get(storeId) === line) lines.delete(storeId);
  clearTimeout(line.idle);
  for (const waiting of line.waiting.values()) {
    clearTimeout(waiting.timer);
    waiting.reject(new Error(reason));
  }
  line.waiting.clear();
  if (line.socket.readyState <= WebSocket.OPEN) line.socket.close();
}

function storeLine(storeId: string, ticket: Ticket): StoreLine {
  const open = lines.get(storeId);
  if (open && open.socket.readyState <= WebSocket.OPEN) return open;
  const socket = new WebSocket(relayAddress(ticket, "store", storeId), [PROTOCOL, ticket.ticket]);
  const line: StoreLine = {
    socket,
    waiting: new Map(),
    ready: new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error("That computer didn't answer."));
      }, CALL_TIMEOUT_MS);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("close", () => {
        clearTimeout(timer);
        reject(new Error("That computer isn't on."));
      }, { once: true });
    }),
  };
  line.ready.catch(() => undefined);
  socket.addEventListener("message", (event) => {
    try {
      const reply = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: string };
      const waiting = typeof reply.id === "number" ? line.waiting.get(reply.id) : undefined;
      if (!waiting) return;
      line.waiting.delete(reply.id!);
      clearTimeout(waiting.timer);
      if (reply.error) waiting.reject(new Error(reply.error));
      else waiting.resolve(reply.result);
    } catch {
      // Not a reply this page asked for.
    }
  });
  socket.addEventListener("close", () => closeLine(storeId, line, "That computer isn't on."));
  lines.set(storeId, line);
  return line;
}

/** Fired when a computer answered through the hub: "the app isn't running" is then the wrong thing to say. */
export const RELAY_REACHED_EVENT = "spectra:relay-reached";
let relayReachedAt = 0;
export const relayReachedRecently = (withinMs = 5 * 60_000) => Date.now() - relayReachedAt < withinMs;

/** A request to the store on the computer that holds it, through the hub. */
export async function relayStoreCall<T = unknown>(
  storeId: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = CALL_TIMEOUT_MS,
): Promise<T> {
  const ticket = await relayTicket();
  if (!ticket || ticket.revision !== accountStorageRevision()) throw new Error("DEVICE_RELAY_UNAVAILABLE");
  const line = storeLine(storeId, ticket);
  await line.ready;
  if (ticket.revision !== accountStorageRevision()) {
    closeLine(storeId, line, "Closed");
    throw new Error("DEVICE_RELAY_UNAVAILABLE");
  }
  clearTimeout(line.idle);
  const id = nextId++;
  const result = new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      line.waiting.delete(id);
      reject(new Error("That computer didn't answer."));
    }, timeoutMs);
    line.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
  });
  line.socket.send(JSON.stringify({ id, method, params }));
  try {
    const answer = await result;
    relayReachedAt = Date.now();
    window.dispatchEvent(new Event(RELAY_REACHED_EVENT));
    return answer;
  } finally {
    if (!line.waiting.size) line.idle = setTimeout(() => closeLine(storeId, line, "Closed"), IDLE_MS);
  }
}

/** Where a room on that computer is opened from, through the hub. */
export async function relayRoomAddress(storeId: string) {
  const ticket = await relayTicket();
  return ticket && ticket.revision === accountStorageRevision() ? relayAddress(ticket, "rooms", storeId) : null;
}

/**
 * The socket a room opens through the hub. Sockets are made synchronously and
 * again on every reconnect, so this reads the ticket held at that moment;
 * every reconnect asks for its session first, which keeps the ticket fresh.
 */
export class RelaySocket extends WebSocket {
  constructor(url: string | URL) {
    const ticket = current && current.revision === accountStorageRevision() && current.expiresAt > Date.now() ? current.ticket : undefined;
    if (!ticket) void relayTicket();
    super(url, [PROTOCOL, ticket ?? "none"]);
  }
}

/** Forgets the hub's ticket and connections, when the account on this page changes. */
export function forgetRelay() {
  current = null;
  asking = null;
  unavailableUntil = 0;
  for (const [storeId, line] of lines) closeLine(storeId, line, "Closed");
}
