import { partsOf, type PartAnswer, type QuestionPart } from "../../../../shared/questions";
import type { Answerer, Move } from "../../../../shared/model-switch";
import type { HarnessArtifactTouchView, HarnessInputView, SpectraStreamEvent } from "./stream-events";

/*
 * How the thread shows a harness run while it works: the trace is what it
 * thought and did in the order it happened, and artifact cards are the work the
 * run created, edited or referenced, each once.
 */

export type LiveStep = {
  id: string;
  title: string;
  /** A stretch of reasoning: `summary` holds its words; on a plain step, why it happened. */
  kind?: "thinking";
  summary?: string;
  status: "running" | "done" | "error";
  createdAt: number;
  /** How much of the reply was written when this began: where it sits among the words. */
  textAt?: number;
  /** Lines a write added and removed. */
  added?: number;
  removed?: number;
  /** The end of what a command printed. */
  output?: string;
  /** Something ran by itself: the line opens and shows it (convex/ran.ts). */
  ran?: string;
};

/** A visual the run drew. `textAt` places it among the reply's words; without it, it follows them. */
export type LiveWidget = { id: string; title: string; html: string; /** A made file: its card stands here instead (shared/exported-file.ts). */ file?: unknown; textAt?: number };

/** Where the conversation changed hands: who took over, why, and where among the reply's words. */
export type LiveHandoff = { id: string; title: string; callId: string; reason?: string; textAt?: number };

/** At most this many visuals a reply shows. */
export const MAX_REPLY_WIDGETS = 8;

export type LiveTodo = { content: string; status: "pending" | "in_progress" | "completed" };

/** Something the run read, which a citation in the reply can open. */
export type LiveSource = { id: string; title: string } & ({ workId: string } | { url: string });

export type HarnessAnswerValue =
  | { kind: "approval"; allowed: boolean; alwaysAllow?: boolean }
  | { kind: "question"; choiceKey?: string; text?: string; parts?: PartAnswer[] };

/** An answered question or approval, and where in the reply it was asked. */
export type AnsweredInput = { toolCallId: string; kind: HarnessInputView["kind"]; question: string; label: string; textAt?: number; createdAt?: number; /** What was asked and said, so the answer can be changed. */ parts?: QuestionPart[]; said?: PartAnswer[] };

export type HarnessExchangeFields = {
  steps: LiveStep[];
  artifacts?: HarnessArtifactTouchView[];
  widgets?: LiveWidget[];
  /** The agent the run began with; unset is Spectra. */
  agentStart?: { id: string; title: string };
  handoffs?: LiveHandoff[];
  /** Who writes it now, and where that changed (shared/model-switch.ts). */
  answeredBy?: Answerer;
  moves?: Move[];
  todos?: LiveTodo[];
  sources?: LiveSource[];
  compacted?: boolean;
  /** The open question or approval, while the run waits for it. */
  input?: HarnessInputView;
  answers?: AnsweredInput[];
  /** Characters of the reply so far, for a trace rebuilt from saved events. */
  written?: number;
};

const writtenSoFar = (exchange: HarnessExchangeFields & { content?: unknown }) =>
  typeof exchange.content === "string" ? exchange.content.length : (exchange.written ?? 0);

/** The reply's words written anew: a change that came within what was taken out stands where they end now. */
export function wordsReplaced<T extends HarnessExchangeFields>(exchange: T, content: string) {
  const moves = exchange.moves?.map((move) => (move.at > content.length ? { ...move, at: content.length } : move));
  return { ...exchange, content, ...(moves ? { moves } : {}) };
}

/** An artifact the reply shows live, and where among its words. */
export type PlacedWork = { embedId: string; textAt: number };

export type ReplyBlock<T> =
  | { kind: "work"; steps: T[] }
  | { kind: "text"; text: string }
  | { kind: "answers"; answers: AnsweredInput[] }
  | { kind: "widgets"; widgets: LiveWidget[] }
  | { kind: "works"; embedIds: string[] }
  | { kind: "handoff"; handoff: LiveHandoff }
  | { kind: "move"; move: Move };

