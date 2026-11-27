/*
 * Reading a ChatGPT or Claude data export in the browser: the conversations it
 * holds, ranked by how much they look worth bringing, and the ticked ones
 * condensed into one text file the Memory agent reads.
 *
 * ChatGPT's conversations.json is a list of conversations whose messages form
 * a tree (`mapping`, edits and regenerations are branches); the one the person
 * last saw runs from `current_node` back to the root. Claude's is a list with
 * `chat_messages` in order. Claude also exports projects.json.
 */

import { strFromU8, unzipSync } from "fflate";

export type ExportApp = "ChatGPT" | "Claude";
export type ExportTurn = { role: "user" | "assistant"; text: string };
export type ExportConversation = {
  id: string;
  title: string;
  app: ExportApp;
  /** Milliseconds. */
  updatedAt: number;
  createdAt: number;
  turns: ExportTurn[];
  /** Characters across its turns. */
  chars: number;
  /** For a Claude project: its own description and documents. */
  project?: boolean;
};
export type ParsedExport = { app: ExportApp; conversations: ExportConversation[] };

/** The condensed file stays well inside what a text attachment may be. */
export const PASSPORT_FILE_CHARS = 900_000;
/** One conversation never takes more than this, however long it ran. */
const PER_CONVERSATION_CHARS = 90_000;
/** Titles of conversations not ticked, listed so Memory sees what else there was. */
const LISTED_TITLES = 60;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" ? value : "");
/** Seconds or ISO text to milliseconds. */
function when(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}
const clean = (value: string) => value.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();

/** The words of a ChatGPT message; pictures, code runs and tool calls are left out. */
function chatGptWords(content: unknown): string {
  const item = record(content);
  const type = text(item.content_type);
  if (type && type !== "text" && type !== "multimodal_text" && type !== "code") return "";
  const parts = Array.isArray(item.parts) ? item.parts : [];
  const words = parts.map((part) => (typeof part === "string" ? part : text(record(part).text))).filter(Boolean).join("\n");
  return clean(words || text(item.text));
}

function chatGptConversation(raw: unknown, index: number): ExportConversation | null {
  const item = record(raw);
  const mapping = record(item.mapping);
  const nodes = Object.keys(mapping);
  if (!nodes.length) return null;
  // The branch the person last saw, read from its end back to the start.
  let at: string | undefined = text(item.current_node) || nodes.at(-1);
  const seen = new Set<string>();
  const backwards: ExportTurn[] = [];
  while (at && !seen.has(at) && seen.size < 20_000) {
    seen.add(at);
    const node = record(mapping[at]);
    const message = record(node.message);
    const role = text(record(message.author).role);
    const metadata = record(message.metadata);
    if ((role === "user" || role === "assistant") && metadata.is_visually_hidden_from_conversation !== true) {
      const words = chatGptWords(message.content);
      if (words) backwards.push({ role, text: words });
    }
    at = text(node.parent) || undefined;
  }
  const turns = backwards.reverse();
  if (!turns.length) return null;
  return finish({
    id: text(item.id) || text(item.conversation_id) || `chatgpt-${index}`,
    title: clean(text(item.title)) || firstWords(turns),
    app: "ChatGPT",
    createdAt: when(item.create_time),
    updatedAt: when(item.update_time) || when(item.create_time),
    turns,
  });
}

function claudeWords(message: Record<string, unknown>) {
  const own = clean(text(message.text));
  if (own) return own;
  const content = Array.isArray(message.content) ? message.content : [];
  return clean(content.map((part) => (text(record(part).type) === "text" ? text(record(part).text) : "")).filter(Boolean).join("\n"));
}

