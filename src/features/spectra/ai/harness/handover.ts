import type { HarnessMessage } from "./types";

/*
 * What an AI is told of a chat it wasn't in, or missed a part of (docs/ai/
 * HARNESS.md, "The handover"). As much as fits its budget: the first request,
 * and the newest turns whole. What is left out is named by its id, and
 * read_thread reads any of it. The person's new message is never part of this,
 * so nothing here can shorten it.
 */

export type Said = { role: HarnessMessage["role"]; content: HarnessMessage["content"]; /** The saved message it comes from. */ id?: string; runId?: string; by?: string };

const MOST_TOKENS = 60_000;
/** The same measure as compaction's. */
const CHARS_PER_TOKEN = 3.5;
/** A third of what it can take in at once: the work itself needs the rest. */
export const handoverTokens = (room: number) => Math.min(MOST_TOKENS, Math.floor(room / 3));

const FIRST_CHARS = 6_000;
const NAMED = 20;
const OPENING_CHARS = 120;
/** Under this, a piece of a message says nothing. */
const PIECE_CHARS = 1_000;

const words = ({ content }: Said) => (typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("\n"));
const who = ({ role }: Said) => (role === "assistant" ? "Reply" : "User");
const whole = (id: string | undefined) => (id ? `; all of it: read_thread {messageId: "${id}"}` : "");

/** Its beginning and its end, which holds how it came out. */
function shortened<T extends Said>(said: T, chars: number): T {
  const text = words(said);
  if (text.length <= chars) return said;
  const end = Math.floor(chars / 3);
  return { ...said, content: `${text.slice(0, chars - end)}\n… (${text.length - chars} characters left out here${whole(said.id)}) …\n${text.slice(-end)}` };
}

/** What stands at the head of the rest, for what isn't in it. */
function leftOutNote(left: readonly Said[], first: Said | undefined) {
  const named = [...new Map(left.flatMap((said) => (said.id ? [[said.id, said] as const] : []))).values()];
  const shown = named.slice(-NAMED);
  return [
    `[Spectra] ${left.length === 1 ? "One earlier message" : `${left.length} earlier messages`} of this conversation ${left.length === 1 ? "is" : "are"} left out here. Read one with read_thread {messageId}${named.length > shown.length ? `, and those before these with read_thread {before: "${shown[0]!.id}"}` : ""}, before you say you don't know something or ask for it again.`,
    first ? `It began with this request:\n${words(shortened(first, FIRST_CHARS))}` : "",
    shown.length ? `Left out, the newest last:\n${shown.map((said) => `[${said.id}] ${who(said)}: ${words(said).replace(/\s+/g, " ").trim().slice(0, OPENING_CHARS)}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * The newest of it that fits, whole and beginning with a request, and before
 * it one message that says what is left out. All of it when it fits.
 */
export function withinHandover<T extends Said>(said: readonly T[], tokens: number): Array<T | Said> {
  let left = Math.floor(tokens * CHARS_PER_TOKEN);
  if (said.reduce((sum, each) => sum + words(each).length, 0) <= left) return [...said];
  const first = said.find((each) => each.role === "user");
  left -= FIRST_CHARS + NAMED * (OPENING_CHARS + 60);
  let from = said.length;
  while (from > 0 && words(said[from - 1]!).length <= left) {
    from -= 1;
    left -= words(said[from]!).length;
  }
  const kept: T[] = said.slice(from);
  const next = said[from - 1];
  if (next && (left >= PIECE_CHARS || !kept.length)) {
    kept.unshift(shortened(next, Math.max(PIECE_CHARS, left)));
    from -= 1;
  }
  // A reply without its request says little, unless it is all there is.
  const begins = kept.findIndex((each) => each.role === "user");
  if (begins > 0) {
    kept.splice(0, begins);
    from += begins;
  }
  const out = said.slice(0, from);
  return out.length ? [{ role: "user", content: leftOutNote(out, first && !kept.some((each) => each.id && each.id === first.id) ? first : undefined) }, ...kept] : kept;
}

const THOUGHT_CHARS = 4_000;
/** Of this many of the newest replies by others, what was thought on the way goes along. */
export const THOUGHT_REPLIES = 3;

/** Another AI's thinking can't be handed on as such; what of it was shown to the person can, as a note. */
export const thoughtNote = (thought: string) => `(Thought on the way, in short; the person wasn't told this:)\n${thought.length > THOUGHT_CHARS ? `… ${thought.slice(-THOUGHT_CHARS)}` : thought}`;

/** The runs whose thinking is worth asking for: the newest replies by another than who answers now. */
export function runsByOthers(said: readonly Said[], maker: string): string[] {
  const runs = [...new Set(said.flatMap((each) => (each.role === "assistant" && each.runId ? [each.runId] : [])))].slice(-THOUGHT_REPLIES);
  return runs.filter((runId) => said.some((each) => each.runId === runId && each.role === "assistant" && each.by !== undefined && each.by !== maker));
}

/** Each reply with what was thought for it, before its last words. */
export function withThoughts<T extends Said>(said: readonly T[], thoughts: ReadonlyMap<string, string>): T[] {
  const last = new Map(said.flatMap((each, index) => (each.role === "assistant" && each.runId ? [[each.runId, index] as const] : [])));
  return said.map((each, index) => {
    const thought = each.runId && last.get(each.runId) === index ? thoughts.get(each.runId)?.trim() : undefined;
    return thought ? { ...each, content: `${thoughtNote(thought)}\n\n${words(each)}` } : each;
  });
}

