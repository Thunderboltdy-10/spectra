import { connectHref, hereForReturn } from "../connectors/cloud-links";

/** To the provider's sign-in, with Mail ticked, and back to the page after. */
export function goConnect(provider: "microsoft" | "google", connectionId?: string) {
  window.location.assign(connectHref(provider, hereForReturn(), { abilities: ["mail"], ...(connectionId ? { connectionId } : {}) }));
}

/** Codes a failed send keeps in front of its words ("NO_ACCESS: …"). */
const LOST = new Set(["RECONNECT", "CONNECTION_REVOKED", "NO_ACCESS"]);

/** A failed send's reason, split into what to show and whether signing in again fixes it. */
export function sendFailure(lastError: string | undefined) {
  const match = /^([A-Z_]+):\s*([\s\S]*)$/.exec(lastError ?? "");
  const code = match?.[1] ?? null;
  const words = (match ? match[2] : lastError)?.trim() || "The mail provider refused it.";
  return { code, words, reconnect: code !== null && LOST.has(code), chooseAnother: code === "NO_ACCOUNT" };
}
