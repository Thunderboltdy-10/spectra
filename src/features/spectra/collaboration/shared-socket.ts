import { HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { framedWebSocket } from "../../../../shared/collaboration-framing.mjs";
import { withSharedRooms } from "../../../../shared/collaboration-room-close.mjs";
import { COLLAB_RECONNECT } from "./reconnect-backoff";

/** How long an unused socket stays open, so a route change that closes one
 * work and opens the next keeps the connection instead of dialling again. */
export const SHARED_SOCKET_LINGER_MS = 2_000;

type Entry = { socket: HocuspocusProviderWebsocket; rooms: number; linger?: ReturnType<typeof setTimeout> };

const sockets = new Map<string, Entry>();
const owned = new WeakMap<HocuspocusProviderWebsocket, string>();

function create(url: string, polyfill: typeof WebSocket) {
  return new HocuspocusProviderWebsocket({
    WebSocketPolyfill: framedWebSocket(polyfill),
    url,
    autoConnect: false,
    delay: COLLAB_RECONNECT.delay,
    factor: COLLAB_RECONNECT.factor,
    minDelay: COLLAB_RECONNECT.minDelay,
    maxDelay: COLLAB_RECONNECT.maxDelay,
    jitter: COLLAB_RECONNECT.jitter,
    maxAttempts: COLLAB_RECONNECT.maxAttempts,
    initialDelay: COLLAB_RECONNECT.initialDelay,
  });
}

/**
 * One socket per tab for every room on the gateway. Rooms come and go on it
 * (attach/detach); the gateway closes a single room on a shared socket, never
 * the socket under the other rooms. A room through this computer's relay keeps
 * a socket of its own: the relay end may be an older version that closes the
 * whole socket for one room.
 */
export function acquireCollaborationSocket(url: string, options: { relay?: typeof WebSocket } = {}) {
  if (options.relay) return create(url, options.relay);
  const key = withSharedRooms(url);
  const existing = sockets.get(key);
  if (existing) {
    if (existing.linger !== undefined) clearTimeout(existing.linger);
    existing.linger = undefined;
    existing.rooms += 1;
    return existing.socket;
  }
  const socket = create(key, WebSocket);
  sockets.set(key, { socket, rooms: 1 });
  owned.set(socket, key);
  return socket;
}

/** Whether rooms share this socket (and so must never close it themselves). */
export function sharedCollaborationSocket(socket: HocuspocusProviderWebsocket) {
  return owned.has(socket);
}

export function releaseCollaborationSocket(socket: HocuspocusProviderWebsocket) {
  const key = owned.get(socket);
  if (!key) {
    socket.destroy();
    return;
  }
  const entry = sockets.get(key);
  if (!entry || entry.socket !== socket) return;
  entry.rooms -= 1;
  if (entry.rooms > 0) return;
  entry.linger = setTimeout(() => {
    if (entry.rooms > 0 || sockets.get(key) !== entry) return;
    sockets.delete(key);
    owned.delete(socket);
    socket.destroy();
  }, SHARED_SOCKET_LINGER_MS);
}

/** Close every socket no room is using now, without waiting out the linger. */
export function closeIdleCollaborationSockets() {
  for (const [key, entry] of sockets) {
    if (entry.rooms > 0) continue;
    if (entry.linger !== undefined) clearTimeout(entry.linger);
    sockets.delete(key);
    owned.delete(entry.socket);
    entry.socket.destroy();
  }
}

/** How many sockets this tab holds open. */
export function openCollaborationSockets() {
  return sockets.size;
}
