/*
 * Spectra's memory of a user is a few short files, not a pile of facts.
 *
 * - about: who they are and what they are working on. Always loaded.
 * - preferences: how they like Spectra to work, each line in the context it
 *   applies to. Always loaded, so changing model never changes the behaviour.
 * - topics: notes on one matter (a project, an exam, a goal). Each says when it
 *   is read (`load`): always, beside the system prompt, for the few that shape
 *   every answer; in a workspace, when the conversation is in one of its places;
 *   or when it matters, when only its one-line summary is loaded and
 *   read_memory opens it.
 *
 * Every file has a size limit, so what is loaded stays sharp rather than grows.
 * The number of topics has no quota: the agent is told to keep them few, and the
 * person sees how much Spectra reads before every message. A ceiling far above
 * any real use only protects the head row's size.
 *
 * A note can come from a conversation (spectra), from the person (you), or from
 * another AI through the passport (passport). Imported notes carry less weight:
 * they are background, possibly dated, until the person or a conversation
 * confirms them.
 */

/** Which app a line came from is kept beside the note, never in its words: "[ChatGPT passport]" at its end goes. */
export const withoutSourceTag = (text: string) => text.replace(/[ \t]*[[(](?:from )?(?:ChatGPT|Claude|Gemini|another AI)(?:'s)?(?: passport)?[\])](?=[ \t]*(?:\r?\n|$))/gi, "");

export const MEMORY_CAPS = {
  about: 4_000,
  preferences: 2_400,
  topic: 6_000,
  topicTitle: 60,
  topicSummary: 140,
  /** A safety ceiling for the head row, never a quota the agent is told about. */
  topics: 400,
} as const;

/**
 * What Spectra reads before every message, beyond which the person is told it
 * is getting heavy. Guidance, not a limit: nothing is refused for passing it.
 * About 5k tokens at the guide; the notes keep themselves tidy past half of it
 * (memory-reflection.ts, MEMORY_TIDY_FROM).
 */
export const MEMORY_ALWAYS_GUIDE_CHARS = 20_000;

/** Past this share of a file's limit, or of the guide, the notes tidy themselves in their next reflection. */
export const MEMORY_TIDY_FROM = 0.5;

/** The note of finished works: made from their summaries as it is read (convex/finishedWorksShared.ts), so nothing writes to it. */
export const FINISHED_WORKS_SLUG = "finished-works";

export type MemoryFileName = "about" | "preferences" | "topic";
export type MemoryLoad = "always" | "place" | "ask";
export type MemorySource = "spectra" | "you" | "passport";

export const MEMORY_LOADS: readonly MemoryLoad[] = ["always", "place", "ask"];
export const MEMORY_SOURCES: readonly MemorySource[] = ["spectra", "you", "passport"];

export type MemoryChange = {
  file: MemoryFileName;
  /** Which topic; a new slug starts a new one. */
  slug?: string;
  title?: string;
  summary?: string;
  /** A new line at the end. */
  add?: string;
  /** Replace this exact text with `replace`; an empty `replace` removes it. */
  find?: string;
  replace?: string;
  /** The whole file, written again. */
  rewrite?: string;
  /** Erase the topic. */
  remove?: boolean;
  /** When the topic is read. */
  load?: MemoryLoad;
  /** The workspaces a "place" topic belongs to. */
  placeIds?: string[];
  /** Who wrote it; only an import says passport. */
  source?: MemorySource;
  /** The app a passport note came from: ChatGPT, Claude, Gemini. */
  origin?: string;
  /** A passport run's change: it waits in the person's draft until they save it (08). */
  draft?: { app: string };
};

export type MemoryChangeResult = { ok: true; message: string } | { ok: false; message: string };

export type MemoryTopicEntry = {
  slug: string;
  title: string;
  summary: string;
  chars: number;
  updatedAt: number;
  load?: MemoryLoad;
  placeIds?: string[];
  source?: MemorySource;
  origin?: string;
};

/** A topic whose text is loaded with the head: an always one, or one for the place the run is in. */
export type MemoryLoadedTopic = { slug: string; title: string; content: string; load: "always" | "place"; source?: MemorySource; origin?: string };

export type MemoryHead = {
  enabled: boolean;
  about: string;
  preferences: string;
  topics: MemoryTopicEntry[];
  /** Topics read before every message (always) or in this place, with their text. */
  loaded?: MemoryLoadedTopic[];
};

export const topicLoad = (entry: Pick<MemoryTopicEntry, "load">): MemoryLoad => entry.load ?? "ask";

/** How many characters Spectra reads about the person before every message, wherever they are. */
export function alwaysLoadedChars(head: Pick<MemoryHead, "about" | "preferences" | "topics">) {
  const index = head.topics.filter((topic) => topicLoad(topic) !== "always").reduce((sum, topic) => sum + topic.slug.length + topic.summary.length + 4, 0);
  const always = head.topics.filter((topic) => topicLoad(topic) === "always").reduce((sum, topic) => sum + topic.chars + topic.title.length, 0);
  return head.about.length + head.preferences.length + always + index;
}

export function memorySlug(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

const closeTo = (text: string, wanted: string) => {
  const words = wanted.toLowerCase().split(/\s+/).filter((word) => word.length > 3);
  const line = text
    .split("\n")
    .map((candidate) => ({ candidate, hits: words.filter((word) => candidate.toLowerCase().includes(word)).length }))
    .sort((left, right) => right.hits - left.hits)[0];
  return line?.hits ? ` The closest line is: "${line.candidate.trim().slice(0, 160)}".` : "";
};

/** The file after a change, or why it cannot be made, in words the model can act on. */
export function applyMemoryText(
  current: string,
  change: Pick<MemoryChange, "add" | "find" | "replace" | "rewrite">,
  cap: number,
  label: string,
): { ok: true; text: string } | { ok: false; message: string } {
  let next = current;
  if (change.rewrite !== undefined) next = change.rewrite.trim();
  else if (change.find !== undefined) {
    const at = current.indexOf(change.find);
    if (!change.find || at < 0)
      return { ok: false, message: `${label} does not contain that text, so nothing changed.${closeTo(current, change.find)}` };
    if (current.indexOf(change.find, at + 1) >= 0)
      return { ok: false, message: `That text appears more than once in ${label}, so nothing changed. Quote more of the line.` };
    next = `${current.slice(0, at)}${change.replace ?? ""}${current.slice(at + change.find.length)}`
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } else if (change.add !== undefined) {
    const added = change.add.trim();
    if (!added) return { ok: false, message: "There was nothing to add." };
    if (current.toLowerCase().includes(added.toLowerCase()))
      return { ok: true, text: current };
    next = current ? `${current}\n${added}` : added;
  } else return { ok: false, message: "Say what to change: add, find with replace, or rewrite." };
  if (next.length > cap)
    return {
      ok: false,
      message: `${label} would be ${next.length} characters and its limit is ${cap}, so nothing changed. Rewrite it shorter: merge what overlaps and drop what no longer matters, or move a longer matter into a topic of its own.`,
    };
  return { ok: true, text: next };
}

type TopicText = { title: string; summary: string; content: string };

/** Whether two versions of a memory topic say the same thing (both absent counts as the same). */
export const sameTopicText = (a: TopicText | null | undefined, b: TopicText | null | undefined) =>
  a && b ? a.title === b.title && a.summary === b.summary && a.content === b.content : !a && !b;
