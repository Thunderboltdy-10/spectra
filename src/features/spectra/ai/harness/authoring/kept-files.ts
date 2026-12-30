import { parseDelimited } from "../../../sheets/model";
import { AuthoringError } from "./shared";

/*
 * What an earlier step made, named instead of written out: `figure:<id>` where a
 * drawing's code goes, `table:<id>` where rows go. The words the model writes
 * stay short, and what lands in the artifact is exactly what was made.
 */

const FIGURE = /^[ \t]*figure:([\w-]{8,80})[ \t]*$/gm;
const TABLE = /^\s*table:([\w-]{8,80})\s*$/;

const value = (text: string) => (text !== "" && /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : text);

/** The same content with every name replaced by the thing itself. */
export async function withKeptFiles<Content>(content: Content, read: ((id: string) => Promise<string | null>) | undefined): Promise<Content> {
  const files = new Map<string, Promise<string | null>>();
  const fileOf = async (id: string, what: string) => {
    if (!files.has(id)) files.set(id, read ? read(id) : Promise.resolve(null));
    const text = await files.get(id)!;
    if (text === null) throw new AuthoringError(`There is no ${what} "${id}" to put here: use the id run_python gave, or run it again when it is from an old conversation.`);
    return text;
  };
  const walk = async (inner: unknown): Promise<unknown> => {
    if (typeof inner === "string") {
      const table = TABLE.exec(inner);
      if (table) {
        const text = await fileOf(table[1]!, "table");
        return parseDelimited(text, ",").map((row) => row.map(value));
      }
      const ids = [...inner.matchAll(FIGURE)].map((match) => match[1]!);
      if (!ids.length) return inner;
      const drawings = new Map<string, string>();
      for (const id of ids) drawings.set(id, await fileOf(id, "figure"));
      return inner.replace(FIGURE, (_line, id: string) => drawings.get(id)!);
    }
    if (Array.isArray(inner)) return Promise.all(inner.map(walk));
    if (inner && typeof inner === "object") return Object.fromEntries(await Promise.all(Object.entries(inner).map(async ([key, field]) => [key, await walk(field)] as const)));
    return inner;
  };
  return (await walk(content)) as Content;
}
