import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * What lets one page into the room of a shared folder, work or space: signed by
 * Spectra once Convex has said the person may be there (convex/placeRooms.ts),
 * read by the gateway (scripts/place-rooms.mjs). It is only for coming in, so
 * it lasts a minute; staying is asked again.
 */

export const PLACE_TICKET_MS = 60_000;
const AUDIENCE = "spectra-place-room";
const KEY = /^(folder|work|space):[\w-]{1,64}$/;

const sealed = (body, key) => createHmac("sha256", key).update(body).digest();

/** Who a page is in a room: its own for each tab, and never another account's. */
export const placeMemberId = (accountId, tab) => createHmac("sha256", "place-member").update(`${accountId}|${tab}`).digest("base64url").slice(0, 22);

/** @param {{ room: string, under: string[], sub: string, id: string, name: string, away?: true }} claims */
export function signPlaceTicket(claims, key, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...claims, aud: AUDIENCE, iat: now, exp: now + PLACE_TICKET_MS })).toString("base64url");
  return `${body}.${sealed(body, key).toString("base64url")}`;
}

export function readPlaceTicket(ticket, key, now = Date.now()) {
  const [body, signature] = String(ticket ?? "").split(".");
  if (!body || !signature || !key) return null;
  const wanted = sealed(body, key);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (claims.aud !== AUDIENCE || typeof claims.exp !== "number" || claims.exp <= now || typeof claims.iat !== "number") return null;
    if (!KEY.test(claims.room) || !Array.isArray(claims.under) || !claims.under.every((each) => KEY.test(each))) return null;
    return [claims.sub, claims.id, claims.name].every((each) => typeof each === "string" && each) ? claims : null;
  } catch {
    return null;
  }
}