function claudeConversation(raw: unknown, index: number): ExportConversation | null {
  const item = record(raw);
  const messages = Array.isArray(item.chat_messages) ? item.chat_messages : [];
  const turns: ExportTurn[] = [];
  for (const entry of messages) {
    const message = record(entry);
    const sender = text(message.sender);
    const role = sender === "human" ? "user" : sender === "assistant" ? "assistant" : null;
    const words = role ? claudeWords(message) : "";
    if (role && words) turns.push({ role, text: words });
  }
  if (!turns.length) return null;
  return finish({
    id: text(item.uuid) || `claude-${index}`,
    title: clean(text(item.name)) || firstWords(turns),
    app: "Claude",
    createdAt: when(item.created_at),
    updatedAt: when(item.updated_at) || when(item.created_at),
    turns,
  });
}

/** A Claude project: its description, instructions and documents read as one long user turn. */
function claudeProject(raw: unknown, index: number): ExportConversation | null {
  const item = record(raw);
  const name = clean(text(item.name));
  if (!name || item.is_starter_project === true) return null;
  const docs = (Array.isArray(item.docs) ? item.docs : [])
    .map((doc) => `### ${clean(text(record(doc).filename)) || "Document"}\n${clean(text(record(doc).content))}`)
    .filter((doc) => doc.length > 6);
  const body = [
    clean(text(item.description)) && `Description: ${clean(text(item.description))}`,
    clean(text(item.prompt_template)) && `Instructions: ${clean(text(item.prompt_template))}`,
    ...docs,
  ].filter(Boolean).join("\n\n");
  if (!body) return null;
  return finish({
    id: text(item.uuid) || `claude-project-${index}`,
    title: `Project: ${name}`,
    app: "Claude",
    createdAt: when(item.created_at),
    updatedAt: when(item.updated_at) || when(item.created_at),
    turns: [{ role: "user", text: body }],
    project: true,
  });
}

function firstWords(turns: ExportTurn[]) {
  const first = turns.find((turn) => turn.role === "user")?.text ?? turns[0]!.text;
  const line = first.split("\n")[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line || "Untitled conversation";
}

function finish(conversation: Omit<ExportConversation, "chars">): ExportConversation {
  return { ...conversation, chars: conversation.turns.reduce((sum, turn) => sum + turn.text.length, 0) };
}

/** Which app wrote a conversations.json, from its shape. */
export function exportAppOf(list: unknown[]): ExportApp | null {
  const sample = list.slice(0, 5).map(record);
  if (sample.some((item) => "mapping" in item)) return "ChatGPT";
  if (sample.some((item) => "chat_messages" in item)) return "Claude";
  return null;
}

/** The conversations in an export's conversations.json (and Claude's projects.json). */
export function parseExport(conversationsJson: unknown, projectsJson?: unknown): ParsedExport | null {
  const list = Array.isArray(conversationsJson) ? conversationsJson : [];
  const app = exportAppOf(list);
  if (!app) return null;
  const conversations = list
    .map((item, index) => (app === "ChatGPT" ? chatGptConversation(item, index) : claudeConversation(item, index)))
    .filter((item): item is ExportConversation => Boolean(item));
  if (app === "Claude" && Array.isArray(projectsJson))
    conversations.push(...projectsJson.map(claudeProject).filter((item): item is ExportConversation => Boolean(item)));
  return { app, conversations: rankConversations(conversations) };
}

/**
 * Most worth bringing first: long back-and-forths that were touched recently.
 * Length counts by its log, so one huge paste does not beat steady work.
 */
export function conversationWeight(conversation: ExportConversation, now = Date.now()) {
  const exchanges = conversation.turns.filter((turn) => turn.role === "user").length;
  const ageDays = conversation.updatedAt ? Math.max(0, (now - conversation.updatedAt) / 86_400_000) : 365;
  const recency = 1 / (1 + ageDays / 60);
  return (Math.log2(1 + exchanges) * 2 + Math.log10(1 + conversation.chars)) * (0.45 + recency) + (conversation.project ? 2 : 0);
}

export function rankConversations(conversations: ExportConversation[], now = Date.now()) {
  return [...conversations].sort((a, b) => conversationWeight(b, now) - conversationWeight(a, now));
}

/** The ones ticked at first: the top few that are more than a passing question. */
export function suggestedPicks(conversations: ExportConversation[], count = 6) {
  return conversations.filter((item) => item.project || item.turns.filter((turn) => turn.role === "user").length >= 3).slice(0, count).map((item) => item.id);
}

const day = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 10) : "unknown");

