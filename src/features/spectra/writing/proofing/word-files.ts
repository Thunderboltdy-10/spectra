import { spellingUrl, type SpellingLanguage } from "../../../../../shared/spelling-files";

/*
 * Reads a language's word list once and keeps it on the device (the browser's
 * Cache Storage, under the list's own name). A read that fails waits before
 * the next try, longer each time, and stops after a few until the device is
 * back online: no word list is ever asked for on every keystroke.
 */

const CACHE = "spectra-spelling";
const WAITS_MS = [5_000, 30_000, 120_000];

type Attempt = { failures: number; retryAt: number };
const attempts = new Map<SpellingLanguage, Attempt>();
let listening = false;

function listenOnline() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  // Back online: every language may try again at once.
  window.addEventListener("online", () => attempts.clear());
}

/** Whether a read may start now, after earlier failures. */
export function mayTry(language: SpellingLanguage, now = Date.now()): boolean {
  const attempt = attempts.get(language);
  if (!attempt) return true;
  if (attempt.failures > WAITS_MS.length) return false;
  return now >= attempt.retryAt;
}

export function noteFailure(language: SpellingLanguage, now = Date.now()) {
  listenOnline();
  const failures = (attempts.get(language)?.failures ?? 0) + 1;
  attempts.set(language, { failures, retryAt: now + (WAITS_MS[failures - 1] ?? Infinity) });
}

export const resetAttempts = () => attempts.clear();

/** A list's words. One that arrives still packed (gzip's own first two bytes) is unpacked here. */
async function wordsOf(response: Response): Promise<string> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"))).text();
}

async function cached(url: string): Promise<string | null> {
  if (typeof caches === "undefined") return null;
  try {
    const hit = await (await caches.open(CACHE)).match(url);
    return hit ? await wordsOf(hit) : null;
  } catch {
    return null;
  }
}

async function keep(url: string, response: Response) {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(url, response);
    // An older build of the same language goes.
    const language = /\/spelling\/(\w+)-/.exec(url)?.[1];
    for (const request of await cache.keys())
      if (request.url !== url && language && new RegExp(`/spelling/${language}-`).test(request.url)) await cache.delete(request);
  } catch {
    // Storage full or private mode: the list is read again next visit.
  }
}

/** The list's text, from this device when it has it; rejects when it can't be read now. */
export async function readWordFile(language: SpellingLanguage): Promise<string> {
  const url = spellingUrl(language);
  const here = await cached(url);
  if (here) return here;
  const response = await fetch(url, { mode: "cors", credentials: "omit" });
  if (!response.ok) throw new Error(`SPELLING_${response.status}`);
  void keep(url, response.clone());
  return wordsOf(response);
}
