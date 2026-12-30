/*
 * A file the AI made from the person's own artifacts, as the card in the reply
 * keeps it: which artifacts, in what format. The file itself is made on the
 * person's device and is never kept, so the card makes it again as the
 * artifacts are when it is pressed.
 */

export type ExportedWork = { artifactId: string; title: string; kind: string };
export type ExportRequest = {
  works: ExportedWork[];
  /** One of EXPORT_FORMATS (files/export-plan.ts). */
  format: string;
  packing: "one" | "zip";
  name: string;
  /** Asked from outside a chat of Spectra's: the open page itself offers the file. */
  offer?: true;
};
export type ExportAnswer = {
  name: string;
  /** Its size. 0 when it went to the printer or into another service. */
  bytes: number;
  count: number;
  notes: string[];
  printed?: true;
  opened?: Array<{ title: string; url: string }>;
};
export type ExportedFile = ExportRequest & ExportAnswer;

/** One export at a time holds this many artifacts, whoever asks. */
export const MOST_EXPORTED = 200;

const words = (value: unknown, most: number) => (typeof value === "string" ? value.slice(0, most) : "");
const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Read like anything from outside: null when it isn't one. */
export function readExportRequest(value: unknown): ExportRequest | null {
  const given = record(value);
  const works = (Array.isArray(given.works) ? given.works : []).slice(0, MOST_EXPORTED).flatMap((entry) => {
    const { artifactId, title, kind } = record(entry);
    return typeof artifactId === "string" && /^[\w:.-]{1,200}$/.test(artifactId) && typeof kind === "string" ? [{ artifactId, title: words(title, 300), kind: kind.slice(0, 60) }] : [];
  });
  const format = words(given.format, 30);
  if (!works.length || !/^[a-z]+$/.test(format)) return null;
  return { works, format, packing: given.packing === "zip" ? "zip" : "one", name: words(given.name, 200) || works[0]!.title || "Spectra export", ...(given.offer === true ? { offer: true } : {}) };
}

export function readExportAnswer(value: unknown): ExportAnswer | null {
  const given = record(value);
  const name = words(given.name, 300);
  if (!name) return null;
  const opened = (Array.isArray(given.opened) ? given.opened : []).slice(0, MOST_EXPORTED).flatMap((entry) => {
    const { title, url } = record(entry);
    return typeof url === "string" && /^https:\/\//i.test(url) && url.length < 2_000 ? [{ title: words(title, 300), url }] : [];
  });
  return {
    name,
    bytes: Number(given.bytes) > 0 ? Number(given.bytes) : 0,
    count: Number(given.count) > 0 ? Number(given.count) : 1,
    notes: (Array.isArray(given.notes) ? given.notes : []).slice(0, 40).map((note) => words(note, 400)).filter(Boolean),
    ...(given.printed === true ? { printed: true } : {}),
    ...(opened.length ? { opened } : {}),
  };
}

export function readExportedFile(value: unknown): ExportedFile | null {
  const request = readExportRequest(value), answer = readExportAnswer(value);
  return request && answer ? { ...request, ...answer } : null;
}
