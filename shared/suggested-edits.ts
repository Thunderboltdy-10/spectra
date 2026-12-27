/*
 * Changes Spectra would make to an artifact, waiting in it until the person
 * accepts or declines each one (docs/ai/HARNESS.md, "Suggested edits"). An
 * edit is cut into the parts it touches: a paragraph, a slide, a card, a
 * question, the cells of a sheet. Each part stands alone, remembers what was
 * there when it was written, and no longer fits once that has changed.
 */

export const SUGGESTED_TYPES = ["document", "presentation", "sheets", "flashcard_deck", "quiz"] as const;
export type SuggestedType = (typeof SUGGESTED_TYPES)[number];
export const canSuggestIn = (type: string): type is SuggestedType => (SUGGESTED_TYPES as readonly string[]).includes(type);

export type SuggestedKind = "change" | "add" | "remove" | "note";

export type SuggestedChange = {
  kind: SuggestedKind;
  /** The part: a block, slide, card, question or sheet. For an addition, the id it will have. */
  regionId: string;
  /** An addition goes after this part; `null` puts it first. */
  after?: string | null;
  /** What the part becomes, as JSON. */
  value?: string;
  /** The part as it was when this was written (`fingerprint`). */
  base?: string;
  /** Its words before and after, to show. */
  was?: string;
  now?: string;
  /** "Slide 3", for a list outside the artifact. */
  label?: string;
};

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);

const LISTS: Record<Exclude<SuggestedType, "document">, string> = { presentation: "slides", sheets: "sheets", flashcard_deck: "cards", quiz: "questions" };
const NOUNS: Record<SuggestedType, string> = { document: "Paragraph", presentation: "Slide", sheets: "Sheet", flashcard_deck: "Card", quiz: "Question" };

/** What a part says, in an order that doesn't depend on how it was stored. Looks, ids and dates are left out. */
const WORDS = /^(text|title|subtitle|front|back|prompt|question|answer|answers|options|notes|label|explanation|hint|value|formula|name|caption|latex|markdown|html|content|items|body)$/;
function words(value: unknown, key = ""): string[] {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return WORDS.test(key) ? [String(value)] : [];
  if (Array.isArray(value)) return value.flatMap((each) => words(each, key));
  if (!value || typeof value !== "object") return [];
  return Object.keys(value).sort().flatMap((each) => words((value as Json)[each], each));
}

export function fingerprint(value: unknown) {
  // Runs split by a mark say the same thing as one run.
  const said = words(value).join("\u0001").replace(/\u0001/g, "").replace(/\s+/g, " ").trim();
  let hash = 0x811c9dc5;
  for (let at = 0; at < said.length; at += 1) hash = Math.imul(hash ^ said.charCodeAt(at), 0x01000193);
  return `${said.length}:${(hash >>> 0).toString(36)}`;
}

export type SuggestedPart = { id: string; value: unknown; /** Its words, to show. */ text: string };

/** Two versions of an ordered list of parts, as changes to the first. `rest` is true when something else differs too: the order. */
export function changedParts(before: readonly SuggestedPart[], after: readonly SuggestedPart[], noun: string): { changes: SuggestedChange[]; rest: boolean } {
  const old = new Map(before.map((part, at) => [part.id, { part, at }]));
  const kept = new Set(after.map((part) => part.id));
  const changes: SuggestedChange[] = [];
  let last: string | null = null;
  let furthest = -1;
  let rest = false;
  after.forEach((part, index) => {
    const was = old.get(part.id);
    if (!was) changes.push({ kind: "add", regionId: part.id, after: last, value: JSON.stringify(part.value), now: part.text, label: `New ${noun.toLowerCase()}` });
    else {
      if (was.at < furthest) rest = true;
      furthest = Math.max(furthest, was.at);
      if (JSON.stringify(was.part.value) !== JSON.stringify(part.value) && (was.part.text !== part.text || fingerprint(was.part.value) !== fingerprint(part.value)))
        changes.push({ kind: "change", regionId: part.id, value: JSON.stringify(part.value), base: fingerprint(was.part.value), was: was.part.text, now: part.text, label: `${noun} ${index + 1}` });
    }
    last = part.id;
  });
  before.forEach((part, at) => {
    if (!kept.has(part.id)) changes.push({ kind: "remove", regionId: part.id, base: fingerprint(part.value), was: part.text, label: `${noun} ${at + 1}` });
  });
  return { changes, rest };
}

