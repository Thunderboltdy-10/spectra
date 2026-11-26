/**
 * Whether two edits made from the same version can simply be put together.
 *
 * Words are compared word by word: changes to different words of one paragraph
 * both stay, and so do two additions in the same spot. Only the same words
 * changed two ways, or something one side changed and the other removed, needs
 * a person to choose. Placement and styling never do: the newer one stands.
 */
import { sheetCellRegionId } from "./sheet-regions.mjs";

/** A choice about the whole work, when its parts cannot be told apart. */
export const WHOLE_WORK_REGION = "artifact:structure";
const WHOLE = WHOLE_WORK_REGION;
/** Derived from the content, or a native app's own bookkeeping; not an edit. */
const IGNORED = new Set(["nativeBinding", "nativeProjectionComplete", "nativeIntent", "provenance", "outline", "textIndex"]);
/** What a person reads or wrote. Everything else is placement or styling. */
const WORDS = new Set(["text", "title", "subtitle", "heading", "value", "formula", "label", "name", "question", "answer", "prompt",
  "front", "back", "caption", "notes", "body", "content", "description", "summary", "explanation", "hint", "alt", "items",
  "options", "choices", "source", "src", "tags", "latex", "rows", "cells", "data", "html", "markdown", "url", "href"]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function same(left, right) {
  if (left === right) return true;
  if (Array.isArray(left))
    return Array.isArray(right) && left.length === right.length && left.every((entry, index) => same(entry, right[index]));
  if (!isRecord(left) || !isRecord(right)) return false;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (IGNORED.has(key)) continue;
    // A stroke's native name is not part of the stroke.
    if (key === "n" && ("tool" in left || "tool" in right)) continue;
    if (!same(left[key], right[key])) return false;
  }
  return true;
}

function entityId(value) {
  if (typeof value.id === "string" && value.id.trim()) return value.id;
  const blockId = isRecord(value.attrs) ? value.attrs.blockId : undefined;
  return typeof blockId === "string" && blockId.trim() ? blockId : null;
}

/** Every part with a name of its own, holding only what is not inside another part. */
function parts(content) {
  const found = new Map();
  // A document's blocks are read off its text; the text itself is compared.
  const derived = isRecord(content) && isRecord(content.tiptap) ? "blocks" : null;
  const strip = (entry, owner, root = false) => {
    if (Array.isArray(entry)) return entry.flatMap((item) => {
      if (isRecord(item) && entityId(item)) { collect(item, owner); return []; }
      return [strip(item, owner)];
    });
    if (!isRecord(entry)) return entry;
    const own = {};
    for (const [key, item] of Object.entries(entry)) {
      if (IGNORED.has(key) || (root && key === derived)) continue;
      if (isRecord(item) && entityId(item)) { collect(item, owner); continue; }
      own[key] = strip(item, owner);
    }
    return own;
  };
  const collect = (entry, owner) => {
    const id = entityId(entry);
    // A repeated name cannot tell two parts apart; it stays with the first.
    const key = found.has(id) ? `${id}#${found.size}` : id;
    const part = { id, owner, own: null };
    found.set(key, part);
    const { cells, ...rest } = entry;
    part.own = isRecord(cells) ? strip(rest, key) : strip(entry, key);
    if (isRecord(cells)) for (const [address, cell] of Object.entries(cells)) {
      const cellKey = sheetCellRegionId(entry, address);
      found.set(cellKey, { id: cellKey, owner: key, own: cell });
    }
  };
  const whole = { id: WHOLE, owner: null, own: null };
  found.set(WHOLE, whole);
  whole.own = strip(content ?? {}, WHOLE, true);
  return found;
}

const tokens = (text) => text.match(/\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/** Spans of words in `before` that became something else, in order. */
export function wordHunks(before, after) {
  const a = tokens(before), b = tokens(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const left = a.slice(head, a.length - tail), right = b.slice(head, b.length - tail);
  if (!left.length && !right.length) return [];
  if (left.length * right.length > 1_000_000) return [{ from: head, to: head + left.length, text: right.join("") }];
  const cols = right.length + 1;
  const table = new Uint16Array((left.length + 1) * cols);
  for (let i = left.length - 1; i >= 0; i -= 1)
    for (let j = right.length - 1; j >= 0; j -= 1)
      table[i * cols + j] = left[i] === right[j] ? table[(i + 1) * cols + j + 1] + 1 : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
  const hunks = [];
  let i = 0, j = 0, open = null;
  const close = () => {
    if (open) hunks.push({ from: head + open.i, to: head + i, text: right.slice(open.j, j).join("") });
    open = null;
  };
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) { close(); i += 1; j += 1; continue; }
    open ??= { i, j };
    if (j < right.length && (i >= left.length || table[i * cols + j + 1] >= table[(i + 1) * cols + j])) j += 1;
    else i += 1;
  }
  close();
  return hunks;
}

function wordsClash(base, ours, theirs) {
  if (ours === theirs || ours === base || theirs === base) return false;
  const mine = wordHunks(base, ours), other = wordHunks(base, theirs);
  return mine.some((left) => other.some((right) => {
    if (left.from === right.from && left.to === right.to && left.text === right.text) return false;
    // Two additions in one spot both stay.
    if (left.from === left.to && right.from === right.to) return false;
    if (left.from === left.to) return left.from > right.from && left.from < right.to;
    if (right.from === right.to) return right.from > left.from && right.from < left.to;
    return left.from < right.to && right.from < left.to;
  }));
}

