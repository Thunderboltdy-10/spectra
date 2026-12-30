/*
 * Some Convex functions are only for Spectra's own server: they write what a
 * run is told, and a run can work on the person's computer. A page is signed in
 * with the same token as the server, so the server shows beside it that it is
 * the server: a short-lived mark, made for one function with a key only the
 * server and Convex have (docs/workspace/12-code.md, "From another device").
 */

export const ONLY_SERVER: ReadonlySet<string> = new Set([
  "agentSessions:record",
  "agentSessions:setAgentMode",
  "agentSessions:setAgentProject",
  "codeProjects:set",
  "helpers:answer",
  "helpers:ask",
  "helpers:asks",
  "helpers:report",
  "limitWaits:begin",
  "spectraHarness:answer",
  "spectraHarness:handoff",
  "spectraHarness:queueSteer",
  "spectraHarness:saveCheckpoint",
  "spectraRuns:beginRun",
  "spectraRuns:resetForRetry",
  "spectraRuns:scheduleExecution",
  "spectraThreads:appendMessage",
  "spectraThreads:importConversation",
  "threadHistory:fold",
  "threadHistory:writeDown",
]);

const MARK_MS = 5 * 60_000;
const encoder = new TextEncoder();

async function macOf(key: string, name: string, until: number) {
  const secret = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", secret, encoder.encode(`spectra.from-server.v1|${name}|${until}`)));
  return [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function serverMark(key: string, name: string, now = Date.now()) {
  const until = now + MARK_MS;
  return `${until}.${await macOf(key, name, until)}`;
}

export async function isServerMark(key: string, name: string, mark: string | undefined, now = Date.now()) {
  const [until, mac = ""] = (mark ?? "").split(".");
  if (!(Number(until) > now) || Number(until) > now + 2 * MARK_MS) return false;
  const right = await macOf(key, name, Number(until));
  let wrong = right.length ^ mac.length;
  for (let at = 0; at < right.length; at += 1) wrong |= right.charCodeAt(at) ^ (mac.charCodeAt(at) || 0);
  return wrong === 0;
}