const cellText = (cell: unknown) => String(record(cell).formula ?? record(cell).value ?? "");
/** What a cell holds; how it looks doesn't count. */
const cellHolds = (cells: Json, addresses: readonly string[]) => addresses.map((address) => ({ text: `${address}=${cellText(cells[address])}` }));
const CELLS_SHOWN = 8;

/** A workbook's changes: one per sheet, holding only the cells that differ. */
export function changedSheets(before: unknown, after: unknown): { changes: SuggestedChange[]; rest: boolean } {
  const old = list(record(before).sheets);
  const now = list(record(after).sheets);
  const whole = changedParts(
    old.map((sheet) => ({ id: String(sheet.id), value: 0, text: String(sheet.name ?? "") })),
    now.map((sheet) => ({ id: String(sheet.id), value: old.some((each) => each.id === sheet.id) ? 0 : sheet, text: String(sheet.name ?? "") })),
    "Sheet",
  );
  let rest = whole.rest;
  const changes = whole.changes.filter((change) => change.kind === "add");
  if (whole.changes.length !== changes.length) rest = true;
  for (const sheet of now) {
    const was = old.find((each) => each.id === sheet.id);
    if (!was) continue;
    const from = record(was.cells);
    const to = record(sheet.cells);
    const touched = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((address) => JSON.stringify(from[address] ?? null) !== JSON.stringify(to[address] ?? null));
    const { cells: _from, ...oldRest } = was;
    const { cells: _to, ...newRest } = sheet;
    if (JSON.stringify(oldRest) !== JSON.stringify(newRest)) rest = true;
    if (!touched.length) continue;
    const said = (cells: Json) => touched.slice(0, CELLS_SHOWN).map((address) => `${address}: ${cellText(cells[address]) || "empty"}`).join("\n") + (touched.length > CELLS_SHOWN ? `\nand ${touched.length - CELLS_SHOWN} more` : "");
    changes.push({
      kind: "change",
      regionId: String(sheet.id),
      value: JSON.stringify(Object.fromEntries(touched.map((address) => [address, to[address] ?? null]))),
      base: fingerprint(cellHolds(from, touched)),
      was: said(from),
      now: said(to),
      label: `${String(sheet.name ?? "Sheet")}, ${touched.length} ${touched.length === 1 ? "cell" : "cells"}`,
    });
  }
  return { changes, rest };
}

/** The parts of anything but a document and a workbook, with the words the caller shows for each. */
export const listParts = (type: "presentation" | "flashcard_deck" | "quiz", content: unknown, text: (index: number) => string): SuggestedPart[] =>
  list(record(content)[LISTS[type]]).map((value, index) => ({ id: String(value.id), value, text: text(index) }));

export const partNoun = (type: SuggestedType) => NOUNS[type];

/** Whether a change still says something about the artifact as it is now. A document answers for its own blocks. */
export function stillFits(type: Exclude<SuggestedType, "document">, content: unknown, change: SuggestedChange) {
  const parts = list(record(content)[LISTS[type]]);
  const here = parts.find((part) => String(part.id) === change.regionId);
  if (change.kind === "add") return !here;
  if (!here) return false;
  if (change.kind === "note") return true;
  if (type === "sheets") return fingerprint(cellHolds(record(here.cells), Object.keys(record(JSON.parse(change.value ?? "{}"))))) === change.base;
  return fingerprint(here) === change.base;
}

/** The artifact with the change made; the same object when it no longer fits. */
export function withSuggestion(type: Exclude<SuggestedType, "document">, content: unknown, change: SuggestedChange): unknown {
  if (change.kind === "note" || !stillFits(type, content, change)) return content;
  const key = LISTS[type];
  const parts = list(record(content)[key]);
  const at = parts.findIndex((part) => String(part.id) === change.regionId);
  const value = change.value === undefined ? undefined : (JSON.parse(change.value) as Json);
  const next = [...parts];
  if (change.kind === "remove") next.splice(at, 1);
  else if (change.kind === "add") {
    // What it was to follow may have gone since: then it goes last.
    const after = change.after === null ? -1 : parts.findIndex((part) => String(part.id) === change.after);
    next.splice(change.after === null ? 0 : after < 0 ? parts.length : after + 1, 0, value!);
  } else if (type === "sheets") {
    const cells = { ...record(parts[at]!.cells) };
    for (const [address, cell] of Object.entries(value!)) {
      if (cell === null) delete cells[address];
      else cells[address] = cell;
    }
    next[at] = { ...parts[at]!, cells };
  } else next[at] = value!;
  return { ...record(content), [key]: next };
}
