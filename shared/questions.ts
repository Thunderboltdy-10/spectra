/*
 * What Spectra can ask and what can be said back, wherever it is asked: the
 * island, a thread, or a chat in ChatGPT or Claude (docs/MCP.md, "Questions
 * people answer in place"). One question has one part; a short form has up to
 * four. The words a person reads and the words a model reads both come from
 * here, so an answer means the same in every place.
 */

export const QUESTION_KINDS = [
  "choice",
  "several",
  "list",
  "text",
  "confirm",
  "artifacts",
  "place",
  "when",
  "amount",
  "order",
  "compare",
  "point",
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** A thing in Spectra an option or an answer is: a type of work, a thread, a folder. */
export type QuestionItem = { type: string; id: string };

export type QuestionChoice = {
  key: string;
  label: string;
  description?: string;
  item?: QuestionItem;
  /** Compare: the version itself, in Markdown. */
  body?: string;
};

export type QuestionPart = {
  id: string;
  kind: QuestionKind;
  prompt: string;
  options?: QuestionChoice[];
  /** Artifacts: more than one can be picked. */
  several?: boolean;
  /** Artifacts: what they are likely about, so the likely ones come first. */
  about?: string;
  /** When: a time as well as a day. */
  time?: boolean;
  /** When: how long it takes, so what clashes with it can be shown. */
  minutes?: number;
  min?: number;
  max?: number;
  step?: number;
  /** Amount: what is being counted ("questions"). */
  unit?: string;
  /** Amount: where the slider starts. */
  start?: number;
};

export type PickedThing = {
  type: string;
  id: string;
  title: string;
  /** Pointing: the block, slide or cell in it, and its words. */
  region?: string;
  words?: string;
};

export type PartAnswer = {
  id: string;
  /** The options picked, or all of them in the order given. */
  keys?: string[];
  items?: PickedThing[];
  text?: string;
  day?: string;
  time?: string;
  amount?: number;
};

/** What a run is told when the person leaves a question to it. */
export const SKIP_QUESTION = "Skip that question and continue with reasonable defaults.";

/** Yes or no to something a program on the computer would do. Leaving that open would mean no, so there is nothing to skip. */
export const asksPermission = (input: { options?: readonly { key: string }[] }) =>
  Boolean(input.options?.some((option) => option.key === "allow") && input.options.some((option) => option.key === "deny"));

export const MAX_PARTS = 4;
const MAX_OPTIONS: Partial<Record<QuestionKind, number>> = { choice: 6, several: 12, list: 40, order: 12, compare: 3 };
const MAX_ITEMS = 20;

/** Says what is wrong with a question or an answer, in words its author can act on. */
export class QuestionError extends Error {}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const words = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** The kinds that offer options, and how few make sense. */
const FEWEST: Partial<Record<QuestionKind, number>> = { several: 2, list: 2, order: 2, compare: 2 };

function readOptions(kind: QuestionKind, raw: unknown, isItemType: (type: string) => boolean): QuestionChoice[] {
  const list = Array.isArray(raw) ? raw : [];
  const most = MAX_OPTIONS[kind] ?? 0;
  if (list.length > most) throw new QuestionError(most ? `Offer at most ${most} options.` : `A ${kind} question takes no options.`);
  if (list.length < (FEWEST[kind] ?? 0)) throw new QuestionError(`A ${kind} question needs at least ${FEWEST[kind]} options.`);
  return list.map((entry, index) => {
    const value = typeof entry === "string" ? { label: entry } : record(entry);
    const label = words(value.label, 160);
    if (!label) throw new QuestionError(`options[${index}].label is required.`);
    const item = value.item ? record(value.item) : undefined;
    const type = words(item?.type, 80);
    const id = words(item?.id, 201);
    if (item && (!isItemType(type) || !id || id.length > 200)) throw new QuestionError(`options[${index}].item needs a type and an id from Spectra.`);
    const description = words(value.description, 300);
    const body = kind === "compare" ? words(value.body, 6_000) : "";
    if (kind === "compare" && !body && !item) throw new QuestionError(`options[${index}] needs its body (the version itself) or its item.`);
    return {
      key: `option-${index + 1}`,
      label,
      ...(description ? { description } : {}),
      ...(item ? { item: { type, id } } : {}),
      ...(body ? { body } : {}),
    };
  });
}

function readPart(raw: Record<string, unknown>, id: string, prompt: string, isItemType: (type: string) => boolean): QuestionPart {
  const asked = words(raw.kind, 40);
  const kind = (asked || (Array.isArray(raw.options) && raw.options.length ? "choice" : "text")) as QuestionKind;
  if (!QUESTION_KINDS.includes(kind)) throw new QuestionError(`kind must be one of ${QUESTION_KINDS.join(", ")}.`);
  const part: QuestionPart = { id, kind, prompt };
  if (kind === "confirm") {
    part.options = [
      { key: "yes", label: words(raw.yes, 40) || "Yes" },
      { key: "no", label: words(raw.no, 40) || "No" },
    ];
    return part;
  }
  if (MAX_OPTIONS[kind]) part.options = readOptions(kind, raw.options, isItemType);
  if (kind === "choice" && !part.options?.length) throw new QuestionError("A choice question needs its options.");
  if (kind === "artifacts") {
    part.several = raw.several === true;
    const about = words(raw.about, 200);
    if (about) part.about = about;
  }
  if (kind === "when") {
    part.time = raw.time === true;
    const minutes = number(raw.minutes);
    if (minutes) part.minutes = Math.max(5, Math.min(24 * 60, Math.round(minutes)));
  }
  if (kind === "amount") {
    const min = number(raw.min) ?? 0;
    const max = number(raw.max);
    if (max === undefined || max <= min) throw new QuestionError("An amount question needs max, and it must be more than min.");
    const step = number(raw.step);
    part.min = min;
    part.max = max;
    part.step = step && step > 0 && step <= max - min ? step : 1;
    part.start = Math.max(min, Math.min(max, number(raw.start) ?? min));
    const unit = words(raw.unit, 40);
    if (unit) part.unit = unit;
  }
  return part;
}

/** A question as a model writes it: one part, or `fields` for a short form answered once. */
export function readQuestion(raw: Record<string, unknown>, isItemType: (type: string) => boolean): { question: string; parts: QuestionPart[] } {
  const question = words(raw.question, 600);
  if (!question) throw new QuestionError("question is required.");
  const fields = Array.isArray(raw.fields) ? raw.fields : [];
  if (!fields.length) return { question, parts: [readPart(raw, "q1", question, isItemType)] };
  if (fields.length > MAX_PARTS) throw new QuestionError(`A form has at most ${MAX_PARTS} fields.`);
  return {
    question,
    parts: fields.map((field, index) => {
      const value = record(field);
      const prompt = words(value.question, 300);
      if (!prompt) throw new QuestionError(`fields[${index}].question is required.`);
      if (value.kind === "confirm" || value.kind === "point") throw new QuestionError(`Ask a ${value.kind} question on its own, not in a form.`);
      return readPart(value, `q${index + 1}`, prompt, isItemType);
    }),
  };
}

/** The parts of a question, also of one asked before parts existed. */
export function partsOf(input: { question: string; options?: readonly QuestionChoice[]; parts?: readonly QuestionPart[] }): QuestionPart[] {
  if (input.parts?.length) return [...input.parts];
  return [{ id: "q1", kind: input.options?.length ? "choice" : "text", prompt: input.question, ...(input.options?.length ? { options: [...input.options] } : {}) }];
}

/** The one option an answer picked, whether it came as a key or as the part it was asked in. */
export const pickedKey = (answer: { choiceKey?: string; parts?: readonly PartAnswer[] } | null | undefined) =>
  answer?.choiceKey ?? (answer?.parts?.length === 1 && answer.parts[0]!.keys?.length === 1 ? answer.parts[0]!.keys[0] : undefined);

/** Whether a program on the person's computer waits for their leave, not for something it wants to know. */
export const asksLeave = (pending: { toolName?: unknown; options?: unknown }) => pending.toolName === "computer_ask" && Array.isArray(pending.options);

/** A no and nothing more: it starts nothing. `leave`: what `asksLeave` said of the question. */
export const plainNo = (answer: { kind: string; allowed?: boolean; choiceKey?: string; text?: string; parts?: readonly PartAnswer[] }, leave: boolean) =>
  answer.kind === "approval" ? !answer.allowed : leave && pickedKey(answer) === "deny" && !answer.text?.trim() && !answer.parts?.some((part) => part.text?.trim());

/** One question with rows to pick or a box to write in: what an answer of a key or a few words covers. */
export const isPlain = (parts: readonly QuestionPart[]) => parts.length === 1 && (parts[0]!.kind === "choice" || parts[0]!.kind === "text");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Whether this says something for its part. */
export function isAnswered(part: QuestionPart, answer: PartAnswer | undefined): boolean {
  if (!answer) return false;
  if (answer.text?.trim()) return true;
  switch (part.kind) {
    case "artifacts":
    case "place":
    case "point":
      return Boolean(answer.items?.length);
    case "when":
      return Boolean(answer.day);
    case "amount":
      return answer.amount !== undefined;
    case "text":
      return false;
    default:
      return Boolean(answer.keys?.length);
  }
}

/** What the person said, held to what was asked. Throws when it does not fit. */
export function readAnswers(parts: readonly QuestionPart[], raw: readonly PartAnswer[]): PartAnswer[] {
  return parts.flatMap((part) => {
    const given = raw.find((entry) => entry.id === part.id);
    if (!given) return [];
    const answer: PartAnswer = { id: part.id };
    const text = words(given.text, 4_000);
    if (text) answer.text = text;
    if (part.options && given.keys?.length) {
      const keys = [...new Set(given.keys)];
      if (keys.some((key) => !part.options!.some((option) => option.key === key))) throw new QuestionError("That option is no longer offered.");
      if (part.kind === "order" && keys.length !== part.options.length) throw new QuestionError("The order is missing something.");
      answer.keys = part.kind === "several" || part.kind === "order" ? keys : keys.slice(0, 1);
    }
    if ((part.kind === "artifacts" || part.kind === "place" || part.kind === "point") && given.items?.length)
      answer.items = given.items.slice(0, part.kind === "artifacts" && part.several ? MAX_ITEMS : 1).flatMap((item) => {
        const id = words(item.id, 200);
        const title = words(item.title, 200);
        if (!id || !title) return [];
        const region = words(item.region, 200);
        const said = words(item.words, 600);
        return [{ type: words(item.type, 80), id, title, ...(region ? { region } : {}), ...(said ? { words: said } : {}) }];
      });
    if (part.kind === "when" && given.day && DAY.test(given.day)) {
      answer.day = given.day;
      if (part.time && given.time && TIME.test(given.time)) answer.time = given.time;
    }
    if (part.kind === "amount" && typeof given.amount === "number" && Number.isFinite(given.amount)) answer.amount = Math.max(part.min ?? 0, Math.min(part.max ?? given.amount, given.amount));
    return isAnswered(part, answer) ? [answer] : [];
  });
}

const labelsOf = (part: QuestionPart, answer: PartAnswer) => (answer.keys ?? []).flatMap((key) => part.options?.find((option) => option.key === key) ?? []);

const dayWords = (day: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** One answer as a person reads it: "Econ notes, Elasticity map". */
export function answerWords(part: QuestionPart, answer: PartAnswer | undefined): string {
  if (!answer || !isAnswered(part, answer)) return "Skipped";
  const said = answer.items?.length
    ? answer.items.map((item) => (part.kind === "point" && item.words ? `“${item.words.slice(0, 80)}” in ${item.title}` : item.title)).join(", ")
    : answer.day
      ? `${dayWords(answer.day)}${answer.time ? ` at ${answer.time}` : ""}`
      : answer.amount !== undefined
        ? `${answer.amount}${part.unit ? ` ${part.unit}` : ""}`
        : labelsOf(part, answer).map((option) => option.label).join(part.kind === "order" ? ", then " : ", ");
  const own = answer.text?.trim();
  return said && own ? `${said}. ${own}` : said || own || "Skipped";
}

/** The answers in one line, for the question folded up. */
export const answersLine = (parts: readonly QuestionPart[], answers: readonly PartAnswer[]) =>
  parts.map((part) => answerWords(part, answers.find((answer) => answer.id === part.id))).join("; ");

/** One answer as a model reads it: the same words, with the ids it needs to act on them. */
export function answerForModel(part: QuestionPart, answer: PartAnswer | undefined): string {
  if (!answer || !isAnswered(part, answer)) return "(skipped: use your judgement and say what you assumed)";
  const said = answer.items?.length
    ? answer.items
        .map((item) => `${item.title} (${item.type} ${item.id}${item.region ? `, region ${item.region}` : ""})${item.words ? `: "${item.words}"` : ""}`)
        .join("; ")
    : answer.day
      ? `${answer.day}${answer.time ? ` ${answer.time}` : ""} (${dayWords(answer.day)})`
      : answer.amount !== undefined
        ? `${answer.amount}${part.unit ? ` ${part.unit}` : ""}`
        : labelsOf(part, answer)
            .map((option, index) => `${part.kind === "order" ? `${index + 1}. ` : ""}${option.label}${option.item ? ` (${option.item.type} ${option.item.id})` : ""}`)
            .join("; ");
  const own = answer.text?.trim();
  return said && own ? `${said}\nTheir note: ${own}` : said || own || "";
}

export function answersForModel(parts: readonly QuestionPart[], answers: readonly PartAnswer[]) {
  const said = parts.map((part) => ({ part, words: answerForModel(part, answers.find((answer) => answer.id === part.id)) }));
  return parts.length === 1 ? said[0]!.words : said.map(({ part, words: line }) => `- ${part.prompt} ${line}`).join("\n");
}
