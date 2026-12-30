import type { Compactor } from "./loop";
import type { HarnessMessage } from "./types";

/*
 * Compaction: when the transcript nears the model's context window, the
 * older part becomes one structured summary and the recent turns stay
 * verbatim. The user sees an "Earlier messages summarised" divider.
 */

/**
 * The most a conversation holds before its older part is summed up, by the
 * estimate below, which counts high; for every AI alike. OpenAI charges double
 * for a request past 272,000 tokens, and every later turn sends it all again.
 */
export const COMPACT_AT = 260_000;
/** Of a model with less room, this share. */
export const COMPACT_SHARE = 0.8;
export const compactAt = (contextWindow: number) => Math.min(COMPACT_AT, Math.floor(contextWindow * COMPACT_SHARE));

/** What of that stays word for word. */
const KEPT = 0.3;
/** Under this a transcript fits every model Spectra runs on, so the window isn't looked up. */
export const FITS_ANY_WINDOW = 60_000;
export const SUMMARY_MARKER = "[Earlier messages summarised]";

/** A cheap, conservative token estimate (about 3.5 characters per token). */
export function estimateTokens(messages: readonly HarnessMessage[]) {
  let chars = 0;
  for (const message of messages) {
    chars += 16;
    if (typeof message.content === "string") chars += message.content.length;
    else
      for (const part of message.content)
        chars += part.type === "text" ? part.text.length : part.type === "image_url" ? 3_000 : 6_000;
    if (message.role === "assistant" && message.tool_calls)
      for (const call of message.tool_calls) chars += call.function.name.length + call.function.arguments.length + 24;
  }
  return Math.ceil(chars / 3.5);
}

function plainText(message: HarnessMessage) {
  if (typeof message.content === "string") return message.content;
  return message.content
    .map((part) => (part.type === "text" ? part.text : part.type === "image_url" ? "[image]" : `[file ${part.file.filename}]`))
    .join("\n");
}

/*
 * Files outlive the messages they came with. Whatever is summarised away, the
 * list of what was attached stays word for word, so a file can be opened again.
 */

