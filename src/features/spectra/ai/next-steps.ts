/**
 * What could come next after a reply, offered as buttons under it rather than
 * written into it. The model may end a reply with one line,
 * `⟦next: Explain it simply | quiz: Quiz me on it⟧`; the run takes that line off the
 * saved reply (`splitNextSteps`), and a page showing a reply as it streams
 * hides it from the moment it begins (`withoutNextSteps`).
 */
export const NEXT_OPEN = "⟦next:";
const NEXT_CLOSE = "⟧";
const MOST = 3;
const LONGEST = 72;

/** The reply without its next-steps line, and the steps it offered (none when it offered none). */
export function splitNextSteps(text: string): { content: string; steps: string[] } {
  const at = text.lastIndexOf(NEXT_OPEN);
  if (at < 0) return { content: text, steps: [] };
  const end = text.indexOf(NEXT_CLOSE, at);
  const inner = text.slice(at + NEXT_OPEN.length, end < 0 ? undefined : end);
  const after = end < 0 ? "" : text.slice(end + NEXT_CLOSE.length);
  const steps = [
    ...new Set(
      inner
        .split("|")
        .map((step) => step.replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, ""))
        .filter((step) => {
          const words = readNextStep(step).text;
          return words.length > 1 && words.length <= LONGEST;
        }),
    ),
  ].slice(0, MOST);
  return { content: (text.slice(0, at) + after).trimEnd(), steps };
}

/** What a streaming reply shows: nothing from the next-steps line on, even half written. */
export function withoutNextSteps(text: string): string {
  const at = text.indexOf(NEXT_OPEN);
  if (at >= 0) return text.slice(0, at).trimEnd();
  // The line's first characters may have arrived without the rest yet.
  for (let length = NEXT_OPEN.length - 1; length > 0; length -= 1) {
    if (text.endsWith(NEXT_OPEN.slice(0, length))) return text.slice(0, text.length - length).trimEnd();
  }
  return text;
}

/**
 * What a step leads to, so its pill can say so before it is pressed: a step
 * that makes something starts with that thing's kind and a colon
 * ("quiz: Quiz me on cell division"); a plain follow-up has none.
 */
export type NextStepKind =
  | "ask"
  | "document"
  | "flashcard_deck"
  | "quiz"
  | "presentation"
  | "sheets"
  | "whiteboard"
  | "code"
  | "planner_task"
  | "event"
  | "mail"
  | "schedule";

const KIND_WORDS: Readonly<Record<string, NextStepKind>> = {
  document: "document",
  doc: "document",
  notes: "document",
  essay: "document",
  flashcards: "flashcard_deck",
  cards: "flashcard_deck",
  quiz: "quiz",
  slides: "presentation",
  presentation: "presentation",
  sheet: "sheets",
  spreadsheet: "sheets",
  whiteboard: "whiteboard",
  diagram: "whiteboard",
  code: "code",
  task: "planner_task",
  event: "event",
  calendar: "event",
  email: "mail",
  mail: "mail",
  schedule: "schedule",
};

export type NextStep = {
  text: string;
  kind: NextStepKind;
  /** Goes on in another work's chat, taking the question there. */
  workId?: string;
};

/** One stored step, its kind read off the front ("quiz: ..."); a step without one is a follow-up. */
export function readNextStep(raw: string): NextStep {
  const go = /^\s*go\s+([a-z0-9]{16,64})\s*:\s*(.+)$/i.exec(raw);
  if (go) return { text: go[2]!.trim(), kind: "ask", workId: go[1]! };
  const match = /^\s*([a-z]+)\s*:\s*(.+)$/i.exec(raw);
  const kind = match ? KIND_WORDS[match[1]!.toLowerCase()] : undefined;
  return kind ? { text: match![2]!.trim(), kind } : { text: raw.trim(), kind: "ask" };
}

/** Doing it again at a set time is offered once in a thread: an earlier reply that did has had its turn. */
export function freshSteps(steps: readonly NextStep[], earlier: ReadonlyArray<{ metadata?: unknown }>): NextStep[] {
  if (!steps.some((step) => step.kind === "schedule")) return [...steps];
  const offered = earlier.some((reply) => nextStepsOf(reply.metadata).some((step) => step.kind === "schedule"));
  return offered ? steps.filter((step) => step.kind !== "schedule") : [...steps];
}

/** The steps a saved reply offered, read from its metadata. */
export function nextStepsOf(metadata: unknown): NextStep[] {
  const steps = (metadata as { nextSteps?: unknown } | null | undefined)?.nextSteps;
  return Array.isArray(steps)
    ? steps
        .filter((step): step is string => typeof step === "string" && step.trim().length > 0)
        .slice(0, MOST)
        .map(readNextStep)
    : [];
}
