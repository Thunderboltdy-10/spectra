import { MAKER_NAME, type KnownModel, type Maker } from "./models";

/*
 * What happens when a conversation goes on with another model, another
 * thinking level or another AI (docs/ai/HARNESS.md, "Changing who answers").
 * Decided here and nowhere else, for threads, works, helpers and code
 * projects. An AI says what it can do as values (`Able`); nothing here or
 * above asks which one it is.
 */

/** What an AI can take while its conversation is open. */
export type Able = {
  /** It keeps the conversation itself, reasoning included, and goes on with it later. */
  keeps: boolean;
  /** Another of its models, from the next message on, in the same conversation. */
  model: boolean;
  /** Another thinking level, the same way. */
  level: boolean;
  /** Tools for a project's files and commands. */
  projects: boolean;
};

/** One side of a change: who answers, and where its conversation is. */
export type Side = {
  maker: Maker;
  model?: string;
  level?: string;
  /** The computer its program runs on. */
  computer?: string;
  /** The project its tools work in, with the separate copy if it has one. */
  project?: string;
};

export type Change =
  /** Nothing changed. */
  | { do: "go-on" }
  /** The same conversation, from the next message on. An answer being written keeps the model it began with. */
  | { do: "same-session"; changed: Array<"model" | "level"> }
  /** The same conversation, but its program starts again first. */
  | { do: "restart"; because: "model" | "level" | "project" }
  /** A conversation of its own, told what it needs of this one. `missed`: it was here before and only lacks what came since. */
  | { do: "handover"; missed: boolean }
  | { do: "no"; say: string };

/**
 * @param last who answered last here; null when nobody has.
 * @param own  the conversation the one that answers now had here before, if it is still there.
 */
export function decideChange(input: { last: Side | null; own: Side | null; next: Side; able: Able; away?: string }): Change {
  const { last, own, next, able } = input;
  if (input.away) return { do: "no", say: input.away };
  if (next.project && !able.projects) return { do: "no", say: `${MAKER_NAME[next.maker]} has no tools for the files of a project.` };
  // A conversation is kept on one computer, by one program. Anywhere else it isn't there.
  const same = own && own.maker === next.maker && able.keeps && own.computer === next.computer ? own : null;
  if (!same) return last || own ? { do: "handover", missed: false } : { do: "go-on" };
  if (last && last.maker !== next.maker) return { do: "handover", missed: true };
  if (same.project !== next.project) return { do: "restart", because: "project" };
  const changed = [...(same.model !== next.model ? (["model"] as const) : []), ...(same.level !== next.level ? (["level"] as const) : [])];
  if (!changed.length) return { do: "go-on" };
  const cannot = changed.find((what) => !able[what]);
  return cannot ? { do: "restart", because: cannot } : { do: "same-session", changed };
}

/* ------------------------------------------- What the conversation shows */

/** Who wrote a reply, as it is kept with it. `name` stands as it was then. */
export type Answerer = { maker: Maker; model?: string; name: string; level?: string };
export const answererOf = (model: KnownModel, level?: string): Answerer => ({ maker: model.maker, ...(model.id ? { model: model.id } : {}), name: model.name, ...(level ? { level } : {}) });

/**
 * Where the one who answers changed.
 *   chosen: the person, or the AI because they asked, picked another.
 *   limit:  the one before is used up, until `until`.
 *   back:   its limit is over.
 *   away:   it can't be reached, or stopped answering. `reason` says it in words.
 */
export type Move = { from: Answerer; to: Answerer; why: "chosen" | "limit" | "back" | "away"; reason?: string; until?: number; /** How much of the reply was written by then. 0: before it began. */ at: number };

export const sameAnswerer = (a: Answerer, b: Answerer) => a.maker === b.maker && a.name === b.name && a.level === b.level;

const MAKERS = new Set<unknown>(["spectra", "claude", "codex"]);
export function readAnswerer(value: unknown): Answerer | null {
  const row = (value ?? {}) as Partial<Answerer>;
  if (!MAKERS.has(row.maker) || typeof row.name !== "string" || !row.name) return null;
  return { maker: row.maker!, name: row.name.slice(0, 80), ...(typeof row.model === "string" ? { model: row.model } : {}), ...(typeof row.level === "string" ? { level: row.level } : {}) };
}

/** Kept with a reply by one who only stood in: whose place it took, and why. So the way back can be told for what it is. */
export type InsteadOf = { who: Answerer; why: "limit" | "away" };
export function readInsteadOf(value: unknown): InsteadOf | null {
  const row = (value ?? {}) as Partial<InsteadOf>;
  const who = readAnswerer(row.who);
  return who && (row.why === "limit" || row.why === "away") ? { who, why: row.why } : null;
}

