/** What a ManageBac update changed in one task, kept until the student has seen it. */

export type SchoolChangeField =
  | { field: "due"; before?: number; after?: number }
  | { field: "title"; before: string; after: string }
  | { field: "description"; before?: string; after?: string };

export type SchoolChange = { at: number; kind: "changed"; fields: SchoolChangeField[] } | { at: number; kind: "removed" };

/** A change nobody closed stops showing after this long. */
export const SCHOOL_CHANGE_SHOWN_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Two updates before the student looked are one change: from what they last
 * knew to what it is now. One that ends where it started is no change.
 */
export function mergeSchoolChange(known: SchoolChange | undefined, fields: SchoolChangeField[], at: number): SchoolChange | undefined {
  // A task that came back is no longer removed.
  if (!fields.length) return known?.kind === "removed" ? undefined : known;
  const earlier = known?.kind === "changed" ? known.fields : [];
  const merged = new Map<string, SchoolChangeField>(earlier.map((field) => [field.field, field]));
  for (const field of fields) {
    const first = merged.get(field.field);
    merged.set(field.field, first ? ({ ...field, before: first.before } as SchoolChangeField) : field);
  }
  const left = [...merged.values()].filter((field) => field.before !== field.after);
  return left.length ? { at, kind: "changed", fields: left } : undefined;
}

export type DiffPart = { kind: "same" | "added" | "removed"; text: string };

const WORDS_COMPARED = 900;

const pieces = (value: string) => value.match(/\s+|[^\s]+/g) ?? [];
const countWords = (value: string) => (value.match(/[^\s]+/g) ?? []).length;

/** A word-by-word comparison of two short texts, in reading order. */
export function diffWords(before: string, after: string): DiffPart[] {
  const a = pieces(before).slice(0, WORDS_COMPARED);
  const b = pieces(after).slice(0, WORDS_COMPARED);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  const lengths = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i -= 1)
    for (let j = right.length - 1; j >= 0; j -= 1)
      lengths[i]![j] = left[i] === right[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], text: string) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };
  push("same", a.slice(0, start).join(""));
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      push("same", left[i]!);
      i += 1;
      j += 1;
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) push("removed", left[i++]!);
    else push("added", right[j++]!);
  }
  push("removed", left.slice(i).join(""));
  push("added", right.slice(j).join(""));
  push("same", end ? a.slice(a.length - end).join("") : "");
  return parts;
}

/** How many words came and went, for where only the size of a change fits. */
export function diffSize(parts: DiffPart[]) {
  const words = (kind: DiffPart["kind"]) => parts.reduce((count, part) => count + (part.kind === kind ? countWords(part.text) : 0), 0);
  return { added: words("added"), removed: words("removed") };
}

/** Long unchanged stretches fold away, so the change is what is read. */
export function condenseDiff(parts: DiffPart[], around = 6): DiffPart[] {
  const keep = around * 2;
  return parts.map((part, index) => {
    if (part.kind !== "same") return part;
    const words = pieces(part.text);
    const head = index > 0 ? words.slice(0, keep).join("") : "";
    const tail = index < parts.length - 1 ? words.slice(-keep).join("") : "";
    if (words.length <= (head ? keep : 0) + (tail ? keep : 0) + keep) return part;
    return { kind: "same" as const, text: `${head.trimEnd()}${head ? " " : ""}…${tail ? " " : ""}${tail.trimStart()}` };
  });
}
