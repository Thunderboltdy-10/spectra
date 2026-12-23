import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { READS } from "./reads";

/*
 * Reads of /api/spectra, asked of Convex by the browser itself. Through the
 * web server each one was two more server calls and another trip across the
 * world before the same query ran. The route still answers whatever this
 * can't: no session yet, a work whose body lives in storage, a refusal (it
 * words those), or any failure here.
 */

type Source = { url: string; token: () => Promise<string | null | undefined> };
let source: Source | null = null;

/** Set by the app's own window (providers.tsx) while someone is signed in. */
export function setDirectReads(next: Source | null) {
  source = next;
}

/** A read the server is slow to answer is asked for the usual way instead of waiting on. */
const GIVE_UP_MS = 12_000;

export async function answerDirectly(input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> {
  const from = source;
  if (!from || typeof input !== "string" || !input.startsWith("/api/spectra?") || (init?.method ?? "GET") !== "GET") return null;
  const params = new URLSearchParams(input.slice(input.indexOf("?") + 1));
  const action = params.get("action") ?? "overview";
  const read = Object.hasOwn(READS, action) ? READS[action] : undefined;
  if (!read) return null;
  const stop = new AbortController();
  const given = init?.signal;
  const abort = () => stop.abort(given?.reason);
  if (given?.aborted) throw given.reason ?? new DOMException("The read was stopped.", "AbortError");
  given?.addEventListener("abort", abort, { once: true });
  const late = setTimeout(() => stop.abort(), GIVE_UP_MS);
  try {
    const token = await from.token();
    if (!token || source !== from) return null;
    const client = new ConvexHttpClient(from.url, {
      auth: token,
      logger: false,
      fetch: (url, options) => globalThis.fetch(url, { ...options, signal: stop.signal }),
    });
    const value = await read(params, (name, args) => client.query(makeFunctionReference<"query">(name), args));
    const body = JSON.stringify(value);
    // Long bodies are kept in storage, and the route puts them back in place.
    if (body === undefined || body.includes('"spectraContentRef"')) return null;
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  } catch {
    if (given?.aborted) throw given.reason ?? new DOMException("The read was stopped.", "AbortError");
    return null;
  } finally {
    clearTimeout(late);
    given?.removeEventListener("abort", abort);
  }
}
