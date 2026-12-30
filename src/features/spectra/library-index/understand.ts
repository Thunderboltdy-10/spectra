import { AGO, DATE_LANGUAGES, DAY_SPANS, JOINING, LAST_WORDS, LATEST, SHORT_MONTHS, TYPE_WORDS, UNITS, type DaySpan } from "./search-words";

/*
 * What a search says (docs/design/LIBRARY.md, "Search"): kinds of things
 * ("slides", "pdf"), days ("last week", "May"), spaces and works by name, all
 * together ("physics slides last week"). The Library's search box and Ctrl+K
 * both read it here, on the device, in any of Spectra's languages at once.
 * Whatever isn't understood is searched as words.
 */

/** What can be named in a search: a space by its place in the Library, a work by its id. */
export type SearchNames = {
  spaces: ReadonlyArray<{ nodeId: string; workspaceId?: string; name: string }>;
  works: ReadonlyArray<{ id: string; name: string; artifactIds: readonly string[] }>;
};
export const NO_NAMES: SearchNames = { spaces: [], works: [] };

type Meaning =
  | { kind: "type"; type: string }
  | { kind: "when"; from: number; to: number }
  | { kind: "space"; nodeIds: readonly string[]; workspaceIds: readonly string[] }
  | { kind: "work"; workIds: readonly string[]; artifactIds: readonly string[] };

/** One thing that was understood: the words it stood in, and what its label says. */
export type SearchPart = Meaning & { label: string; phrase: string; start: number; end: number };

/** What is asked of the Library index, small enough to send to its worker. */
export type Narrow = {
  types?: string[];
  /** Any of these stretches of time, the end left out. */
  spans?: Array<{ from: number; to: number }>;
  /** Spaces, by their place in the tree and by their own id: a row read without the folders above it knows only the second. */
  spaceIds?: string[];
  workspaceIds?: string[];
  artifactIds?: string[];
  /** Everything typed: what is called exactly that is found too, whatever it was taken to mean. */
  literal: string;
};

export type Understood = {
  parts: SearchPart[];
  /** What is left to look for by name. */
  words: string;
  narrow: Narrow | null;
};