/** A paragraph's runs read as one line of words; marks are styling. */
function inlineText(value) {
  if (!Array.isArray(value) || !value.length ||
      !value.every((entry) => isRecord(entry) && typeof entry.type === "string" && !Array.isArray(entry.content)) ||
      !value.some((entry) => typeof entry.text === "string")) return null;
  return value.map((entry) => typeof entry.text === "string" ? entry.text : ` ￼${JSON.stringify(entry)} `).join("");
}

function valuesClash(base, ours, theirs, words) {
  if (same(ours, theirs) || same(ours, base) || same(theirs, base)) return false;
  const lines = [base, ours, theirs].map((value) =>
    value === undefined || (Array.isArray(value) && !value.length) ? "" : inlineText(value));
  if (lines.every((line) => line !== null) && lines.some(Boolean)) return wordsClash(...lines);
  if (typeof base === "string" && typeof ours === "string" && typeof theirs === "string")
    return words && wordsClash(base, ours, theirs);
  if (isRecord(ours) && isRecord(theirs)) {
    const before = isRecord(base) ? base : {};
    // What a formula comes to is worked out again from the cells.
    const computed = typeof ours.formula === "string" && ours.formula === theirs.formula;
    return [...new Set([...Object.keys(before), ...Object.keys(ours), ...Object.keys(theirs)])].some((key) =>
      !IGNORED.has(key) && !(computed && key === "value") && valuesClash(before[key], ours[key], theirs[key], WORDS.has(key)));
  }
  if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs)) {
    if (base.length === ours.length && base.length === theirs.length)
      return base.some((entry, index) => valuesClash(entry, ours[index], theirs[index], words));
    // Numbers only: a drawing's points or a size, stored whole.
    return words && [base, ours, theirs].some((list) => list.some((entry) => typeof entry !== "number"));
  }
  return words;
}

/** The words of a part, to check nothing written goes missing when put together. */
function spoken(value, words = false, out = []) {
  if (typeof value === "string" || typeof value === "number") {
    if (words) out.push(String(value));
  } else if (Array.isArray(value)) {
    const line = inlineText(value);
    if (line !== null) out.push(line);
    else for (const entry of value) spoken(entry, words, out);
  } else if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value))
      if (!IGNORED.has(key) && key !== "attrs") spoken(entry, WORDS.has(key), out);
  }
  return out;
}

const said = (part) => spoken(part?.own, part ? !isRecord(part.own) : false).join("\n");

function additions(before, after) {
  return before === after ? [] : wordHunks(before, after).flatMap((hunk) => hunk.text.split("\n")).map((text) => text.trim()).filter(Boolean);
}

/**
 * The parts a person must choose between; empty when the two edits belong
 * together. Without the version both started from, only parts that read
 * differently on the two sides must be chosen. `merged`, when given, is what
 * putting them together would save: words that go missing there count too.
 */
export function editClashes({ base, ours, theirs, merged }) {
  if (!ours || !theirs) return [WHOLE];
  if (same(ours.content, theirs.content) && ours.title === theirs.title && (ours.summary ?? "") === (theirs.summary ?? "")) return [];
  const clashes = new Set();
  for (const key of ["title", "summary"]) {
    const [b, o, t] = [base, ours, theirs].map((side) => side?.[key] ?? "");
    if (o !== t && (!base || (o !== b && t !== b))) clashes.add(`metadata:${key}`);
  }
  const b = base ? parts(base.content) : null;
  const o = parts(ours.content), t = parts(theirs.content);
  const m = merged ? parts(merged.content) : null;
  for (const key of new Set([...o.keys(), ...t.keys(), ...(b?.keys() ?? [])])) {
    const before = b?.get(key), mine = o.get(key), other = t.get(key);
    if (!b) {
      if (mine && other && said(mine) !== said(other)) clashes.add(mine.id);
      continue;
    }
    const changedHere = !same(mine?.own, before?.own), changedThere = !same(other?.own, before?.own);
    if (!changedHere && !changedThere) continue;
    if (changedHere && changedThere) {
      if (!mine && !other) continue;
      if (!mine || !other) {
        // Removed on one side, rewritten on the other: only lost words ask for a choice.
        const kept = mine ?? other;
        if (before && additions(said(before), said(kept)).length) clashes.add(kept.id);
        continue;
      }
      if (valuesClash(before?.own, mine.own, other.own, !isRecord(mine.own))) { clashes.add(mine.id); continue; }
    } else {
      const added = changedHere ? mine : other, missing = changedHere ? t : o;
      // Something new inside a part the other side removed.
      if (!before && added?.owner && b.has(added.owner) && !missing.has(added.owner)) {
        clashes.add(b.get(added.owner).id);
        continue;
      }
    }
    if (!m) continue;
    const result = said(m.get(key));
    for (const side of [changedHere ? mine : null, changedThere ? other : null])
      if (side && !additions(said(before), said(side)).every((addition) => result.includes(addition))) clashes.add(side.id);
  }
  return [...clashes].sort();
}
