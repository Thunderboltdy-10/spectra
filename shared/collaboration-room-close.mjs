// One tab keeps one socket to the collaboration gateway and opens every room
// on it. A room-level close (access changed, a rejected edit, authorization
// unavailable) must then close that room only, not the socket under every
// other room in the tab. Hocuspocus sends a per-room CLOSE carrying a reason
// but no code, so the code travels inside the reason.

/** Query parameter a tab adds to its socket URL when it shares the socket. */
export const SHARED_ROOMS_PARAMETER = "rooms";

const PREFIX = "spectra-room:";

/** @param {number} code @param {string} reason */
export function roomCloseReason(code, reason) {
  return `${PREFIX}${code}:${reason}`;
}

/** @param {unknown} reason @returns {{ code: number, reason: string } | null} */
export function readRoomClose(reason) {
  if (typeof reason !== "string" || !reason.startsWith(PREFIX)) return null;
  const rest = reason.slice(PREFIX.length);
  const separator = rest.indexOf(":");
  const code = Number(separator < 0 ? rest : rest.slice(0, separator));
  if (!Number.isInteger(code)) return null;
  return { code, reason: separator < 0 ? "" : rest.slice(separator + 1) };
}

/** @param {string | undefined} url */
export function sharesRooms(url) {
  if (!url) return false;
  const query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get(SHARED_ROOMS_PARAMETER) === "1";
}

/** @param {string} url */
export function withSharedRooms(url) {
  if (sharesRooms(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${SHARED_ROOMS_PARAMETER}=1`;
}
