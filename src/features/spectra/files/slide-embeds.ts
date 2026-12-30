/*
 * What an embed on a slide shows. One placed as an embed has its own record; a
 * linked one only names its work, and is known here by that work.
 */

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const LINKED = "work:";

/** The id a slide's embed is read by; null for a diagram, an Office object and anything that isn't an embed. */
export function slideEmbedId(object: unknown): string | null {
  const { type, content, sourceBinding } = record(object);
  const { embedId, diagram, nativeObject } = record(content);
  if (type !== "embed" || diagram || nativeObject) return null;
  if (typeof embedId === "string" && embedId) return embedId;
  const { artifactId } = record(sourceBinding);
  return typeof artifactId === "string" && artifactId ? `${LINKED}${artifactId}` : null;
}

export const linkedWorkId = (embedId: string) => (embedId.startsWith(LINKED) ? embedId.slice(LINKED.length) : null);

/** The works a deck's graphs take their numbers from. */
export function linkedChartWorks(deck: { slides: ReadonlyArray<{ objects: readonly unknown[] }> }): string[] {
  return [...new Set(deck.slides.flatMap((slide) => slide.objects.flatMap((object) => {
    const { type, sourceBinding } = record(object);
    const { artifactId } = record(sourceBinding);
    return type === "chart" && typeof artifactId === "string" && artifactId ? [artifactId] : [];
  })))];
}
