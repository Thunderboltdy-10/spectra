/*
 * The picture a web page offers for itself (its og:image or twitter:image),
 * so a reply can show one the way a search result page would. Only the head
 * of the page is read, each page gets a short deadline, and a page that is not
 * plain public https is skipped: a missing picture costs nothing.
 */

import { publicFetch } from "@/lib/public-fetch";

export type PagePicture = { url: string; alt?: string };

const HEAD_BYTES = 96_000;
const PICTURE_TIMEOUT_MS = 3_500;

/** Hosts a server-side fetch must never reach. */
function privateHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true;
  return host.includes(":");
}

function publicHttps(value: string, base?: string) {
  try {
    const url = new URL(value.trim(), base);
    if (url.protocol !== "https:" || privateHost(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function decode(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** The content of the `<meta>` for the earliest of `keys` the page has. */
function meta(html: string, keys: readonly string[]) {
  const found = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]{0,4000}>/gi) ?? []) {
    const key = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]?.trim();
    if (key && content && !found.has(key)) found.set(key, decode(content));
  }
  for (const key of keys) if (found.has(key)) return found.get(key)!;
  return null;
}

/** Reads `html` (a page's head) for the picture it names. Exported for tests. */
export function pictureInHead(html: string, pageUrl: string): PagePicture | null {
  const named = meta(html, ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]);
  const url = named ? publicHttps(named, pageUrl) : null;
  // Logos and icons say nothing about the answer.
  if (!url || /\.(?:svg|ico)(?:[?#]|$)/i.test(url) || /(?:^|[/_-])(?:logo|favicon|icon|sprite|placeholder)(?:[._-]|$)/i.test(new URL(url).pathname)) return null;
  const alt = meta(html, ["og:image:alt", "twitter:image:alt", "og:title"]);
  return { url, ...(alt ? { alt: alt.slice(0, 160) } : {}) };
}

async function readHead(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let html = "";
  try {
    while (html.length < HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return html;
}

/** The picture `pageUrl` names for itself, or null. Never throws. */
export async function pagePicture(pageUrl: string, signal?: AbortSignal): Promise<PagePicture | null> {
  const url = publicHttps(pageUrl);
  if (!url) return null;
  const deadline = AbortSignal.timeout(PICTURE_TIMEOUT_MS);
  try {
    const { response, url: from } = await publicFetch(url, {
      headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; SpectraPreview/1.0)" },
      redirects: 5,
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!response.ok || !/text\/html/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      return null;
    }
    return pictureInHead(await readHead(response), from.toString());
  } catch {
    return null;
  }
}

/** Pictures for the first `limit` pages, looked up together. */
export async function pagePictures(urls: readonly string[], signal?: AbortSignal, limit = 6) {
  const found = await Promise.all(urls.slice(0, limit).map((url) => pagePicture(url, signal)));
  return new Map(urls.slice(0, limit).flatMap((url, index) => (found[index] ? [[url, found[index]] as const] : [])));
}
