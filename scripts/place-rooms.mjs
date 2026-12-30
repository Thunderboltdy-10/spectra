import { WebSocket, WebSocketServer } from "ws";
import { readPlaceTicket } from "../shared/place-ticket.mjs";
import { messageLimits } from "./socket-guard.mjs";

/*
 * Who is in a shared folder, work or space right now, and what each of them
 * points at (docs/design/LIFE.md, "Spectra's cursor"). One room for each place.
 *
 * Nothing here is stored, and nothing a page says about itself is believed: who
 * it is comes from its ticket. A page says only the id of a thing and where on
 * it, never what it is called, so someone who can't open that thing has nothing
 * to draw and nothing to read.
 *
 * When who may be in a place changes, everyone in it hears nothing more until
 * they bring a new ticket, which Spectra gives only to who still may.
 */

export const PLACE_ROOMS_PATH = "/_spectra/places";
const PROTOCOL = "spectra-places";
const MAX_MESSAGE_BYTES = 8 * 1024;
/** Asked again whether they may be here this often, whatever was or wasn't heard. */
const ASK_AGAIN_MS = 5 * 60_000;
/** How long someone has to bring the new ticket. */
const ANSWER_MS = 6_000;
/** A place nobody can have a ticket from before this any more. */
const FORGET_CHANGE_MS = 2 * 60_000;
const PING_MS = 20_000;
const MESSAGES_A_SECOND = 40;
const PEOPLE = 100;
/** More of someone's tasks than are ever at work in one place at once. */
const AIS = 6;

export const PLACE_CLOSED = { ended: 4003, full: 4008, replaced: 4009 };

const ID = /^[A-Za-z0-9][\w:.-]{0,119}$/;
const unit = (value) => (Number.isFinite(value) ? Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000 : 0.5);

/** What someone points at, as a page may say it: ids and a place on the thing. Anything else is left out. */
export function placeFrame(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.on)) return null;
  const on = raw.on.slice(0, 3).filter((id) => typeof id === "string" && ID.test(id));
  if (!on.length) return null;
  return {
    on,
    x: unit(raw.x),
    y: unit(raw.y),
    // Counts their presses, so each is shown once.
    ...(Number.isSafeInteger(raw.n) && raw.n > 0 ? { n: raw.n } : {}),
    // The press that opened what it was on, while they stay here.
    ...(Number.isSafeInteger(raw.o) && raw.o > 0 ? { o: raw.o } : {}),
    // What they are dragging, by its id: whoever sees it reads its name on their own page, if they can.
    ...(typeof raw.d === "string" && ID.test(raw.d) ? { d: raw.d } : {}),
  };
}

function refuse(socket, status) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/**
 * Takes the rooms' path from the HTTP server's upgrade event and hands every
 * other upgrade to whoever was already listening.
 *
 * @param {import("node:http").Server} httpServer
 * @param {{ key: string, now?: () => number, askAgainMs?: number, answerMs?: number }} options
 */
