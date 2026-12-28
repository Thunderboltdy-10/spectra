/**
 * A request that never reached the server is a connection problem. The
 * browser's own wording ("Failed to fetch", "Load failed", "NetworkError when
 * attempting to fetch resource") is not something to print at a student, and
 * Spectra's client helpers forward their error message into a toast or error
 * state. Every same-origin Spectra API call goes through this wrapper.
 */
export const SPECTRA_REQUEST_UNREACHABLE =
  "Spectra could not reach the server. Check your connection, then try again.";

import { STAGED_BODY_HEADER } from "@/lib/staged-body-header";
import { answerDirectly } from "./direct-reads";
import { practised } from "./practice";

/** The hosted server takes request bodies up to about 4.5 MB; anything near that goes through storage. */
const LARGE_BODY_BYTES = 3_500_000;

/**
 * A body as bytes when it may be too large. A form's type goes beside its
 * bytes: a Blob writes its own type in lower case, and a form can only be
 * read with its boundary letter for letter.
 */
async function bodyBlob(body: BodyInit): Promise<{ blob: Blob; type?: string } | null> {
  if (typeof body === "string") return body.length * 3 > LARGE_BODY_BYTES ? { blob: new Blob([body]) } : null;
  if (body instanceof Blob) return { blob: body };
  if (body instanceof ArrayBuffer) return { blob: new Blob([body]) };
  if (body instanceof FormData) {
    let bytes = 0;
    body.forEach((value) => (bytes += typeof value === "string" ? value.length : value.size));
    if (bytes <= LARGE_BODY_BYTES) return null;
    const form = new Response(body);
    const type = form.headers.get("content-type") ?? "";
    return { blob: new Blob([await form.arrayBuffer()]), type };
  }
  return ArrayBuffer.isView(body) ? { blob: new Blob([body as Uint8Array<ArrayBuffer>]) } : null;
}

/**
 * A request too large for the server to be sent directly: its body goes to
 * storage and the request says where. `lib/staged-body.ts` reads it back.
 */
async function withStagedBody(input: RequestInfo | URL, init?: RequestInit): Promise<RequestInit | undefined> {
  if (typeof window === "undefined" || !init?.body || typeof input !== "string" || !input.startsWith("/api/spectra")) return init;
  const large = await bodyBlob(init.body);
  if (!large || large.blob.size <= LARGE_BODY_BYTES) return init;
  const { blob } = large;
  const begun = await globalThis.fetch("/api/spectra/staged", { method: "POST", signal: init.signal });
  if (!begun.ok) throw new Error(`The upload could not start (${begun.status}).`);
  const { stagedId, uploadUrl } = (await begun.json()) as { stagedId: string; uploadUrl: string };
  const type = new Headers(init.headers).get("content-type") ?? large.type ?? (blob.type || "application/octet-stream");
  const sent = await globalThis.fetch(uploadUrl, { method: "POST", headers: { "Content-Type": type }, body: blob, signal: init.signal });
  if (!sent.ok) throw new Error(`The upload did not finish (${sent.status}).`);
  const { storageId } = (await sent.json()) as { storageId: string };
  const headers = new Headers(init.headers);
  headers.set("content-type", type);
  headers.set(STAGED_BODY_HEADER, `${stagedId}.${storageId}`);
  return { ...init, headers, body: undefined };
}

export async function requestSpectra(
  input: RequestInfo | URL,
  init?: RequestInit,
) {
  try {
    const practice = await practised(input, init);
    if (practice) return practice;
    const direct = await answerDirectly(input, init);
    if (direct) return direct;
    return await globalThis.fetch(input, await withStagedBody(input, init));
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new Error(SPECTRA_REQUEST_UNREACHABLE, { cause: error });
  }
}

/**
 * Plain copy for a Spectra route that answered with a failure. A short
 * plain-text sentence from the route itself (a 4xx such as "Undo is available
 * after Spectra finishes this run.") is shown as written. A sign-in failure
 * says what to do. A platform error page, a JSON envelope or a server failure
 * becomes the caller's own copy, never raw HTML or an HTTP status.
 */
export async function spectraFailureMessage(
  response: Response,
  copy: { fallback: string; signedOut: string },
) {
  if (response.status === 401) return copy.signedOut;
  if (response.status >= 500) return copy.fallback;
  const plain = (response.headers.get("content-type") ?? "").startsWith(
    "text/plain",
  );
  const text = plain ? (await response.text().catch(() => "")).trim() : "";
  return text && text.length <= 600 && !text.startsWith("<")
    ? text
    : copy.fallback;
}
