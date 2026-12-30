import { outsideAddress, outsidePictures } from "../../pictures/outside-pictures";

/*
 * What a run read, so its reply can cite it. A work's source id is its own id;
 * a web page's is a short hash of its address, stable across a paused or
 * resumed run. The model writes `[[cite:SOURCE|Label]]`, and the saved
 * reply keeps only the sources it actually cited, which is what makes a
 * citation verified: it names something the run really read.
 */

/** A work, a web page, or one of the person's earlier conversations (07, "Remembering past chats"). */
export type RunSource = { id: string; title: string } & ({ workId: string } | { url: string; /** The picture the page names for itself: a reply may show it. */ picture?: string; /** Others its words name, as a search gave them. A saved reply keeps those it shows. */ pictures?: string[] } | { threadId: string });

/** At most this many sources are kept per run. */
export const MAX_RUN_SOURCES = 60;

/** "web-1k3j9x": the same address always gets the same id. */
export function webSourceId(url: string) {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `web-${(hash >>> 0).toString(36)}`;
}

const PICTURE_ADDRESS = /https:\/\/[^\s"'<>()[\]]+\.(?:jpe?g|png|gif|webp|avif|svg)(?:\?[^\s"'<>()[\]]*)?/gi;
const MOST_NAMED = 24;

/** The pictures a found page's words name, whole: a reply that shows one shows it without asking. */
export function picturesNamed(words: string): string[] {
  const bare = Array.from(words.matchAll(PICTURE_ADDRESS), ([address]) => outsideAddress(address.replace(/[.,;:!]+$/, ""))).filter((address) => address !== null);
  return [...new Set([...outsidePictures(words), ...bare])].slice(0, MOST_NAMED);
}

/** Later reads of the same source update its title; order is first read first. */
export function mergeSources(current: readonly RunSource[] = [], next: readonly RunSource[] = []): RunSource[] {
  if (!next.length) return current as RunSource[];
  const byId = new Map(current.map((source) => [source.id, source]));
  for (const source of next) {
    const before = byId.get(source.id);
    // Found again with other words: the pictures it named then still are its own.
    const pictures = before && "url" in before && "url" in source ? [...new Set([...(before.pictures ?? []), ...(source.pictures ?? [])])] : [];
    byId.set(source.id, pictures.length ? { ...source, pictures } as RunSource : source);
  }
  return [...byId.values()].slice(-MAX_RUN_SOURCES);
}

const CITE = /\[\[cite:([^:\]|]+)/g;

/** For plain-text places (run summaries, notifications): citations drop out, a reference reads as its label. */
export function withoutCitations(text: string) {
  return text
    .replace(/\s?\[\[cite:[^\]]*\]\]/g, "")
    .replace(/\[\[ref:[^\]|]+(?:\|([^\]]+))?\]\]/g, (_match, label: string | undefined) => label ?? "");
}

/** The sources `text` cites or shows a picture of, in the order they were read. */
export function citedSources(text: string, sources: readonly RunSource[] = []): RunSource[] {
  const cited = new Set([...text.matchAll(CITE)].map((match) => match[1]!.trim()));
  const shown = new Set(outsidePictures(text));
  return sources.flatMap((source): RunSource[] => {
    if (!("url" in source)) return cited.has(source.id) ? [source] : [];
    const { pictures, ...rest } = source;
    const named = pictures?.filter((address) => shown.has(address)) ?? [];
    const shows = named.length > 0 || Boolean(source.picture && (shown.has(source.picture) || text.includes(source.picture)));
    return cited.has(source.id) || shows ? [{ ...rest, ...(named.length ? { pictures: named } : {}) }] : [];
  });
}