export function installPlaceRooms(httpServer, { key, now = () => Date.now(), askAgainMs = ASK_AGAIN_MS, answerMs = ANSWER_MS }) {
  const wss = new WebSocketServer({
    noServer: true,
    ...messageLimits(MAX_MESSAGE_BYTES),
    handleProtocols: (protocols) => (protocols.has(PROTOCOL) ? PROTOCOL : false),
  });
  const rooms = new Map();
  /** When who may be in a place last changed: a ticket from before says nothing any more. */
  const changed = new Map();

  const say = (member, message) => {
    if (member.ws.readyState === WebSocket.OPEN) member.ws.send(typeof message === "string" ? message : JSON.stringify(message));
  };
  // The same person's other tabs are not other people.
  const others = (member) => [...(rooms.get(member.room) ?? [])].filter((other) => other !== member && other.account !== member.account && !other.waiting);
  const seen = (member) => ({
    id: member.id,
    account: member.account,
    name: member.name,
    ...(member.away ? { away: true } : {}),
    ...(member.color ? { color: member.color } : {}),
    ...(member.frame ? { f: member.frame } : {}),
    ...(member.ais.size ? { ais: [...member.ais].map(([id, f]) => ({ id, f })) } : {}),
  });
  const tell = (member, message) => {
    const text = JSON.stringify(message);
    for (const other of others(member)) say(other, text);
  };
  const isOld = (claims) => [claims.room, ...claims.under].some((place) => claims.iat <= (changed.get(place) ?? -1));

  const enter = (member) => {
    clearTimeout(member.answer);
    clearTimeout(member.again);
    member.waiting = false;
    member.again = setTimeout(() => ask(member, false), askAgainMs);
    member.again.unref?.();
    say(member, { t: "here", me: member.id, people: others(member).map(seen) });
  };
  /** Asks someone for a new ticket. `now`: they hear nothing until they bring it. */
  const ask = (member, atOnce) => {
    clearTimeout(member.again);
    if (atOnce) member.waiting = true;
    say(member, { t: "again" });
    clearTimeout(member.answer);
    member.answer = setTimeout(() => member.ws.close(PLACE_CLOSED.ended, "Not here any more"), answerMs);
    member.answer.unref?.();
  };
  const leave = (member) => {
    clearTimeout(member.answer);
    clearTimeout(member.again);
    const room = rooms.get(member.room);
    if (!room?.delete(member)) return;
    if (!room.size) rooms.delete(member.room);
    tell(member, { t: "out", id: member.id });
  };

  const onMessage = (member, data) => {
    const second = Math.floor(now() / 1000);
    if (member.second !== second) Object.assign(member, { second, said: 0 });
    if ((member.said += 1) > MESSAGES_A_SECOND) return;
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (typeof message.ticket === "string") {
      const claims = readPlaceTicket(message.ticket, key, now());
      if (!claims || claims.room !== member.room || claims.sub !== member.account || claims.id !== member.id || isOld(claims)) return;
      member.under = claims.under;
      const back = member.waiting;
      enter(member);
      // Whoever was let back in first did not see them among the others.
      if (back) tell(member, { t: "in", person: seen(member) });
      return;
    }
    if (member.waiting) return;
    const update = { t: "is", id: member.id };
    if (typeof message.color === "string" && /^[a-z]{3,8}$/.test(message.color)) update.color = member.color = message.color;
    if ("f" in message && !("ai" in message) && !member.away) update.f = member.frame = placeFrame(message.f);
    if (typeof message.ai === "string" && ID.test(message.ai)) {
      const frame = placeFrame(message.f);
      if (!frame) member.ais.delete(message.ai);
      else if (member.ais.has(message.ai) || member.ais.size < AIS) member.ais.set(message.ai, frame);
      else return;
      update.ai = message.ai;
      update.f = frame;
    }
    if (Object.keys(update).length > 2) tell(member, update);
  };

  const onMember = (ws, claims) => {
    const room = rooms.get(claims.room) ?? new Set();
    for (const other of [...room]) if (other.id === claims.id && other.account === claims.sub) other.ws.close(PLACE_CLOSED.replaced, "Opened again");
    if (room.size >= PEOPLE) return ws.close(PLACE_CLOSED.full, "Too many people here");
    const member = { ws, room: claims.room, under: claims.under, account: claims.sub, id: claims.id, name: claims.name, away: claims.away === true, color: null, frame: null, ais: new Map(), waiting: false, said: 0, second: 0 };
    rooms.set(claims.room, room.add(member));
    ws.on("message", (data) => onMessage(member, data));
    ws.on("close", () => leave(member));
    enter(member);
    tell(member, { t: "in", person: seen(member) });
  };

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
    for (const [place, at] of changed) if (now() - at > FORGET_CHANGE_MS) changed.delete(place);
  }, PING_MS);
  heartbeat.unref?.();

  const handle = (request, socket, head) => {
    const offered = String(request.headers["sec-websocket-protocol"] ?? "")
      .split(",")
      .map((value) => value.trim())
      .find((value) => value !== PROTOCOL);
    const claims = readPlaceTicket(offered, key, now());
    if (!claims || isOld(claims)) return refuse(socket, "401 Unauthorized");
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.isAlive = true;
      ws.on("pong", () => {
        ws.isAlive = true;
      });
      ws.on("error", () => ws.terminate());
      onMember(ws, claims);
    });
  };

  const rest = httpServer.listeners("upgrade").slice();
  httpServer.removeAllListeners("upgrade");
  httpServer.on("upgrade", (request, socket, head) => {
    if (request.url?.split("?")[0] === PLACE_ROOMS_PATH) return handle(request, socket, head);
    for (const listener of rest) listener.call(httpServer, request, socket, head);
  });

  return {
    /** Who may be in these places changed: everyone in them, or in something they hold, is asked again now. */
    changed(places) {
      const hit = new Set(places);
      for (const place of hit) changed.set(place, now());
      for (const room of rooms.values()) for (const member of room) if (hit.has(member.room) || member.under.some((place) => hit.has(place))) ask(member, true);
    },
    memberCount: () => [...rooms.values()].reduce((sum, room) => sum + room.size, 0),
    close() {
      clearInterval(heartbeat);
      for (const room of rooms.values())
        for (const member of room) {
          clearTimeout(member.answer);
          clearTimeout(member.again);
        }
      for (const socket of wss.clients) socket.close(1012, "Restarting");
      wss.close();
    },
  };
}