/**
 * One conversation as text inside its share of the file. A long one keeps its
 * start (what it was for) and as much of its end (where it got to) as fits.
 */
function conversationText(conversation: ExportConversation, limit: number) {
  const head = `### ${conversation.title}\nFrom: ${conversation.app}${conversation.project ? " project" : ""}\nStarted: ${day(conversation.createdAt)}\nLast touched: ${day(conversation.updatedAt)}\nExchanges: ${conversation.turns.filter((turn) => turn.role === "user").length}\n`;
  const lines = conversation.turns.map((turn) => `${turn.role === "user" ? "Me" : conversation.app}: ${turn.text}`);
  const whole = lines.join("\n\n");
  if (whole.length + head.length <= limit) return `${head}\n${whole}`;
  const room = Math.max(2000, limit - head.length - 120);
  const start = lines.slice(0, 2).join("\n\n").slice(0, Math.round(room * 0.3));
  const tail: string[] = [];
  let used = start.length;
  for (let index = lines.length - 1; index >= 2; index -= 1) {
    const line = lines[index]!;
    if (used + line.length + 2 > room) {
      if (!tail.length) tail.unshift(line.slice(-(room - used)));
      break;
    }
    tail.unshift(line);
    used += line.length + 2;
  }
  return `${head}\n${start}\n\n[… the middle of this conversation is left out …]\n\n${tail.join("\n\n")}`;
}

/** The file the Memory agent reads: the ticked conversations, and the titles of the rest. */
export function condenseExport(parsed: ParsedExport, chosen: readonly string[], limit = PASSPORT_FILE_CHARS) {
  const picked = parsed.conversations.filter((item) => chosen.includes(item.id));
  const rest = parsed.conversations.filter((item) => !chosen.includes(item.id)).slice(0, LISTED_TITLES);
  const listing = rest.length
    ? `\n\n## Other conversations, titles only (not ticked: context, never bring these)\n${rest.map((item) => `- ${item.title} (${day(item.updatedAt)})`).join("\n")}`
    : "";
  const header = `SPECTRA PASSPORT v1\nApp: ${parsed.app}\nKind: export\n\n## Conversations I ticked to bring (${picked.length})\n`;
  const share = picked.length ? Math.min(PER_CONVERSATION_CHARS, Math.floor((limit - header.length - listing.length) / picked.length)) : 0;
  const body = picked.map((item) => conversationText(item, share)).join("\n\n---\n\n");
  return { text: `${header}\n${body}${listing}\n\nEND OF PASSPORT`, chosen: picked.length, listed: rest.length };
}

/** Reads an export as dropped: the zip as it came, or its conversations.json alone. */
export function readExportFile(name: string, bytes: Uint8Array): ParsedExport | null {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return parseExport(JSON.parse(strFromU8(bytes)));
  const files = unzipSync(bytes, {
    filter: (file) => /(^|\/)(conversations|projects)\.json$/i.test(file.name),
  });
  const find = (base: string) => Object.entries(files).find(([path]) => new RegExp(`(^|/)${base}\\.json$`, "i").test(path))?.[1];
  const conversations = find("conversations");
  if (!conversations) throw new Error(`${name} has no conversations.json in it. Drop the zip your ChatGPT or Claude export email links to.`);
  const projects = find("projects");
  return parseExport(JSON.parse(strFromU8(conversations)), projects ? JSON.parse(strFromU8(projects)) : undefined);
}
