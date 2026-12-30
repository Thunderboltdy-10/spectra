/*
 * A visual, a program or an artifact while the model is still writing it. A
 * call's arguments arrive as JSON cut off anywhere; this reads what is there and
 * sends the page only what is new, so the work appears as it is written.
 */

export type VisualDraft = {
  /** `work`: a new artifact, sent as the call's own arguments; the page reads them the way the server will (hand/drafts.ts). */
  kind: "widget" | "code" | "work";
  /** The kind of artifact, for a `work`. */
  workType?: string;
  title?: string;
  /** The artifact being rewritten, for an edit. */
  workId?: string;
  files: Array<{ path: string; text: string }>;
};

/** One file's new text: `from` is how much of it the page already has. */
export type VisualDraftPart = {
  id: string;
  kind: VisualDraft["kind"];
  workType?: string;
  title?: string;
  workId?: string;
  path: string;
  from: number;
  text: string;
  /** A `work`'s call is complete: nothing more comes. */
  whole?: true;
};

/** Artifacts whose words are shown as they are written. The rest are short, or are made another way. */
export const WRITTEN_LIVE: ReadonlySet<string> = new Set(["document", "presentation", "sheets", "flashcard_deck", "quiz", "whiteboard"]);
/** The one file of a `work`: the call's arguments. */
export const WORK_ARGUMENTS = "arguments";

/** A string field near the start of a call's arguments, once all of it is there. */
function wholeField(args: string, key: string) {
  const match = new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.){1,400}")`).exec(args.slice(0, 2_000));
  try {
    return match ? (JSON.parse(match[1]!) as string) : undefined;
  } catch {
    return undefined;
  }
}

const MAX_DRAFT_CHARS = 160_000;
export const VISUAL_DRAFT_EVERY_MS = 250;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };

/** Reads JSON that stops anywhere. A half-written string keeps what it has; a half-written key or number is dropped. */
export function parsePartialJson(text: string): unknown {
  let index = 0;
  const space = () => {
    while (index < text.length && " \n\r\t".includes(text[index]!)) index += 1;
  };
  const string = (): { value: string; done: boolean } => {
    index += 1;
    let value = "";
    let from = index;
    while (index < text.length) {
      const char = text[index]!;
      if (char === '"') {
        value += text.slice(from, index);
        index += 1;
        return { value, done: true };
      }
      if (char !== "\\") {
        index += 1;
        continue;
      }
      value += text.slice(from, index);
      const next = text[index + 1];
      if (next === undefined) {
        index = text.length;
        return { value, done: false };
      }
      if (next === "u") {
        const hex = text.slice(index + 2, index + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          index = text.length;
          return { value, done: false };
        }
        value += String.fromCharCode(parseInt(hex, 16));
        index += 6;
      } else {
        value += ESCAPES[next] ?? next;
        index += 2;
      }
      from = index;
    }
    return { value: value + text.slice(from), done: false };
  };
  const value = (): unknown => {
    space();
    const char = text[index];
    if (char === undefined) return undefined;
    if (char === '"') return string().value;
    if (char === "{") {
      index += 1;
      const object: Record<string, unknown> = {};
      while (index < text.length) {
        space();
        if (text[index] === "}") {
          index += 1;
          break;
        }
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] !== '"') break;
        const key = string();
        if (!key.done) break;
        space();
        if (text[index] !== ":") break;
        index += 1;
        const entry = value();
        if (entry !== undefined) object[key.value] = entry;
      }
      return object;
    }
    if (char === "[") {
      index += 1;
      const list: unknown[] = [];
      while (index < text.length) {
        space();
        if (text[index] === "]") {
          index += 1;
          break;
        }
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        const before = index;
        const entry = value();
        if (entry !== undefined) list.push(entry);
        if (index === before) break;
      }
      return list;
    }
    const literal = /^[^\s,\]}]+/.exec(text.slice(index))?.[0] ?? "";
    index += Math.max(1, literal.length);
    if (index >= text.length) return undefined;
    try {
      return JSON.parse(literal) as unknown;
    } catch {
      return undefined;
    }
  };
  return value();
}

const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const words = (value: unknown) => (typeof value === "string" ? value : undefined);
const filesIn = (value: unknown) =>
  (Array.isArray(value) ? value : []).flatMap((entry) => {
    const file = record(entry);
    const path = words(file.path);
    const text = words(file.source);
    return path && text ? [{ path, text }] : [];
  });

/** What a call being written would draw or run, or null when it is not that kind of call. */
export function visualDraftOf(name: string, args: string): VisualDraft | null {
  if (args.length > MAX_DRAFT_CHARS) return null;
  if (name === "show_widget") {
    const value = record(parsePartialJson(args));
    const html = words(value.html);
    return html ? { kind: "widget", title: words(value.title), files: [{ path: "index.html", text: html }] } : null;
  }
  if (name === "create_artifact") {
    if (!/"type"\s*:\s*"code"/.test(args)) {
      const [workType, title] = [wholeField(args, "type"), wholeField(args, "title")];
      return workType && title && WRITTEN_LIVE.has(workType) ? { kind: "work", workType, title, files: [{ path: WORK_ARGUMENTS, text: args }] } : null;
    }
    const value = record(parsePartialJson(args));
    if (value.type !== "code") return null;
    const files = filesIn(record(value.content).files);
    return files.length ? { kind: "code", title: words(value.title), files } : null;
  }
  if (name === "edit_artifact") {
    if (!/"op"\s*:\s*"write_file"/.test(args)) return null;
    const value = record(parsePartialJson(args));
    const workId = words(value.id);
    const operations = Array.isArray(value.operations) ? value.operations : [];
    const files = filesIn(operations.filter((entry) => record(entry).op === "write_file"));
    return workId && files.length ? { kind: "code", workId, files } : null;
  }
  return null;
}

/** Follows the calls of one model turn; `read` gives what the page does not have yet. */
export function visualDrafts(now: () => number = Date.now) {
  const sent = new Map<string, Map<string, string>>();
  const readAt = new Map<string, number>();
  return {
    /** `whole`: the call is complete, so the rest of it goes at once. */
    read(call: { id: string; name: string; arguments: string }, whole = false): VisualDraftPart[] {
      if (!whole && now() - (readAt.get(call.id) ?? 0) < VISUAL_DRAFT_EVERY_MS) return [];
      const draft = visualDraftOf(call.name, call.arguments);
      if (!draft) return [];
      readAt.set(call.id, now());
      const known = sent.get(call.id) ?? new Map<string, string>();
      sent.set(call.id, known);
      return draft.files.flatMap(({ path, text }) => {
        const before = known.get(path) ?? "";
        const ends = whole && draft.kind === "work";
        if (text === before && !ends) return [];
        known.set(path, text);
        const from = text.startsWith(before) ? before.length : 0;
        return [
          {
            id: call.id,
            kind: draft.kind,
            ...(draft.workType ? { workType: draft.workType } : {}),
            ...(draft.title ? { title: draft.title } : {}),
            ...(draft.workId ? { workId: draft.workId } : {}),
            path,
            from,
            text: text.slice(from),
            ...(ends ? { whole: true as const } : {}),
          },
        ];
      });
    },
    /** The turn starts again: whatever was drafted is withdrawn. */
    withdraw(): string[] {
      const ids = [...sent.keys()];
      sent.clear();
      readAt.clear();
      return ids;
    },
  };
}