const FILES_HEADING = "## Attached files";
/** "(attached file "Lab report.pdf", file id abc)", as history writes it. */
export function attachedFileNote(file: { name: string; id?: string }) {
  const name = file.name.replace(/["\n]/g, "'");
  return `(attached file "${name}"${file.id ? `, file id ${file.id}` : ""}; its content is not here any more: read_attachment opens it again)`;
}

/** Every file these messages carried or mention as attached, newest name for each. */
export function attachedFilesIn(messages: readonly HarnessMessage[]) {
  const files = new Map<string, { name: string; id?: string }>();
  for (const message of messages) {
    if (message.role !== "user") continue;
    const body = plainText(message);
    for (const match of body.matchAll(/\(attached file "([^"\n]+)"(?:, file id ([\w-]+))?;/g))
      files.set(match[2] ?? match[1]!, { name: match[1]!, ...(match[2] ? { id: match[2] } : {}) });
    for (const match of body.matchAll(/^Attached (?:file|image) "([^"\n]+)"/gm))
      if (![...files.values()].some((file) => file.name === match[1])) files.set(match[1]!, { name: match[1]! });
    const heading = body.lastIndexOf(FILES_HEADING);
    if (heading >= 0)
      for (const match of body.slice(heading).matchAll(/^- "([^"\n]+)"(?: \(file id ([\w-]+)\))?/gm))
        files.set(match[2] ?? match[1]!, { name: match[1]!, ...(match[2] ? { id: match[2] } : {}) });
  }
  return [...files.values()].slice(-40);
}

/** A summary with the files it must not lose listed under it. */
export function summaryWithFiles(summary: string, messages: readonly HarnessMessage[], limit = Number.POSITIVE_INFINITY) {
  const files = attachedFilesIn(messages);
  const at = summary.lastIndexOf(FILES_HEADING);
  const own = (at >= 0 ? summary.slice(0, at) : summary).trim();
  if (!files.length) return own;
  const list = `${FILES_HEADING}\n(read_attachment opens any of these again)\n${files.map((file) => `- "${file.name}"${file.id ? ` (file id ${file.id})` : ""}`).join("\n")}`;
  return `${own.slice(0, Math.max(0, limit - list.length - 2)).trim()}\n\n${list}`;
}

const PER_MESSAGE_LIMIT = 4_000;

/** The older part of the transcript as text for the summariser. */
export function transcriptForSummary(messages: readonly HarnessMessage[]) {
  return messages
    .map((message) => {
      const body = plainText(message);
      const clipped = body.length > PER_MESSAGE_LIMIT ? `${body.slice(0, PER_MESSAGE_LIMIT)}\n[… ${body.length - PER_MESSAGE_LIMIT} more characters]` : body;
      if (message.role === "assistant") {
        const calls = (message.tool_calls ?? [])
          .map((call) => `→ ${call.function.name}(${call.function.arguments.slice(0, 600)})`)
          .join("\n");
        return `ASSISTANT: ${clipped}${calls ? `\n${calls}` : ""}`;
      }
      if (message.role === "tool") return `TOOL RESULT: ${clipped}`;
      return `${message.role.toUpperCase()}: ${clipped}`;
    })
    .join("\n\n");
}

export const SUMMARY_INSTRUCTIONS = `Summarise the earlier part of this Spectra conversation so the assistant can carry on without it. Be specific and keep every id, title, number and date that later work may need. Use exactly these headings:

## What the user wants
## Done so far
(each artifact created or edited: type, title, id, what it contains now)
## Decisions and preferences
## Facts gathered
## Still open

If the transcript opens with NOTES SO FAR, those notes cover everything before it: carry what still matters forward into the new summary, so nothing earlier is lost.

Write plain, compact notes. Do not invent anything.`;

/**
 * Where the verbatim tail starts: the earliest message boundary that keeps the
 * tail within `keepTokens`, never splitting a tool call from its result.
 */
export function compactionCut(messages: readonly HarnessMessage[], keepTokens: number) {
  let cut = messages.length;
  let kept = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    kept += estimateTokens([messages[index]!]);
    if (kept > keepTokens) break;
    cut = index;
  }
  // A tail must start at a user message or an assistant turn, not a tool result.
  while (cut < messages.length && messages[cut]!.role === "tool") cut += 1;
  // Always keep the latest user request verbatim.
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  if (lastUser >= 0 && cut > lastUser) cut = lastUser;
  return cut;
}

/**
 * What is summarised and what stays. A long run is mostly its own work on one
 * request: the request stays word for word, and the older part of the work
 * after it is summarised with what came before it.
 */
export function compactionParts(messages: readonly HarnessMessage[], keepTokens: number) {
  const request = messages.findLastIndex((message) => message.role === "user" && !isHarnessNote(message));
  let tail = messages.length;
  for (let kept = 0, index = messages.length - 1; index > request; index -= 1) {
    kept += estimateTokens([messages[index]!]);
    if (kept > keepTokens) break;
    tail = index;
  }
  while (tail < messages.length && messages[tail]!.role === "tool") tail += 1;
  // The last turn stays whole, however much it read.
  if (tail === messages.length) tail = messages.findLastIndex((message) => message.role === "assistant");
  // The work since the request fits: only what came before it is summarised.
  if (request < 0 || tail <= request + 1) {
    const cut = compactionCut(messages, keepTokens);
    return { older: messages.slice(0, cut), kept: messages.slice(cut) };
  }
  return {
    older: [...messages.slice(0, request), ...messages.slice(request + 1, tail)],
    kept: [messages[request]!, ...messages.slice(tail)],
  };
}

/** A note Spectra itself put among the messages: never what the user asked for. */
function isHarnessNote(message: HarnessMessage) {
  const text = typeof message.content === "string" ? message.content : (message.content.find((part) => part.type === "text") as { text?: string } | undefined)?.text ?? "";
  return text.startsWith("[Spectra]") || text.startsWith(SUMMARY_MARKER);
}

/*
 * A thread keeps its whole past across runs, weeks apart or not. An ordinary
 * thread is replayed word for word until it nears the limit; then the oldest
 * go into its running notes and the recent ones stay as they are. The main
 * chat of a work or project goes on for good and has a record beside it, so it
 * keeps a short summary of itself instead, brought up to date as it grows.
 */

/** Room beside the thread's words for the instructions, the tools and what the run itself reads. */
const BESIDE = 40_000;
/** Of an ordinary thread, what stays word for word after a fold. */
const THREAD_KEEP = 0.25;
/** A main chat folds this much talk into its summary, and keeps the last exchanges. */
export const MAIN_CHAT = { at: 11_500, keep: 4_000 };

type Said = HarnessMessage & { createdAt: number; runId?: string };

/** What goes into the notes now, or null. Never splits what was said around one request. */
export function threadFold<T extends Said>(said: readonly T[], room: { at: number; keep: number }) {
  if (estimateTokens(said) <= room.at) return null;
  let cut = 0;
  for (let kept = 0, index = said.length - 1; index > 0; index -= 1) {
    kept += estimateTokens([said[index]!]);
    if (cut && kept > room.keep) break;
    const before = said[index - 1]!;
    if (said[index]!.role === "user" && (said[index]!.runId !== before.runId || !before.runId) && said[index]!.createdAt > before.createdAt) cut = index;
  }
  if (!cut) return null;
  const older = said.slice(0, cut);
  return { older, through: older.at(-1)!.createdAt };
}

/** How much an ordinary thread may hold with this model, and what it keeps. */
export function threadRoom(contextWindow: number) {
  const at = Math.max(FITS_ANY_WINDOW, compactAt(contextWindow) - BESIDE);
  return { at, keep: Math.floor(at * THREAD_KEEP) };
}

/** What a work's chat keeps of what was said: only what its record and the artifacts themselves don't already hold. */
export const WORK_NOTES_INSTRUCTIONS = `These are the notes a work's one chat keeps of what was said before. Next time it starts from the work's own record (its goal, decisions, next step, artifacts), these notes and the last few messages, and it can look any older message up again. So keep these notes short and current: under 500 words, and drop what is finished, replaced or already in the artifacts. Use exactly these headings, leaving out one with nothing under it:

## Where things stand
## What they asked for and how they want it
## Settled, and why
## Facts found (with their source, ids and numbers)
## Still open
## Said earlier, worth looking up
(one short line for each thing no longer written here, with words that would find it)

If the transcript opens with NOTES SO FAR, rewrite those notes with what is new: change what moved on rather than adding beneath it. Plain, compact notes. Do not invent anything.`;

export function threadFoldTranscript(notes: string | undefined, older: readonly HarnessMessage[]) {
  const transcript = transcriptForSummary(older);
  return notes?.trim() ? `NOTES SO FAR:\n${notes.trim()}\n\n${transcript}` : transcript;
}

/** The thread's notes as the first message a run sees. */
export function notesMessage(notes: string): HarnessMessage {
  return { role: "user", content: `${SUMMARY_MARKER}\n${notes.trim()}` };
}

export type Summariser = (input: { transcript: string; signal: AbortSignal }) => Promise<string>;

export function createCompactor(options: {
  contextWindow: number | (() => Promise<number>);
  summarise: Summariser;
}): Compactor {
  // A summary that failed isn't paid for again before the transcript has grown by a tenth.
  let failedAt = 0;
  return async ({ system, messages, signal }) => {
    const size = estimateTokens([system, ...messages]);
    if (typeof options.contextWindow !== "number" && size < FITS_ANY_WINDOW) return null;
    const at = compactAt(typeof options.contextWindow === "number" ? options.contextWindow : await options.contextWindow());
    if (size < at || size < failedAt * 1.1) return null;
    const { older, kept } = compactionParts(messages, Math.floor(at * KEPT));
    if (older.length <= 1) return null;
    let summary = "";
    try {
      summary = (await options.summarise({ transcript: transcriptForSummary(older), signal })).trim();
    } finally {
      failedAt = summary ? 0 : size;
    }
    if (!summary) return null;
    return {
      summary,
      messages: [{ role: "user", content: `${SUMMARY_MARKER}\n${summaryWithFiles(summary, older)}` }, ...kept],
    };
  };
}
