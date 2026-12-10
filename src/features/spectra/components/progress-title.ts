import type { IconName } from "@/components/icons/glyphs";
const IRREGULAR_PROGRESS_VERBS: Record<string, string> = {
  agreeing: "agreed",
  being: "was",
  becoming: "became",
  beginning: "began",
  breaking: "broke",
  bringing: "brought",
  building: "built",
  catching: "caught",
  choosing: "chose",
  coming: "came",
  cutting: "cut",
  dealing: "dealt",
  doing: "did",
  drawing: "drew",
  feeding: "fed",
  feeling: "felt",
  finding: "found",
  fitting: "fitted",
  forgetting: "forgot",
  freeing: "freed",
  getting: "got",
  giving: "gave",
  going: "went",
  having: "had",
  hearing: "heard",
  hiding: "hid",
  hitting: "hit",
  holding: "held",
  keeping: "kept",
  knowing: "knew",
  laying: "laid",
  leading: "led",
  learning: "learned",
  leaving: "left",
  letting: "let",
  losing: "lost",
  making: "made",
  meeting: "met",
  overwriting: "overwrote",
  paying: "paid",
  proving: "proved",
  putting: "put",
  reading: "read",
  rebuilding: "rebuilt",
  redoing: "redid",
  redrawing: "redrew",
  remaking: "remade",
  rereading: "reread",
  resending: "resent",
  resetting: "reset",
  rethinking: "rethought",
  retaking: "retook",
  rewriting: "rewrote",
  running: "ran",
  saying: "said",
  seeing: "saw",
  seeking: "sought",
  sending: "sent",
  setting: "set",
  showing: "showed",
  speaking: "spoke",
  spending: "spent",
  splitting: "split",
  spreading: "spread",
  standing: "stood",
  sticking: "stuck",
  sweeping: "swept",
  swapping: "swapped",
  taking: "took",
  teaching: "taught",
  telling: "told",
  thinking: "thought",
  throwing: "threw",
  tying: "tied",
  understanding: "understood",
  undoing: "undid",
  untying: "untied",
  weaving: "wove",
  winning: "won",
  withdrawing: "withdrew",
  writing: "wrote",
};

/** Words that end in -ing and are not what is being done. */
const NOT_PROGRESS =
  /^(?:accord|anyth|ceil|concern|curr|dur|even|everyth|exclud|follow|includ|interest|k|lightn|mean|miss|morn|noth|outstand|pend|regard|remain|r|s|sibl|someth|spr|str|th|underly|w|wedd)ing$/i;

/** A step that failed never reads as done: "Moving X to the Trash" stays unfinished. */
export function failedProgressTitle(title: string): string {
  const plain = pastTenseProgressTitle(title, false);
  const [first = "", ...rest] = plain.split(" ");
  if (!/ing$/i.test(first)) return `Couldn't finish: ${plain}`;
  return `Couldn't finish ${[first.toLowerCase(), ...rest].join(" ")}`;
}

/**
 * Completed progress traces use a human past-tense title. Keep this bounded to
 * leading progress verbs so synthetic words like "Readed" never reach the UI.
 */
export function pastTenseProgressTitle(
  title: string,
  completed: boolean,
): string {
  const trimmed = title
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!completed) return trimmed;
  if (!trimmed) return trimmed;
  const match = trimmed.match(/^(\S+)([\s\S]*)$/);
  if (!match) return trimmed;
  const [, first, rest] = match;
  if (!/ing$/i.test(first) || NOT_PROGRESS.test(first)) return trimmed;
  const lower = first.toLowerCase();
  let past = IRREGULAR_PROGRESS_VERBS[lower];
  if (!past) {
    const stem = first.slice(0, -3);
    if (/[aeiou]ying$/i.test(first)) past = `${stem}ed`;
    else if (/ying$/i.test(first)) past = `${first.slice(0, -4)}ied`;
    else past = `${stem}ed`;
  }
  // Preserve original capitalization of the first letter.
  const cased =
    first[0] === first[0]?.toUpperCase()
      ? past.charAt(0).toUpperCase() + past.slice(1)
      : past.charAt(0).toLowerCase() + past.slice(1);
  return `${cased}${rest}`;
}

/** The small glyph beside a step of the trace, read from what the step says it does. */
export function progressGlyph(title: string): IconName {
  const said = title.toLowerCase();
  if (/\b(web|online|internet|site|page at)\b/.test(said)) return "globe";
  if (/\b(e-?mails?|inbox|mail)\b/.test(said)) return "mail";
  if (/\b(calendar|schedul|deadlines?|timetable|events?)\b/.test(said)) return "calendar";
  if (/\b(remember|memory|memories|notes about you)\b/.test(said)) return "memory";
  if (/\b(syllab|criteria|rubric|mark ?scheme)/.test(said)) return "school";
  if (/^(search|look|find|found|hunt|scan|got \d|fetch)/.test(said)) return "search";
  if (/^(continu|hand|pass|switch|mov(ed|ing) to)/.test(said)) return "arrowRight";
  if (/\b(comments?)\b/.test(said)) return "conversations";
  if (/\b(conversations?|threads?|chats?)\b/.test(said)) return "conversations";
  if (/^(run|test|check(ing)? the code|compil|execut)/.test(said)) return "terminal";
  if (/^(writ|edit|draft|add|updat|chang|rewrit|fix|mak|creat|build|set|mov|renam|plac|insert|replac|remov|delet)/.test(said)) return "edit";
  if (/^(read|open|check|look|review|go(ing)? through|skim|load)/.test(said)) return "document";
  if (/^(ask|wait)/.test(said)) return "help";
  return "tool";
}