/** How words are compared: small letters, no accents, one kind of apostrophe. */
export function foldWords(text: string) {
  const lower = text.toLowerCase().trim();
  // Most names have nothing to fold, and this runs over a whole Library as someone types.
  if (/^[\x20-\x5f\x61-\x7e]*$/.test(lower)) return lower;
  return lower
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019`\u00b4]/g, "'");
}

/** The words of a search, each without the punctuation around it. */
export const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);
const bare = (word: string) => foldWords(word).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** A small word that only joins others: "of", "from", "de". */
export const saysNothing = (word: string) => JOINING.has(bare(word));

const LONGEST = 8;

/* ---------- Days ---------- */

type DateNames = { months: Map<string, number>; weekdays: Map<string, number> };
let dateNames: DateNames | undefined;

/** Month and weekday names in every language Spectra has, and the device's own. Read once. */
function namesOfDates(): DateNames {
  if (dateNames) return dateNames;
  const months = new Map<string, number>(Object.entries(SHORT_MONTHS));
  const weekdays = new Map<string, number>();
  const own = typeof navigator === "undefined" ? [] : [navigator.language].filter(Boolean);
  for (const language of [...own, ...DATE_LANGUAGES].reverse()) {
    try {
      const month = new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" });
      const weekday = new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" });
      for (let at = 0; at < 12; at++) months.set(foldWords(month.format(Date.UTC(2024, at, 15))), at);
      // 7 January 2024 was a Sunday.
      for (let at = 0; at < 7; at++) weekdays.set(foldWords(weekday.format(Date.UTC(2024, 0, 7 + at))), at);
    } catch {
      // A language the browser has no names for is left out.
    }
  }
  return (dateNames = { months, weekdays });
}

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const dayAfter = (at: number, days: number) => {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
};

/** The day, week (from Monday), month or year that lies `back` before now. */
function spanOf({ unit, back }: Pick<DaySpan, "unit" | "back">, now: number) {
  const today = new Date(startOfDay(now));
  if (unit === "day") return { from: dayAfter(now, -back), to: dayAfter(now, 1 - back) };
  if (unit === "week") {
    const monday = dayAfter(now, -((today.getDay() + 6) % 7) - back * 7);
    return { from: monday, to: dayAfter(monday, 7) };
  }
  const year = today.getFullYear();
  if (unit === "month") return { from: new Date(year, today.getMonth() - back, 1).getTime(), to: new Date(year, today.getMonth() - back + 1, 1).getTime() };
  return { from: new Date(year - back, 0, 1).getTime(), to: new Date(year - back + 1, 0, 1).getTime() };
}

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;
const labelOfDay = (at: number, withYear: boolean) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}) }).format(at);
const labelOfMonth = (at: number, withYear: boolean) => new Intl.DateTimeFormat("en-GB", { month: "long", ...(withYear ? { year: "numeric" } : {}) }).format(at);

/** "3 days ago" and "last 7 days", in whichever order the language puts them. */
function counted(words: readonly string[], now: number) {
  const at = words.findIndex((word) => /^\d{1,3}$/.test(word));
  if (at < 0) return null;
  const count = Number(words[at]);
  const says = (patterns: typeof AGO, unitAt: number) => {
    const before = words.slice(0, at).join(" ");
    const between = words.slice(at + 1, unitAt).join(" ");
    const after = words.slice(unitAt + 1).join(" ");
    return patterns.some(([first, last]) => first === before && (last === after ? !between : last === between && !after) && (first || last));
  };
  for (let unitAt = at + 1; unitAt < words.length; unitAt++) {
    const unit = UNITS.get(words[unitAt]!);
    if (!unit || count < 1) continue;
    if (says(AGO, unitAt)) return { ...spanOf({ unit, back: count }, now), label: `${plural(count, unit)} ago` };
    if (says(LATEST, unitAt)) {
      const today = new Date(startOfDay(now));
      const from =
        unit === "day"
          ? dayAfter(now, 1 - count)
          : unit === "week"
            ? dayAfter(now, 1 - count * 7)
            : unit === "month"
              ? new Date(today.getFullYear(), today.getMonth() - count, today.getDate()).getTime()
              : new Date(today.getFullYear() - count, today.getMonth(), today.getDate()).getTime();
      return { from, to: dayAfter(now, 1), label: `Last ${plural(count, unit)}` };
    }
  }
  return null;
}

/** The days a whole phrase names, or null when it names none. Always the latest that has begun. */
export function daysOf(words: readonly string[], now: number): { from: number; to: number; label: string } | null {
  const phrase = words.join(" ");
  const span = DAY_SPANS.get(phrase);
  if (span) return { ...spanOf(span, now), label: span.label };

  const { months, weekdays } = namesOfDates();
  // "last" says which one is meant, and only the last May or Monday can be: it is the one before today's.
  const last = words.length > 1 && (LAST_WORDS.has(words[0]!) || LAST_WORDS.has(words.at(-1)!));
  const named = last ? (LAST_WORDS.has(words[0]!) ? words.slice(1) : words.slice(0, -1)) : words;

  const weekday = named.length === 1 ? weekdays.get(named[0]!) : undefined;
  if (weekday !== undefined) {
    const ago = (new Date(now).getDay() - weekday + 7) % 7;
    const back = last && ago === 0 ? 7 : ago;
    const { from, to } = spanOf({ unit: "day", back }, now);
    return { from, to, label: back === 0 ? "Today" : back === 1 ? "Yesterday" : new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(from).replace(",", "") };
  }

  // A month, with its year or its day: "May", "May 2025", "12 de mayo", "May 12th 2025", "1er mai".
  const parts = named.filter((word) => word !== "de" && word !== "of" && word !== "del");
  const monthAt = parts.findIndex((word) => months.has(word));
  if (monthAt >= 0 && parts.length <= 3) {
    const month = months.get(parts[monthAt]!)!;
    const rest = parts.filter((_, at) => at !== monthAt);
    const yearWord = rest.find((word) => /^(19|20)\d\d$/.test(word));
    const dayWord = rest.find((word) => word !== yearWord && /^\d{1,2}(st|nd|rd|th|er|o|a)?$/.test(word));
    if (rest.length === Number(Boolean(yearWord)) + Number(Boolean(dayWord))) {
      const today = new Date(now);
      const day = dayWord ? parseInt(dayWord, 10) : 1;
      const begins = new Date(today.getFullYear(), month, day).getTime();
      const thisYear = today.getFullYear() - (begins > now || (last && month === today.getMonth()) ? 1 : 0);
      const year = yearWord ? Number(yearWord) : thisYear;
      const from = new Date(year, month, day);
      if (from.getMonth() === month && from.getDate() === day) {
        const withYear = year !== today.getFullYear();
        return dayWord
          ? { from: from.getTime(), to: dayAfter(from.getTime(), 1), label: labelOfDay(from.getTime(), withYear) }
          : { from: from.getTime(), to: new Date(year, month + 1, 1).getTime(), label: labelOfMonth(from.getTime(), withYear) };
      }
    }
  }
  return counted(words, now);
}

/* ---------- Names ---------- */

type Named = { whole: string; words: string[] };
const foldedNames = new Map<string, Named>();
function named(name: string): Named {
  let known = foldedNames.get(name);
  if (!known) {
    const words = wordsOf(name).map(bare).filter(Boolean);
    known = { whole: words.join(" "), words };
    if (foldedNames.size > 2_000) foldedNames.clear();
    foldedNames.set(name, known);
  }
  return known;
}

const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** Spaces and works called this: by the whole name, or by words of it people would say ("physics" for "Physics HL"). */
function calledThis(phrase: string, typed: string, names: SearchNames): { exact: boolean; meaning: Meaning; label: string } | null {
  const spaces = names.spaces.map((space) => ({ space, name: named(space.name) }));
  const works = names.works.map((work) => ({ work, name: named(work.name) }));
  const label = (found: ReadonlyArray<{ name: string }>) => (found.length === 1 ? found[0]!.name : capital(typed));
  const asSpaces = (found: typeof spaces, exact: boolean) => ({
    exact,
    meaning: { kind: "space" as const, nodeIds: found.map(({ space }) => space.nodeId), workspaceIds: found.flatMap(({ space }) => space.workspaceId ?? []) },
    label: label(found.map(({ space }) => space)),
  });
  const asWorks = (found: typeof works, exact: boolean) => ({
    exact,
    meaning: { kind: "work" as const, workIds: found.map(({ work }) => work.id), artifactIds: [...new Set(found.flatMap(({ work }) => work.artifactIds))] },
    label: label(found.map(({ work }) => work)),
  });
  const wholeSpaces = spaces.filter(({ name }) => name.whole === phrase);
  if (wholeSpaces.length) return asSpaces(wholeSpaces, true);
  const wholeWorks = works.filter(({ name }) => name.whole === phrase);
  if (wholeWorks.length) return asWorks(wholeWorks, true);
  // Too short, or too ordinary a word, to stand for a name it is only part of.
  if (phrase.length < 4 || JOINING.has(phrase)) return null;
  const partSpaces = spaces.filter(({ name }) => ` ${name.whole} `.includes(` ${phrase} `));
  if (partSpaces.length) return asSpaces(partSpaces, false);
  const partWorks = works.filter(({ name }) => name.whole.startsWith(`${phrase} `));
  return partWorks.length ? asWorks(partWorks, false) : null;
}

/* ---------- All of it ---------- */

function meaningOf(words: readonly string[], typed: string, now: number, names: SearchNames): { meaning: Meaning; label: string } | null {
  const phrase = words.join(" ");
  const name = calledThis(phrase, typed, names);
  if (name?.exact) return name;
  const days = daysOf(words, now);
  if (days) return { meaning: { kind: "when", from: days.from, to: days.to }, label: days.label };
  const type = TYPE_WORDS.get(phrase);
  if (type) return { meaning: { kind: "type", type: type.id }, label: type.label };
  return name;
}

/**
 * Reads a search. `asWords` are phrases (folded) the person took back out of a
 * label: those are searched as they stand.
 */
export function understand(text: string, { now, names = NO_NAMES, asWords = [] }: { now: number; names?: SearchNames; asWords?: readonly string[] }): Understood {
  const typed = wordsOf(text);
  const folded = typed.map(bare);
  const parts: SearchPart[] = [];
  const used = new Set<number>();
  for (let start = 0; start < typed.length; ) {
    let found: SearchPart | null = null;
    for (let end = Math.min(typed.length, start + LONGEST); end > start && !found; end--) {
      const words = folded.slice(start, end).filter(Boolean);
      // A phrase never begins or ends with a word that says nothing.
      if (!words.length || !folded[start] || !folded[end - 1]) continue;
      if (asWords.includes(words.join(" "))) break;
      const phrase = typed.slice(start, end).join(" ");
      const read = meaningOf(words, phrase, now, names);
      if (read) found = { ...read.meaning, label: read.label, phrase, start, end };
    }
    if (!found) {
      start += 1;
      continue;
    }
    parts.push(found);
    for (let at = found.start; at < found.end; at++) used.add(at);
    // The small words that led up to it go with it.
    for (let at = found.start - 1; at >= 0 && !used.has(at) && JOINING.has(folded[at]!); at--) used.add(at);
    start = found.end;
  }
  const left = typed.filter((_, at) => !used.has(at));
  // Only small words left between what was understood say nothing by themselves.
  const words = parts.length && left.every((word) => JOINING.has(bare(word))) ? "" : left.join(" ");
  return { parts, words, narrow: parts.length ? narrowOf(parts, text) : null };
}

function narrowOf(parts: readonly SearchPart[], text: string): Narrow {
  const narrow: Narrow = { literal: text.trim() };
  for (const part of parts) {
    if (part.kind === "type") narrow.types = [...new Set([...(narrow.types ?? []), part.type])];
    else if (part.kind === "when") narrow.spans = [...(narrow.spans ?? []), { from: part.from, to: part.to }];
    else if (part.kind === "space") {
      narrow.spaceIds = [...new Set([...(narrow.spaceIds ?? []), ...part.nodeIds])];
      narrow.workspaceIds = [...new Set([...(narrow.workspaceIds ?? []), ...part.workspaceIds])];
    }
    else narrow.artifactIds = [...new Set([...(narrow.artifactIds ?? []), ...part.artifactIds])];
  }
  return narrow;
}

/** What was understood, in a line: "Slides, Physics HL, Last week". */
export const saysWhat = (parts: readonly SearchPart[]) => [...new Set(parts.map((part) => part.label))].join(", ");
