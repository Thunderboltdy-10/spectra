import type Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { COMPACT_AT } from "./compaction";
import { environmentNews, toldOf } from "./told";
import type { HarnessContentPart, HarnessMessage, ModelTurn, ProviderToolSpec } from "./types";

/*
 * A chat of Spectra AI as its model was sent it (docs/ai/HARNESS.md, "The
 * kept talk"). The model's reasoning comes back sealed, and is only taken back
 * in the very conversation it was written in: one changed word before it, and
 * it is refused. The run's own transcript is made anew for every message, so
 * this record is kept beside it. It only ever grows at its end. Where that
 * can't be (a summary took the place of what was said, the instructions
 * changed), the reasoning is left out and the words go on.
 *
 * Everything here is pure; talk-store.ts keeps it and anthropic.ts sends it.
 */

type Block = Anthropic.ContentBlockParam;

export type TalkStep = {
  /** The run it was said in. None for what was only told again. */
  run?: string;
  /** The run's own messages it stands for (`markOf`), so the next call knows what is already in here. */
  marks: string[];
  message: Anthropic.MessageParam;
  /** What of the environment has been told once this was said (told.ts). */
  told?: string[];
};

export type Talk = {
  /** The run that spoke last. */
  run: string;
  /** What the reasoning was written under. */
  under: string;
  steps: TalkStep[];
  /** How long it was at the last call, in tokens. */
  tokens?: number;
};

const short = (text: string) => createHash("sha256").update(text).digest("base64url").slice(0, 16);

/** The instructions and tools a talk goes on under: the order of the tools says nothing. */
export const talkUnder = (system: string, tools: readonly ProviderToolSpec[]) =>
  short(JSON.stringify([system, [...tools].sort((a, b) => a.function.name.localeCompare(b.function.name))]));

/** A message by something that stays when the saved run is trimmed (attempt.ts, `storableState`). */
export function markOf(message: HarnessMessage): string {
  if (message.role === "tool") return `t:${message.tool_call_id}`;
  if (message.role === "assistant" && message.tool_calls?.length) return `a:${message.tool_calls.map((call) => call.id).join(",")}`;
  const words = typeof message.content === "string" ? message.content : (message.content.find((part) => part.type === "text")?.text ?? "");
  return `${message.role[0]}:${short(words.slice(0, 500))}`;
}

/** Other makers' ids of tool calls can have signs in them this one doesn't take. */
const idOf = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_") || "call";

const PICTURES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function partBlocks(parts: readonly HarnessContentPart[]): Block[] {
  return parts.flatMap((part): Block[] => {
    if (part.type === "text") return part.text.trim() ? [{ type: "text", text: part.text }] : [];
    // The file itself goes along, and its pages are seen in it.
    if (part.type === "image_url" && part.page) return [];
    const url = part.type === "image_url" ? part.image_url.url : part.file.file_data;
    const data = /^data:([^;,]+)[^,]*;base64,([\s\S]*)$/.exec(url);
    if (part.type === "image_url") {
      if (!data) return /^https:\/\//.test(url) ? [{ type: "image", source: { type: "url", url } }] : [];
      return PICTURES.has(data[1]!)
        ? [{ type: "image", source: { type: "base64", media_type: data[1] as "image/png", data: data[2]! } }]
        : [{ type: "text", text: "[A picture of a kind that can't be shown here]" }];
    }
    return data?.[1] === "application/pdf"
      ? [{ type: "document", title: part.file.filename.slice(0, 200), source: { type: "base64", media_type: "application/pdf", data: data[2]! } }]
      : part.also
        ? []
        : [{ type: "text", text: `[Attached file: ${part.file.filename}]` }];
  });
}

const contentBlocks = (content: string | HarnessContentPart[]) => (typeof content === "string" ? partBlocks([{ type: "text", text: content }]) : partBlocks(content));