/** What is the matter with one that can't answer now. */
export type Trouble = Pick<Move, "reason" | "until"> & { is: "limit" | "away" };

const sameModelOf = (a: Answerer, b: Answerer) => a.maker === b.maker && a.name === b.name;

/**
 * The move a reply begins with, if it begins with one.
 *
 * @param before  who wrote the last reply; null in a new chat.
 * @param instead whose place that one took, when it only stood in.
 * @param chosen  whom the person has for this chat.
 * @param who     who answers now.
 * @param trouble what is the matter with one that would have answered before `who`.
 */
export function openingMove(input: { before: Answerer | null; instead?: InsteadOf | null; chosen: Answerer; who: Answerer; trouble?: (of: Answerer) => Trouble | undefined }): Move | null {
  const { before, instead, chosen, who, trouble } = input;
  const matter = sameModelOf(who, chosen) ? undefined : trouble?.(chosen);
  if (matter) {
    // It stood in already: the line is there, further up.
    if (before && sameModelOf(before, who)) return null;
    // Another stood in and is out of it now too: the line goes on from that one.
    const stoodIn = before && instead && sameModelOf(instead.who, chosen) ? trouble?.(before) : undefined;
    const { is, ...more } = stoodIn ?? matter;
    return { from: before && (stoodIn || sameModelOf(before, chosen)) ? before : chosen, to: who, why: is, ...more, at: 0 };
  }
  if (!before || sameAnswerer(before, who)) return null;
  if (instead && sameModelOf(instead.who, who)) return { from: before, to: who, why: "back", ...(instead.why === "away" ? { reason: "It answers again" } : {}), at: 0 };
  return { from: before, to: who, why: "chosen", at: 0 };
}

/** The move from who wrote the last reply to the one chosen now, for a switch that was pressed and not used yet. */
export function moveBetween(before: Answerer | null, now: Answerer, why: Move["why"] = "chosen", more: Pick<Move, "reason" | "until"> = {}): Move | null {
  return before && !sameAnswerer(before, now) ? { from: before, to: now, why, ...more, at: 0 } : null;
}

export function readMoves(value: unknown): Move[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).flatMap((each) => {
    const row = (each ?? {}) as Partial<Move>;
    const [from, to] = [readAnswerer(row.from), readAnswerer(row.to)];
    if (!from || !to || !(row.why === "chosen" || row.why === "limit" || row.why === "back" || row.why === "away")) return [];
    return [{ from, to, why: row.why, ...(typeof row.reason === "string" ? { reason: row.reason.slice(0, 300) } : {}), ...(typeof row.until === "number" ? { until: row.until } : {}), at: typeof row.at === "number" ? Math.max(0, row.at) : 0 }];
  });
}

/** Everyone who had a part in a reply, from what is kept with it, also from the time before `answeredBy`. */
export function heardBy(metadata: unknown): Set<Maker> {
  const row = (metadata ?? {}) as { answeredBy?: unknown; answeredWith?: unknown; moves?: unknown };
  const by = [readAnswerer(row.answeredBy)?.maker, row.answeredWith, ...readMoves(row.moves).flatMap(({ from, to, at }) => (at > 0 ? [from.maker, to.maker] : [to.maker]))];
  return new Set(by.filter((maker): maker is Maker => MAKERS.has(maker)));
}

/** When somebody answers again, for people: "14:30", "tomorrow at 09:00", "Monday 4 January at 09:00". */
export function whenAgain(until: number, now: number, timeZone?: string): string {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, ...(timeZone ? { timeZone } : {}) });
  const day = (at: number) => part({ year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const time = part({ hour: "2-digit", minute: "2-digit" }).format(until);
  if (day(until) === day(now)) return time;
  if (day(until) === day(now + 24 * 60 * 60_000)) return `tomorrow at ${time}`;
  return `${part({ weekday: "long", day: "numeric", month: "long" }).format(until).replace(",", "")} at ${time}`;
}

const capital = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
/** "Opus 5.6 to GPT-6.2 Sol"; for a level alone "Opus 5.6, High to Low". */
export function moveTitle({ from, to }: Pick<Move, "from" | "to">, level: (name: string) => string = capital) {
  if (from.maker === to.maker && from.name === to.name) return `${to.name}${from.level && to.level ? `, ${level(from.level)} to ${level(to.level)}` : ""}`;
  return `${from.name} to ${to.name}`;
}
/** Why, in one plain line. Null when the person chose it: the title says it all. */
export function moveReason({ from, why, reason, until }: Move, when: (at: number) => string): string | null {
  if (why === "limit") return `${from.name} is used up${until ? ` until ${when(until)}` : " for now"}.`;
  if (why === "back") return `${reason ?? "Its limit is over"}.`;
  if (why === "away") return `${reason ?? `${from.name} can't be reached`}.`;
  return null;
}