/** Where the fenced parts of a reply (code, drawings) begin and end. One not closed yet goes to the end. */
export function fencesOf(content: string) {
  const fences: Array<{ from: number; to: number; open?: true }> = [];
  let open: { from: number; mark: string } | null = null;
  for (const { index, 1: mark, 2: rest } of content.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm)) {
    if (!open) open = { from: index, mark: mark! };
    else if (mark!.startsWith(open.mark) && !rest!.trim()) {
      fences.push({ from: open.from, to: content.indexOf("\n", index) < 0 ? content.length : content.indexOf("\n", index) });
      open = null;
    }
  }
  return open ? [...fences, { from: open.from, to: content.length, open: true }] : fences;
}

/** Something other than sentences: a list, a table, a quote, a heading. A line inside would break it. */
const STRUCTURED = /^\s*(?:[-*+>|#]|\d+[.)]\s)/;

/**
 * Where the line of another AI stands: after the sentence it took over in, so
 * nobody reads half a sentence, and near where it happened in a long paragraph.
 */
function moveAt(content: string, said: number) {
  const from = content.lastIndexOf("\n\n", said - 1) + 1;
  const next = content.indexOf("\n\n", said);
  const end = next < 0 ? content.length : next;
  if (STRUCTURED.test(content.slice(from, end))) return end;
  const before = content.slice(from, said).trimEnd();
  // Counting begins at the last letters already there: their full stop may be the end of it.
  const start = Math.max(from, from + before.length - 2);
  const stop = /[.!?…]["'”’)*_]*(?=\s)/.exec(content.slice(start, end));
  return stop ? start + stop.index + stop[0].length : end;
}

/**
 * A reply in the order it happened: the work before the first words, then words,
 * then whatever was done after them, and so on. Always starts with a work block,
 * which is where the run's time is shown, even when nothing was done before writing.
 */
export function replyBlocks<T extends { textAt?: number; createdAt?: number }>(
  content: string,
  steps: readonly T[],
  answers: readonly AnsweredInput[] = [],
  widgets: readonly LiveWidget[] = [],
  handoffs: readonly LiveHandoff[] = [],
  works: readonly PlacedWork[] = [],
  /** Those within it; one it began with stands above it (reply-moves.ts). */
  moves: readonly Move[] = [],
): ReplyBlock<T>[] {
  const fences = fencesOf(content);
  const positionOf = (step: { textAt?: number }) => {
    const said = Math.min(step.textAt ?? 0, content.length);
    // A drawing or a piece of code stays whole: what came in the middle of one stands under it.
    const at = fences.find((fence) => fence.from < said && said < fence.to)?.to ?? said;
    // A turn's words end where the next turn's blank line starts. Anything else
    // (a saved reply that was tidied up) moves to the paragraph's end, never mid-sentence.
    if (at === 0 || at === content.length || /^\s/.test(content.slice(at, at + 1))) return at;
    const next = content.indexOf("\n\n", at);
    const end = next < 0 ? content.length : next;
    return fences.find((fence) => fence.from < end && end < fence.to)?.to ?? end;
  };
  // A visual from before textAt was kept follows the words, as it always did.
  const placed = widgets.map((widget) => ({ widget, at: widget.textAt === undefined ? content.length : positionOf(widget) }));
  const handedAt = handoffs.map((handoff) => ({ handoff, at: handoff.textAt === undefined ? content.length : positionOf(handoff) }));
  const movedAt = moves.map((move) => {
    const said = Math.min(move.at, content.length);
    const whole = said === 0 || said === content.length || fences.some((fence) => fence.from < said && said < fence.to);
    return { move, at: whole ? positionOf({ textAt: said }) : positionOf({ textAt: moveAt(content, said) }) };
  });
  const stops = [...new Set([...[...steps, ...answers, ...works].map(positionOf), ...placed.map((entry) => entry.at), ...handedAt.map((entry) => entry.at), ...movedAt.map((entry) => entry.at)])].sort((a, b) => a - b);
  const blocks: ReplyBlock<T>[] = [{ kind: "work", steps: [] }];
  // What was done at one point of the reply, with each answer where it came.
  const addWork = (stop: number) => {
    const asked = answers.filter((answer) => positionOf(answer) === stop).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
    let work = steps.filter((step) => positionOf(step) === stop);
    const push = (done: T[]) => {
      const last = blocks[blocks.length - 1]!;
      if (last.kind === "work") last.steps.push(...done);
      else if (done.length) blocks.push({ kind: "work", steps: done });
    };
    for (const answer of asked) {
      const before = work.filter((step) => answer.createdAt === undefined || (step.createdAt ?? 0) <= answer.createdAt);
      push(before);
      work = work.filter((step) => !before.includes(step));
      const last = blocks[blocks.length - 1]!;
      if (last.kind === "answers") last.answers.push(answer);
      else blocks.push({ kind: "answers", answers: [answer] });
    }
    push(work);
    // A visual comes after the step that drew it.
    const drawn = placed.filter((entry) => entry.at === stop).map((entry) => entry.widget);
    if (drawn.length) blocks.push({ kind: "widgets", widgets: drawn });
    const shown = works.filter((work) => positionOf(work) === stop).map((work) => work.embedId);
    if (shown.length) blocks.push({ kind: "works", embedIds: shown });
    // A hand-off closes what was done before it: what follows is the new agent's.
    for (const entry of handedAt.filter((candidate) => candidate.at === stop)) blocks.push({ kind: "handoff", handoff: entry.handoff });
    for (const entry of movedAt.filter((candidate) => candidate.at === stop)) blocks.push({ kind: "move", move: entry.move });
  };
  addWork(0);
  let from = 0;
  for (const stop of stops) {
    if (stop === 0) continue;
    const text = content.slice(from, stop).trim();
    if (text) blocks.push({ kind: "text", text });
    from = stop;
    addWork(stop);
  }
  const rest = content.slice(from).trim();
  if (rest) blocks.push({ kind: "text", text: rest });
  return blocks;
}

const MAX_STEPS = 120;
const MAX_THINKING = 12_000;

type HarnessEvent = Extract<
  SpectraStreamEvent,
  {
    type: "step" | "step_output" | "reasoning_delta" | "caption" | "artifact_touched" | "widget" | "agent" | "answering" | "todos" | "sources" | "compacted" | "input_required" | "input_answered";
  }
>;

export function isHarnessExchangeEvent(event: SpectraStreamEvent): event is HarnessEvent {
  return (
    event.type === "input_required" ||
    event.type === "input_answered" ||
    event.type === "step" ||
    event.type === "step_output" ||
    event.type === "reasoning_delta" ||
    event.type === "caption" ||
    event.type === "artifact_touched" ||
    event.type === "widget" ||
    event.type === "agent" ||
    event.type === "answering" ||
    event.type === "todos" ||
    event.type === "sources" ||
    event.type === "compacted"
  );
}

/** One card per piece of work; a creation stays a creation when it is edited after. */
export function mergeTouch(list: readonly HarnessArtifactTouchView[], touch: HarnessArtifactTouchView) {
  const index = list.findIndex((entry) => entry.id === touch.id);
  if (index < 0) return [...list, touch];
  const previous = list[index]!;
  const rank = { referenced: 0, edited: 1, created: 2 } as const;
  const merged: HarnessArtifactTouchView = {
    ...previous,
    title: touch.title || previous.title,
    action: rank[touch.action] > rank[previous.action] ? touch.action : previous.action,
    ...(touch.change ?? previous.change ? { change: touch.change ?? previous.change } : {}),
    ...(previous.region ?? touch.region ? { region: previous.region ?? touch.region } : {}),
  };
  return list.map((entry, position) => (position === index ? merged : entry));
}

/** Whatever was thinking stops when something else starts. */
function settleThinking(steps: readonly LiveStep[]) {
  return steps.map((step) => (step.kind === "thinking" && step.status === "running" ? { ...step, status: "done" as const } : step));
}

export function applyHarnessEvent<T extends HarnessExchangeFields>(exchange: T, event: HarnessEvent, now = Date.now()): T {
  switch (event.type) {
    case "step": {
      const known = exchange.steps.some((step) => step.id === event.id);
      const extra = {
        ...(event.detail ? { summary: event.detail } : {}),
        ...(event.added ? { added: event.added } : {}),
        ...(event.removed ? { removed: event.removed } : {}),
        ...(event.ran ? { ran: event.ran } : {}),
      };
      const steps = known
        ? exchange.steps.map((step) => (step.id === event.id ? { ...step, title: event.label, status: event.status, ...extra } : step))
        : [...settleThinking(exchange.steps), { id: event.id, title: event.label, status: event.status, createdAt: now, textAt: writtenSoFar(exchange), ...extra }];
      return { ...exchange, steps: steps.slice(-MAX_STEPS) };
    }
    case "step_output":
      return { ...exchange, steps: exchange.steps.map((step) => (step.id === event.id ? { ...step, output: event.output } : step)) };
    case "reasoning_delta": {
      const part = exchange.steps.find((step) => step.id === event.id);
      if (part) {
        const summary = `${part.summary ?? ""}${event.content}`.slice(-MAX_THINKING);
        return {
          ...exchange,
          steps: exchange.steps.map((step) =>
            step.id === event.id ? { ...step, summary, status: event.done ? ("done" as const) : step.status } : step,
          ),
        };
      }
      if (!event.content) return exchange;
      return {
        ...exchange,
        steps: [
          ...settleThinking(exchange.steps),
          { id: event.id, kind: "thinking" as const, title: "Thinking", summary: event.content, status: event.done ? ("done" as const) : ("running" as const), createdAt: now, textAt: writtenSoFar(exchange) },
        ].slice(-MAX_STEPS),
      };
    }
    case "caption": {
      // A run from before reasoning was shown: its captions are its trace.
      const text = event.text.trim();
      if (!text || event.final) return exchange;
      const id = `caption:${event.stepIds[0] ?? `${now}:${exchange.steps.length}`}`;
      if (exchange.steps.some((step) => step.id === id || step.title === text)) return exchange;
      return { ...exchange, steps: [...exchange.steps, { id, title: text, status: "done" as const, createdAt: now, textAt: writtenSoFar(exchange) }].slice(-MAX_STEPS) };
    }
    case "artifact_touched":
      return { ...exchange, artifacts: mergeTouch(exchange.artifacts ?? [], event.artifact) };
    case "widget": {
      const widgets = (exchange.widgets ?? []).filter((widget) => widget.id !== event.id);
      return { ...exchange, widgets: [...widgets, { id: event.id, title: event.title, html: event.html, ...(event.file ? { file: event.file } : {}), textAt: writtenSoFar(exchange) }].slice(-MAX_REPLY_WIDGETS) };
    }
    case "agent": {
      if (event.start) return { ...exchange, agentStart: { id: event.agentId, title: event.title } };
      const callId = event.callId ?? `${event.agentId}:${(exchange.handoffs ?? []).length}`;
      const handoffs = (exchange.handoffs ?? []).filter((handoff) => handoff.callId !== callId);
      return { ...exchange, handoffs: [...handoffs, { id: event.agentId, title: event.title, callId, ...(event.reason ? { reason: event.reason } : {}), textAt: writtenSoFar(exchange) }] };
    }
    case "answering": {
      const same = (one: Move) => event.move && one.at === event.move.at && one.why === event.move.why && one.to.name === event.move.to.name && one.to.level === event.move.to.level;
      const moves = event.move && !exchange.moves?.some(same) ? [...(exchange.moves ?? []), event.move] : exchange.moves;
      return { ...exchange, answeredBy: event.by, ...(moves ? { moves } : {}) };
    }
    case "todos":
      return { ...exchange, todos: event.todos };
    case "sources":
      return { ...exchange, sources: event.sources };
    case "compacted":
      return { ...exchange, compacted: true };
    case "input_required":
      return { ...exchange, input: event.input };
    case "input_answered": {
      if ((exchange.answers ?? []).some((entry) => entry.toolCallId === event.toolCallId))
        return exchange.input?.toolCallId === event.toolCallId ? { ...exchange, input: undefined } : exchange;
      const open = exchange.input?.toolCallId === event.toolCallId ? exchange.input : undefined;
      const asked = event.asked ?? open;
      return {
        ...exchange,
        input: open ? undefined : exchange.input,
        answers: [
          ...(exchange.answers ?? []),
          { toolCallId: event.toolCallId, kind: asked?.kind ?? "question", question: asked?.question ?? "", label: event.label, textAt: writtenSoFar(exchange), createdAt: now, ...(asked?.kind === "question" ? { parts: partsOf(asked) } : {}), ...(event.said ? { said: event.said } : {}) },
        ],
      };
    }
    default:
      return exchange;
  }
}