/** A call's arguments as an object. What was not JSON was refused by the loop, and its result says so. */
export function argumentsOf(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function assistantBlocks(message: Extract<HarnessMessage, { role: "assistant" }>): Block[] {
  return [
    ...contentBlocks(message.content),
    ...(message.tool_calls ?? []).map((call): Block => ({ type: "tool_use", id: idOf(call.id), name: call.function.name, input: argumentsOf(call.function.arguments) })),
  ];
}

const blocksOf = (message: Anthropic.MessageParam): Block[] => (typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content);

/** The calls of the last answer, which the next message has to bring the results of. */
function openCalls(steps: readonly TalkStep[]): string[] {
  const last = steps.at(-1)?.message;
  return last?.role === "assistant" ? blocksOf(last).flatMap((block) => (block.type === "tool_use" ? [block.id] : [])) : [];
}

const lastTold = (steps: readonly TalkStep[]) => steps.findLast((step) => step.told)?.told;

/** Stands in for a call without a result. A result that comes after all, with a person's answer, takes its place. */
const NOT_RUN = "Not run: the work stopped before this.";
const madeUp = (block: Block) => block.type === "tool_result" && block.content === NOT_RUN;

/**
 * Adds messages at the end. What stands there without an answer yet is one
 * message with what follows it. The environment is told after the first new
 * message: this maker's models take it only after somebody has spoken.
 */
function added(before: readonly TalkStep[], messages: readonly HarnessMessage[], run: string | undefined, environment?: { text: string; told: string[] }): TalkStep[] {
  const steps = [...before];
  let waiting: { blocks: Block[]; marks: string[] } = { blocks: [], marks: [] };
  let telling = environment;
  while (steps.length && steps.at(-1)!.message.role !== "assistant") {
    const step = steps.pop()!;
    if (step.message.role === "user") waiting = { blocks: [...blocksOf(step.message).filter((block) => !madeUp(block)), ...waiting.blocks], marks: [...(step.run === run ? step.marks : []), ...waiting.marks] };
    else telling ??= { text: blocksOf(step.message).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n\n"), told: step.told ?? [] };
  }
  const say = () => {
    const calls = openCalls(steps);
    if (!waiting.blocks.length && !calls.length) return;
    const results = waiting.blocks.filter((block) => block.type === "tool_result" && calls.includes(block.tool_use_id));
    const answered = new Set(results.map((block) => (block.type === "tool_result" ? block.tool_use_id : "")));
    const rest = waiting.blocks.flatMap((block): Block[] =>
      block.type !== "tool_result" ? [block] : calls.includes(block.tool_use_id) ? [] : [{ type: "text", text: `[A result from earlier]\n${typeof block.content === "string" ? block.content : ""}` }],
    );
    const missing = calls.filter((id) => !answered.has(id)).map((id): Block => ({ type: "tool_result", tool_use_id: id, content: NOT_RUN }));
    steps.push({ ...(run ? { run } : {}), marks: waiting.marks, message: { role: "user", content: [...results, ...missing, ...rest] } });
    waiting = { blocks: [], marks: [] };
    if (!telling) return;
    steps.push({ ...(run ? { run } : {}), marks: [], message: { role: "system", content: telling.text }, told: telling.told });
    telling = undefined;
  };
  for (const message of messages) {
    const marks = run ? [markOf(message)] : [];
    if (message.role === "assistant") {
      const blocks = assistantBlocks(message);
      if (!blocks.length) continue;
      if (!steps.length && !waiting.blocks.length) waiting.blocks.push({ type: "text", text: "[The conversation began earlier.]" });
      say();
      steps.push({ ...(run ? { run } : {}), marks, message: { role: "assistant", content: blocks } });
    } else {
      waiting.marks.push(...marks);
      if (message.role === "tool") waiting.blocks.push({ type: "tool_result", tool_use_id: idOf(message.tool_call_id), content: message.content.trim() ? message.content : "(nothing)" });
      else waiting.blocks.push(...contentBlocks(message.content));
    }
  }
  say();
  return steps;
}

/** This maker's models only answer somebody: a transcript that ends with an answer is asked to go on. */
const asking = (steps: TalkStep[], run: string): TalkStep[] =>
  steps.at(-1)?.message.role === "assistant" ? [...steps, { run, marks: [], message: { role: "user", content: [{ type: "text", text: "[Go on.]" }] } }] : steps;

/** The words without the reasoning, which can't be taken back where something before it changed. */
export function withoutReasoning(steps: readonly TalkStep[]): TalkStep[] {
  return steps.map((step) => {
    if (step.message.role !== "assistant" || typeof step.message.content === "string") return step;
    const kept = step.message.content.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking");
    if (kept.length === step.message.content.length) return step;
    return { ...step, message: { role: "assistant", content: kept.length ? kept : [{ type: "text", text: "(no words)" }] } };
  });
}

export const hasReasoning = (steps: readonly TalkStep[]) =>
  steps.some((step) => step.message.role === "assistant" && blocksOf(step.message).some((block) => block.type === "thinking" || block.type === "redacted_thinking"));

/** What the loop asks, taken apart: what was said before this message, the environment, and the run's own part. */
function partsOf(messages: readonly HarnessMessage[]) {
  const system = messages[0]?.role === "system" ? messages[0].content : "";
  const rest = system ? messages.slice(1) : [...messages];
  const at = rest.findLastIndex((message) => message.role === "system");
  return {
    system,
    before: rest.slice(0, Math.max(0, at)),
    environment: at >= 0 ? String(rest[at]!.content) : "",
    own: rest.slice(at + 1),
  };
}

/** How many of the run's messages are in the talk already, and where the first other one begins. */
function heardOf(steps: readonly TalkStep[], run: string, own: readonly HarnessMessage[]) {
  const marks = own.map(markOf);
  let heard = 0;
  let cut = steps.length;
  for (const [index, step] of steps.entries()) {
    if (step.run !== run || !step.marks.length) continue;
    if (step.marks.some((mark, offset) => marks[heard + offset] !== mark)) {
      cut = index;
      break;
    }
    heard += step.marks.length;
  }
  return { heard, cut };
}

export type Asked = {
  messages: readonly HarnessMessage[];
  tools: readonly ProviderToolSpec[];
  run: string;
  /** What was said in the chat since the talk's last run, whoever answered. Null: it can't go on from there. */
  since: readonly HarnessMessage[] | null;
  /** Only written down, with nothing asked. */
  noted?: true;
};

/** The talk with everything the loop asks now at its end: the kept one going on, or a new one from the run's transcript. */
export function goOn(kept: Talk | null, asked: Asked): { system: string; talk: Talk; how: "grew" | "went on" | "began" } {
  const { system, before, environment, own } = partsOf(asked.messages);
  const under = talkUnder(system, asked.tools);
  const talk = (steps: TalkStep[], tokens?: number): Talk => ({ run: asked.run, under, steps: asked.noted ? steps : asking(steps, asked.run), ...(tokens ? { tokens } : {}) });
  const environmentStep = (told?: string[]) => (environment ? { text: environmentNews(environment, told), told: toldOf(environment) } : undefined);
  const fresh = () => talk(added(added([], before, undefined), own, asked.run, environmentStep()));
  if (!kept) return { system, talk: fresh(), how: "began" };
  const steps = kept.under === under ? kept.steps : withoutReasoning(kept.steps);
  const inIt = steps.some((step) => step.run === asked.run && step.marks.length);
  // Too long with what came before this message: the run's own transcript has that in short.
  const tooLong = (kept.tokens ?? 0) > COMPACT_AT && steps.some((step) => step.run !== asked.run);
  if (tooLong) return { system, talk: fresh(), how: "began" };
  if (inIt) {
    const { heard, cut } = heardOf(steps, asked.run, own);
    if (!heard) return { system, talk: fresh(), how: "began" };
    return { system, talk: talk(added(steps.slice(0, cut), own.slice(heard), asked.run), kept.tokens), how: "grew" };
  }
  if (!asked.since) return { system, talk: fresh(), how: "began" };
  // A question left without its answer is asked again with this one, and the environment told anew.
  const caughtUp = asked.since.length ? added(steps, asked.since, undefined) : steps;
  const open = caughtUp.findLastIndex((step) => step.message.role === "assistant");
  return { system, talk: talk(added(caughtUp, own, asked.run, environmentStep(lastTold(caughtUp.slice(0, open + 1)))), kept.tokens), how: "went on" };
}

/** The talk once it was answered: word for word as the answer came, reasoning included. */
export function answered(talk: Talk, turn: ModelTurn, content: Block[], tokens: number): Talk {
  return { ...talk, tokens, steps: [...talk.steps, { run: talk.run, marks: [markOf(turnMessage(turn))], message: { role: "assistant", content } }] };
}

/** An answer as the loop writes it down. */
export const turnMessage = (turn: ModelTurn): HarnessMessage => ({
  role: "assistant",
  content: turn.text,
  ...(turn.toolCalls.length ? { tool_calls: turn.toolCalls.map((call) => ({ id: call.id, type: "function" as const, function: { name: call.name, arguments: call.arguments || "{}" } })) } : {}),
});

const MARK = { cache_control: { type: "ephemeral" } } as const;

/**
 * The messages as they are sent, with the places the maker keeps the start of
 * for the next request: the last three times somebody spoke. The instructions
 * have the fourth. Marks are no part of what the reasoning is bound to.
 */
export function sent(steps: readonly TalkStep[]): Anthropic.MessageParam[] {
  const spoke = new Set(steps.flatMap((step, index) => (step.message.role === "user" ? [index] : [])).slice(-3));
  return steps.map(({ message }, index) => {
    if (!spoke.has(index)) return message;
    const blocks = blocksOf(message);
    return { role: "user", content: blocks.map((block, at) => (at === blocks.length - 1 ? ({ ...block, ...MARK } as Block) : block)) };
  });
}

export const systemSent = (system: string): Anthropic.TextBlockParam[] => (system ? [{ type: "text", text: system, ...MARK }] : []);
